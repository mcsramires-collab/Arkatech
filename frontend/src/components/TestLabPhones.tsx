import {InternalLogin,useInternal} from './InternalSession';
import React, { useState } from 'react';
import { ApiClient } from '../services/api';
import { labSectionStyle, labMuted } from './TestLabV2Panels';

type Candidate={id:string;company:string;cnpj:string};
type Contact = {
  id:string; name:string; phone:string; tenant:string; company:string; cnpj:string; enabled:boolean;
  kind?:'link'|'analysis'|'management'; candidates?:Candidate[]; role?:'CORRETORA'|'SEGURADORA'; email?:string; blockReason?:string;
};
const normalize=(s:string)=>s.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g,'');

export function TestLabPhones(){
  const {token,exit}=useInternal();
  if(!token)return <InternalLogin lab/>;
  return <Queue key={token} token={token} exit={exit}/>;
}

function Queue({token,exit}:{token:string;exit:()=>void}){
  const [rows,setRows]=useState<Contact[]>([]);
  const [query,setQuery]=useState('');
  const [filter,setFilter]=useState<'all'|'link'|'analysis'|'management'>('all');
  const [targets,setTargets]=useState<Record<string,string>>({});
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const count=rows.filter(c=>c.kind==='analysis').length;
  const managementCount=rows.filter(c=>c.kind==='management').length;
  const visible=rows.filter(c=>(filter==='all'||(c.kind||'link')===filter)&&
    [c.name,c.phone,c.company,c.cnpj,c.email||'',...(c.candidates||[]).map(t=>t.company)].some(v=>normalize(v).includes(normalize(query))));

  async function refresh(selected?:Contact, action:'approve'|'reject'='approve'){
    let payload=selected;
    if(selected){
      const target=selected.kind==='analysis'?
        selected.candidates?.find(t=>t.id===targets[selected.id])||(selected.candidates?.length===1?selected.candidates[0]:undefined):undefined;
      if(action==='approve' && selected.kind==='analysis' && !target){setError('Cadastre e selecione uma transportadora ativa desse CNPJ antes de liberar o número.');return}
      if(selected.kind==='analysis')payload={...selected,tenant:target?.id||''};
      const empresa=target?.company||selected.company;
      if(!window.confirm((action==='approve'?'Aprovar ':'Recusar ')+selected.name+' (+'+selected.phone+') para '+empresa+' • CNPJ '+selected.cnpj+' em homologação?'))return;
    }
    setBusy(true);setNotice('');setError('');
    const result=await ApiClient.labPhones(token,payload,action);
    setBusy(false);
    if(result.status!=='sucesso' || !Array.isArray(result.contacts)){
      setError(result.mensagem || 'Não foi possível consultar os pedidos.');
      if(result.codigo==='ERR-4001')exit();
      return;
    }
    setRows(result.contacts);
    if(selected){
      const company=selected.kind==='analysis'?(selected.candidates?.find(t=>t.id===payload?.tenant)?.company||selected.cnpj):selected.company;
      setNotice('Número '+(action==='approve'?'aprovado':'recusado')+' para '+company+' ('+selected.cnpj+'). Aviso na fila do Telegram.');
    }
  }
  React.useEffect(()=>{void refresh()},[token]);

  return <section style={labSectionStyle}>
    <h2 style={{marginTop:0}}>Aprovar números</h2>
    <p style={{...labMuted,marginBottom:18}}>Telegram · Somente homologação. Confira a identidade antes de decidir. A autorização vale somente para a empresa e o vínculo selecionados.</p>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    <div style={{display:'flex',gap:10,flexWrap:'wrap',alignItems:'center'}}>
      <strong>{rows.length} pendente(s)</strong>
      <input className="form-input" style={{flex:1,minWidth:200}} aria-label="Buscar pedidos" placeholder="Nome, telefone, empresa ou CNPJ" value={query} onChange={e=>setQuery(e.target.value)}/>
      <button className="btn btn-secondary" disabled={busy} onClick={()=>refresh()}>Atualizar</button>
    </div>
    <div style={{display:'flex',gap:8,flexWrap:'wrap',margin:'14px 0'}}>
      {([{key:'all',label:'Todos'}, {key:'link',label:'Vínculos ('+(rows.length-count-managementCount)+')'}, {key:'analysis',label:'Análises de CNPJ ('+count+')'}, {key:'management',label:'Seguradoras e corretoras ('+managementCount+')'}] as const).map(item=>
        <button key={item.key} className={filter===item.key?'btn btn-primary':'btn btn-secondary'} onClick={()=>setFilter(item.key)} aria-pressed={filter===item.key}>{item.label}</button>)}
    </div>
    {!visible.length && !error && <p>{rows.length?'Nenhum resultado para essa busca.':'Nenhum pedido pendente. Após confirmar o CNPJ no Telegram, clique em Atualizar.'}</p>}
    {visible.length>0 && <div style={{overflowX:'auto',marginTop:16}}>
      <table className="custom-table">
        <thead><tr><th>Solicitante</th><th>Telefone</th><th>Empresa</th><th>CNPJ</th><th>Tipo</th><th>Ação</th></tr></thead>
        <tbody>{visible.map(c=><tr key={(c.kind||'link')+c.id}>
          <td>{c.name}{c.email&&<div><small>{c.email}</small></div>}</td><td>+{c.phone}</td>
          <td>{c.kind==='analysis'?
            (c.candidates?.length===1?c.candidates[0].company:c.candidates?.length?
              <select className="form-input" aria-label={'Transportadora para '+c.cnpj} value={targets[c.id]||''} onChange={e=>setTargets(t=>({...t,[c.id]:e.target.value}))}>
                <option value="">Selecione o cadastro</option>
                {c.candidates.map(t=><option key={t.id} value={t.id}>{t.company} ({t.id})</option>)}
              </select>:<span>Sem cadastro ativo compatível. Cadastre/ative a transportadora e atualize.</span>):c.company}</td>
          <td>{c.cnpj}</td><td>{c.kind==='analysis'?'Análise de CNPJ':c.kind==='management'?(c.role==='SEGURADORA'?'Seguradora':'Corretora'):'Vínculo transportador'}</td>
          <td><div style={{display:'flex',gap:7,flexWrap:'wrap'}}>
            <button className="btn btn-primary" disabled={busy||!c.enabled||(c.kind==='analysis'&&(c.candidates?.length||0)>1&&!c.candidates?.some(t=>t.id===targets[c.id]))} onClick={()=>refresh(c)}>Aprovar</button>
            <button className="btn btn-secondary" disabled={busy} onClick={()=>refresh(c,'reject')}>Recusar</button>
          </div>{!c.enabled && <small>{c.blockReason||(c.kind==='analysis'?'Aguardando cadastro válido':'Telegram bloqueado ou cadastro indisponível')}</small>}</td>
        </tr>)}</tbody>
      </table>
    </div>}
  </section>;
}
