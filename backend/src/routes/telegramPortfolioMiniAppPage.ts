// Static page: all data and permissions come from signed requests to the API.
export function portfolioMiniAppPage(nonce:string){
return String.raw`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>Arckatech · Gestão</title>
<script nonce="${nonce}" src="https://telegram.org/js/telegram-web-app.js"></script>
<style nonce="${nonce}">
:root{color-scheme:light dark;--bg:var(--tg-theme-bg-color,#eff5f2);--card:var(--tg-theme-secondary-bg-color,#fff);--text:var(--tg-theme-text-color,#18332b);--hint:var(--tg-theme-hint-color,#64756e);--accent:var(--tg-theme-button-color,#17634e);--white:var(--tg-theme-button-text-color,#fff)}*{box-sizing:border-box}[hidden]{display:none!important}body{margin:0;background:var(--bg);color:var(--text);font:15px system-ui,sans-serif;line-height:1.45}main{max-width:620px;margin:auto;padding:20px 16px 40px}header{display:flex;align-items:center;gap:12px;margin-bottom:18px}.mark{background:#17634e;color:white;border-radius:12px;width:44px;height:44px;display:grid;place-items:center;font-size:24px;font-weight:800}h1{font-size:20px;margin:0}h2{font-size:20px;margin:0 0 8px}p{margin:8px 0}small,.muted{color:var(--hint);font-size:13px}section,fieldset{border:1px solid color-mix(in srgb,var(--hint) 24%,transparent);border-radius:14px;background:var(--card);padding:16px;margin:12px 0;min-width:0}legend{font-weight:750;padding:0 6px}label.field{display:block;margin:13px 0;font-weight:600;font-size:14px}input:not([type=checkbox]),select{display:block;width:100%;min-height:44px;border-radius:10px;font:inherit;background:var(--bg);color:var(--text);border:1px solid var(--hint);margin:5px 0;padding:10px}.pending input,.pending select{border:2px solid #c28b36}.suggested input{border:2px solid #c28b36}.tag{font-size:12px;font-weight:500;color:var(--hint);display:block}.attention{color:#b77b24}.notice{border:1px solid #c28b36;border-radius:10px;padding:12px;margin:12px 0}.error{border-color:#d15b50}.check{display:flex;align-items:flex-start;gap:10px;padding:10px 0}.check input{accent-color:var(--accent);width:20px;height:20px;flex:none}button{font:inherit;border:0;border-radius:10px;color:var(--white);background:var(--accent);font-weight:700;min-height:44px;width:100%;margin:6px 0;padding:10px;cursor:pointer}button.secondary{border:1px solid var(--hint);background:transparent;color:var(--text)}button.danger{background:#b34949;color:#fff}button:disabled{opacity:.55}ul{padding-left:20px;margin-bottom:0}li{margin:5px 0}#summary{white-space:pre-wrap}.row{display:grid;grid-template-columns:1fr 1fr;gap:8px}
</style></head><body><main>
<header><div class="mark" aria-hidden="true">A</div><div><h1>Arckatech</h1><small id="env">Gestão de carteira</small></div></header>
<div id="message" class="notice" role="status">Validando seu acesso…</div>
<div id="app" hidden>
<section><h2 id="title"></h2><p id="summary"></p><p class="muted" id="help"></p></section>
<section id="pdf" hidden><strong>Documento recebido</strong><p id="filename"></p><button id="original" type="button" class="secondary">Baixar PDF original</button><p class="muted">Confira os dados extraídos antes de confirmar.</p><ul id="warnings"></ul></section>
<form id="form"><div id="leaders"></div><div id="fields"></div>
<label id="limitCheck" class="check" hidden><input type="checkbox" id="limitReviewed">Conferi o valor do LMI e suas casas decimais.</label>
<label id="reviewCheck" class="check" hidden><input type="checkbox" id="reviewed">Conferi o PDF e os dados da ficha.</label>
<div id="actions" hidden><button id="submit" type="submit"></button><button id="save" type="button" class="secondary">Salvar rascunho</button><button id="reject" type="button" class="danger" hidden>Recusar solicitação</button></div>
</form><button id="reload" type="button" class="secondary">Atualizar ficha</button><button id="close" type="button" class="secondary">Voltar ao Telegram</button>
</div></main>
<script nonce="${nonce}">
'use strict';
const tg=window.Telegram?.WebApp,$=id=>document.getElementById(id),params=new URLSearchParams(location.search);
let model=null,busy=false;const inputs=new Map();
function message(t,error=false){$('message').hidden=!t;$('message').textContent=t;$('message').classList.toggle('error',error)}
function element(tag,text,cls){const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(cls)el.className=cls;return el}
function busyState(v){busy=v;document.querySelectorAll('button').forEach(b=>b.disabled=v)}
async function request(action,body={}){const r=await fetch('/telegram/app/'+action,{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify({initData:tg.initData,link:params.get('link'),draft:params.get('draft'),...body})});const data=await r.json().catch(()=>({}));if(!r.ok)throw Error(data.message||'Não foi possível concluir. Atualize a ficha antes de repetir.');return data}
function render(m){
 model=m;inputs.clear();$('title').textContent=m.title;$('env').textContent=m.environment==='teste'?'Homologação · '+m.role:'Produção · '+m.role;
 const labels={RASCUNHO:'Em preenchimento',PENDENTE:'Aguardando seguradora',APROVADO:'Efetivado',REJEITADO:'Recusado',CANCELADO:'Cancelado'};
 $('summary').textContent=labels[m.status]+'\nSeguradora: '+(m.insurerName||'—')+(m.leaderRequired?'\nCorretora líder: '+(m.leaderName||'Pendente'):'')+(m.invite?'\nConvite: '+m.invite:'');
 $('help').textContent=!m.writable?'Ficha somente para leitura.':m.partial?'Complete o que souber. CNPJ e razão social são essenciais; a seguradora finaliza os campos restantes.':'Revise os campos destacados. O sistema valida as permissões e os dados antes de efetivar.';
 $('pdf').hidden=!m.document;$('filename').textContent=m.document?.filename||'';$('warnings').replaceChildren(...m.warnings.map(w=>element('li',w)));
 $('leaders').replaceChildren();if(m.leaderRequired&&m.selectLeader){const box=element('fieldset');box.append(element('legend','Corretora líder'));const label=element('label','Selecione a corretora','field');const select=element('select');select.id='leader';select.append(new Option('Selecione uma corretora',''));for(const b of m.leaders)select.append(new Option(b.name,b.id));select.value=m.leaderId;label.append(select);if(!m.leaderId)label.classList.add('pending');box.append(label);$('leaders').append(box)}
 $('fields').replaceChildren();const groups=new Map();for(const f of m.fields){if(!groups.has(f.group)){const fieldset=element('fieldset');fieldset.append(element('legend',f.group));groups.set(f.group,fieldset);$('fields').append(fieldset)}const label=element('label',f.label,'field');const input=element(f.options?'select':'input');if(f.options){input.append(new Option('Selecione',''));for(const [name,value] of f.options)input.append(new Option(name,value))}else{input.type=f.type==='money'?'text':f.type;input.maxLength=180;if(f.type==='money')input.inputMode='decimal'}input.value=f.value||f.suggested||'';input.disabled=!m.writable;label.append(input);let hint=f.suggested!==undefined?'Valor identificado · confira e confirme':f.missing?'Pendente':f.extracted?'Extraído do PDF · confira':f.value?'Preenchido':m.writable?'Informe somente se necessário':'';if(hint)label.append(element('span',hint,'tag'+(f.missing||f.suggested!==undefined?' attention':'')));if(f.missing||f.suggested!==undefined)label.classList.add('pending');input.addEventListener('input',()=>{if(f.key==='lmi')$('limitReviewed').checked=false});inputs.set(f.key,input);groups.get(f.group).append(label)}
 $('limitCheck').hidden=!m.writable||!m.fields.some(f=>f.key==='lmi'&&f.suggested!==undefined);$('limitReviewed').checked=false;$('reviewCheck').hidden=!m.writable||!m.document;$('reviewed').checked=false;
 $('actions').hidden=!m.writable;$('submit').textContent=m.status==='PENDENTE'?'Efetivar aprovação':m.role==='CORRETORA'?'Confirmar solicitação':'Confirmar e efetivar';$('save').textContent=m.status==='PENDENTE'?'Salvar revisão':'Salvar rascunho';$('reject').hidden=m.status!=='PENDENTE';$('app').hidden=false;
}
async function load(){if(busy)return;busyState(true);try{render(await request('portfolio-open'));message('')}catch(e){message(e.message,true)}finally{busyState(false)}}
async function act(action){
 if(busy||!model?.writable)return;
 if(action==='reject'&&!window.confirm('Recusar esta solicitação?'))return;
 if(action==='submit'||action==='approve'){if(!window.confirm('Confirma o envio dos dados revisados?'))return}
 const values={};for(const f of model.fields){const v=inputs.get(f.key).value;if(v!==(f.value||''))values[f.key]=v}
 const leaderId=$('leader')?.value||undefined;busyState(true);message('');
 try{const result=await request('portfolio-action',{action,revision:model.revision,values,leaderId,reviewed:$('reviewed').checked,limitReviewed:$('limitReviewed').checked});render(result);message(action==='save'?'Ficha salva.':result.status==='PENDENTE'?'Solicitação enviada para avaliação da seguradora.':result.status==='APROVADO'?'Solicitação efetivada.':result.status==='REJEITADO'?'Solicitação recusada.':'Ficha atualizada.')}
 catch(e){message(e.message+' Se necessário, atualize a ficha antes de reenviar.',true)}finally{busyState(false)}
}
$('form').onsubmit=e=>{e.preventDefault();act(model?.status==='PENDENTE'?'approve':'submit')};$('save').onclick=()=>act('save');$('reject').onclick=()=>act('reject');$('reload').onclick=load;$('close').onclick=()=>tg?.close();
$('original').onclick=async()=>{if(busy)return;busyState(true);try{const d=await request('portfolio-document');const bytes=Uint8Array.from(atob(d.base64),c=>c.charCodeAt(0));const url=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));const a=element('a');a.href=url;a.download=d.filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000)}catch(e){message(e.message,true)}finally{busyState(false)}};
if(!tg?.initData)message('Abra a ficha pelo botão do bot no Telegram.',true);else{tg.ready();tg.expand();load()}
</script></body></html>`;
}
