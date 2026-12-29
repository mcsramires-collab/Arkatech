import {config} from './config.mjs';
import {performBrowserTask} from './browser-actions.mjs';
import {BrowserTaskError,pngValid} from './browser-bridge.mjs';
import {setTimeout as sleep} from 'node:timers/promises';
const c=config(), token=c.browserWorkerToken, control=c.browserControl;
if(!c.api||!c.portal||!control||!token||token.length<32){console.error('Configuração do navegador incompleta');process.exit(1);}
let stopping=false;
process.on('SIGTERM',()=>{stopping=true;});
process.on('SIGINT',()=>{stopping=true;});
async function call(path,body){
  const r=await fetch(control+'/api/browser/'+path,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw new Error('HTTP '+r.status);
  return r.json();
}
console.log('Quality 360 browser iniciado; sandbox obrigatório.');
let connected=false;
while(!stopping){
  try{
    const {task}=await call('claim',{});
    if(!connected){console.log('Conexão ao Quality 360 confirmada.');connected=true;}
    if(task){
      let result;
      try{if(task.portal!==c.portal||task.api!==c.api||(task.kind.startsWith('insurer-')&&task.insurerPortal!==c.insurerPortal))throw new BrowserTaskError('config');const png=await performBrowserTask(c,task);result={id:task.id,status:'ok',png:png.toString('base64')};}
      catch(e){result={id:task.id,status:'error',code:e instanceof BrowserTaskError?e.code:'navigation'};if(task.kind==='activation'&&pngValid(e?.png))result.png=e.png.toString('base64');console.warn('Tarefa não concluída: '+result.code);}
      // Nunca repita a execução de uma tarefa após falha de conexão.
      await call('complete',result);
    }
  }catch{if(connected)console.warn('Conexão com Quality 360 interrompida.');else console.warn('Aguardando conexão autorizada com Quality 360.');connected=false;}
  if(!stopping)await sleep(2000);
}

