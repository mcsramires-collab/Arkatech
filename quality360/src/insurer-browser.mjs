// Fixed UI actions only. The worker never accepts selectors, URLs or scripts from the caller.
import {BrowserTaskError} from './browser-bridge.mjs';
const error=code=>new BrowserTaskError(code);
export const insurerKinds=['insurer-smoke','insurer-login','insurer-create','insurer-policy','insurer-channel','insurer-suspension','insurer-report'];
const str=(x,n=200)=>typeof x==='string'&&x.length>0&&x.length<=n;
const synthetic=a=>a&&/^tenant_000000\d{8}_\d+$/.test(a.id||'')&&/^000000\d{8}$/.test(a.cnpj||'')&&a.id.startsWith('tenant_'+a.cnpj+'_')&&/^Q360 HML [a-z0-9-]+$/i.test(a.name||'');
const fixture=a=>a&&/^000000\d{8}$/.test(a.cnpj||'')&&/^Q360 HML [a-z0-9-]+$/i.test(a.name||'')&&str(a.email,254)&&/^\S+@\S+\.\S+$/.test(a.email);
const policy=x=>x&&/^Q360-[a-z0-9-]+-(RCTRC|RCDC|RCV)$/i.test(x.number||'')&&['RCTRC','RCDC','RCV'].includes(x.branch)&&str(x.brokerId)&&/^\d{4}-\d{2}-\d{2}$/.test(x.start)&&/^\d{4}-\d{2}-\d{2}$/.test(x.end)&&x.start<x.end;
export function validateInsurerTask(c,t){
  if(!c.insurerPortal||!insurerKinds.includes(t.kind)||t.insurerPortal!==c.insurerPortal)throw error('config');
  if(t.kind==='insurer-smoke')return;
  if(!str(t.email,254)||!str(t.password,512))throw error('config');
  if(t.kind==='insurer-login')return;
  if(!synthetic(t.anchor))throw error('config');
  if(t.kind==='insurer-create'&&(!fixture(t.fixture)||t.fixture.cnpj===t.anchor.cnpj||!policy(t.policy)||t.policy.branch!=='RCTRC'||!str(t.brokerCnpj,30)))throw error('config');
  if(t.kind==='insurer-policy'&&!policy(t.policy))throw error('config');
  if(t.kind==='insurer-channel'&&typeof t.blocked!=='boolean')throw error('config');
  if(t.kind==='insurer-suspension'&&(!/^Q360-[a-z0-9-]+-RCTRC$/i.test(t.policyNumber||'')||typeof t.blocked!=='boolean'))throw error('config');
  if(t.kind==='insurer-report'&&(!str(t.document,80)||!['Averbada','Recusada'].includes(t.filter)))throw error('config');
}
const button=(p,name)=>p.getByRole('button',{name,exact:true});
const heading=(p,name)=>p.getByRole('heading',{name,exact:true});
const field=(p,label)=>p.getByLabel(new RegExp('^'+label.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?:\\s|$)','i'));
const br=iso=>iso.split('-').reverse().join('/');
async function go(p,origin,path){
  const r=await p.goto(origin+path,{waitUntil:'domcontentloaded'});
  if(!r?.ok()||new URL(p.url()).origin!==origin)throw error('navigation');
}
async function login(p,origin,t){
  await go(p,origin,'/login');
  await p.locator('#email').waitFor({state:'visible'});
  await p.locator('#senha').waitFor({state:'visible'});
  if(t.kind==='insurer-smoke')return;
  await p.locator('#email').fill(t.email);await p.locator('#senha').fill(t.password);
  await button(p,'Entrar').click();
  await p.waitForURL(u=>u.origin===origin&&u.pathname==='/');
  await go(p,origin,'/segurados/consultar');
  await heading(p,'Consultar Segurados').waitFor({state:'visible'});
}
async function anchorRow(p,origin,a){
  await go(p,origin,'/segurados/consultar');
  await p.getByPlaceholder('Buscar por razão social ou CNPJ…').fill(a.name).catch(()=>{throw error('portal_target');});
  const row=p.getByRole('row').filter({has:p.getByText(a.name,{exact:true})});
  // The UI must show the same unique synthetic customer as the attested API.
  await row.waitFor({state:'visible'}).catch(()=>{throw error('portal_target');});
  const text=await row.innerText();
  if(!text.replace(/\D/g,'').includes(a.cnpj))throw error('portal_target');
  return row;
}
async function ficha(p,origin,a){
  const row=await anchorRow(p,origin,a);await row.click();
  await p.waitForURL(u=>u.origin===origin&&u.pathname.replace(/\/$/,'')==='/segurados/'+a.id).catch(()=>{throw error('portal_target');});
  await heading(p,a.name).waitFor({state:'visible'}).catch(()=>{throw error('portal_target');});
}
async function policyFields(p,x,ramo){
  await field(p,'Ramo').selectOption(ramo);
  await field(p,'Número da apólice').fill(x.number);
  await field(p,'Limite máximo de garantia').fill('10000000'); // centavos: R$ 100.000,00
  await field(p,'Início de Vigência').fill(br(x.start));
  await field(p,'Fim de Vigência').fill(br(x.end));
}
export async function wizardIdentification(p,t){
  try{
    await button(p,'Continuar sem documento').click();
  }catch{throw error('insurer_import_entry')}
  try{
    const input=p.getByLabel(/CNPJ ou CPF do segurado/i).or(p.getByPlaceholder('00.000.000/0000-00',{exact:true})).first();
    await input.waitFor({state:'visible'});
    await input.fill(t.fixture.cnpj);
    // Controlled/masked fields can re-render asynchronously. Confirm the value before advancing.
    if((await input.inputValue()).replace(/\D/g,'')!==t.fixture.cnpj)throw error('insurer_cnpj_input');
  }catch{throw error('insurer_cnpj_input')}
  try{
    await button(p,'Continuar').click();
    await field(p,'Razão Social').waitFor({state:'visible'});
  }catch{throw error('insurer_cnpj_next')}
}
async function wizard(p,origin,t){
  await ficha(p,origin,t.anchor);
  let stage='insurer_identification';
  try{
    await go(p,origin,'/segurados/novo');
    await wizardIdentification(p,t);
    stage='insurer_company';
    await field(p,'Razão Social').fill(t.fixture.name);
    await field(p,'Nome Fantasia').fill('');
    await button(p,'Continuar').click();
    stage='insurer_contact';
    await field(p,'Nome de quem receberá o treinamento').fill('Quality 360');
    await field(p,'Telefones / WhatsApp para o treinamento 1').fill('1100000000');
    await field(p,'E-mails para o treinamento 1').fill(t.fixture.email);
    await button(p,'Continuar').click();
    stage='insurer_policy';
    await heading(p,'Parcerias e Apólices').waitFor({state:'visible'});
    await policyFields(p,t.policy,'RCTR-C');
    stage='insurer_broker';
    await p.getByRole('button',{name:'Corretora Líder (obrigatória)',exact:true}).click();
    await p.getByPlaceholder('Buscar por nome ou CNPJ…').fill(t.brokerCnpj);
    const choice=p.getByRole('button').filter({has:p.getByText(t.brokerCnpj,{exact:true})});
    await choice.click();
    stage='insurer_confirm';
    await button(p,'Continuar').click();
    await button(p.getByRole('dialog',{name:'Salvar e continuar?'}),'Salvar').click();
    await heading(p,'Configurações da Apólice').waitFor({state:'visible'});
    await button(p,'Continuar').click();
    await heading(p,'Confirmação final').waitFor({state:'visible'});
    stage='insurer_create_result';
    await button(p,'Criar cadastro').click();
    await p.waitForURL(u=>u.origin===origin&&u.pathname.startsWith('/segurados/tenant_'+t.fixture.cnpj+'_'),{timeout:30000});
    const h=heading(p,t.fixture.name);await h.waitFor({state:'visible'});return h;
  }catch(e){throw e instanceof BrowserTaskError?e:error(stage);}
}
async function addPolicy(p,origin,t){
  await ficha(p,origin,t.anchor);
  await button(p,'Apólices e Parcerias').click();
  await button(p,'Nova Apólice').click();
  const modal=p.getByRole('dialog',{name:'Nova Apólice'});
  await policyFields(modal,t.policy,t.policy.branch);
  await field(modal,'Corretora Líder').selectOption(t.policy.brokerId);
  await button(modal,'Criar apólice').click();
  const card=p.locator('article').filter({has:p.getByText(t.policy.number,{exact:true})});
  await card.waitFor({state:'visible'});return card;
}
async function channel(p,origin,t){
  await ficha(p,origin,t.anchor);
  const row=await anchorRow(p,origin,t.anchor);
  await button(row,'Canais de envio').click();
  const current=t.blocked?'API · Permitido':'API · Bloqueado';
  const expected=t.blocked?'API · Bloqueado':'API · Permitido';
  const label=row.getByText(current,{exact:true});await label.waitFor({state:'visible'});
  const action=label.locator('..').getByRole('button',{name:t.blocked?'Bloquear':'Retirar bloqueio',exact:true});
  p.once('dialog',d=>{const message=(t.blocked?'Bloquear ':'Retirar seu bloqueio de ')+'API nesta empresa?';void (d.type()==='confirm'&&d.message()===message?d.accept():d.dismiss());});
  await action.click();await row.getByText(expected,{exact:true}).waitFor({state:'visible'});
  return row.getByText(expected,{exact:true}).locator('..');
}
async function suspension(p,origin,t){
  await ficha(p,origin,t.anchor);
  const row=await anchorRow(p,origin,t.anchor);
  await button(row,'Ações de '+t.anchor.name).click();
  await button(p.getByRole('menu'),'Suspender apólice(s)').click();
  const modal=p.getByRole('dialog',{name:'Suspender apólice(s) — '+t.anchor.name});
  const number=modal.getByText(t.policyNumber,{exact:true});
  await number.waitFor({state:'visible'});
  if(t.blocked){
    // Exact policy row; never select "Todas as apólices".
    await modal.getByRole('checkbox',{name:new RegExp(t.policyNumber.replace(/[.*+?^$${}()|[\]\\]/g,'\\$&'))}).check();
    await modal.getByRole('radio',{name:'Por tempo indeterminado'}).check();
    await button(modal,'Confirmar suspensão').click();
    await modal.waitFor({state:'hidden'});
    await button(row,'Ações de '+t.anchor.name).click();await button(p.getByRole('menu'),'Suspender apólice(s)').click();
    await number.locator('xpath=../../..').getByRole('button',{name:'Reativar',exact:true}).waitFor({state:'visible'});
  }else{
    await number.locator('xpath=../../..').getByRole('button',{name:'Reativar',exact:true}).click();
    await modal.getByText('1 apólice(s) reativada(s) no backend.',{exact:true}).waitFor({state:'visible'});
  }
  return modal;
}
async function report(p,origin,t){
  await ficha(p,origin,t.anchor);
  await go(p,origin,'/averbacoes');
  await p.locator('select').filter({has:p.locator('option[value="'+t.anchor.id+'"]')}).selectOption(t.anchor.id);
  await button(p,t.filter).click();
  const row=p.getByRole('row').filter({has:p.getByText(t.document,{exact:true})}).filter({has:p.getByText(t.anchor.name,{exact:true})});
  await row.waitFor({state:'visible'});
  await row.getByText(t.filter==='Averbada'?'Aprovada':'Recusada',{exact:true}).waitFor({state:'visible'});
  return row;
}
export async function insurerAction(p,c,t){
  validateInsurerTask(c,t);
  const origin=c.insurerPortal;
  await login(p,origin,t);
  switch(t.kind){
    case 'insurer-smoke':return p.locator('form');
    case 'insurer-login':return heading(p,'Consultar Segurados');
    case 'insurer-create':return wizard(p,origin,t);
    case 'insurer-policy':return addPolicy(p,origin,t);
    case 'insurer-channel':return channel(p,origin,t);
    case 'insurer-suspension':return suspension(p,origin,t);
    case 'insurer-report':return report(p,origin,t);
  }
}
