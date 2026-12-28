import { dbStore as db } from './dbStore';
import { handle, expireSessions, canReceive, menu } from './botFlow';
import { telegramEnvironment, telegramTenantEligible } from './channelAccess';

interface Message {
  chat:{id:number;type:string}; from?:{id:number;first_name:string;is_bot:boolean};
  contact?:{user_id?:number;phone_number:string}; document?:{file_id:string;file_name?:string;file_size?:number};
  text?:string; forward_origin?:unknown;
}
type Update={update_id:number;message?:Message};
const limit=5*1024*1024;
const token=()=>process.env.TELEGRAM_BOT_TOKEN?.trim();
class TelegramError extends Error {}
function reason(e:unknown){
  if(e instanceof TelegramError)return e.message;
  const code=(e as {cause?:{code?:string}})?.cause?.code;
  if(code && ['ENOTFOUND','EAI_AGAIN','ECONNRESET','ETIMEDOUT','ENETUNREACH','UND_ERR_CONNECT_TIMEOUT','ECONNREFUSED'].includes(code))return 'rede: '+code;
  return e instanceof Error && e.name==='TimeoutError'?'tempo esgotado':'falha interna ou de rede';
}
async function api<T>(method:string,params:object):Promise<T>{
  const response=await fetch('https://api.telegram.org/bot'+token()+'/'+method,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(params),
    signal:AbortSignal.timeout(20000),redirect:'error'});
  const body=await response.json() as {ok:boolean;result:T};
  if(!response.ok||!body.ok){
    const hints:Record<number,string>={
      401:'verifique o token',404:'verifique o formato do token',403:'acesso negado pelo Telegram',
      409:'verifique webhook ativo ou outra instância em polling',429:'limite de chamadas'
    };
    throw new TelegramError(method+' HTTP '+response.status+' '+(hints[response.status]||''));
  }
  return body.result;
}
async function send(chat_id:number,reply:string,notification=false){
  const ask=reply==='CONTACT';
  const text=ask?'Para começar, compartilhe seu próprio contato pelo botão abaixo.':reply;
  const chunks=text.match(/[\s\S]{1,1900}/gu)||[];
  for(const [i,chunk] of chunks.entries()){
    const reply_markup=notification||i!==chunks.length-1?undefined:ask?
      {keyboard:[[{text:'Compartilhar meu número',request_contact:true}]],resize_keyboard:true,one_time_keyboard:true}:
      reply.endsWith(menu)?{keyboard:[[{text:'Enviar XML'},{text:'Consultar averbação'}],[{text:'Meus CNPJs'},{text:'Vincular outro CNPJ'}],[{text:'Cancelar'}]],resize_keyboard:true}:
      {remove_keyboard:true};
    await api('sendMessage',{chat_id,text:chunk,protect_content:true,reply_markup});
  }
}
export function privateSender(m:Message){
  return m.chat.type==='private' && !!m.from && !m.from.is_bot && m.chat.id===m.from.id &&
    (!m.contact || (!m.forward_origin && m.contact.user_id===m.from.id));
}
async function download(d:NonNullable<Message['document']>){
  if(!d.file_name?.toLowerCase().endsWith('.xml') || !d.file_size || d.file_size>limit)throw Error('XML');
  const f=await api<{file_path:string}>('getFile',{file_id:d.file_id});
  if(!/^[\w/-]+\.xml$/i.test(f.file_path))throw Error('XML');
  const r=await fetch('https://api.telegram.org/file/bot'+token()+'/'+f.file_path,
    {signal:AbortSignal.timeout(15000),redirect:'error'});
  if(!r.ok || !r.body)throw Error('XML');
  const reader=r.body.getReader();
  const chunks:Uint8Array[]=[];
  let bytes=0;
  while(true){
    const {value,done}=await reader.read();
    if(done)break;
    bytes+=value.byteLength;
    if(bytes>limit){await reader.cancel();throw Error('XML')}
    chunks.push(value);
  }
  const xml=Buffer.concat(chunks).toString('utf8');
  if(!xml.trimStart().startsWith('<')||/<!DOCTYPE|<!ENTITY/i.test(xml))throw Error('XML');
  return xml;
}
async function receive(u:Update){
  const m=u.message;
  if(!m || m.chat.type!=='private')return;
  if(!privateSender(m))return send(m.chat.id,'CONTACT');
  let reply:string;
  try{
    const chat=m.chat.id;
    if(m.document && !canReceive(chat))return send(chat,'Compartilhe seu contato com /start e aguarde a aprovação do ADM.');
    reply=handle({chat,name:m.from!.first_name,ref:String(u.update_id),text:m.text,
      phone:m.contact?.phone_number,xml:m.document?await download(m.document):undefined});
  }catch{reply='Não foi possível concluir. Confira o XML (até 5 MB) e consulte antes de reenviar.'}
  await send(m.chat.id,reply);
}

export async function checkBot(){
  try{
    const me=await api<{username:string}>('getMe',{});
    if(/^[a-zA-Z0-9_]{1,32}$/.test(me.username))console.info('[Telegram] Autenticado como @'+me.username);
    const info=await api<{url:string}>('getWebhookInfo',{});
    if(info.url)console.warn('[Telegram] Webhook ativo impede getUpdates. Verifique a configuração do bot.');
  }catch(e){console.warn('[Telegram] Diagnóstico: '+reason(e))}
}

export async function pollTelegram(){
  if(!token()){
    console.warn('[Telegram] Desativado. TELEGRAM_BOT_TOKEN ausente na API.');
    return;
  }
  console.info('[Telegram] Iniciando polling. Ambiente: '+(process.env.TELEGRAM_ENV==='producao'?'producao':'teste'));
  void checkBot();
  for(;;){
    try{
      await pollOnce();
    }catch(e){
      console.warn('[Telegram] Ciclo interrompido: '+reason(e)+'. Nova tentativa em 5 segundos.');
      await new Promise(resolve=>setTimeout(resolve,5000));
    }
  }
}

export async function pollOnce(){
  expireSessions();
  const env=telegramEnvironment();
  const ready=(r:{notify?:boolean;notifyAttemptAt?:number})=>r.notify && Date.now()-(r.notifyAttemptAt||0)>=60000;
  for(const c of db.botContacts.filter(c=>ready(c) && c.chat && db.tenants.some(t=>t.id===c.tenant && t.ambiente===env)).slice(0,10)){
    const t=db.tenants.find(x=>x.id===c.tenant);
    if(!t || t.ambiente!==env)continue;
    const updated=c.updated;
    try{
      const status=c.status==='ATIVO' && !telegramTenantEligible(t)?'ATIVO, mas canal ou cadastro indisponível':c.status;
      await send(c.chat!,t.razao_social+' • '+t.cnpj+' • '+status+
        (c.status==='ATIVO' && telegramTenantEligible(t)?' • Já pode enviar XML. /start':'')+'\nConsulte /empresas.',true);
      if(updated===c.updated){c.notify=false;delete c.notifyAttemptAt;db.persist()}
    }catch{
      if(updated===c.updated){c.notifyAttemptAt=Date.now();db.persist()}
      console.warn('Aviso Telegram pendente')
    }
  }
  for(const r of db.telegramCompanyRequests.filter(r=>ready(r)&&r.ambiente===env).slice(0,10)){
    const updated=r.updated;
    try{
      const t=db.tenants.find(t=>t.id===r.resolvedTenant);
      const active=r.status==='ATIVO' && t && telegramTenantEligible(t) &&
        db.botContacts.some(c=>c.tenant===t.id&&c.chat===r.chat&&c.phone===r.phone&&c.status==='ATIVO');
      const text=r.status==='RECUSADO'?'RECUSADO. Consulte o ADM para mais informações.':
        active?'APROVADO. Vínculo ATIVO. Já pode enviar XML.':'Análise aprovada, mas o vínculo está indisponível.';
      await send(r.chat,'Análise de CNPJ '+r.cnpj+' • '+text+'\nConsulte /empresas.',true);
      if(updated===r.updated){r.notify=false;delete r.notifyAttemptAt;db.persist()}
    }catch{
      if(updated===r.updated){r.notifyAttemptAt=Date.now();db.persist()}
      console.warn('Aviso de análise Telegram pendente')
    }
  }
  const updates=await api<Update[]>('getUpdates',{offset:db.telegramOffset,limit:10,timeout:10,allowed_updates:['message']});
  for(const u of updates){
    if(u.update_id<db.telegramOffset)continue;
    const start=u.message?.chat.type==='private' && u.message.text==='/start';
    if(start)console.info('[Telegram] /start recebido em conversa privada');
    try{
      await receive(u);
      if(start)console.info('[Telegram] Resposta ao /start aceita pelo Telegram');
    }catch(e){console.warn('[Telegram] Resposta não entregue: '+reason(e)+'. Consultar histórico antes de reenviar.')}
    db.telegramOffset=u.update_id+1;
    db.persist();
  }
}
