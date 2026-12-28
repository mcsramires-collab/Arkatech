import {chromium} from 'playwright';
import {BrowserTaskError,pngValid} from './browser-bridge.mjs';
const err=code=>new BrowserTaskError(code);
export async function performBrowserTask(c,task){
  if(!c.portal||!c.api||!['portal','activation'].includes(task.kind))throw err('config');
  let link;
  if(task.kind==='activation'){
    try{link=new URL(task.link);}catch{throw err('config');}
    if(link.origin!==c.portal||link.username||link.password||link.search||link.hash||!/^\/ativacao\/act_[a-f0-9-]{36}$/.test(link.pathname)||!['name','email','password'].every(k=>typeof task[k]==='string'&&task[k].length>0&&task[k].length<=512))throw err('config');
  }
  const budget=Math.min(105000,(task.deadline||Date.now()+105000)-Date.now()-3000);
  if(budget<1000)throw err('config');
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,timeout:15000}).catch(()=>{throw err('sandbox');});
  const timer=setTimeout(()=>void browser.close().catch(()=>{}),budget);
  try{
    const ctx=await browser.newContext({serviceWorkers:'block',acceptDownloads:false});
    await ctx.route('**/*',r=>{
      const u=new URL(r.request().url());
      return [c.portal,c.api].includes(u.origin)?r.continue():r.abort();
    });
    await ctx.routeWebSocket('**/*',ws=>ws.close());
    const p=await ctx.newPage();p.setDefaultTimeout(20000);
    if(task.kind==='portal'){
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
    const shot=await p.screenshot({mask:[p.locator('input, textarea, [contenteditable]')],animations:'disabled',timeout:10000});
    if(!pngValid(shot))throw err('evidence');
    return shot;
  }catch(e){throw e instanceof BrowserTaskError?e:err('navigation');}
  finally{clearTimeout(timer);await browser.close().catch(()=>{});}
}
