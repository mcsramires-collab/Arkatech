// No fiscal records in static HTML: only signed live Telegram requests can retrieve them.
export function batchMiniAppPage(nonce:string){
return String.raw`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Arckatech · Enviar documentos</title>
<script nonce="${nonce}" src="https://telegram.org/js/telegram-web-app.js"></script>
<style nonce="${nonce}">
:root{color-scheme:light dark;--bg:var(--tg-theme-bg-color,#f1f5f4);--card:var(--tg-theme-secondary-bg-color,#fff);--text:var(--tg-theme-text-color,#142e35);--muted:var(--tg-theme-hint-color,#627371);--accent:var(--tg-theme-button-color,#21654e);--buttonText:var(--tg-theme-button-text-color,#fff)}*{box-sizing:border-box}[hidden]{display:none!important}body{margin:0;background:var(--bg);color:var(--text);font:15px system-ui,sans-serif;line-height:1.45}main{max-width:640px;margin:auto;padding:20px 16px 48px}header{display:flex;gap:12px;align-items:center;margin-bottom:18px}.mark{background:#17634e;color:#fff;border-radius:12px;width:44px;height:44px;display:grid;place-items:center;font-size:24px;font-weight:800}h1{font-size:20px;margin:0}h2{font-size:18px;margin:0 0 8px}h3{font-size:15px;margin:12px 0 4px}p{margin:7px 0}small,.sub{color:var(--muted);font-size:13px}section{background:var(--card);padding:16px;border-radius:16px;margin:12px 0;border:1px solid color-mix(in srgb,var(--muted) 20%,transparent)}.stats{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin:12px 0}.stat{border:1px solid color-mix(in srgb,var(--muted) 35%,transparent);padding:11px;border-radius:12px;min-width:0}.stat strong{font-size:23px;display:block;letter-spacing:-.04em}.stat small{display:block;overflow-wrap:anywhere}.doc{border-top:1px solid color-mix(in srgb,var(--muted) 25%,transparent);padding:12px 0;overflow-wrap:anywhere}.doc:first-child{border-top:none}.row{display:flex;justify-content:space-between;gap:8px;align-items:flex-start}.tag{font-size:12px;font-weight:700;padding:4px 8px;border-radius:8px;display:inline-block;white-space:normal}.ok{background:#e1f3e7;color:#12603c}.warn{background:#fff1cd;color:#8a5b04}.bad{background:#fbe5e5;color:#a52323}.neutral{background:#e7eced;color:#3c5356}.info{background:#e6effc;color:#23538e}.pill{font-size:12px;color:var(--muted)}button,input,select{font:inherit}button{border:none;background:var(--accent);color:var(--buttonText);padding:12px;border-radius:10px;font-weight:650;min-height:44px;width:100%;margin:5px 0;cursor:pointer}button.secondary{background:transparent;color:var(--text);border:1px solid var(--muted)}button:disabled{opacity:.5;cursor:default}input[type=file]{width:100%;font-size:13px;min-height:44px;padding:8px;border:1px dashed var(--muted);border-radius:10px;margin:10px 0;color:var(--text)}.check{display:flex;gap:9px;align-items:flex-start;font-size:14px;margin:9px 0}.check input{width:19px;height:19px;flex:none;accent-color:var(--accent);margin:2px 0}.notice{border:1px solid var(--muted);padding:12px;border-radius:12px;white-space:pre-wrap;overflow-wrap:anywhere}.error{border-color:#d35e55}details{margin:8px 0}summary{cursor:pointer;font-weight:650}ul{padding-left:20px;overflow-wrap:anywhere}.toolbar{display:grid;grid-template-columns:1fr 1fr;gap:8px}.amount{white-space:nowrap;font-weight:700}.resultdetails{font-size:13px;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--muted)}.sticky{position:sticky;bottom:0;background:var(--bg);padding:8px 0 15px}
</style></head><body><main>
<header><div class="mark">A</div><div><h1>Enviar documentos</h1><div id="env" class="pill">Arckatech · Telegram</div></div></header>
<div id="message" class="notice" role="status">Validando seu acesso…</div>
<div id="app" hidden>
<section id="upload"><h2>1. Adicionar arquivos</h2><p class="sub">Selecione um ou vários XML, PDF, TXT, CSV ou ZIP. Máximo de 5 MiB por arquivo e 25 documentos no lote.</p>
<input type="file" id="files" multiple accept=".xml,.pdf,.txt,.csv,.zip" aria-label="Selecionar arquivos fiscais"><button id="add" type="button">Analisar arquivos</button><small id="progress"></small><p class="sub">Também pode anexar pelo chat e abrir a mesma conferência aqui.</p></section>
<div id="preview" hidden><section><h2>2. Conferir lote</h2><p class="sub">A análise não efetiva averbações.</p><div id="counts" class="stats"></div><div class="toolbar"><button id="selectReady" class="secondary" type="button">Selecionar prontos</button><button id="clear" class="secondary" type="button">Limpar seleção</button></div><button id="selectAll" class="secondary" type="button">Todos os destinos, exceto OCR</button></section><div id="groups"></div><section id="issues" hidden><h3>Arquivos ou linhas não interpretados</h3><ul id="issueList"></ul></section><div class="sticky"><p id="selection" class="sub"></p><button id="confirm" type="button" disabled>Confirmar envio</button><button id="cancel" class="secondary" type="button">Descartar lote</button></div></div>
<div id="result" hidden><section><h2>Resultado do lote</h2><p id="resultDate" class="sub"></p><div id="resultCounts" class="stats"></div><p class="sub">Toque em cada grupo para ver os documentos. A situação é a registrada no momento do envio. Pendências podem mudar; consulte a averbação para ver o estado atual.</p></section><div id="resultGroups"></div><section id="resultIssues" hidden><h3>Arquivos ou linhas não interpretados</h3><ul id="resultIssueList"></ul></section><button id="new" type="button">Novo lote</button><button id="close" class="secondary" type="button">Voltar ao Telegram</button></div>
<button id="refresh" class="secondary" type="button">Atualizar ficha</button>
</div></main>
<script nonce="${nonce}">
'use strict';
const tg=window.Telegram?.WebApp,$=id=>document.getElementById(id),money=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
let busy=false,state=null;const rows=new Map();
function node(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e}
function msg(text,error=false){$('message').hidden=!text;$('message').textContent=text;$('message').classList.toggle('error',error)}
function lock(v){busy=v;document.querySelectorAll('button,input').forEach(e=>e.disabled=v);if(!v)selection()}
async function json(action,payload={}){const r=await fetch('/telegram/app/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({initData:tg.initData,...payload}),cache:'no-store'});const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.message||'Não foi possível concluir. Atualize a ficha.');return d}
async function upload(f){const r=await fetch('/telegram/app/batch-upload',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Telegram-Init-Data':tg.initData,'X-Batch-Revision':state.revision,'X-Filename':encodeURIComponent(f.name)},body:f,cache:'no-store'});const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.message||'Não foi possível analisar '+f.name);return d}
function stat(parent,label,n,cls){const b=node('div',undefined,'stat');b.append(node('strong',String(n)),node('span',label,'tag '+cls));parent.append(b)}
function docHead(d){const a=node('div',undefined,'row');const l=node('div');l.append(node('strong',d.type+' '+d.number),node('div',d.filename,'sub'));a.append(l,node('span',money.format(d.amount),'amount'));return a}
function check(label,value,disabled=false){const l=node('label',undefined,'check'),i=node('input');i.type='checkbox';i.value=value;i.disabled=disabled;l.append(i,node('span',label));i.onchange=selection;return {l,i}}
function issue(id,listId,items){$(id).hidden=!items.length;$(listId).replaceChildren(...items.map(t=>node('li',t)))}
function previewGroup(title,cls,docs){if(!docs.length)return;const s=node('section'),fold=node('details'),h=node('summary',title+' · '+docs.length,'tag '+cls);fold.open=cls!=='neutral';fold.append(h);s.append(fold);
 for(const d of docs){const item=node('div',undefined,'doc');item.append(docHead(d));
  const targets=[];let reviewed=null;
  if(d.destinations.length===0)item.append(node('p','Sem empresa ou apólice compatível. Não será enviado.','sub'));
  else{
   for(const t of d.destinations){const a=check(t.name+' · '+t.cnpj+' · '+t.policies.map(p=>p.ramo).join(', '),t.id);a.i.checked=d.destinations.length===1&&!d.reviewRequired;targets.push(a.i);item.append(a.l)}
   if(d.reviewRequired){const detail=node('p','Chave: '+d.key+' · CNPJ: '+d.issuer+' · Emissão: '+(d.emission||'—'),'resultdetails');item.append(detail);const a=check('Conferi chave, CNPJ, valor e emissão do OCR.','ocr');reviewed=a.i;item.append(a.l)}
   if(d.destinations.length>1)item.append(node('p','Escolha uma ou mais empresas para este documento.','sub'));
  }
  rows.set(d.index,{targets,reviewed,d});fold.append(item)
 }
 $('groups').append(s)
}
function selected(){return [...rows.entries()].flatMap(([index,{targets,reviewed}])=>{const destinations=targets.filter(x=>x.checked).map(x=>x.value);return destinations.length?[{index,destinations,reviewed:reviewed?.checked===true}]:[]})}
function selection(){if(!state||state.phase!=='preview')return;const s=selected(),need=s.some(x=>rows.get(x.index).d.reviewRequired&&!x.reviewed);$('selection').textContent=s.length+' de '+state.items.length+' documentos selecionados'+(need?' · confira os dados OCR':'');$('confirm').disabled=busy||!s.length||need;$('confirm').textContent='Confirmar envio ('+s.length+')'}
const resultLabels={AVERBADO:['Averbados','ok'],PARCIAL:['Parciais','warn'],PENDENTE:['Pendentes','info'],RECUSADO:['Recusados','bad'],DUPLICADO:['Duplicados','neutral'],INCONCLUSIVO:['Inconclusivos','warn'],NAO_ENVIADO:['Não enviados','neutral']};
const destLabels={duplicate:'Duplicado — consulte o registro original',unavailable:'Destino indisponível',unknown:'Processamento inconclusivo — consulte antes de reenviar'};
function render(s){state=s;$('app').hidden=false;$('upload').hidden=s.phase!=='preview';$('preview').hidden=s.phase!=='preview';$('result').hidden=s.phase!=='result';rows.clear();
 const env=s.phase==='result'?s.result.environment:s.environment;$('env').textContent=env==='teste'?'Homologação · sem cobertura real':'Produção';
 if(s.phase==='preview'){
  $('counts').replaceChildren();$('groups').replaceChildren();const ready=s.items.filter(i=>i.destinations.length===1&&!i.reviewRequired),review=s.items.filter(i=>i.destinations.length>0&&(i.destinations.length>1||i.reviewRequired)),skip=s.items.filter(i=>!i.destinations.length);
  stat($('counts'),'Identificados',s.items.length,'info');stat($('counts'),'Prontos',ready.length,'ok');stat($('counts'),'Revisar',review.length,'warn');stat($('counts'),'Sem destino',skip.length,'neutral');
  previewGroup('Prontos para envio','ok',ready);previewGroup('Revisar ou escolher empresas','warn',review);previewGroup('Sem destino compatível','neutral',skip);issue('issues','issueList',s.issues);selection();return
 }
 const r=s.result;$('resultDate').textContent=new Date(r.at).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})+' · '+r.items.length+' documentos';$('resultCounts').replaceChildren();$('resultGroups').replaceChildren();
 for(const [k,[label,cls]] of Object.entries(resultLabels)){
  const docs=r.items.filter(i=>i.status===k);stat($('resultCounts'),label,docs.length,cls);if(!docs.length)continue;
  const group=node('section'),fold=node('details');fold.append(node('summary',label+' · '+docs.length,'tag '+cls));group.append(fold);
  for(const i of docs){const d=node('div',undefined,'doc');d.append(docHead(i.document));if(i.reason)d.append(node('p',i.reason,'sub'));if(i.notSelected?.length)d.append(node('p','Destinos não selecionados: '+i.notSelected.map(t=>t.name+' · '+t.cnpj).join('; '),'sub'));
   const detail=node('details');detail.append(node('summary','Detalhar empresas e apólices'));
   for(const dest of i.destinations){const box=node('div',undefined,'resultdetails');box.append(node('strong',dest.company),node('p',dest.person?'Enviado por: '+dest.person:''));
    if(dest.kind!=='attempted')box.append(node('p',destLabels[dest.kind]||'Consulte o resultado'));
    for(const a of dest.attempts){box.append(node('p',[a.ramo+' · '+a.status,a.is===undefined?'':'IS: '+money.format(a.is),a.protocol?'Protocolo: '+a.protocol:'',a.averbacao?'Averbação: '+a.averbacao:'',a.when?'Data/hora: '+a.when:'',a.code?'Código: '+a.code:'',a.reason?'Motivo: '+a.reason:''].filter(Boolean).join('\n')))}detail.append(box)
   }
   if(i.destinations.length)d.append(detail);fold.append(d)
  }
  $('resultGroups').append(group)
 }
 issue('resultIssues','resultIssueList',r.issues);
}
async function load(){if(busy)return;lock(true);try{render(await json('batch-open'));msg('')}catch(e){msg(e.message,true)}finally{lock(false)}}
$('add').onclick=async()=>{if(busy||!state||state.phase!=='preview')return;const fs=[...$('files').files];if(!fs.length){msg('Selecione ao menos um arquivo.',true);return}if(fs.length>25||fs.some(f=>f.size>5*1024*1024)){msg('Selecione até 25 arquivos de no máximo 5 MiB cada.',true);return}lock(true);msg('');let processed=0;try{for(const f of fs){$('progress').textContent='Analisando '+(processed+1)+' de '+fs.length+' · '+f.name;render(await upload(f));processed++}$('files').value='';msg(processed+' arquivo(s) analisado(s). Confira a ficha.')}catch(e){msg(e.message+' · '+processed+' arquivo(s) já analisado(s). Atualize antes de tentar novamente.',true);$('files').value=''}finally{$('progress').textContent='';lock(false)}};
$('selectReady').onclick=()=>{for(const {targets,d} of rows.values())targets.forEach(t=>t.checked=d.destinations.length===1&&!d.reviewRequired);selection()};
$('selectAll').onclick=()=>{for(const {targets,d} of rows.values())targets.forEach(t=>t.checked=!d.reviewRequired);selection()};
$('clear').onclick=()=>{for(const {targets,reviewed} of rows.values()){targets.forEach(t=>t.checked=false);if(reviewed)reviewed.checked=false}selection()};
$('confirm').onclick=async()=>{if(busy||state?.phase!=='preview')return;const list=selected();if(!list.length)return;lock(true);msg('Processando o lote…');try{render(await json('batch-confirm',{revision:state.revision,selected:list}));msg('Lote concluído.')}catch(e){msg(e.message+' Atualize para verificar o resultado antes de reenviar.',true)}finally{lock(false)}};
async function reset(){if(busy||!state)return;lock(true);try{render(await json('batch-reset',{revision:state.phase==='preview'?state.revision:state.result.id}));$('files').value='';msg('')}catch(e){msg(e.message,true)}finally{lock(false)}}
$('cancel').onclick=()=>{if(window.confirm('Descartar os arquivos ainda não enviados?'))reset()};$('new').onclick=reset;$('refresh').onclick=load;$('close').onclick=()=>tg?.close();
if(!tg?.initData)msg('Abra esta ficha pelo botão do bot no Telegram.',true);else{tg.ready();tg.expand();load()}
</script></body></html>`;
}
