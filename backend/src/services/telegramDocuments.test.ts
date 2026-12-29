import { danfeText, fiscalKey, zipEntries, parseTelegramDocuments, validateFiscalContent } from './telegramDocuments';
import { deflateRawSync } from 'zlib';
const key='35261211111111000111570019157960061407920489';
const crc=(b:Buffer)=>{let c=~0;for(const n of b){c^=n;for(let i=0;i<8;i++)c=(c&1)?(c>>>1)^0xedb88320:c>>>1}return (~c)>>>0};
function zip(name:string,data:Buffer,size=data.length){
  const filename=Buffer.from(name),body=deflateRawSync(data),local=Buffer.alloc(30),dir=Buffer.alloc(46),end=Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt16LE(8,8);local.writeUInt32LE(crc(data),14);local.writeUInt32LE(body.length,18);local.writeUInt32LE(size,22);local.writeUInt16LE(filename.length,26);
  dir.writeUInt32LE(0x02014b50);dir.writeUInt16LE(20,6);dir.writeUInt16LE(8,10);dir.writeUInt32LE(crc(data),16);dir.writeUInt32LE(body.length,20);dir.writeUInt32LE(size,24);dir.writeUInt16LE(filename.length,28);
  end.writeUInt32LE(0x06054b50);end.writeUInt16LE(1,8);end.writeUInt16LE(1,10);end.writeUInt32LE(dir.length+filename.length,12);end.writeUInt32LE(local.length+filename.length+body.length,16);
  return Buffer.concat([local,filename,body,dir,filename,end]);
}
test('ZIP valida tamanho, caminhos e expansão; TXT fiscal usa motor canônico',async()=>{
  const line='tipo_documento;chave_documento;numero_documento;valor_carga;cnpj_emitente;data_emissao\nCTE;'+key+';915796006;1500;11111111000111;2026-12-28T12:00:00-03:00';
  const valid=zip('lote/docs.txt',Buffer.from(line));
  expect(zipEntries(valid)[0].filename).toBe('docs.txt');
  const result=await parseTelegramDocuments('lote.zip',valid,'ref');
  expect(result.items).toHaveLength(1);expect(result.issues).toHaveLength(0);
  expect(()=>zipEntries(zip('../evil.txt',Buffer.from(line)))).toThrow();
  expect(()=>zipEntries(zip('bomb.txt',Buffer.from(line),6000000))).toThrow();
  expect(()=>zipEntries(zip('corrupt.txt',Buffer.from(line),3))).toThrow();
});
test('DANFE/DACTE textual requer chave, valor explícito e emissão; não inventa autorização',()=>{
  const text='DACTE\nCHAVE DE ACESSO '+key+'\nVALOR TOTAL DA CARGA 1.500,00\nDATA DE EMISSÃO 28/12/2026';
  const content=danfeText(text);expect(JSON.parse(content)).toMatchObject({tipoDocumento:'CTE',cnpjEmitente:'11111111000111',valorCarga:1500,dataEmissao:'2026-12-28'});
  expect(JSON.parse(content)).not.toHaveProperty('protocoloAceitacaoSefaz');
  expect(()=>validateFiscalContent(content)).not.toThrow();
  expect(()=>danfeText(text.replace('DATA DE EMISSÃO','OUTRO'))).toThrow();
  expect(()=>fiscalKey('123')).toThrow();
});


import {ocrFiscalContent} from './telegramDocuments';
test('OCR não aceita chave inferida com dígito inválido ou data impossível',()=>{
  const base=key.slice(0,43);let sum=0,w=2;for(let i=42;i>=0;i--){sum+=Number(base[i])*w;w=w===9?2:w+1}
  const dv=11-sum%11,k=base+(dv>=10?0:dv);
  const s='DACTE\nCHAVE DE ACESSO '+k+'\nVALOR TOTAL DA CARGA 1.500,00\nDATA DE EMISSÃO 28/12/2026';
  expect(JSON.parse(ocrFiscalContent(s)).chaveDocumento).toBe(k);
  expect(()=>ocrFiscalContent(s.replace(k,base+((Number(k[43])+1)%10)))).toThrow();
  expect(()=>ocrFiscalContent(s.replace('28/12/2026','31/02/2026'))).toThrow();
});

import * as ocr from './telegramOcr';
test('PDF escaneado usa OCR apenas se habilitado, identifica revisão obrigatória e rejeita chave ambígua',async()=>{
  const was=process.env.TELEGRAM_OCR_ENABLED;
  const mocked=jest.spyOn(ocr,'readScannedPdf').mockResolvedValue('DACTE\nCHAVE DE ACESSO '+key+'\nVALOR TOTAL DA CARGA 1.500,00\nDATA DE EMISSÃO 28/12/2026');
  try{
    const synthetic=Buffer.from('%PDF-1.4\n% no text or pages in this fixture, local OCR worker mocked\n%%EOF');
    delete process.env.TELEGRAM_OCR_ENABLED;
    const disabled=await parseTelegramDocuments('scan.pdf',synthetic,'disabled');expect(disabled.items).toHaveLength(0);expect(mocked).not.toHaveBeenCalled();
    process.env.TELEGRAM_OCR_ENABLED='true';
    const enabled=await parseTelegramDocuments('scan.pdf',synthetic,'enabled');expect(enabled.items).toHaveLength(1);expect(enabled.items[0].reviewRequired).toBe(true);expect(mocked).toHaveBeenCalledTimes(1);
    mocked.mockResolvedValueOnce('DACTE\nCHAVE AUSENTE');expect((await parseTelegramDocuments('scan.pdf',synthetic,'bad')).items).toHaveLength(0);
  }finally{mocked.mockRestore();if(was===undefined)delete process.env.TELEGRAM_OCR_ENABLED;else process.env.TELEGRAM_OCR_ENABLED=was}
});
