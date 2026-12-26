import React, { useState } from 'react';
import { ApiClient } from '../services/api';
import { labSectionStyle, labMuted } from './TestLabV2Panels';

type Contact = {
  id:string; name:string; phone:string; tenant:string; company:string; cnpj:string; enabled:boolean;
};
const normalize=(s:string)=>s.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g,'');

export function TestLabPhones(){
  const [token,setToken]=useState('');
  const [rows,setRows]=useState<Contact[]>([]);
  const [query,setQuery]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const visible=rows.filter(c=>[c.name,c.phone,c.company,c.cnpj].some(v=>normalize(v).includes(normalize(query))));

  async function refresh(key:string, selected?:Contact){
    if(selected && !window.confirm('Aprovar '+selected.name+' (+'+selected.phone+') para '+selected.company+' • CNPJ '+selected.cnpj+' em homologação?'))return;
    setBusy(true); setNotice(''); setError('');
    const result=await ApiClient.labPhones(key,selected);
    setBusy(false);
    if(result.status!=='sucesso' || !Array.isArray(result.contacts)){
      setError(result.mensagem || 'Não foi possível consultar os pedidos.');
      if(!selected || result.codigo==='ERR-4001'){setRows([]);setToken('');void ApiClient.labLogout(key)}
      return;
    }
    setToken(key);
    setRows(result.contacts);
    if(selected)setNotice('Número aprovado para '+selected.company+' ('+selected.cnpj+'). Aviso na fila do Telegram.');
  }

  async function login(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();
    const form=e.currentTarget;
    const values=new FormData(form);
    form.reset();
    setBusy(true);setError('');
    const result=await ApiClient.labLogin(String(values.get('email')).trim(),String(values.get('senha')));
    if(!result.access_token){
      setBusy(false);
      setError(result.mensagem || 'Confira as credenciais de ADM interno.');
      return;
    }
    await refresh(result.access_token);
  }

  return <section style={labSectionStyle}>
    <h2 style={{marginTop:0}}>Aprovar números</h2>
    <p style={{...labMuted,marginBottom:18}}>Telegram · Somente homologação. Confira a identidade do solicitante. A aprovação libera o envio de XML e a consulta de averbações da empresa selecionada.</p>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!token ? <form onSubmit={login} style={{display:'grid',gap:12,maxWidth:420}}>
      <strong>Entre com sua conta de ADM interno da Arckatech</strong>
      <input className="form-input" aria-label="E-mail interno" placeholder="E-mail interno" name="email" type="email" autoComplete="username" required />
      <input className="form-input" aria-label="Senha" placeholder="Senha" name="senha" type="password" autoComplete="current-password" required />
      <button className="btn btn-primary" disabled={busy}>{busy?'Verificando…':'Ver solicitações'}</button>
    </form> : <>
      <div style={{display:'flex',gap:10,flexWrap:'wrap',alignItems:'center'}}>
        <strong>{rows.length} pendente(s)</strong>
        <input className="form-input" style={{flex:1,minWidth:200}} aria-label="Buscar pedidos" placeholder="Nome, telefone, empresa ou CNPJ" value={query} onChange={e=>setQuery(e.target.value)}/>
        <button className="btn btn-secondary" disabled={busy} onClick={()=>refresh(token)}>Atualizar</button>
        <button className="btn btn-secondary" disabled={busy} onClick={()=>{
          void ApiClient.labLogout(token);setToken('');setRows([]);setQuery('');setError('');setNotice('');
        }}>Sair</button>
      </div>
      {!visible.length && !error && <p>{rows.length?'Nenhum resultado para essa busca.':'Nenhum pedido pendente. Após confirmar o CNPJ no Telegram, clique em Atualizar.'}</p>}
      {visible.length>0 && <div style={{overflowX:'auto',marginTop:16}}>
        <table className="custom-table">
          <thead><tr><th>Nome no Telegram</th><th>Telefone</th><th>Transportadora</th><th>CNPJ</th><th>Ação</th></tr></thead>
          <tbody>{visible.map(c=><tr key={c.id}>
            <td>{c.name}</td><td>+{c.phone}</td><td>{c.company}</td><td>{c.cnpj}</td>
            <td>{c.enabled?<button className="btn btn-primary" disabled={busy} onClick={()=>refresh(token,c)}>Aprovar</button>:'Telegram bloqueado'}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    </>}
  </section>;
}
