import {TelegramClient} from 'teleproto';
import {StringSession} from 'teleproto/sessions';
import {createInterface} from 'node:readline/promises';
import {writeFileSync} from 'node:fs';
const apiId=Number(process.env.QUALITY_TELEGRAM_API_ID),apiHash=process.env.QUALITY_TELEGRAM_API_HASH;
if(!apiId||!apiHash)throw new Error('Configure QUALITY_TELEGRAM_API_ID e QUALITY_TELEGRAM_API_HASH');
const rl=createInterface({input:process.stdin,output:process.stdout});
const client=new TelegramClient(new StringSession(''),apiId,apiHash,{connectionRetries:1});
try{
  await client.start({phoneNumber:()=>rl.question('Telefone exclusivo de teste: '),phoneCode:()=>rl.question('Código Telegram (não compartilhe): '),password:()=>rl.question('Senha 2FA (não compartilhe): '),onError:()=>{throw new Error('Falha de autenticação');}});
  writeFileSync('quality.session',client.session.save(),{mode:0o600,flag:'wx'});
  console.log('Sessão criada no arquivo privado quality.session. Insira seu conteúdo no segredo do serviço e apague o arquivo após salvar.');
}finally{rl.close();await client.disconnect();}
