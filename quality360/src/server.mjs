import http from 'node:http';
import {timingSafeEqual} from 'node:crypto';
import {readFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {config} from './config.mjs';
import {bridge,MAX_PNG} from './browser-bridge.mjs';
import {catalog,plan} from './catalog.mjs';
import {Store} from './store.mjs';
import {execute,scheduleSlot} from './worker.mjs';
import {controlBot} from './control-bot.mjs';
const c=config();
if(!c.adminToken||c.adminToken.length<32){console.error('QUALITY_DASHBOARD_TOKEN precisa ter pelo menos 32 caracteres');process.exit(1);}
if(c.browserRemote&&(!c.browserWorkerToken||c.browserWorkerToken.length<32||[c.adminToken,c.targetKey,c.controlToken].includes(c.browserWorkerToken))){console.error('QUALITY_BROWSER_WORKER_TOKEN deve ser exclusivo e ter pelo menos 32 caracteres');process.exit(1);}
const store=new Store(c.dir);
const root=new URL('../public/',import.meta.url);
const equal=(a,b)=>{const x=Buffer.from(a||''),y=Buffer.from(b||'');return x.length===y.length&&timingSafeEqual(x,y);};
function json(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data));}
async function body(req,limit=12000){
  let size=0,buf=[];for await(const chunk of req){size+=chunk.length;if(size>limit)throw new Error('Corpo muito grande');buf.push(chunk);}
  return JSON.parse(Buffer.concat(buf).toString()||'{}');
}
function asset(res,name,type){res.writeHead(200,{'Content-Type':type});res.end(readFileSync(new URL(name,root)));}
function csv(run){const esc=x=>'"'+String(x??'').replace(/^[=+@\-]/,"'$&").replaceAll('"','""')+'"';return '\ufeff'+['id;caso;esperado;status;resultado;duracao_ms',...run.results.map(r=>[r.id,r.title,r.expected,r.status,r.message,r.ms].map(esc).join(';'))].join('\r\n');}
const server=http.createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  try{
    const url=new URL(req.url,'http://localhost'),p=url.pathname,method=req.method;
    if(method==='GET'&&p==='/health')return json(res,200,{status:'ONLINE',service:'quality360'});
    if(method==='GET'&&p==='/')return asset(res,'index.html','text/html; charset=utf-8');
    if(method==='GET'&&p==='/app.js')return asset(res,'app.js','text/javascript; charset=utf-8');
    if(method==='GET'&&p==='/style.css')return asset(res,'style.css','text/css; charset=utf-8');
    if(p==='/api/browser/claim'||p==='/api/browser/complete'){
      if(!c.browserRemote)return json(res,404,{error:'Rota não encontrada'});
      if(!equal(req.headers.authorization,'Bearer '+c.browserWorkerToken))return json(res,401,{error:'Não autorizado'});
      if(method!=='POST')return json(res,405,{error:'Método inválido'});
      if(p.endsWith('/claim')){await body(req);return json(res,200,{task:bridge.claim()});}
      const b=await body(req,Math.ceil(MAX_PNG/3)*4+1024);
      return bridge.complete(b)?json(res,200,{ok:true}):json(res,409,{error:'Tarefa expirada ou resultado inválido'});
    }
    if(!equal(req.headers.authorization,'Bearer '+c.adminToken))return json(res,401,{error:'Não autorizado'});
    if(method==='GET'&&p==='/api/catalog')return json(res,200,{catalog,configured:{api:!!(c.api&&c.targetKey&&c.targetEnabled),portal:!!c.portal,insurerPortal:!!c.insurerPortal,m2m:!!(c.m2mId&&c.m2mSecret&&c.m2mCnpj),mail:!!(c.imapHost&&c.imapUser&&c.imapPassword&&c.emailTemplate&&c.mailFrom),telegram:!!(c.tgSession&&c.tgBot&&c.tgApiId&&c.tgApiHash),insurer:!!(c.insurerEmail&&c.insurerPassword&&c.insurerId&&c.brokerId),schedule:c.schedule,uiSchedule:c.schedule&&c.scheduleUi}});
    if(method==='POST'&&p==='/api/plan'){const b=await body(req);return json(res,200,{ids:plan(b.text)});}
    if(method==='GET'&&p==='/api/runs')return json(res,200,store.list());
    if(method==='POST'&&p==='/api/runs'){const b=await body(req);return json(res,202,{id:store.enqueue(b.ids,'panel')});}
    const m=/^\/api\/runs\/([a-f0-9-]{36})(?:\/(cancel|export\.csv|evidence\/([a-z0-9-]+\.png)))?$/.exec(p);
    if(m){
      const run=store.get(m[1]);if(!run)return json(res,404,{error:'Rodada não encontrada'});
      if(method==='GET'&&!m[2])return json(res,200,run);
      if(method==='POST'&&m[2]==='cancel')return json(res,200,{cancelled:store.cancel(run.id)});
      if(method==='GET'&&m[2]==='export.csv'){res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="quality360.csv"'});return res.end(csv(run));}
      if(method==='GET'&&m[3]&&run.results.some(r=>r.evidence?.includes(m[3]))){const path=join(c.dir,run.id,m[3]);if(existsSync(path)){res.writeHead(200,{'Content-Type':'image/png'});return res.end(readFileSync(path));}}
    }
    return json(res,404,{error:'Rota não encontrada'});
  }catch{return json(res,400,{error:'Pedido inválido ou fila cheia'});}
});
let busy=false,stopping=false;
async function tick(){
  if(busy||stopping)return;busy=true;
  try{
    if(c.schedule){const slot=scheduleSlot(undefined,c.scheduleUi);if(slot)try{store.enqueue(slot.ids,'schedule',slot.key);}catch{}}
    store.prune();
    const run=store.claim();if(run){try{await execute(c,store,run);}catch{store.finish(run.id,'INTERRUPTED',store.get(run.id)?.results||[]);}}
  }finally{busy=false;}
}
const interval=setInterval(()=>void tick().catch(()=>{}),3000);
void controlBot(c,store,()=>stopping).catch(()=>{});
server.listen(c.port,'0.0.0.0',()=>console.log('Quality 360 pronto na porta '+c.port));
const stop=()=>{stopping=true;clearInterval(interval);server.close();if(!busy){store.close();process.exit(0);}setTimeout(()=>process.exit(0),30000).unref();};
process.on('SIGTERM',stop);process.on('SIGINT',stop);
