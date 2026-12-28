import {randomBytes} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {catalog,plan} from './catalog.mjs';
export async function controlBot(c,store,stop){
  if(!c.controlToken||!c.controlChats.length)return;
  const telegram=async(method,body={})=>{
    const r=await fetch('https://api.telegram.org/bot'+c.controlToken+'/'+method,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(35000),redirect:'error'});
    const d=await r.json();if(!r.ok||!d.ok)throw new Error('Telegram controle indisponível');return d.result;
  };
  let me;
  try{me=await telegram('getMe');}catch{return;}
  // Nunca disputar o polling com o bot de averbação.
  if(!c.tgBot||me.username.toLowerCase()===c.tgBot.replace(/^@/,'').toLowerCase())return;
  const drafts=new Map();
  const send=(id,text)=>telegram('sendMessage',{chat_id:id,text,protect_content:true});
  while(!stop()){
    try{
      const updates=await telegram('getUpdates',{offset:Number(store.meta('telegram_offset')||0),timeout:20,allowed_updates:['message']});
      for(const u of updates){
        store.meta('telegram_offset',u.update_id+1);
        const m=u.message,id=String(m?.chat?.id),t=m?.text?.trim();
        if(m?.chat?.type!=='private'||String(m.from?.id)!==id||!c.controlChats.includes(id)||!t)continue;
        if(t==='/start'||t==='/ajuda'){await send(id,'Quality 360 — somente homologação. Descreva o teste (ex.: testar Telegram, LMI e recusa de CNPJ). Vou propor casos; confirme antes de executar. /status consulta últimas rodadas.');continue;}
        if(t==='/status'){await send(id,store.list().slice(0,5).map(r=>r.id.slice(0,8)+' — '+r.status+' — '+r.results.length+' casos').join('\n')||'Nenhuma rodada.');continue;}
        if(t.startsWith('/confirmar ')){
          const d=drafts.get(id);
          if(!d||d.until<Date.now()||t.slice(11).trim()!==d.code){await send(id,'Confirmação inválida ou expirada. Envie novo pedido.');continue;}
          drafts.delete(id);
          try{const run=store.enqueue(d.ids,'telegram');await send(id,'Rodada enfileirada: '+run+'. Consulte /status ou o painel.');}catch{await send(id,'Fila indisponível. Tente novamente mais tarde.');}continue;
        }
        const ids=plan(t);
        if(!ids.length){await send(id,'Não reconheci um cenário disponível. Veja o catálogo no painel ou descreva ramo, canal ou regra.');continue;}
        const code=randomBytes(3).toString('hex');drafts.set(id,{ids,code,until:Date.now()+300000});
        await send(id,'Plano proposto (não executado):\n'+catalog.filter(x=>ids.includes(x.id)).map(x=>'• '+x.title+' — '+x.expected).join('\n')+'\n\nConfirme em até 5 minutos: /confirmar '+code);
      }
    }catch{await sleep(5000);}
  }
}
