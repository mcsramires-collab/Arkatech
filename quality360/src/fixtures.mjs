import {randomInt,randomBytes} from 'node:crypto';
export function identity(c,runId) {
  const suffix=randomInt(0,100000000).toString().padStart(8,'0');
  const base='000000'+suffix;
  const id=runId.replace(/-/g,'').slice(0,12)+'-'+randomBytes(3).toString('hex');
  return {cnpj:base, name:'Q360 HML '+id, email:c.emailTemplate?.replace('{id}',id),password:'Q360!'+randomBytes(20).toString('base64url')};
}
export function cte(cnpj,value=1500) {
  const now=new Date(), iso=now.toISOString(), yymm=iso.slice(2,4)+iso.slice(5,7);
  const num=randomInt(1,999999999).toString().padStart(9,'0');
  const code=randomInt(10000000,99999999).toString();
  const raw='35'+yymm+cnpj+'57001'+num+'1'+code;
  let weight=2,sum=0;for(const d of [...raw].reverse()){sum+=Number(d)*weight;weight=weight===9?2:weight+1;}
  const dv=11-sum%11,key=raw+(dv>=10?0:dv);
  const xml=`<?xml version="1.0" encoding="UTF-8"?><cteProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/cte"><CTe><infCte Id="CTe${key}" versao="4.00"><ide><cUF>35</cUF><cCT>${code}</cCT><CFOP>5353</CFOP><natOp>HOMOLOGACAO SEM VALOR FISCAL</natOp><mod>57</mod><serie>1</serie><nCT>${Number(num)}</nCT><dhEmi>${iso}</dhEmi><tpAmb>2</tpAmb><tpEmis>1</tpEmis><UFIni>SP</UFIni><UFFim>MG</UFFim><toma3><toma>0</toma></toma3></ide><emit><CNPJ>${cnpj}</CNPJ><xNome>Q360 HOMOLOGACAO</xNome></emit><rem><CNPJ>00000000000001</CNPJ></rem><dest><CNPJ>00000000000002</CNPJ></dest><vPrest><vTPrest>100</vTPrest><vRec>100</vRec></vPrest><infCTeNorm><infCarga><vCarga>${value.toFixed(2)}</vCarga><proPred>Carga Geral Embalada</proPred></infCarga></infCTeNorm><compl><xObs>TIPO_EMBALAGEM=Container; TESTE Q360</xObs></compl></infCte></CTe><protCTe versao="4.00"><infProt><tpAmb>2</tpAmb><chCTe>${key}</chCTe><dhRecbto>${iso}</dhRecbto><nProt>135${num}001</nProt><cStat>100</cStat><xMotivo>SIMULACAO LOCAL SEM VALOR FISCAL</xMotivo></infProt></protCTe></cteProc>`;
  return {key,xml,num};
}
export function cancelXml(key) {return `<procEventoCTe><eventoCTe><infEvento><tpAmb>2</tpAmb><tpEvento>110111</tpEvento><chCTe>${key}</chCTe><dhEvento>${new Date().toISOString()}</dhEvento><detEvento><evCancCTe><xJust>Cancelamento Quality360 homologacao</xJust></evCancCTe></detEvento></infEvento></eventoCTe><retEventoCTe><infEvento><tpAmb>2</tpAmb><cStat>135</cStat><nProt>135260000009999</nProt></infEvento></retEventoCTe></procEventoCTe>`;}
