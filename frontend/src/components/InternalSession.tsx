import React, {createContext,useContext,useState,useEffect} from 'react';
import {ApiClient} from '../services/api';

const Session=createContext({token:'',email:'',enter:(_key:string,_email:string,_seconds:number)=>{},exit:()=>{}});
export const useInternal=()=>useContext(Session);
const resetCode=window.location.hash.match(/^#adm-reset=([a-f0-9]{64})$/)?.[1];
if(resetCode)window.history.replaceState(null,'',window.location.pathname+window.location.search);

export function InternalSession({children}:{children:React.ReactNode}){
  const [session,set]=useState({token:'',email:'',until:0});
  const [reset,setReset]=useState(resetCode);
  const [change,setChange]=useState(false);
  function exit(){
    if(session.token)void ApiClient.labLogout(session.token);
    set({token:'',email:'',until:0});setChange(false);
  }
  useEffect(()=>{
    if(!session.token)return;
    const timer=window.setTimeout(exit,Math.max(0,session.until-Date.now()));
    return ()=>window.clearTimeout(timer);
  },[session]);
  return <Session.Provider value={{...session,exit,enter:(token,email,seconds)=>set({token,email,until:Date.now()+1000*(seconds||28800)})}}>
    {reset ? <div style={{padding:32}}><InternalLogin code={reset} close={()=>setReset(undefined)}/></div> :
      change ? <div style={{padding:32}}><InternalLogin changing close={()=>setChange(false)}/></div> :
      <>{children}{session.token && <div style={{position:'fixed',bottom:16,left:12,zIndex:30,display:'flex',gap:6}}>
        <button className="btn btn-secondary" onClick={()=>setChange(true)}>Alterar senha</button>
        <button className="btn btn-secondary" onClick={exit}>Sair</button>
      </div>}</>}
  </Session.Provider>;
}

export function InternalLogin({code,changing,close,lab}:{code?:string;changing?:boolean;close?:()=>void;lab?:boolean}){
  const session=useInternal();
  const [mode,modeSet]=useState(code?'reset':changing?'change':'login');
  const [email,setEmail]=useState(session.email);
  const [message,msg]=useState('');
  const [busy,setBusy]=useState(false);
  const password=['reset','change'].includes(mode);
  const titles:Record<string,string>={login:'Acesso interno Arckatech',forgot:'Recuperar senha',change:'Alterar senha',reset:'Criar nova senha',done:'Senha atualizada'};
  async function submit(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();
    const form=e.currentTarget;
    const values=new FormData(form);
    const senha=String(values.get('senha')||''),nova=String(values.get('nova')||'');
    if(password && nova!==values.get('confirm')){msg('As senhas não coincidem.');return}
    setBusy(true);msg('');
    try{
      if(mode==='forgot'){
        const r=await ApiClient.internalForgot(email);
        msg(r.mensagem);return;
      }
      if(password){
        const r=await ApiClient.internalPassword(code?{nova,code}:{email,senha,nova});
        if(r.status==='sucesso'){
          form.reset();modeSet('done');
          if(changing)session.exit();
        }
        msg(r.mensagem);return;
      }
      const r=await ApiClient.labLogin(email,senha);
      form.reset();
      if(r.trocar_senha){modeSet('change');msg(r.mensagem);return}
      if(!r.access_token){msg(r.mensagem||'Não foi possível entrar.');return}
      if(r.usuario && (r.usuario.tipo!=='ARCKATECH'||r.usuario.papel!=='ADM')){
        void ApiClient.labLogout(r.access_token);msg('Esta área exige uma conta ADM interna da Arckatech.');return;
      }
      session.enter(r.access_token,email,r.expires_in);
    }finally{setBusy(false)}
  }
  return <form key={mode} onSubmit={submit} style={{display:'grid',gap:12,maxWidth:440,margin:'20px auto',background:'var(--bg-card)',padding:24,borderRadius:14}}>
    <h2>{titles[mode]}</h2>
    {mode==='login' && <p>Use a conta de ADM interno da Arckatech.</p>}
    {message && <p role="status">{message}</p>}
    {!code && mode!=='done' && <input required className="form-input" aria-label="E-mail interno" placeholder="E-mail interno" type="email" autoComplete="username" readOnly={changing} value={email} onChange={e=>setEmail(e.target.value)}/>}
    {['login','change'].includes(mode) && <input required className="form-input" aria-label="Senha" placeholder={password?'Senha atual ou temporária':'Senha'} name="senha" type="password" autoComplete="current-password"/>}
    {password && <>
      <small>Use ao menos 12 caracteres e no máximo 72 bytes.</small>
      <input required className="form-input" aria-label="Nova senha" name="nova" type="password" minLength={12} placeholder="Nova senha" autoComplete="new-password"/>
      <input required className="form-input" aria-label="Confirmar nova senha" name="confirm" type="password" minLength={12} placeholder="Confirmar nova senha" autoComplete="new-password"/>
    </>}
    {mode!=='done' && <button className="btn btn-primary" disabled={busy}>{busy?'Aguarde…':password?'Salvar senha':mode==='forgot'?'Enviar link':lab?'Ver solicitações':'Entrar'}</button>}
    <button className="btn btn-secondary" type="button" disabled={busy} onClick={()=>{
      if(close){close();return}
      msg('');modeSet(mode==='login'?'forgot':'login');
    }}>{mode==='login'?'Esqueci minha senha':close?'Voltar ao painel':'Voltar ao login'}</button>
  </form>;
}
