import { dbStore as db } from './dbStore';
import { handle, expireSessions, canReceive } from './botFlow';
import { allowed } from './channelAccess';

interface Message {
  chat:{id:number;type:string}; from?:{id:number;first_name:string;is_bot:boolean};
  contact?:{user_id?:number;phone_number:string}; document?:{file_id:string;file_name?:string;file_size?:number};
  text?:string; forward_origin?:unknown;
}
type Update={update_id:number;message?:Message};
const limit=5*1024*1024;
async function api<T>(method:string,params:object):Promise<T>{
  const response=await fetch('https://api.telegram.org/bot'+process.env.TELEGRAM_BOT_TOKEN+'/'+method,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(params),
    signal:AbortSignal.timeout(20000),redirect:'error'});
  const body=await response.json() as {ok:boolean;result:T};
  if(!response.ok||!body.ok)throw Error('Telegram indisponível');
  return body.result;
}
async function send(chat_id:number,reply:string){
  const ask=reply==='CONTACT';
  const text=ask?'Para começar, compartilhe seu próprio contato pelo botão abaixo.':reply;
  for(const chunk of text.match(/[\s\S]{1,1900}/gu)||[]){
    await api('sendMessage',{chat_id,text:chunk,protect_content:true,reply_markup:ask?
      {keyboard:[[{text:'Compartilhar meu número',request_contact:true}]],resize_keyboard:true,one_time_keyboard:true}:
      {remove_keyboard:true}});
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
  const r=await fetch('https://api.telegram.org/file/bot'+process.env.TELEGRAM_BOT_TOKEN+'/'+f.file_path,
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

export async function pollTelegram(){
  if(!process.env.TELEGRAM_BOT_TOKEN)return;
  for(;;){
    try{
      await pollOnce();
    }catch{
      console.warn('Falha no ciclo Telegram. Nova tentativa em 5 segundos.');
      await new Promise(resolve=>setTimeout(resolve,5000));
    }
  }
}

export async function pollOnce(){
  expireSessions();
  for(const c of db.botContacts.filter(c=>c.notify && c.chat && db.tenants.some(t=>t.id===c.tenant && t.ambiente===(process.env.TELEGRAM_ENV==='producao'?'producao':'teste'))).slice(0,10)){
    const t=db.tenants.find(x=>x.id===c.tenant);
    if(!t || t.ambiente!==(process.env.TELEGRAM_ENV==='producao'?'producao':'teste'))continue;
    const updated=c.updated;
    try{
      await send(c.chat!,t.razao_social+' • '+c.status+(c.status==='ATIVO' && allowed(t.id,'TELEGRAM')?' • Já pode enviar XML. /start':''));
      if(updated===c.updated){c.notify=false;db.persist()}
    }catch{console.warn('Aviso Telegram pendente')}
  }
  const updates=await api<Update[]>('getUpdates',{offset:db.telegramOffset,limit:10,timeout:10,allowed_updates:['message']});
  for(const u of updates){
    if(u.update_id<db.telegramOffset)continue;
    try{await receive(u)}catch{console.warn('Resposta Telegram não entregue. Consultar histórico antes de reenviar.')}
    db.telegramOffset=u.update_id+1;
    db.persist();
  }
}
