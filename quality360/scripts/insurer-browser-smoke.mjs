// CI only: actual sandboxed Chromium with an intercepted fictional portal, never a live service.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {insurerAction} from './src/insurer-browser.mjs';
const origin='https://insurer.example.test';
const browser=await chromium.launch({headless:true,chromiumSandbox:true,timeout:15000});
try{
  const ctx=await browser.newContext({serviceWorkers:'block'});
  let mutationAttempt=false;
  await ctx.route('**/*',async route=>{
    const u=new URL(route.request().url());
    if(u.origin!==origin)return route.abort();
    if(u.pathname==='/favicon.ico')return route.fulfill({status:204,body:''});
    let html;
    if(u.pathname==='/login')html='<form onsubmit="event.preventDefault();location.href=\'/\'"><input id="email"><input id="senha" type="password"><button>Entrar</button></form>';
    else if(u.pathname==='/')html='<h1>Início</h1>';
    else if(u.pathname==='/segurados/consultar')html='<h1>Consultar Segurados</h1><input placeholder="Buscar por razão social ou CNPJ…"><table><tr><td>Outro cliente - não tocar</td></tr></table>';
    else {mutationAttempt=true;html='<h1>Unexpected route</h1>';}
    return route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:html});
  });
  const p=await ctx.newPage();p.setDefaultTimeout(3500);
  const c={insurerPortal:origin};
  const credentials={insurerPortal:origin,email:'qa@example.test',password:'synthetic-only'};
  const form=await insurerAction(p,c,{kind:'insurer-smoke',insurerPortal:origin});assert(await form.isVisible());
  const heading=await insurerAction(p,c,{kind:'insurer-login',...credentials});assert.equal(await heading.innerText(),'Consultar Segurados');
  const anchor={id:'tenant_00000012345678_12345',cnpj:'00000012345678',name:'Q360 HML abc-123'};
  await assert.rejects(insurerAction(p,c,{kind:'insurer-channel',...credentials,anchor,blocked:true}),e=>e.code==='portal_target');
  assert.equal(mutationAttempt,false);
  console.log('Insurer synthetic browser smoke: login and absence of target block mutation.');
}finally{await browser.close();}
