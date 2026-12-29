// CI only. All network requests are intercepted; no real invitation is used.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {activationAction} from './src/browser-actions.mjs';
const origin='https://cargo.example.test';
const c={portal:origin};
const task={link:origin+'/ativacao/act_12345678-1234-1234-1234-123456789abc',name:'Q360 HML 0123456789ab-a1b2c3',email:'qa+0123456789ab-a1b2c3@example.test',password:'Q360!synthetic-password'};
const browser=await chromium.launch({headless:true,chromiumSandbox:true,timeout:15000});
try{
  for(const variant of ['valid','success-without-redirect','rejected','wrong-identity','missing-terms']){
    console.log('Activation fixture: '+variant);
    const ctx=await browser.newContext({serviceWorkers:'block'});
    let activationSubmitted=false;
    await ctx.route('**/*',async route=>{
      const u=new URL(route.request().url());
      if(u.origin!==origin)return route.abort();
      let html;
      if(u.pathname.startsWith('/ativacao/')){
        const name=variant==='wrong-identity'?'Outro cliente':task.name;
        html=`<html><body><p>Ativar acesso — ${name}</p><p>Convite para <strong>${task.email}</strong></p>
          <form data-testid="activation-form" data-q360-ready="false">
          <label for="new">Nova senha</label><input id="new" type="password" required>
          <label for="confirm">Confirmar senha</label><input id="confirm" type="password" required>
          ${variant==='missing-terms'?'':'<label><input type="checkbox" id="terms" required>Li e aceito o Termo de Uso do Portal do Segurado Arckatech.</label>'}
          <button>Definir senha e ativar minha conta</button></form><script>const form=document.querySelector('form');const variant=${JSON.stringify(variant)};
          setTimeout(()=>{form.addEventListener('submit',event=>{
            event.preventDefault();if(!document.querySelector('#terms')?.checked)return;
            if(variant==='success-without-redirect'){document.body.innerHTML='<h2>Conta ativada!</h2><button data-testid="activation-login-link">Ir para o login</button>';}
            else if(variant==='rejected')document.body.insertAdjacentHTML('beforeend','<p role="alert">Erro sintético</p>');
            else location.href='/login';
          });form.setAttribute('data-q360-ready','true')},120)</script></body></html>`;
      }else if(u.pathname==='/login'){
        activationSubmitted=true;
        html='<form onsubmit="event.preventDefault();location.href=\'/\'"><input id="email"><input id="senha" type="password"><button>Entrar</button></form>';
      }else if(u.pathname==='/')html='<h1>Portal do Segurado</h1>';
      else return route.abort();
      return route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:html});
    });
    const p=await ctx.newPage();p.setDefaultTimeout(5000);
    if(variant==='valid'||variant==='success-without-redirect'){
      try{await activationAction(p,c,task)}catch(e){console.error("Synthetic activation failure:",variant,e.code,await p.locator("body").innerText().catch(()=>"unavailable"));throw e;}
      assert.equal(p.url(),origin+'/');assert.equal(activationSubmitted,true);
    }else{
      const code=variant==='wrong-identity'?'activation_identity':variant==='rejected'?'activation_rejected':'activation_terms';
      await assert.rejects(activationAction(p,c,task),e=>e.code===code);
      assert.equal(activationSubmitted,false);
    }
    await assert.rejects(activationAction(p,c,{...task,name:'Cliente real'}),e=>e.code==='config');
    await ctx.close();
  }
  console.log('Activation browser smoke: real form labels, terms, login and negative guards confirmed.');
}finally{await browser.close();}

