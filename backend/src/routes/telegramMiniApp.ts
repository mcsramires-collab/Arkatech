import express,{Router} from 'express';
import {randomBytes,randomUUID} from 'crypto';
import {miniAppUrl,verifyTelegramInitData} from '../services/telegramWebAppAuth';
import {listMiniAppCompanies,prepareMiniApp,confirmMiniApp,queryMiniApp} from '../services/telegramMiniApp';
import {sendMiniAppReceipt,sendMiniAppReport} from '../services/telegram';
import {buildQueryReport} from '../services/telegramQueryReport';
import {portfolioMiniAppPage} from './telegramPortfolioMiniAppPage';
import {openPortfolioMiniApp,actPortfolioMiniApp,portfolioMiniAppDocument} from '../services/telegramPortfolioMiniApp';
import {PortfolioError} from '../services/portfolioAccess';
import {batchMiniAppPage} from './telegramBatchMiniAppPage';
import {openBatchApp,assertBatchRevision,addBatchApp,resetBatchApp,confirmBatchApp} from '../services/botFlow';
import {parseTelegramDocuments,maxFile} from '../services/telegramDocuments';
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
  res.type('html').send(req.query.view==='portfolio'?portfolioMiniAppPage(nonce):req.query.view==='batch'?batchMiniAppPage(nonce):miniAppPage(nonce));
});
// Authenticate and check the live draft before accepting any binary upload.
// Only one analysis runs at once to bound PDF/ZIP expansion and OCR load.
let analyzing=false;
const exporting=new Set<number>();
const raw=express.raw({type:'application/octet-stream',limit:maxFile,inflate:false});
telegramMiniAppRouter.post('/batch-upload',(req,res)=>{
  const chat=verifyTelegramInitData(req.get('X-Telegram-Init-Data')||'',process.env.TELEGRAM_BOT_TOKEN?.trim()||'');
  if(!chat)return res.status(401).json({message:'Sessão do Telegram inválida ou expirada. Abra novamente pelo bot.'});
  if(!allow(chat))return res.status(429).json({message:'Muitas solicitações. Aguarde um minuto.'});
  const revision=req.get('X-Batch-Revision');
  let filename:string;
  try{filename=decodeURIComponent(req.get('X-Filename')||'');if(!filename||filename.length>180||/[\x00-\x1f\\/]/.test(filename)||!/\.(xml|zip|txt|csv|pdf)$/i.test(filename))throw Error('Arquivo não suportado.');assertBatchRevision(chat,revision)}
  catch(e){return res.status(400).json({message:e instanceof Error?e.message:'Ficha ou arquivo inválido.'})}
  if(!req.is('application/octet-stream'))return res.status(415).json({message:'Formato de envio inválido.'});
  if(analyzing)return res.status(429).json({message:'Outra análise está em andamento. Tente novamente.'});
  analyzing=true;req.setTimeout(60000,()=>req.destroy());
  // Parse the binary body only after authorization; the middleware enforces 5 MiB and rejects compressed bodies.
  raw(req,res,async err=>{
    try{
      if(err)return res.status(err.status===413?413:400).json({message:'Arquivo inválido ou acima de 5 MiB.'});
      if(!Buffer.isBuffer(req.body)||!req.body.length)return res.status(400).json({message:'Arquivo vazio.'});
      assertBatchRevision(chat,revision);
      const parsed=await parseTelegramDocuments(filename,req.body,randomUUID());
      return res.json(addBatchApp(chat,revision,parsed));
    }catch(e){return res.status(400).json({message:'Não foi possível analisar o arquivo ou a ficha mudou. Atualize antes de tentar novamente.'})}
    finally{analyzing=false}
  });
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
      case 'batch-open':return res.json(openBatchApp(chat));
      case 'batch-reset':return res.json(resetBatchApp(chat,req.body.revision));
      case 'batch-confirm':{
        const {result,summary}=confirmBatchApp(chat,req.body.revision,req.body.selected);
        void sendMiniAppReceipt(chat,summary+'\nAbra o resultado do lote para conferir detalhes.',true);
        return res.json({phase:'result',result});
      }
      case 'access':return res.json({companies:listMiniAppCompanies(chat)});
      case 'preview':return res.json(prepareMiniApp(chat,req.body.form));
      case 'confirm':{
        const receipt=confirmMiniApp(chat,req.body.ticket,req.body.selected);
        void sendMiniAppReceipt(chat,receipt);
        return res.json({receipt});
      }
      case 'query':return res.json(queryMiniApp(chat,req.body.filter,req.body.page));
      case 'query-export':{
        if(exporting.has(chat)||exporting.size>=3)return res.status(429).json({message:'Já existe uma exportação em andamento. Aguarde e tente novamente.'});
        exporting.add(chat);
        try{const file=await buildQueryReport(chat,req.body.filter,req.body.format);await sendMiniAppReport(chat,file);return res.json({sent:true,count:file.count,filename:file.filename});}
        finally{exporting.delete(chat)}
      }
      default:return res.sendStatus(404);
    }
  }catch(e){
    if(e instanceof PortfolioError)return res.status(e.status).json({message:e.message});
    const msg=e instanceof Error?e.message:'';
    const safe=/^(Preencha|Informe|Modelo fiscal|O valor|Dados fiscais|Chave|Nenhuma empresa|Fila de fichas|Selecione|Ficha expirada|Ficha alterada|Conclua|Confira os documentos|Os destinos|Vínculo indisponível|Empresa indisponível|Filtro inválido|Formato de exportação inválido|Nenhuma averbação localizada|Mais de 5\.000 registros|Não foi possível entregar o arquivo)/.test(msg);
    return res.status(400).json({message:safe?msg:'Não foi possível concluir. Confira os dados ou consulte antes de reenviar.'});
  }
});

