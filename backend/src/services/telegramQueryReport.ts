import ExcelJS from '@protobi/exceljs';
import { webAppCompanies,webAppQueryRows,queryRecord } from './botFlow';
import { miniAppQueryFilter } from './telegramMiniApp';

export const queryExportLimit=5000;
const columns=[
  ['Ambiente',15],['Simulação (sem cobertura real)',24],['Empresa',35],['CNPJ',20],['Situação',24],['Tipo',12],['Documento',20],['Série',10],['Chave fiscal',48],['Ramo',14],['Apólice',24],['Valor da carga (R$)',22],['IS considerada (R$)',22],['Protocolo',36],['Nº averbação',30],['Data/hora São Paulo',24],['Data/hora ISO',30],['Código',15],['Motivo',75]
] as const;
const csvText=(v:unknown)=>{
  let s=String(v??'');
  if(/^[\s\uFEFF]*[=+\-@\t\r\n]/.test(s)||/^[\t\r\n]/.test(s))s="'"+s;
  return '"'+s.replace(/"/g,'""')+'"';
};
export async function buildQueryReport(chat:number,rawFilter:unknown,format:unknown){
  if(format!=='csv'&&format!=='xlsx')throw Error('Formato de exportação inválido.');
  const {found,scoped}=webAppQueryRows(chat,miniAppQueryFilter(rawFilter));
  if(!found.length)throw Error('Nenhuma averbação localizada para exportar.');
  if(found.length>queryExportLimit)throw Error('Mais de 5.000 registros. Refine a consulta para exportar.');
  const byId=new Map(scoped.map(t=>[t.id,t]));
  const rows=found.map(a=>{
    const r=queryRecord(byId.get(a.tenant_id)!,a);
    return [r.environment,r.simulated?'SIM — não comprova cobertura real':'NÃO',r.company,r.cnpj,r.status,r.type,r.number,r.series,r.key,r.ramo,r.policy,r.cargoValue,r.insuredValue,r.protocol,r.averbacao,r.when,r.timestamp,r.code,r.reason];
  });
  const headers=columns.map(([h])=>h);
  let buffer:Buffer;
  if(format==='csv'){
    const body=rows.map(row=>row.map((v,i)=>(i===11||i===12)&&typeof v==='number'?csvText(v.toFixed(2).replace('.',',')):csvText(v)).join(';'));
    buffer=Buffer.from('\uFEFF'+[headers.map(csvText).join(';'),...body].join('\r\n'),'utf8');
  }else{
    const workbook=new ExcelJS.Workbook();workbook.creator='Arckatech';
    const sheet=workbook.addWorksheet('Averbações',{views:[{state:'frozen',ySplit:1}]});
    sheet.columns=columns.map(([header,width])=>({header,width}));
    sheet.getRow(1).font={bold:true,color:{argb:'FFFFFFFF'}};
    sheet.getRow(1).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF145C49'}};
    sheet.getRow(1).alignment={vertical:'middle',wrapText:true};sheet.getRow(1).height=32;
    for(const row of rows)sheet.addRow(row.map(v=>v??''));
    // Text-valued identifiers (especially 44-position fiscal keys) are never formulas/numbers.
    for(const i of [4,7,8,9,11,14,15])sheet.getColumn(i).numFmt='@';
    for(const i of [12,13])sheet.getColumn(i).numFmt='#,##0.00';
    sheet.autoFilter={from:{row:1,column:1},to:{row:rows.length+1,column:columns.length}};
    buffer=Buffer.from(await workbook.xlsx.writeBuffer());
  }
  // Generation can yield; refuse delivery if any company with a row lost authorization.
  const authorized=new Map(webAppCompanies(chat).map(t=>[t.id,t.ambiente]));
  if(found.some(a=>authorized.get(a.tenant_id)!==a.ambiente))throw Error('Empresa indisponível. Consulte novamente.');
  return {buffer,filename:'Arckatech-averbacoes-'+new Date().toISOString().slice(0,10)+'.'+format,
    mime:format==='csv'?'text/csv;charset=utf-8':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',count:rows.length,
    simulated:scoped.some(t=>t.ambiente==='teste')||found.some(a=>a.tp_amb_sefaz===2)};
}
