import React,{useEffect,useRef,useState} from 'react';
import {Users,Search,Plus,Edit3,RefreshCw,ShieldCheck,Lock,Copy,X} from 'lucide-react';
import {InternalLogin,useInternal} from './InternalSession';
import {ApiClient} from '../services/api';

type Company={id:string;cnpj:string;razao_social:string;role:'TRANSPORTADOR'|'CORRETORA'|'SEGURADORA';partner_type?:string;ambiente:'teste'|'producao';status:'ATIVO'|'INATIVO';total_usuarios:number;administradores_ativos:number;primeiro_cadastro:boolean;conta_ativada:boolean};
type User={id:string;nome:string;email:string;status:'ATIVO'|'INATIVO';is_admin_da_conta:boolean;can_manage_users:boolean;rbac_profile_id?:string;nome_perfil?:string;perfil_valido:boolean;access_revision:string|null;created_at:string};
type Profile={id:string;nome_perfil:string;permissions:{usuarios:string;delegacao_corretora:string}};
type Detail={company:Company;users:User[];profiles:Profile[]};
type Form={nome:string;email:string;papel:'ADMIN'|'OPERACIONAL';rbac_profile_id:string;status:'ATIVO'|'INATIVO'};
const companyRole=(c:Company)=>c.role==='TRANSPORTADOR'?'Transportador / Embarcador':c.role==='SEGURADORA'?'Seguradora':c.partner_type==='ASSESSORIA'?'Assessoria':c.partner_type==='AMBOS'?'Corretora / Assessoria':'Corretora';
const normalize=(s:string)=>s.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g,'');
const grid={display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,220px),1fr))',gap:16};
const section:React.CSSProperties={padding:24,display:'grid',gap:16};
const muted={fontSize:'.85rem',color:'var(--text-muted)'};

export function AccountUsers({initialTenantId=''}:{initialTenantId?:string}){
  const {token}=useInternal();
  if(!token)return <InternalLogin/>;
  return <AccountDirectory key={token} token={token} initialTenantId={initialTenantId}/>;
}
function AccountDirectory({token,initialTenantId}:{token:string;initialTenantId:string}){
  const [companies,setCompanies]=useState<Company[]>([]);
  const [selected,setSelected]=useState(initialTenantId);
  const [environment,setEnvironment]=useState<'teste'|'producao'|'todos'>('teste');
  const [kind,setKind]=useState('todos');
  const [search,setSearch]=useState('');
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const request=useRef(0);
  async function load(initial=false){
    const id=++request.current;setLoading(true);setError('');
    const response=await ApiClient.accountCompanies(token);
    if(id!==request.current)return;
    setLoading(false);
    if(response.status!=='sucesso'||!Array.isArray(response.companies)){setError(response.mensagem||'Não foi possível carregar as empresas.');return}
    setCompanies(response.companies);
    if(initial&&initialTenantId){
      const c=response.companies.find((c:Company)=>c.id===initialTenantId);
      if(c)setEnvironment(c.ambiente);else setSelected('');
    }
  }
  useEffect(()=>{void load(true);return()=>{request.current++}},[token,initialTenantId]);
  const visible=companies.filter(c=>(environment==='todos'||c.ambiente===environment)&&(kind==='todos'||c.role===kind)&&
    [c.razao_social,c.cnpj,companyRole(c)].some(v=>normalize(v).includes(normalize(search))));
  const company=companies.find(c=>c.id===selected);
  function changeFilter(){setSelected('')}
  return <div style={{display:'grid',gap:20}}>
    <section className="table-container" style={section}>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:12,flexWrap:'wrap'}}>
        <div><h2 style={{display:'flex',alignItems:'center',gap:9}}><Users size={22}/> Usuários por empresa</h2><p style={muted}>Acessos individuais aos portais · administração interna</p></div>
        <button className="btn btn-secondary" disabled={busy||loading} onClick={()=>load()}><RefreshCw size={16}/> Atualizar empresas</button>
      </div>
      {error&&<p role="alert">{error}</p>}
      <div style={grid}>
        <div className="form-group"><label className="form-label" htmlFor="account-search">Buscar empresa</label>
          <div style={{display:'flex',alignItems:'center',gap:8}}><Search size={18}/><input id="account-search" className="form-input" placeholder="Razão social ou CNPJ" value={search} disabled={busy} onChange={e=>{setSearch(e.target.value);changeFilter()}}/></div></div>
        <div className="form-group"><label className="form-label" htmlFor="account-env">Ambiente</label>
          <select id="account-env" className="form-select" value={environment} disabled={busy} onChange={e=>{setEnvironment(e.target.value as typeof environment);changeFilter()}}>
            <option value="teste">Homologação</option><option value="producao">Produção</option><option value="todos">Todos os ambientes</option>
          </select></div>
        <div className="form-group"><label className="form-label" htmlFor="account-kind">Tipo de empresa</label>
          <select id="account-kind" className="form-select" value={kind} disabled={busy} onChange={e=>{setKind(e.target.value);changeFilter()}}>
            <option value="todos">Todos os tipos</option><option value="TRANSPORTADOR">Transportadores / embarcadores</option><option value="SEGURADORA">Seguradoras</option><option value="CORRETORA">Corretoras / assessorias</option>
          </select></div>
      </div>
      <div className="form-group"><label className="form-label" htmlFor="account-company">Cadastro para gerenciar ({visible.length})</label>
        <select id="account-company" className="form-select" value={selected} disabled={busy||loading} onChange={e=>setSelected(e.target.value)}>
          <option value="">{loading?'Carregando empresas…':'Selecione uma empresa'}</option>
          {visible.map(c=><option key={c.id} value={c.id}>{c.razao_social} · {c.cnpj} · {companyRole(c)} · {c.ambiente} · {c.status}</option>)}
        </select></div>
      {!loading&&!visible.length&&<p style={muted}>Nenhuma empresa para os filtros informados.</p>}
    </section>
    {company&&<CompanyUsers key={company.id} token={token} initial={company} onBusy={setBusy} onChanged={()=>void load()}/>}
  </div>;
}

function CompanyUsers({token,initial,onBusy,onChanged}:{token:string;initial:Company;onBusy:(v:boolean)=>void;onChanged:()=>void}){
  const [detail,setDetail]=useState<Detail>();
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [editing,setEditing]=useState<User|null>();
  const [form,setForm]=useState<Form>({nome:'',email:'',papel:'OPERACIONAL',rbac_profile_id:'',status:'ATIVO'});
  const [confirmProduction,setConfirmProduction]=useState(false);
  const [credential,setCredential]=useState<{email:string;password:string}>();
  const [copied,setCopied]=useState(false);
  const seq=useRef(0);
  async function load(){
    const n=++seq.current;setLoading(true);setError('');
    const r=await ApiClient.accountUsers(token,initial.id);
    if(n!==seq.current)return;
    setLoading(false);
    if(r.status!=='sucesso'||!r.company||!Array.isArray(r.users)||!Array.isArray(r.profiles)){setError(r.mensagem||'Não foi possível consultar os usuários.');return}
    setDetail(r);
  }
  useEffect(()=>{void load();return()=>{seq.current++;onBusy(false)}},[token,initial.id]);
  const c=detail?.company||initial,first=!!detail?.company.primeiro_cadastro;
  const locked=busy||loading;
  const operationalProfiles=detail?.profiles.filter(p=>p.permissions.usuarios!=='editar'&&(c.role!=='CORRETORA'||p.permissions.delegacao_corretora==='sem_acesso'))||[];
  const isCreate=editing===null;
  const emailChanged=!!editing&&editing.email.trim().toLowerCase()!==form.email.trim().toLowerCase();
  function open(row:User|null){
    setCredential(undefined);setCopied(false);setError('');setNotice('');setConfirmProduction(false);setEditing(row);
    setForm(row?{nome:row.nome,email:row.email,papel:row.is_admin_da_conta||row.can_manage_users?'ADMIN':'OPERACIONAL',
      rbac_profile_id:operationalProfiles.some(p=>p.id===row.rbac_profile_id)?row.rbac_profile_id||'':'',status:row.status}:
      {nome:'',email:'',papel:first?'ADMIN':'OPERACIONAL',rbac_profile_id:'',status:'ATIVO'});
  }
  async function submit(e:React.FormEvent){
    e.preventDefault();
    if(busy||editing===undefined)return;
    setBusy(true);onBusy(true);setError('');setNotice('');setCopied(false);
    const body={...form,nome:form.nome.trim(),email:form.email.trim(),papel:isCreate&&first?'ADMIN':form.papel,
      ambiente:c.ambiente,confirmacao_producao:confirmProduction,
      ...(isCreate?{primeiro_cadastro:first}:{expected_revision:editing?.access_revision??null})};
    try{
      const response=isCreate?await ApiClient.createAccountUser(token,c.id,body):await ApiClient.updateAccountUser(token,c.id,editing!.id,body);
      if(response.status!=='sucesso'){setError(response.mensagem||'Não foi possível salvar o usuário.');return}
      if(response.senha_inicial)setCredential({email:response.user.email,password:response.senha_inicial});
      setNotice((isCreate?'Usuário cadastrado.':'Alterações salvas. Usuário deverá entrar novamente.')+(response.audit_warning?' '+response.audit_warning:''));
      setEditing(undefined);setConfirmProduction(false);
      await load();onChanged();
    }finally{setBusy(false);onBusy(false)}
  }
  return <section className="table-container" style={section}>
    <div style={{display:'flex',justifyContent:'space-between',gap:12,alignItems:'flex-start',flexWrap:'wrap'}}>
      <div><h2>{c.razao_social}</h2><p style={muted}>{c.cnpj} · {companyRole(c)}</p><div style={{display:'flex',gap:8,marginTop:9}}><span className={`env-badge ${c.ambiente}`}>{c.ambiente==='teste'?'HOMOLOGAÇÃO':'PRODUÇÃO'}</span><span className={`badge ${c.status==='ATIVO'?'badge-success':'badge-error'}`}>{c.status}</span></div></div>
      <div style={{display:'flex',gap:8,flexWrap:'wrap'}}><button className="btn btn-secondary" disabled={locked} onClick={()=>load()}><RefreshCw size={16}/> Atualizar</button><button className="btn btn-primary" disabled={locked||!detail||c.status!=='ATIVO'} onClick={()=>open(null)}><Plus size={16}/> Cadastrar usuário</button></div>
    </div>
    <div style={grid}><div className="card-stat"><span className="stat-label">Usuários</span><span className="stat-value">{c.total_usuarios}</span></div><div className="card-stat"><span className="stat-label">Administradores ativos</span><span className="stat-value">{c.administradores_ativos}</span></div></div>
    {c.role==='TRANSPORTADOR'&&!c.conta_ativada&&<p style={muted}>Conta ainda não ativada. Criar um usuário não substitui a ativação do cadastro pelo portal.</p>}
    {detail&&c.administradores_ativos===0&&<p role="status" style={{color:'var(--accent-amber)'}}>Esta empresa não possui administrador ativo. Cadastre ou regularize um usuário autorizado.</p>}
    {error&&<p role="alert" style={{color:'var(--accent-rose)'}}>{error}</p>}
    {notice&&<p role="status" style={{color:'var(--accent-emerald)'}}>{notice}</p>}
    {credential&&<div style={{border:'1px solid var(--accent-amber)',borderRadius:10,padding:16,display:'grid',gap:8}}>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}><strong><Lock size={15}/> Senha inicial — exibição única</strong><button className="btn btn-secondary" aria-label="Ocultar senha inicial" onClick={()=>{setCredential(undefined);setCopied(false)}}><X size={16}/></button></div>
      <small>{credential.email}</small><code style={{overflowWrap:'anywhere',fontSize:'1.1rem'}}>{credential.password}</code>
      <p style={muted}>Entregue a credencial diretamente à pessoa por um meio seguro. Não há envio automático de e-mail. A senha não será mostrada novamente.</p>
      <button className="btn btn-secondary" onClick={async()=>{try{await navigator.clipboard.writeText(credential.password);setCopied(true)}catch{setCopied(false);setError('Não foi possível copiar; selecione a senha manualmente.')}}}><Copy size={15}/> {copied?'Copiada':'Copiar senha inicial'}</button>
    </div>}
    {editing!==undefined&&<form onSubmit={submit} style={{display:'grid',gap:14,border:'1px solid var(--border-glass)',borderRadius:10,padding:18}}>
      <h3>{isCreate?'Novo usuário':'Editar usuário'}</h3>
      {isCreate&&first&&<p style={{color:'var(--accent-emerald)'}}><ShieldCheck size={16}/> O primeiro usuário será administrador da própria empresa.</p>}
      <fieldset disabled={locked} style={{border:0,padding:0,margin:0,minWidth:0,display:'grid',gap:14}}>
        <div style={grid}>
          <div className="form-group"><label className="form-label" htmlFor="account-user-name">Nome</label><input id="account-user-name" className="form-input" required maxLength={120} value={form.nome} onChange={e=>setForm({...form,nome:e.target.value})}/></div>
          <div className="form-group"><label className="form-label" htmlFor="account-user-email">E-mail</label><input id="account-user-email" className="form-input" type="email" required maxLength={254} value={form.email} onChange={e=>setForm({...form,email:e.target.value})}/></div>
          <div className="form-group"><label className="form-label" htmlFor="account-user-role">Papel do usuário</label><select id="account-user-role" className="form-select" value={isCreate&&first?'ADMIN':form.papel} disabled={isCreate&&first} onChange={e=>setForm({...form,papel:e.target.value as Form['papel'],rbac_profile_id:''})}><option value="OPERACIONAL">Operacional</option><option value="ADMIN">Administrador da empresa</option></select></div>
          {!isCreate&&<div className="form-group"><label className="form-label" htmlFor="account-user-status">Situação</label><select id="account-user-status" className="form-select" value={form.status} onChange={e=>setForm({...form,status:e.target.value as Form['status']})}><option value="ATIVO">Ativo</option><option value="INATIVO">Inativo</option></select></div>}
          {c.role!=='TRANSPORTADOR'&&form.papel==='OPERACIONAL'&&!(isCreate&&first)&&<div className="form-group"><label className="form-label" htmlFor="account-user-profile">Perfil operacional</label><select id="account-user-profile" className="form-select" value={form.rbac_profile_id} onChange={e=>setForm({...form,rbac_profile_id:e.target.value})}><option value="">Operacional — consulta (padrão)</option>{operationalProfiles.map(p=><option key={p.id} value={p.id}>{p.nome_perfil}</option>)}</select></div>}
        </div>
        {emailChanged&&<p style={{color:'var(--accent-amber)'}}>Alterar o e-mail gera uma nova senha inicial e invalida os convites e sessões anteriores deste usuário.</p>}
        {!isCreate&&form.status==='INATIVO'&&<p style={muted}>O acesso pessoal será bloqueado. O histórico e os vínculos associados serão preservados.</p>}
        {c.ambiente==='producao'&&<label style={{display:'flex',gap:10,alignItems:'center',color:'var(--accent-amber)'}}><input type="checkbox" checked={confirmProduction} onChange={e=>setConfirmProduction(e.target.checked)} required/> Confirmo a alteração de usuário no ambiente de produção desta empresa.</label>}
      </fieldset>
      <div style={{display:'flex',gap:9,justifyContent:'flex-end'}}><button className="btn btn-secondary" type="button" disabled={locked} onClick={()=>{setEditing(undefined);setError('')}}>Cancelar</button><button className="btn btn-primary" type="submit" disabled={locked||(c.ambiente==='producao'&&!confirmProduction)}>{busy?'Salvando…':isCreate?'Criar acesso':'Salvar alterações'}</button></div>
    </form>}
    {loading&&!detail?<p>Carregando usuários…</p>:detail&&<div style={{overflowX:'auto'}}><table className="custom-table">
      <thead><tr><th>Nome / e-mail</th><th>Papel</th><th>Perfil</th><th>Situação</th><th>Ações</th></tr></thead>
      <tbody>{detail.users.map(u=><tr key={u.id}><td><strong>{u.nome}</strong><div style={muted}>{u.email}</div></td>
        <td><span className={`badge ${u.can_manage_users?'badge-success':'badge-info'}`}>{u.is_admin_da_conta?'Administrador':u.can_manage_users?'Gestão de usuários':'Operacional'}</span></td>
        <td>{c.role==='TRANSPORTADOR'?'—':u.perfil_valido?u.nome_perfil:<span className="badge badge-warning">Perfil pendente</span>}</td>
        <td><span className={`badge ${u.status==='ATIVO'?'badge-success':'badge-error'}`}>{u.status}</span></td>
        <td><button className="btn btn-secondary" disabled={locked} aria-label={'Editar '+u.nome} onClick={()=>open(u)}><Edit3 size={14}/> Editar</button></td></tr>)}
        {!detail.users.length&&<tr><td colSpan={5}>Nenhum usuário cadastrado nesta empresa.</td></tr>}
      </tbody></table></div>}
  </section>;
}
