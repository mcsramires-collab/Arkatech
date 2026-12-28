import {chromium} from 'playwright';
import {BrowserTaskError,pngValid} from './browser-bridge.mjs';
import {insurerKinds,validateInsurerTask,insurerAction} from './insurer-browser.mjs';
const err=code=>new BrowserTaskError(code);
const cargoKinds=['cargo-report','cargo-refusal'];
export function validateCargoTask(t){
  if(!cargoKinds.includes(t.kind)||typeof t.email!=='string'||!t.email.includes('@')||t.email.length>254||typeof t.password!=='string'||!t.password.startsWith('Q360!')||t.password.length>512||!/^\d{44}$/.test(t.key||'')||typeof t.document!=='string'||!/^\d{1,20}$/.test(t.document))throw err('config');
  if(t.kind==='cargo-refusal'&&(typeof t.reason!=='string'||!t.reason||t.reason.length>1000))throw err('config');
}
async function cargoReport(p,origin,t){
  await p.goto(origin+'/login',{waitUntil:'domcontentloaded'});
  if(new URL(p.url()).origin!==origin)throw err('navigation');
  await p.locator('#email').fill(t.email);await p.locator('#senha').fill(t.password);
  await p.getByRole('button',{name:'Entrar',exact:true}).click();
  await p.waitForURL(u=>u.origin===origin&&u.pathname==='/');
  const refused=t.kind==='cargo-refusal';
  await p.goto(origin+(refused?'/documentos-recusados':'/consultar-averbacao'),{waitUntil:'domcontentloaded'});
  if(new URL(p.url()).origin!==origin)throw err('navigation');
  if(refused){
    await p.getByPlaceholder('Buscar por número').fill(t.document);
    const row=p.getByRole('row').filter({has:p.getByText(t.document,{exact:true})}).filter({has:p.getByText(t.reason,{exact:true})});
    await row.waitFor({state:'visible'});return row;
  }
  await p.getByText('Número do documento',{exact:true}).locator('..').locator('input').fill(t.document);
  const row=p.getByRole('row').filter({has:p.getByText(t.key,{exact:true})}).filter({has:p.getByText('Averbado',{exact:true})});
  await row.waitFor({state:'visible'});return row;
}
export async function performBrowserTask(c,task){
  const insurer=insurerKinds.includes(task.kind),cargo=cargoKinds.includes(task.kind);
  if(!c.api||(!insurer&&!c.portal)||(!insurer&&!cargo&&!['portal','activation'].includes(task.kind)))throw err('config');
  if(insurer)validateInsurerTask(c,task);
  if(cargo)validateCargoTask(task);
  const origin=insurer?c.insurerPortal:c.portal;
  let link;
  if(task.kind==='activation'){
    try{link=new URL(task.link);}catch{throw err('config');}
    if(link.origin!==c.portal||link.username||link.password||link.search||link.hash||!/^\/ativacao\/act_[a-f0-9-]{36}$/.test(link.pathname)||!['name','email','password'].every(k=>typeof task[k]==='string'&&task[k].length>0&&task[k].length<=512))throw err('config');
  }
  const max=task.kind==='insurer-create'?180000:105000;
  const budget=Math.min(max,(task.deadline||Date.now()+max)-Date.now()-3000);
  if(budget<1000)throw err('config');
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,timeout:15000}).catch(()=>{throw err('sandbox');});
  const timer=setTimeout(()=>void browser.close().catch(()=>{}),budget);
  try{
    const ctx=await browser.newContext({serviceWorkers:'block',acceptDownloads:false});
    await ctx.route('**/*',r=>{
      const u=new URL(r.request().url());
      return [origin,c.api].includes(u.origin)?r.continue():r.abort();
    });
    await ctx.routeWebSocket('**/*',ws=>ws.close());
    const p=await ctx.newPage();p.setDefaultTimeout(20000);
    let evidence=p;
    if(insurer){evidence=await insurerAction(p,c,task);}
    else if(cargo){evidence=await cargoReport(p,origin,task);}
    else if(task.kind==='portal'){
      const r=await p.goto(c.portal+'/login',{waitUntil:'domcontentloaded'});
      if(!r?.ok()||new URL(p.url()).origin!==c.portal)throw err('login');
      await p.locator('#email').waitFor({state:'visible'});
      await p.locator('#senha').waitFor({state:'visible'});
    }else{
      await p.goto(link.href,{waitUntil:'domcontentloaded'});
      if(new URL(p.url()).origin!==c.portal)throw err('navigation');
      await p.getByText(task.name,{exact:true}).first().waitFor({state:'visible'});
      await p.locator('#senha').fill(task.password);
      await p.locator('#confirmacao').fill(task.password);
      await p.getByRole('button',{name:'Definir senha e ativar'}).click();
      await p.waitForURL(u=>u.origin===c.portal&&u.pathname==='/login',{timeout:30000});
      await p.locator('#email').fill(task.email);
      await p.locator('#senha').fill(task.password);
      await p.getByRole('button',{name:'Entrar',exact:true}).click();
      await p.waitForURL(u=>u.origin===c.portal&&u.pathname!=='/login',{timeout:30000});
    }
    const shot=await evidence.screenshot({mask:[p.locator('input, textarea, [contenteditable]')],maskColor:'#64748b',animations:'disabled',timeout:10000});
    if(!pngValid(shot))throw err('evidence');
    return shot;
  }catch(e){throw e instanceof BrowserTaskError?e:err('navigation');}
  finally{clearTimeout(timer);await browser.close().catch(()=>{});}
}
