// Presentation only: no authorization or fiscal decisions.
export type ActionRow = [label:string, action:string][];
const tz='America/Sao_Paulo';
const isoDate=new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'});
export function today(){
  const p=Object.fromEntries(isoDate.formatToParts(new Date()).map(x=>[x.type,x.value]));
  return p.year+'-'+p.month+'-'+p.day;
}
export function shiftDay(day:string,n:number){
  const d=new Date(day+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);
}
export function shiftMonth(month:string,n:number){
  const d=new Date(month+'-01T12:00:00Z');d.setUTCMonth(d.getUTCMonth()+n);return d.toISOString().slice(0,7);
}
export const brDay=(day:string)=>day.split('-').reverse().join('/');
export const monthLabel=(month:string)=>new Intl.DateTimeFormat('pt-BR',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(month+'-01T12:00:00Z'));
export function calendar(month:string):ActionRow[]{
  const now=today();
  const rows:ActionRow[]=[[['‹ Anterior','ui:month:'+shiftMonth(month,-1)],[monthLabel(month),'noop'],['Próximo ›',month<now.slice(0,7)?'ui:month:'+shiftMonth(month,1):'noop']],
    ['S','T','Q','Q','S','S','D'].map(d=>[d,'noop'])];
  const first=new Date(month+'-01T12:00:00Z');
  const offset=(first.getUTCDay()+6)%7;
  const count=new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)).getUTCDate();
  for(let i=0;i<Math.ceil((offset+count)/7)*7;i+=7){
    rows.push(Array.from({length:7},(_,j)=>{
      const d=i+j-offset+1,day=month+'-'+String(d).padStart(2,'0');
      return d<1||d>count||day>now?['·','noop']:[String(d),'ui:day:'+day];
    }));
  }
  rows.push([['Hoje','ui:day:'+now],['Ontem','ui:day:'+shiftDay(now,-1)]]);
  return rows;
}
export function timeGrid(values:string[],prefix:string,columns=6):ActionRow[]{
  const rows:ActionRow[]=[];
  for(let i=0;i<values.length;i+=columns)rows.push(values.slice(i,i+columns).map(v=>[v,prefix+v]));
  return rows;
}
export function formatCnpj(value:string){
  const c=value.replace(/[^A-Za-z0-9]/g,'');
  return c.length===14?c.slice(0,2)+'.'+c.slice(2,5)+'.'+c.slice(5,8)+'/'+c.slice(8,12)+'-'+c.slice(12):value;
}
export const escapeHtml=(s:string)=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
export function messageHtml(s:string){
  return s.split('\n').map(line=>{
    const safe=escapeHtml(line);
    const field=/^(Empresa|CNPJ|Ambiente|Documento|Ramo|Apólice|Protocolo|Averbação|Data\/hora|Enviado por|Motivo|Código): (.*)$/.exec(line);
    if(field)return '<b>'+field[1]+':</b> '+(['Protocolo','Averbação'].includes(field[1])?'<code>'+escapeHtml(field[2])+'</code>':escapeHtml(field[2]));
    return /^(✅|❌|⏳|⚠️|📋|🔎|🏢|📅|🕒|📄|🔐|🧪|📬|🤝|👤|🛡️|💰|📎)/u.test(line)?'<b>'+safe+'</b>':safe;
  }).join('\n');
}
