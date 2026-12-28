import {ImapFlow} from 'imapflow';
import {simpleParser} from 'mailparser';
import {chromium} from 'playwright';
import {Failure,need,check,success,Blocked} from './config.mjs';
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
async function browserPage(c,fn) {
  need(c.browser&&c.portal,'Navegador ou portal não configurado');
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,args:['--disable-dev-shm-usage']}).catch(()=>{throw new Blocked('Chromium indisponível; verifique imagem e sandbox do contêiner');});
  try{
    const ctx=await browser.newContext({serviceWorkers:'block',acceptDownloads:false});
    await ctx.route('**/*',r=>{
      const u=new URL(r.request().url());
      return [c.portal,c.api].includes(u.origin)?r.continue():r.abort();
    });
    const p=await ctx.newPage();p.setDefaultTimeout(20000);
    try{return await fn(p);}
    catch(e){if(e instanceof Blocked||e.message.startsWith('Q360:'))throw e;throw new Failure('Falha de navegação/elemento no portal; verifique versão e configuração da API');}
  }finally{await browser.close();}
}
export async function portalSmoke(c,shot) {
  return browserPage(c,async p=>{
    const r=await p.goto(c.portal+'/login',{waitUntil:'domcontentloaded'});
    check(r?.ok(),'Q360: Tela de login não respondeu HTTP 2xx');
    await p.locator('#email').waitFor({state:'visible'});
    await p.locator('#senha').waitFor({state:'visible'});
    await p.screenshot({path:shot,mask:[p.locator('input')],animations:'disabled'});
  });
}
export async function activate(c,link,acc,shot) {
  const token=new URL(link).pathname.split('/').at(-1);
  const invite=await success(c,'/api/v1/tenant/activation/'+encodeURIComponent(token));
  check(invite.convite?.cnpj?.replace(/\D/g,'')===acc.cnpj&&!invite.convite.ja_aceito&&!invite.convite.expirado,'Convite não pertence ao cadastro criado');
  await browserPage(c,async p=>{
    await p.goto(link,{waitUntil:'domcontentloaded'});
    await p.getByText(acc.name,{exact:true}).first().waitFor({state:'visible'});
    await p.locator('#senha').fill(acc.password);
    await p.locator('#confirmacao').fill(acc.password);
    await p.getByRole('button',{name:'Definir senha e ativar'}).click();
    await p.waitForURL(u=>u.origin===c.portal&&u.pathname==='/login',{timeout:30000});
    await p.locator('#email').fill(acc.email);
    await p.locator('#senha').fill(acc.password);
    await p.getByRole('button',{name:'Entrar',exact:true}).click();
    await p.waitForURL(u=>u.origin===c.portal&&u.pathname!=='/login',{timeout:30000});
    await p.screenshot({path:shot,mask:[p.locator('input')],animations:'disabled'});
  });
}
