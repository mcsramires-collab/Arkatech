import { spawn } from 'child_process';

// Run pdf.js in a regular, resource-bounded Node process instead of the API event loop.
// Pass only bytes through stdin and text through stdout, with no credentials in the child env.
// Not a full OS/network sandbox; production deployment should add stronger isolation and malware screening.
const worker=String.raw`
const { PDFParse } = require(process.argv[1]);
const chunks=[];
process.stdin.on('data',chunk=>chunks.push(chunk));
process.stdin.on('end',async()=>{
  let parser;
  try{
    parser=new PDFParse({data:Buffer.concat(chunks)});
    const result=await parser.getText();
    process.stdout.write((result.text||'').slice(0,250000));
  }catch{process.exitCode=1}
  finally{if(parser)await parser.destroy()}
});
`;
export function pdfText(buffer:Buffer):Promise<string>{
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,['--max-old-space-size=192','-e',worker,require.resolve('pdf-parse')],{stdio:['pipe','pipe','ignore'],env:{}});
    let settled=false;const parts:Buffer[]=[];let size=0;
    const finish=(err?:Error)=>{
      if(settled)return;settled=true;clearTimeout(timer);
      if(err){child.kill('SIGKILL');reject(err)}else resolve(Buffer.concat(parts).toString('utf8'));
    };
    const timer=setTimeout(()=>finish(Error('PDF_TIMEOUT')),15000);
    child.on('error',()=>finish(Error('PDF_WORKER')));
    child.stdout.on('data',(chunk:Buffer)=>{size+=chunk.length;if(size>1024*1024)finish(Error('PDF_TEXT_LIMIT'));else parts.push(chunk)});
    child.on('close',code=>finish(code===0?undefined:Error('PDF_INVALID')));
    child.stdin.on('error',()=>finish(Error('PDF_INPUT')));
    child.stdin.end(buffer);
  });
}
