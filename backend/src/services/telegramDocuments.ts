// Bound every uploaded and expanded byte; never extract archive entries to disk.
import { inflateRawSync } from 'zlib';
import { PDFParse } from 'pdf-parse';
import { ocrEnabled,readScannedPdf } from './telegramOcr';
import { MultiFormatFiscalParser } from './ingestion/multiFormatFiscalParser';
import { XMLParserService } from './xmlParser';
export const maxFile=5*1024*1024, maxExpanded=15*1024*1024, maxDocuments=25;
const supported=/\.(xml|txt|pdf|csv)$/i;
export interface TelegramDocument {filename:string;content:string;ref:string;reviewRequired?:boolean}
export interface TelegramDocuments {items:TelegramDocument[];issues:string[]}
const safeName=(s:string)=>s.replace(/[\x00-\x1f<>]/g,'').split(/[\\/]/).pop()!.slice(0,100);
const crcTable=Uint32Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=(n&1)?(0xedb88320^(n>>>1)):n>>>1;return n});
const crc32=(b:Buffer)=>{let c=0xffffffff;for(const n of b)c=crcTable[(c^n)&255]^(c>>>8);return (c^0xffffffff)>>>0};
export function zipEntries(bytes:Buffer){
  if(bytes.length>maxFile||bytes.length<22)throw Error('ZIP inválido.');
  let e=-1;
  for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(bytes.readUInt32LE(i)===0x06054b50&&i+22+bytes.readUInt16LE(i+20)===bytes.length){e=i;break}
  if(e<0||bytes.readUInt16LE(e+4)||bytes.readUInt16LE(e+6))throw Error('ZIP inválido ou dividido.');
  const count=bytes.readUInt16LE(e+10),dirSize=bytes.readUInt32LE(e+12),dirStart=bytes.readUInt32LE(e+16);
  if(count!==bytes.readUInt16LE(e+8)||count>maxDocuments||dirStart+dirSize!==e)throw Error('ZIP: máximo de 25 entradas, sem ZIP64.');
  let pos=dirStart,total=0;const out:{filename:string;buffer:Buffer}[]=[];
  for(let n=0;n<count;n++){
    if(pos+46>e||bytes.readUInt32LE(pos)!==0x02014b50)throw Error('ZIP inválido.');
    const checksum=bytes.readUInt32LE(pos+16),flags=bytes.readUInt16LE(pos+8),method=bytes.readUInt16LE(pos+10),compressed=bytes.readUInt32LE(pos+20),size=bytes.readUInt32LE(pos+24);
    const nameLen=bytes.readUInt16LE(pos+28),extra=bytes.readUInt16LE(pos+30),comment=bytes.readUInt16LE(pos+32),offset=bytes.readUInt32LE(pos+42);
    if(pos+46+nameLen+extra+comment>e)throw Error('ZIP inválido.');
    const raw=bytes.toString('utf8',pos+46,pos+46+nameLen);pos+=46+nameLen+extra+comment;
    if(raw.endsWith('/'))continue;
    if(!raw||raw.includes('\\')||raw.startsWith('/')||raw.split('/').some(x=>x==='..')||raw.includes('\0'))throw Error('Caminho ZIP inválido.');
    if((flags&1)||![0,8].includes(method)||size>maxFile||total+size>maxExpanded)throw Error('ZIP criptografado, formato ou tamanho não permitido.');
    total+=size;
    if(offset+30>dirStart||bytes.readUInt32LE(offset)!==0x04034b50||bytes.readUInt16LE(offset+8)!==method)throw Error('ZIP inválido.');
    const start=offset+30+bytes.readUInt16LE(offset+26)+bytes.readUInt16LE(offset+28);
    if(start+compressed>dirStart)throw Error('ZIP inválido.');
    const buf=bytes.subarray(start,start+compressed);
    const buffer=method===0?buf:inflateRawSync(buf,{maxOutputLength:Math.max(1,size)});
    if(buffer.length!==size||crc32(buffer)!==checksum)throw Error('Tamanho ZIP inconsistente.');
    out.push({filename:safeName(raw),buffer});
  }
  if(pos!==e)throw Error('ZIP inválido.');
  return out;
}
export function fiscalKey(key:string){
  const k=key.replace(/[\s.-]/g,'').toUpperCase();
  if(!/^\d{6}[A-Z0-9]{14}\d{24}$/.test(k))throw Error('Informe uma chave de acesso de 44 posições.');
  const model=k.slice(20,22),tipo=model==='55'?'NFE':model==='57'?'CTE':model==='58'?'MDFE':undefined;
  if(!tipo)throw Error('Modelo fiscal não suportado nesta ficha.');
  return {tipoDocumento:tipo,chaveDocumento:k,cnpjEmitente:k.slice(6,20),serie:k.slice(22,25),numeroDocumento:k.slice(25,34)};
}
// Apenas dados textuais inequivocamente identificados. Não atribui protocolo,
// data de autorização ou ambiente SEFAZ quando não documentados.
export function danfeText(text:string){
  if(!/\b(DANFE|DACTE|DAMDFE)\b/i.test(text))throw Error('PDF sem dados fiscais reconhecíveis.');
  const keys=[...new Set((text.match(/(?:\d{4}[ \t\r\n]*){10}\d{4}|\d{44}/g)||[]).map(k=>k.replace(/\s/g,'')))];
  if(keys.length!==1)throw Error('Chave fiscal ausente ou ambígua no PDF.');
  const key=fiscalKey(keys[0]);
  const amounts=[...text.matchAll(/(?:VALOR TOTAL DA NOTA|VALOR TOTAL DA CARGA|VALOR TOTAL DA MERCADORIA)\s*[:R$\s]*([\d.]+,\d{2})/gi)].map(m=>Number(m[1].replace(/\./g,'').replace(',','.')));
  const unique=[...new Set(amounts)];
  if(unique.length!==1||!(unique[0]>0))throw Error('Valor da carga não identificado com segurança.');
  const emission=text.match(/DATA\s+(?:DA|DE)\s+EMISS[AÃ]O\s*[:\s]*(\d{2})\/(\d{2})\/(\d{4})/i);
  if(!emission)throw Error('Data de emissão não identificada no PDF.');
  const day=emission[3]+'-'+emission[2]+'-'+emission[1];
  if(!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day)throw Error('Data de emissão inválida.');
  return JSON.stringify({...key,valorCarga:unique[0],dataEmissao:day});
}
export function ocrFiscalContent(text:string){
  const content=danfeText(text),key=JSON.parse(content).chaveDocumento as string;
  // A single misread digit can assign a document to a different company. OCR accepts only
  // numeric access keys with a valid check digit, never guesses or substitutes characters.
  if(!/^\d{44}$/.test(key))throw Error('Chave OCR não confirmada.');
  let sum=0,weight=2;for(let i=42;i>=0;i--){sum+=Number(key[i])*weight;weight=weight===9?2:weight+1}
  const dv=11-(sum%11);
  if(Number(key[43])!==(dv>=10?0:dv))throw Error('Dígito verificador OCR inválido.');
  return content;
}
export function validateFiscalContent(content:string){
  if(/<!DOCTYPE|<!ENTITY/i.test(content))throw Error('Conteúdo fiscal inválido.');
  if(content.trimStart().startsWith('{')){
    const x=JSON.parse(content);
    if(!['CTE','NFE','MDFE','NFSE'].includes(x.tipoDocumento)||!x.chaveDocumento||!x.numeroDocumento||!x.cnpjEmitente||!Number.isFinite(x.valorCarga)||x.valorCarga<=0||!x.dataEmissao||!Number.isFinite(Date.parse(x.dataEmissao)))throw Error('Dados fiscais incompletos: chave, emitente, valor e emissão são obrigatórios.');
    if(x.tipoDocumento!=='NFSE'){const k=fiscalKey(x.chaveDocumento);if(k.tipoDocumento!==x.tipoDocumento||k.cnpjEmitente!==String(x.cnpjEmitente).replace(/[.\/-]/g,'').toUpperCase())throw Error('Chave, tipo e emitente divergentes.')}
  }else{
    if(!content.trimStart().startsWith('<'))throw Error('Formato fiscal inválido.');
    const d=XMLParserService.parse(content);
    if(d.tipoDocumento!=='NFSE')fiscalKey(d.chaveDocumento);
    if(!d.cnpjEmitente||!d.numeroDocumento)throw Error('XML sem emitente ou documento.');
  }
}
export async function parseTelegramDocuments(filename:string,buffer:Buffer,ref:string):Promise<TelegramDocuments>{
  if(buffer.length>maxFile||!buffer.length)throw Error('Arquivo acima do limite de 5 MiB.');
  const files=/\.zip$/i.test(filename)?zipEntries(buffer):[{filename:safeName(filename),buffer}];
  const issues:string[]=[],items:TelegramDocument[]=[];let scanned=0;
  for(const f of files){
    if(!supported.test(f.filename)){issues.push(f.filename+': formato não suportado.');continue}
    try{
      let parsed,reviewRequired=false;
      try{
        parsed=await MultiFormatFiscalParser.parse({originalname:f.filename,buffer:f.buffer});
        if(/\.pdf$/i.test(f.filename)){if(!parsed.length)throw Error('PDF vazio.');for(const d of parsed)validateFiscalContent(d.content)}
      }catch(e){
        if(!/\.pdf$/i.test(f.filename))throw e;
        try{
          const pdf=new PDFParse({data:f.buffer});
          try{const content=danfeText((await pdf.getText()).text||'');validateFiscalContent(content);parsed=[{filename:f.filename,content}]}finally{await pdf.destroy()}
        }catch{
          if(!ocrEnabled()||scanned>=1)throw Error('OCR indisponível ou limite atingido.');
          scanned++;const content=ocrFiscalContent(await readScannedPdf(f.buffer));validateFiscalContent(content);
          parsed=[{filename:f.filename,content}];reviewRequired=true;
        }
      }
      if(items.length+parsed.length>maxDocuments){issues.push(f.filename+': limite de documentos excedido; arquivo não incluído.');continue}
      if(/\.(csv|txt)$/i.test(f.filename)&&parsed.some(d=>'row_number' in d)&&parsed.every(d=>'row_number' in d&&typeof d.row_number==='number')){
        const rows=f.buffer.toString('utf8').split(/\r?\n/).filter(line=>line.trim()).length-1;
        if(rows>parsed.length)issues.push(f.filename+': '+(rows-parsed.length)+' linha(s) sem dados fiscais mínimos, não incluídas.');
      }
      for(const [i,d] of parsed.entries()){
        try{validateFiscalContent(d.content);items.push({filename:safeName(d.filename),content:d.content,ref:ref+':'+files.indexOf(f)+':'+i,reviewRequired})}
        catch{issues.push(safeName(d.filename)+': campos fiscais insuficientes ou inválidos.')}
      }
    }catch{issues.push(f.filename+': não foi possível identificar dados fiscais completos. Envie o XML ou use a ficha manual.')}
  }
  return {items,issues:issues.slice(0,maxDocuments)};
}

