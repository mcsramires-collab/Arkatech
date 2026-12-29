import {createHmac,timingSafeEqual} from 'crypto';

export function miniAppUrl(view?:'manual'|'query'|'portfolio'|'batch',params?:{draft:string;link:string}){
  if(process.env.TELEGRAM_MINI_APP_ENABLED==='false'||(process.env.TELEGRAM_ENV==='producao'&&process.env.TELEGRAM_MINI_APP_ENABLED!=='true'))return undefined;
  try{
    const url=new URL(process.env.PUBLIC_API_URL||'');
    if(url.protocol!=='https:'||url.username||url.password||url.pathname!=='/'||url.search||url.hash)return undefined;
    const app=new URL('/telegram/app',url.origin);
    if(view)app.searchParams.set('view',view);
    if(view==='portfolio'&&params){app.searchParams.set('draft',params.draft);app.searchParams.set('link',params.link)}
    return app.toString();
  }catch{return undefined}
}
// Telegram signs initData with the bot token; never trust initDataUnsafe or client-provided user IDs.
export function verifyTelegramInitData(initData:string,botToken:string,now=Date.now()){
  if(typeof initData!=='string'||initData.length>8192||!botToken)return undefined;
  const p=new URLSearchParams(initData),keys=[...p.keys()];
  if(new Set(keys).size!==keys.length)return undefined;
  const hash=p.get('hash')||'',stamp=p.get('auth_date')||'';
  if(!/^[a-f0-9]{64}$/i.test(hash)||!/^\d{10}$/.test(stamp))return undefined;
  const age=Math.floor(now/1000)-Number(stamp);
  if(age< -30||age>600)return undefined;
  p.delete('hash');
  const data=[...p].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+'='+v).join('\n');
  const secret=createHmac('sha256','WebAppData').update(botToken).digest();
  const expected=createHmac('sha256',secret).update(data).digest();
  if(!timingSafeEqual(expected,Buffer.from(hash,'hex')))return undefined;
  try{
    const user=JSON.parse(p.get('user')||'null');
    // Only the private bot conversation can authorize a person.
    if(!user||user.is_bot===true||!Number.isSafeInteger(user.id)||user.id<=0)return undefined;
    if(p.has('chat_type')&&!['private','sender'].includes(p.get('chat_type')||''))return undefined;
    if(p.has('chat')){const chat=JSON.parse(p.get('chat')!);if(chat.type!=='private'||chat.id!==user.id)return undefined}
    return user.id as number;
  }catch{return undefined}
}

