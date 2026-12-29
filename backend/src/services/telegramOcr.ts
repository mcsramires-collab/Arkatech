import {execFile} from 'child_process';
import {promisify} from 'util';
import {mkdtemp,writeFile,rm,stat} from 'fs/promises';
import {tmpdir} from 'os';
import {join} from 'path';
const run=promisify(execFile);
let active=false;
export const ocrEnabled=()=>process.env.TELEGRAM_OCR_ENABLED==='true';
// Each PDF is temporary, bounded, no shell or outbound service, only first two pages if complete.
// OCR is deliberately not enabled by default; images can be expensive and inaccurate.
export async function readScannedPdf(bytes:Buffer,language='por+eng'){
  if(!bytes.length||bytes.length>5*1024*1024||!bytes.subarray(0,5).equals(Buffer.from('%PDF-'))||active||!['por+eng','por','eng'].includes(language))throw Error('OCR indisponível.');
  active=true;let dir:string|undefined;
  try{
    dir=await mkdtemp(join(tmpdir(),'arcka-ocr-'));
    const file=join(dir,'input.pdf');await writeFile(file,bytes,{mode:0o600});
    // Do not provide application secrets to the image/text subprocess.
    const env={PATH:process.env.PATH||'/usr/bin:/bin',LANG:'C',OMP_THREAD_LIMIT:'1',HOME:dir};
    const exe=(program:string,args:string[],timeout:number)=>run(program,args,{cwd:dir,env,timeout,killSignal:'SIGKILL',maxBuffer:512*1024,encoding:'utf8'});
    const info=await exe('pdfinfo',[file],3500);
    const pages=Number(/^Pages:\s+(\d+)\s*$/m.exec(info.stdout)?.[1]||0);
    if(pages<1||pages>2||/^Encrypted:\s+yes/im.test(info.stdout))throw Error('OCR exige PDF de até duas páginas, sem senha.');
    const text:string[]=[];
    for(let page=1;page<=pages;page++){
      const target=join(dir,'page-'+page);
      await exe('pdftoppm',['-f',String(page),'-l',String(page),'-singlefile','-scale-to','2200','-png',file,target],6500);
      const image=target+'.png';
      if((await stat(image)).size>12*1024*1024)throw Error('Imagem muito grande.');
      const result=await exe('tesseract',[image,'stdout','-l',language,'--psm','6'],8500);
      text.push(result.stdout);
    }
    return text.join('\n');
  }finally{if(dir)await rm(dir,{recursive:true,force:true}).catch(()=>{});active=false}
}
