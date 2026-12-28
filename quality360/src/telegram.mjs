import {TelegramClient,Api} from 'teleproto';
import {StringSession} from 'teleproto/sessions';
import {CustomFile} from 'teleproto/client/uploads';
import {setTimeout as sleep} from 'node:timers/promises';
import {Failure,need,check,success,request} from './config.mjs';
import {cte} from './fixtures.mjs';
export async function telegramJourney(c,acc,step) {
  need(c.tgApiId && c.tgApiHash && c.tgSession && /^@?[A-Za-z0-9_]{5,32}$/.test(c.tgBot||''),'Conta de teste Telegram/MTProto não configurada');
  // Sem login interativo, sem getUpdates do bot de averbação e sem emulação de contato.
  const client=new TelegramClient(new StringSession(c.tgSession),c.tgApiId,c.tgApiHash,{connectionRetries:1,requestRetries:1});
  client.setLogLevel('none');
  let contactId;
  let baseline=0;
  try{
    await client.connect();
    need(await client.checkAuthorization(),'Sessão Telegram precisa ser autorizada manualmente');
    const me=await client.getMe();
    need(!me.bot && /^55\d{10,11}$/.test(me.phone||''),'Use uma conta pessoal exclusiva de teste, com telefone brasileiro');
    const bot=await client.getEntity(c.tgBot);
    need(bot.bot===true,'Destino Telegram não é um bot');
    const latest=async()=> (await client.getMessages(bot,{limit:1}))[0]?.id || 0;
    const wait=async(after,re,timeout=45000)=>{
      const end=Date.now()+timeout;
      while(Date.now()<end){
        const msgs=await client.getMessages(bot,{limit:20});
        const match=msgs.find(m=>!m.out&&m.id>after&&re.test(m.message||''));
        if(match)return match;
        await sleep(1500);
      }
      throw new Failure('Telegram: resposta esperada não recebida no prazo');
    };
    const say=async(text,re)=>{const id=await latest();await client.sendMessage(bot,{message:text});return wait(id,re);};
    await say('/start',/contato|CNPJ|empresa|cadastro|menu/i);
    baseline=await latest();
    await client.sendFile(bot,{file:new Api.InputMediaContact({phoneNumber:'+'+me.phone,firstName:me.firstName||'Quality360',lastName:me.lastName||'',vcard:''})});
    await wait(baseline,/CNPJ|empresa|cadastro/i);
    await say('/empresa',/CNPJ/i);
    await say(acc.cnpj,/Cadastro localizado/i);
    await say('Sim',/pendente/i);
    const contacts=await request(c,'/api/v1/tenant/bot-contacts',{method:'POST',token:acc.token,body:{action:'list'}});
    const contact=contacts.data.contacts?.find(x=>x.phone===me.phone&&x.status==='PENDENTE');
    check(contacts.http===200&&contact,'Telegram: solicitação pendente não encontrada no cadastro criado');
    contactId=contact.id;
    baseline=await latest();
    const approval=await request(c,'/api/v1/tenant/bot-contacts',{method:'POST',token:acc.token,body:{action:'approve',id:contactId}});
    check(approval.http===200&&approval.data.contacts?.some(x=>x.id===contactId&&x.status==='ATIVO'),'Telegram: aprovação não persistiu');
    await wait(baseline,/Atualização do vínculo[\s\S]*ATIVO/i,90000);
    step('Vínculo solicitado, aprovado pelo ADM do segurado e notificado');
    const doc=cte(acc.cnpj);
    baseline=await latest();
    const buf=Buffer.from(doc.xml);
    await client.sendFile(bot,{file:new CustomFile('Q360-'+doc.num+'.xml',buf.length,'',buf),forceDocument:true});
    await wait(baseline,/SUCESSO/i,90000);
    const listed=await success(c,'/api/v1/averbacoes',{token:acc.token});
    const row=listed.averbacoes?.find(a=>a.chave_documento===doc.key&&a.status==='SUCESSO');
    check(row?.protocolo_interno_averbacao,'Telegram: documento/protocolo não encontrado no backend');
    await say('/consultar',/Última averbação com sucesso|SUCESSO/i);
    step('XML real enviado pelo Telegram; protocolo verificado por HTTP');
    baseline=await latest();
    const revoked=await request(c,'/api/v1/tenant/bot-contacts',{method:'POST',token:acc.token,body:{action:'revoke',id:contactId}});
    check(revoked.http===200&&revoked.data.contacts?.some(x=>x.id===contactId&&x.status==='REVOGADO'),'Telegram: revogação não persistiu');
    contactId=undefined;
    await wait(baseline,/REVOGADO/i,90000);
    const denied=cte(acc.cnpj), bytes=Buffer.from(denied.xml);
    baseline=await latest();
    await client.sendFile(bot,{file:new CustomFile('Q360-'+denied.num+'.xml',bytes.length,'',bytes),forceDocument:true});
    await wait(baseline,/aguarde|acesso|autorizad|contato|vínculo/i);
    const after=await success(c,'/api/v1/averbacoes',{token:acc.token});
    check(!after.averbacoes?.some(a=>a.chave_documento===denied.key&&a.status==='SUCESSO'),'Telegram: documento aceito após revogação');
  }finally{
    if(contactId)await request(c,'/api/v1/tenant/bot-contacts',{method:'POST',token:acc.token,body:{action:'revoke',id:contactId}}).catch(()=>{});
    await client.disconnect().catch(()=>{});
  }
}
