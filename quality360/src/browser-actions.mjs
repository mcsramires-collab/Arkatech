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
// The only accounts for which the robot may accept the terms are its own
// synthetic fixtures. Invitation ownership is also verified by mail-browser.
export function validateActivationTask(c,t){
  let link;
  try{link=new URL(t.link);}catch{throw err('config');}
  if(link.origin!==c.portal||link.username||link.password||link.search||link.hash||
    !/^\/ativacao\/act_[a-f0-9-]{36}$/.test(link.pathname)||
    !/^Q360 HML [a-f0-9]{12}-[a-f0-9]{6}$/.test(t.name||'')||
    typeof t.email!=='string'||!t.email.includes('@')||t.email.length>254||
    typeof t.password!=='string'||!t.password.startsWith('Q360!')||t.password.length>512)throw err('config');
  return link;
}
async function activationStage(code,fn){
  try{return await fn();}catch(e){throw e instanceof BrowserTaskError?e:err(code);}
}
export async function activationAction(p,c,t){
  const link=validateActivationTask(c,t);
  await activationStage('activation_page',async()=>{
    const r=await p.goto(link.href,{waitUntil:'domcontentloaded'});
    if(!r?.ok()||new URL(p.url()).origin!==c.portal)throw err('activation_page');
  });
  await activationStage('activation_identity',async()=>{
    await p.getByText('Ativar acesso — '+t.name,{exact:true}).or(p.getByText(t.name,{exact:true})).first().waitFor({state:'visible'});
    await p.getByText(t.email,{exact:true}).first().waitFor({state:'visible'});
  });
  await activationStage('activation_hydration',async()=>{
    const form=p.getByTestId('activation-form');
    if(await form.count())await p.locator('[data-testid=activation-form][data-q360-ready=true]').waitFor({state:'visible'});
  });
  await activationStage('activation_fields',async()=>{
    await p.getByLabel('Nova senha',{exact:true}).or(p.locator('#senha')).first().fill(t.password);
    await p.getByLabel('Confirmar senha',{exact:true}).or(p.locator('#confirmarSenha, #confirmacao')).first().fill(t.password);
  });
  await activationStage('activation_terms',async()=>{
    await p.getByText(/Li e aceito o Termo de Uso do Portal do Segurado/i).first().waitFor({state:'visible'});
    const checkbox=p.getByRole('checkbox');
    await checkbox.waitFor({state:'visible'});
    if(!await checkbox.isChecked())await checkbox.click();
    if(!await checkbox.isChecked())throw err('activation_terms');
  });
  await activationStage('activation_submit',async()=>{
    await p.getByRole('button',{name:/^Definir senha e ativar(?: minha conta)?$/i}).click();
    const atLogin=u=>u.origin===c.portal&&u.pathname==='/login';
    const outcome=await Promise.any([
      p.waitForURL(atLogin,{timeout:30000}).then(()=> 'login'),
      p.getByRole('heading',{name:'Conta ativada!',exact:true}).waitFor({state:'visible',timeout:30000}).then(()=> 'success'),
      p.getByTestId('activation-error').or(p.getByRole('alert')).first().waitFor({state:'visible',timeout:30000}).then(()=> 'error')
    ]).catch(()=> 'timeout');
    if(outcome==='error')throw err('activation_rejected');
    if(outcome==='timeout')throw err('activation_submit');
    if(outcome==='success'){
      // Only navigate directly after the actual UI has confirmed successful activation.
      const link=p.getByTestId('activation-login-link');
      if(await link.isVisible())await link.click().catch(()=>{});
      if(!atLogin(new URL(p.url())))await p.goto(c.portal+'/login',{waitUntil:'domcontentloaded'});
      if(!atLogin(new URL(p.url())))throw err('activation_login');
    }
  });
  await activationStage('activation_login',async()=>{
    const form=p.getByTestId('cargo-login-form');
    if(await form.count())await p.locator('[data-testid=cargo-login-form][data-q360-ready=true]').waitFor({state:'visible'});
    await p.locator('#email').fill(t.email);
    await p.locator('#senha').fill(t.password);
    await p.getByRole('button',{name:'Entrar',exact:true}).click();
    await p.waitForURL(u=>u.origin===c.portal&&u.pathname==='/',{timeout:30000});
    // A SPA can update the route before the authenticated UI is rendered.
    await p.locator('#email').waitFor({state:'hidden'});
    await p.locator('#senha').waitFor({state:'hidden'});
    if(new URL(p.url()).origin!==c.portal||new URL(p.url()).pathname!=='/')throw err('activation_login');
  });
}
export async function performBrowserTask(c,task){
  const insurer=insurerKinds.includes(task.kind),cargo=cargoKinds.includes(task.kind);
  if(!c.api||(!insurer&&!c.portal)||(!insurer&&!cargo&&!['portal','activation'].includes(task.kind)))throw err('config');
  if(insurer)validateInsurerTask(c,task);
  if(cargo)validateCargoTask(task);
  const origin=insurer?c.insurerPortal:c.portal;
  if(task.kind==='activation')validateActivationTask(c,task);
  const max=task.kind==='insurer-create'?180000:task.kind==='activation'?135000:105000;
  const budget=Math.min(max,(task.deadline||Date.now()+max)-Date.now()-3000);
  if(budget<1000)throw err('config');
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,timeout:15000}).catch(()=>{throw err('sandbox');});
  const timer=setTimeout(()=>void browser.close().catch(()=>{}),budget);
  let p;
  try{
    const ctx=await browser.newContext({serviceWorkers:'block',acceptDownloads:false});
    await ctx.route('**/*',r=>{
      const u=new URL(r.request().url());
      return [origin,c.api].includes(u.origin)?r.continue():r.abort();
    });
    await ctx.routeWebSocket('**/*',ws=>ws.close());
    p=await ctx.newPage();p.setDefaultTimeout(20000);
    let evidence=p;
    if(insurer){evidence=await insurerAction(p,c,task);}
    else if(cargo){evidence=await cargoReport(p,origin,task);}
    else if(task.kind==='portal'){
      const r=await p.goto(c.portal+'/login',{waitUntil:'domcontentloaded'});
      if(!r?.ok()||new URL(p.url()).origin!==c.portal)throw err('login');
      await p.locator('#email').waitFor({state:'visible'});
      await p.locator('#senha').waitFor({state:'visible'});
    }else{
      await activationAction(p,c,task);
    }
    const shot=await evidence.screenshot({mask:[p.locator('input, textarea, [contenteditable]')],maskColor:'#64748b',animations:'disabled',timeout:10000});
    if(!pngValid(shot))throw err('evidence');
    return shot;
  }catch(e){
    const failure=e instanceof BrowserTaskError?e:err('navigation');
    if(task.kind==='activation'&&p&&p.url().startsWith(origin+'/')){
      try{const png=await p.screenshot({mask:[p.locator('input, textarea, [contenteditable], [role=alert]')],maskColor:'#64748b',animations:'disabled',timeout:3000});if(pngValid(png))failure.png=png;}catch{}
    }
    throw failure;
  }
  finally{clearTimeout(timer);await browser.close().catch(()=>{});}
}

