import express,{Router} from 'express';
import {randomBytes} from 'crypto';
import {miniAppUrl,verifyTelegramInitData} from '../services/telegramWebAppAuth';
import {listMiniAppCompanies,prepareMiniApp,confirmMiniApp,queryMiniApp} from '../services/telegramMiniApp';
import {sendMiniAppReceipt} from '../services/telegram';
import {portfolioMiniAppPage} from './telegramPortfolioMiniAppPage';
import {openPortfolioMiniApp,actPortfolioMiniApp,portfolioMiniAppDocument} from '../services/telegramPortfolioMiniApp';
import {PortfolioError} from '../services/portfolioAccess';
import {miniAppPage} from './telegramMiniAppPage';
export const telegramMiniAppRouter=Router();
const rate=new Map<number,{until:number;count:number}>();
function allow(chat:number){
  const now=Date.now();for(const [id,r] of rate)if(r.until<=now)rate.delete(id);
  const r=rate.get(chat);
  if(r){if(r.count>=40)return false;r.count++;return true}
  if(rate.size>=2000)return false;rate.set(chat,{until:now+60000,count:1});return true;
}
telegramMiniAppRouter.use((_req,res,next)=>{res.set('Cache-Control','no-store');res.set('Referrer-Policy','no-referrer');res.set('X-Content-Type-Options','nosniff');if(!miniAppUrl())return res.sendStatus(404);next()});
telegramMiniAppRouter.get('/',(req,res)=>{
  const nonce=randomBytes(16).toString('base64');
  res.set('Content-Security-Policy',"default-src 'none'; script-src 'nonce-"+nonce+"' https://telegram.org; style-src 'nonce-"+nonce+"'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'self' https://web.telegram.org https://*.telegram.org; base-uri 'none'; form-action 'none'");
  res.type('html').send(req.query.view==='portfolio'?portfolioMiniAppPage(nonce):miniAppPage(nonce));
});
telegramMiniAppRouter.use(express.json({limit:'14kb'}));
telegramMiniAppRouter.post('/:action',async(req,res)=>{
  const chat=verifyTelegramInitData(req.body?.initData,process.env.TELEGRAM_BOT_TOKEN?.trim()||'');
  if(!chat)return res.status(401).json({message:'Sessão do Telegram inválida ou expirada. Feche a ficha e abra novamente pelo bot.'});
  if(!allow(chat))return res.status(429).json({message:'Muitas solicitações. Aguarde um minuto.'});
  try{
    switch(req.params.action){
      case 'portfolio-open':return res.json(openPortfolioMiniApp(chat,req.body));
      case 'portfolio-document':return res.json(portfolioMiniAppDocument(chat,req.body));
      case 'portfolio-action':return res.json(await actPortfolioMiniApp(chat,req.body));
      case 'access':return res.json({companies:listMiniAppCompanies(chat)});
      case 'preview':return res.json(prepareMiniApp(chat,req.body.form));
      case 'confirm':{
        const receipt=confirmMiniApp(chat,req.body.ticket,req.body.selected);
        void sendMiniAppReceipt(chat,receipt);
        return res.json({receipt});
      }
      case 'query':return res.json(queryMiniApp(chat,req.body.filter));
      default:return res.sendStatus(404);
    }
  }catch(e){
    if(e instanceof PortfolioError)return res.status(e.status).json({message:e.message});
    const msg=e instanceof Error?e.message:'';
    const safe=/^(Preencha|Informe|Modelo fiscal|O valor|Dados fiscais|Chave|Nenhuma empresa|Fila de fichas|Selecione|Ficha expirada|Os destinos|Vínculo indisponível|Empresa indisponível|Filtro inválido)/.test(msg);
    return res.status(400).json({message:safe?msg:'Não foi possível concluir. Confira os dados ou consulte antes de reenviar.'});
  }
});

