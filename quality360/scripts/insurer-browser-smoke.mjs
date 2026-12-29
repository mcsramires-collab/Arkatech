// CI only: actual sandboxed Chromium with an intercepted fictional portal, never a live service.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {insurerAction,wizardIdentification} from './src/insurer-browser.mjs';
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
  // Match the current portal: SSR entry hydrates late; primary section may
  // be collapsed; a second, unrelated CNPJ field uses the same placeholder;
  // React-like mask resets the value once, and Continue is truly disabled.
  const a={fixture:{cnpj:'00000012345679'}};
  function identificationFixture(mode){
    return `<button id="entry">Continuar sem documento</button>
      <div id="ident" hidden><h3>Identificação do segurado</h3>
      <div><div><button aria-expanded="false" id="section">Identificação do segurado</button></div>
      <div id="primary" hidden><label>CNPJ ou CPF do segurado <input id="cnpj" placeholder="00.000.000/0000-00"></label></div></div>
      <label>CNPJ adicional <input id="extra" placeholder="00.000.000/0000-00" value="não alterar"></label>
      <button id="next" disabled>Continuar</button></div>
      <div id="company" hidden><h3>Dados da empresa</h3><label>Razão Social <input><span>Obrigatório</span></label></div>
      <script>(()=>{
      const mode=${JSON.stringify(mode)}, entry=document.querySelector('#entry'), ident=document.querySelector('#ident'),
        section=document.querySelector('#section'), primary=document.querySelector('#primary'),
        input=document.querySelector('#cnpj'), next=document.querySelector('#next');
      // First click is deliberately lost before the handler is attached.
      setTimeout(()=>entry.onclick=()=>{ident.hidden=false;entry.remove()},500);
      section.onclick=()=>{primary.hidden=false;section.setAttribute('aria-expanded','true')};
      let fills=0;
      input.oninput=()=>{
        fills++;
        const d=input.value.replace(/\\D/g,'');
        input.value=d.replace(/^(\\d{2})(\\d{3})(\\d{3})(\\d{4})(\\d{2})$/,'$1.$2.$3/$4-$5');
        next.disabled=mode==='blocked'||d.length!==14;
        if(mode==='reset'&&fills===1)setTimeout(()=>{input.value='';next.disabled=true},100);
        if(mode==='lost')setTimeout(()=>{input.value='';next.disabled=true},100);
      };
      next.onclick=()=>{ident.hidden=true;document.querySelector('#company').hidden=false;window.continued=true};
      })();</script>`;
  }
  for(const mode of ['normal','reset','lost','blocked']){
    await p.setContent(identificationFixture(mode));
    if(mode==='normal'||mode==='reset'){
      await wizardIdentification(p,a);
      assert(await p.getByLabel(/Razão Social/).isVisible());
      assert.equal(await p.locator('#cnpj').inputValue(),'00.000.012/3456-79');
    }else{
      await assert.rejects(wizardIdentification(p,a),e=>e.code===(mode==='lost'?'insurer_cnpj_value':'insurer_cnpj_blocked'));
      assert.equal(await p.getByLabel(/Razão Social/).isVisible(),false);
    }
    assert.equal(await p.locator('#extra').inputValue(),'não alterar');
  }
  // Full visual contract after identification. This is a fictional browser fixture;
  // the actual portal and API persistence are still verified in homologation.
  const ctx2=await browser.newContext({serviceWorkers:'block'});
  const synthetic={cnpj:a.fixture.cnpj,name:'Q360 HML def-456',email:'qa+def@example.test'};
  const policy={number:'Q360-def-456-RCTRC',branch:'RCTRC',brokerId:'broker-test',start:'2026-12-28',end:'2027-01-28'};
  const brokerCnpj='12.345.678/0001-90';
  const targetId='tenant_'+synthetic.cnpj+'_123456';
  let submitted=0;
  const fullWizard=identificationFixture('normal')+
    `<script>
      (()=>{const company=document.querySelector('#company');
      company.insertAdjacentHTML('beforeend','<label>Nome Fantasia <input></label><button id="secondNext">Continuar</button>');
      company.insertAdjacentHTML('afterend',\`
        <section id="contact" hidden><h3>Contato de treinamento</h3>
          <label>Nome de quem receberá o treinamento <input id="contactName"></label>
          <input id="phone" aria-label="Telefones / WhatsApp para o treinamento 1">
          <input type="radio" aria-label="Telefones / WhatsApp para o treinamento 1 como principal">
          <input id="mail" type="email" aria-label="E-mails para o treinamento 1">
          <input type="radio" aria-label="E-mails para o treinamento 1 como principal">
          <button id="thirdNext">Continuar</button>
        </section>
        <section id="policy" hidden><h3>Parcerias e Apólices</h3>
          <div><div><button id="policyOpen" aria-expanded="false">Cadastro de Apólices <span>1 apólice(s)</span></button></div>
            <div id="policyFields" hidden>
              <label>Ramo <select id="branch"><option value="">Selecione</option><option>RCTR-C</option></select></label>
              <label>Número da apólice <input id="policyNumber"></label>
              <label>Limite máximo de garantia <input id="limit"></label>
              <label>Início de Vigência <input id="start"></label>
              <label>Fim de Vigência <input id="end"></label>
            </div>
          </div>
          <div><div><button id="leaderOpen" aria-expanded="false">Corretora Líder (obrigatória)</button></div>
            <div id="leaderFields" hidden><input placeholder="Buscar por nome ou CNPJ…"><button id="broker" aria-pressed="false"><span>Corretora teste</span><span>${brokerCnpj}</span></button></div>
          </div>
          <button id="fourthNext">Continuar</button>
        </section>
        <div role="dialog" aria-label="Salvar e continuar?" id="modal" hidden><button id="save">Salvar</button></div>
        <section id="settings" hidden><h3>Configurações da Apólice</h3><button id="fifthNext">Continuar</button></section>
        <section id="confirm" hidden><h3>Confirmação final</h3><button id="create">Criar cadastro</button></section>
      \`);
      const el=id=>document.getElementById(id), transition=(from,to)=>{el(from).hidden=true;el(to).hidden=false};
      el('secondNext').onclick=()=>{if(company.querySelector('input').value===${JSON.stringify(synthetic.name)})transition('company','contact')};
      el('thirdNext').onclick=()=>{if(el('contactName').value==='Quality 360'&&el('phone').value==='1100000000'&&el('mail').value===${JSON.stringify(synthetic.email)})transition('contact','policy')};
      for(const [trigger,body] of [['policyOpen','policyFields'],['leaderOpen','leaderFields']]){
        el(trigger).onclick=()=>{el(body).hidden=false;el(trigger).setAttribute('aria-expanded','true')};
      }
      el('broker').onclick=()=>el('broker').setAttribute('aria-pressed','true');
      el('fourthNext').onclick=()=>{
        if(el('branch').value==='RCTR-C'&&el('policyNumber').value===${JSON.stringify(policy.number)}&&el('limit').value==='10000000'&&el('start').value==='28/12/2026'&&el('end').value==='28/01/2027'&&el('broker').getAttribute('aria-pressed')==='true'){
          el('policy').hidden=true;el('modal').hidden=false;
        }
      };
      el('save').onclick=()=>transition('modal','settings');
      el('fifthNext').onclick=()=>transition('settings','confirm');
      el('create').onclick=()=>location.href='/segurados/${targetId}';
      })()
     </script>`;
  await ctx2.route('**/*',async route=>{
    const u=new URL(route.request().url());
    if(u.origin!==origin)return route.abort();
    let html;
    if(u.pathname==='/login')html='<form onsubmit="event.preventDefault();location.href=\'/\'"><input id="email"><input id="senha" type="password"><button>Entrar</button></form>';
    else if(u.pathname==='/')html='<h1>Início</h1>';
    else if(u.pathname==='/segurados/consultar')html=`<h1>Consultar Segurados</h1><input placeholder="Buscar por razão social ou CNPJ…"><table><tr onclick="location.href='/segurados/${anchor.id}'"><td>${anchor.name}</td><td>${anchor.cnpj}</td></tr></table>`;
    else if(u.pathname==='/segurados/'+anchor.id)html=`<h1>${anchor.name}</h1>`;
    else if(u.pathname==='/segurados/novo')html=fullWizard;
    else if(u.pathname==='/segurados/'+targetId){submitted++;html=`<h1>${synthetic.name}</h1>`;}
    else return route.abort();
    return route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:html});
  });
  const p2=await ctx2.newPage();p2.setDefaultTimeout(5000);
  const result=await insurerAction(p2,c,{...credentials,kind:'insurer-create',anchor,fixture:synthetic,policy,brokerCnpj});
  assert.equal(await result.innerText(),synthetic.name);
  assert.equal(submitted,1);
  await ctx2.close();
  console.log('Insurer synthetic browser smoke: login, missing-anchor guard, delayed/manual entry, masked CNPJ, retries and blocked validation.');
}finally{await browser.close();}
