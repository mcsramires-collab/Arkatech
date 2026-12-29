import {ImapFlow} from 'imapflow';
import {simpleParser} from 'mailparser';
import {writeFileSync} from 'node:fs';
import {performBrowserTask} from './browser-actions.mjs';
import {bridge,resultError,BrowserTaskError,pngValid} from './browser-bridge.mjs';
import {Failure,need,check,success} from './config.mjs';
import {setTimeout as sleep} from 'node:timers/promises';
export function activationLink(mail,origin,email,from) {
  const dest=mail.to?.value?.some(a=>a.address?.toLowerCase()===email.toLowerCase());
  const sender=mail.from?.value?.some(a=>a.address?.toLowerCase()===from.toLowerCase());
  if(!dest||!sender)return null;
  const input=(mail.text||'')+' '+(mail.html||'');
  for(const match of input.matchAll(/https:\/\/[^\s"'<>]+/g)){
    try{
      const u=new URL(match[0].replace(/&amp;/g,'&'));
      if(u.origin===origin&&!u.search&&!u.hash&&/^\/ativacao\/act_[a-f0-9-]{36}$/.test(u.pathname))return u.href;
    }catch{}
  }
  return null;
}
export async function invitation(c,email,since) {
  need(c.imapHost&&c.imapUser&&c.imapPassword&&c.mailFrom&&c.portal,'Caixa IMAP, remetente e portal de homologação não configurados');
  const client=new ImapFlow({host:c.imapHost,port:993,secure:true,auth:{user:c.imapUser,pass:c.imapPassword},logger:false,connectionTimeout:15000,greetingTimeout:15000,socketTimeout:20000});
  try{
    await client.connect();
    const lock=await client.getMailboxLock('INBOX',{readOnly:true});
    try{
      const end=Date.now()+120000;
      while(Date.now()<end){
        const matches=await client.search({to:email,since:new Date(since-60000)},{uid:true});
        for(const uid of (matches||[]).slice(-10).reverse()){
          const data=await client.fetchOne(String(uid),{source:true,internalDate:true},{uid:true});
          if(!data?.source||data.internalDate?.getTime()<since-60000||data.source.length>1000000)continue;
          const parsed=await simpleParser(data.source);
          const link=activationLink(parsed,c.portal,email,c.mailFrom);
          if(link)return link;
        }
        await sleep(4000);
      }
      throw new Failure('Convite não localizado no IMAP dentro de 120 segundos');
    }finally{lock.release();}
  }catch(e){if(e.message==='Convite não localizado no IMAP dentro de 120 segundos')throw e;throw new Failure('Falha de acesso ou leitura da caixa IMAP');}
  finally{await client.logout().catch(()=>client.close());}
}
export async function browserTask(c,task,shot){
  need(c.browser&&(task.kind.startsWith('insurer-')?c.insurerPortal:c.portal),'Navegador ou portal não configurado');
  let png;
  try{png=c.browserRemote?await bridge.submit({...task,portal:c.portal,api:c.api,insurerPortal:c.insurerPortal}):await performBrowserTask(c,{...task,insurerPortal:c.insurerPortal});}
  catch(e){if(task.kind==='activation'&&pngValid(e?.png))writeFileSync(shot,e.png,{mode:0o600});throw e instanceof BrowserTaskError?resultError(e.code,e.png):e;}
  writeFileSync(shot,png,{mode:0o600});
}
export async function portalSmoke(c,shot) {
  return browserTask(c,{kind:'portal'},shot);
}
export async function activate(c,link,acc,shot) {
  const u=new URL(link);
  check(u.origin===c.portal&&!u.username&&!u.password&&!u.search&&!u.hash&&/^\/ativacao\/act_[a-f0-9-]{36}$/.test(u.pathname),'Link de ativação inválido');
  const token=u.pathname.split('/').at(-1);
  const invite=await success(c,'/api/v1/tenant/activation/'+encodeURIComponent(token));
  check(invite.convite?.cnpj?.replace(/\D/g,'')===acc.cnpj&&invite.convite.razao_social===acc.name&&invite.convite.email_convidado?.toLowerCase()===acc.email.toLowerCase()&&!invite.convite.ja_aceito&&!invite.convite.expirado,'Convite não pertence ao cadastro criado');
  try{await browserTask(c,{kind:'activation',link,name:acc.name,email:acc.email,password:acc.password},shot);}
  catch(e){
    // Never retry the mutation. Corroborate the state of the original synthetic invite.
    if(e instanceof Failure){
      const state=await success(c,'/api/v1/tenant/activation/'+encodeURIComponent(token)).catch(()=>null);
      const accepted=state?.convite?.ja_aceito;
      throw new Failure(e.message+(accepted===true?' | API: convite consumido; jornada visual não confirmada. Não reenvie.':accepted===false?' | API: convite ainda pendente.':' | API: estado do convite não confirmado.'));
    }
    throw e;
  }
  const state=await success(c,'/api/v1/tenant/activation/'+encodeURIComponent(token));
  check(state.convite?.ja_aceito===true,'Portal abriu, mas a API não confirmou o aceite do convite');

}

