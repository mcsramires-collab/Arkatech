// Static UI served from the API's HTTPS origin; no secrets or personal data in HTML.
export function miniAppPage(nonce:string){
return String.raw`<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Arckatech · Averbação</title>
<script nonce="${nonce}" src="https://telegram.org/js/telegram-web-app.js"></script>
<style nonce="${nonce}">[hidden]{display:none!important}
:root{color-scheme:light dark;--bg:var(--tg-theme-bg-color,#f1f5f4);--card:var(--tg-theme-secondary-bg-color,#fff);--text:var(--tg-theme-text-color,#142e35);--muted:var(--tg-theme-hint-color,#60747a);--accent:var(--tg-theme-button-color,#236d55);--buttonText:var(--tg-theme-button-text-color,#fff)}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:15px system-ui,sans-serif;line-height:1.45}main{max-width:560px;margin:0 auto;padding:24px 16px 40px}header{display:flex;gap:12px;align-items:center;margin-bottom:22px}.mark{background:#17634e;color:white;border-radius:12px;width:42px;height:42px;display:grid;place-items:center;font-size:24px;font-weight:700}h1{font-size:20px;margin:0}h2{font-size:18px;margin:0 0 12px}p{margin:8px 0;color:var(--muted)}.panel{background:var(--card);border:1px solid color-mix(in srgb,var(--muted) 20%,transparent);padding:16px;border-radius:16px;margin:12px 0}nav,.two{display:grid;grid-template-columns:1fr 1fr;gap:10px}button,input,select{font:inherit;border-radius:10px}button{border:0;background:var(--accent);color:var(--buttonText);padding:13px 10px;font-weight:650;cursor:pointer}button[disabled]{opacity:.55;cursor:default}button.secondary{background:transparent;color:var(--text);border:1px solid var(--muted)}nav button[aria-selected=false]{background:var(--card);color:var(--text);border:1px solid color-mix(in srgb,var(--muted) 30%,transparent)}label.field{display:block;font-size:13px;font-weight:600;margin:13px 0}input:not([type=checkbox]),select{width:100%;padding:12px;border:1px solid color-mix(in srgb,var(--muted) 45%,transparent);color:var(--text);background:var(--bg);margin-top:5px;min-height:44px}small{display:block;color:var(--muted);font-weight:400;margin-top:5px}.full{width:100%;margin-top:8px}.result{white-space:pre-wrap;overflow-wrap:anywhere}.message{padding:12px;border:1px solid var(--muted);border-radius:12px;white-space:pre-wrap}.danger{border-color:#dc705f}.choice{display:flex;align-items:center;gap:12px;padding:12px 0;border-bottom:1px solid color-mix(in srgb,var(--muted) 20%,transparent)}.choice input{width:20px;height:20px;accent-color:var(--accent)}.facts{display:grid;gap:6px;font-size:14px;white-space:pre-wrap;overflow-wrap:anywhere}.pill{font-size:12px;color:var(--muted)}[hidden]{display:none!important}
</style></head>
<body><main>
<header><div class="mark" aria-hidden="true">A</div><div><h1>Arckatech</h1><div class="pill" id="environment">Acesso pelo Telegram</div></div></header>
<div id="message" class="message" role="status">Validando seu acesso…</div>
<div id="app" hidden>
<nav id="tabs" aria-label="Operação"><button id="tabManual" aria-selected="true" type="button">Nova averbação</button><button id="tabQuery" aria-selected="false" type="button">Consultar</button></nav>
<section id="manual" class="panel"><h2>Ficha de averbação</h2><p>Preencha os dados do documento fiscal. Revise os destinos antes de enviar.</p>
<form id="manualForm">
<label class="field">Chave de acesso fiscal<input id="key" inputmode="text" required maxlength="65" placeholder="44 posições" autocomplete="off"><small id="keyHint">Tipo, emitente, série e número são extraídos da chave.</small></label>
<label class="field">Valor da carga (R$)<input id="amount" inputmode="decimal" required maxlength="15" placeholder="1500,00" autocomplete="off"></label>
<div class="two"><label class="field">Data de emissão<input id="date" type="date" required></label><label class="field">Hora de emissão<input id="time" type="time" required></label></div>
<small>Informe o horário real de São Paulo. A ficha não substitui o XML autorizado; as regras da apólice continuam valendo.</small>
<button class="full" id="previewButton" type="submit">Revisar averbação</button></form></section>
<section id="review" class="panel" hidden><h2>Revise antes de enviar</h2><div class="facts" id="facts"></div><p>Selecione as empresas que devem receber o documento.</p><div id="destinations"></div><button id="confirm" type="button" class="full">Confirmar envio</button><button id="edit" type="button" class="secondary full">Editar ficha</button></section>
<section id="query" class="panel" hidden><h2>Consultar averbações</h2><form id="queryForm">
<label class="field">Empresa<select id="company"><option value="">Todas autorizadas</option></select></label>
<label class="field">Pesquisar por<select id="kind"><option value="document">Número do documento</option><option value="protocol">Protocolo</option><option value="averbacao">Número da averbação</option><option value="date">Data e hora</option></select></label>
<label class="field" id="valueField">Identificador<input id="value" maxlength="100" autocomplete="off" required></label>
<div id="dateFilter" hidden><label class="field">Data<input id="queryDate" type="date"></label><label class="field">Hora (opcional)<input id="queryTime" type="time"></label></div>
<button class="full" type="submit">Consultar</button></form></section>
<section id="results" class="panel" hidden><h2 id="resultsTitle">Resultado</h2><div id="resultContent" class="result"></div><button id="newManual" type="button" class="full secondary" hidden>Nova averbação</button></section>
</div></main>
<script nonce="${nonce}">
'use strict';
const tg=window.Telegram?.WebApp,$=id=>document.getElementById(id);
let busy=false,ticket=null;const money=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
function message(text,error=false){$('message').hidden=!text;$('message').textContent=text;$('message').classList.toggle('danger',error)}
function setBusy(v){busy=v;document.querySelectorAll('button').forEach(b=>b.disabled=v)}
async function request(action,payload={}){
  const r=await fetch('/telegram/app/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({initData:tg.initData,...payload}),cache:'no-store'});
  const data=await r.json().catch(()=>({message:'Não foi possível concluir.'}));if(!r.ok)throw new Error(data.message||'Não foi possível concluir.');return data;
}
function displayResult(title,items,manual=false){$('newManual').hidden=!manual;$('resultsTitle').textContent=title;$('resultContent').replaceChildren();for(const text of items){const p=document.createElement('p');p.className='result';p.textContent=text;$('resultContent').append(p)}$('results').hidden=false}
function tab(manual){if(busy)return;$('manual').hidden=!manual;$('query').hidden=manual;$('review').hidden=true;$('results').hidden=true;ticket=null;$('tabManual').setAttribute('aria-selected',String(manual));$('tabQuery').setAttribute('aria-selected',String(!manual));message('')}
$('tabManual').onclick=()=>tab(true);$('tabQuery').onclick=()=>tab(false);
$('key').oninput=()=>{const key=$('key').value.replace(/[\s.-]/g,'').toUpperCase();if(key.length===44){const type={55:'NF-e',57:'CT-e',58:'MDF-e'}[key.slice(20,22)];$('keyHint').textContent=type?type+' • nº '+key.slice(25,34)+' • CNPJ '+key.slice(6,20):'Modelo fiscal não suportado.'}else $('keyHint').textContent='Tipo, emitente, série e número são extraídos da chave.';ticket=null}
$('manualForm').onsubmit=async e=>{e.preventDefault();if(busy)return;setBusy(true);message('');$('review').hidden=true;$('results').hidden=true;ticket=null;
 try{const p=await request('preview',{form:{key:$('key').value,amount:$('amount').value,date:$('date').value,time:$('time').value}});ticket=p.ticket;const d=p.document;$('facts').textContent=d.type+' • nº '+d.number+' / série '+d.series+'\nCNPJ emitente: '+d.issuer+'\nChave: '+d.key+'\nValor: '+money.format(d.amount)+'\nEmissão: '+d.emission.slice(0,16).replace('T',' ');
 $('destinations').replaceChildren();for(const company of p.destinations){const label=document.createElement('label');label.className='choice';const input=document.createElement('input');input.type='checkbox';input.value=company.id;input.checked=p.destinations.length===1;const span=document.createElement('span');span.textContent=company.name+' · '+company.cnpj+' · '+company.ramos.join(', ');label.append(input,span);$('destinations').append(label)}$('review').hidden=false;$('manual').hidden=true;tg.HapticFeedback?.impactOccurred('light');
 }catch(e){message(e.message,true)}finally{setBusy(false)}};
$('newManual').onclick=()=>{$('manualForm').reset();$('keyHint').textContent='Tipo, emitente, série e número são extraídos da chave.';tab(true)};
$('edit').onclick=()=>{ticket=null;$('review').hidden=true;$('manual').hidden=false;message('')};
$('confirm').onclick=async()=>{if(busy||!ticket)return;const selected=[...$('destinations').querySelectorAll('input:checked')].map(i=>i.value);if(!selected.length){message('Selecione ao menos uma empresa.',true);return}setBusy(true);message('');
 try{const r=await request('confirm',{ticket,selected});ticket=null;$('review').hidden=true;displayResult('Retorno da averbação',[r.receipt],true);tg.HapticFeedback?.notificationOccurred('success')}
 catch(e){ticket=null;$('review').hidden=true;$('manual').hidden=false;message(e.message+' Revise a consulta antes de tentar novamente.',true)}finally{setBusy(false)}};
$('kind').onchange=()=>{const byDate=$('kind').value==='date';$('dateFilter').hidden=!byDate;$('valueField').hidden=byDate;$('value').required=!byDate;$('queryDate').required=byDate};
$('queryForm').onsubmit=async e=>{e.preventDefault();if(busy)return;setBusy(true);message('');$('results').hidden=true;const kind=$('kind').value;const value=kind==='date'?$('queryDate').value+($('queryTime').value?'T'+$('queryTime').value:''):$('value').value;
 try{const r=await request('query',{filter:{company:$('company').value||undefined,kind,value}});displayResult(r.count+' resultado(s)',r.count>5?['Há muitos documentos. Refine por número, protocolo ou hora.']:r.records.length?r.records:['Nenhuma averbação localizada.'])}catch(e){message(e.message,true)}finally{setBusy(false)}};
(async()=>{if(!tg?.initData){message('Abra esta ficha pelo botão do bot no Telegram.',true);return}tg.ready();tg.expand();try{const r=await request('access');if(!r.companies.length){message('Nenhuma empresa autorizada. Solicite aprovação no bot.',true);return}for(const c of r.companies){const option=document.createElement('option');option.value=c.id;option.textContent=c.name+' · '+c.cnpj;$('company').append(option)}$('environment').textContent=r.companies[0].environment==='teste'?'Homologação · '+r.companies.length+' empresa(s)':'Produção · '+r.companies.length+' empresa(s)';const view=new URLSearchParams(location.search).get('view');if(view==='manual'||view==='query'){$('tabs').hidden=true;tab(view==='manual')}$('app').hidden=false;message('')}catch(e){message(e.message,true)}})();
</script></body></html>`;
}

