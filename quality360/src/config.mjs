export class Blocked extends Error {}
export class Failure extends Error {}
export const need = (condition, message) => { if (!condition) throw new Blocked(message); };
export const check = (condition, message) => { if (!condition) throw new Failure(message); };
export function config(e=process.env) {
  const origin = (key) => {
    if (!e[key]) return '';
    const u=new URL(e[key]);
    if (u.protocol!=='https:' || u.username || u.password || u.pathname!=='/' || u.search || u.hash)
      throw new Error(key+' exige uma origem HTTPS sem caminho, usuário ou senha');
    return u.origin;
  };
  const c={
    api:origin('QUALITY_API_URL'), portal:origin('QUALITY_PORTAL_URL'), insurerPortal:origin('QUALITY_INSURER_PORTAL_URL'),
    targetKey:e.QUALITY360_TARGET_KEY, adminToken:e.QUALITY_DASHBOARD_TOKEN,
    insurerEmail:e.QUALITY_INSURER_EMAIL, insurerPassword:e.QUALITY_INSURER_PASSWORD,
    brokerId:e.QUALITY_BROKER_ID, insurerId:e.QUALITY_INSURER_ID,
    m2mId:e.QUALITY_M2M_CLIENT_ID, m2mSecret:e.QUALITY_M2M_CLIENT_SECRET, m2mCnpj:e.QUALITY_M2M_CNPJ,
    emailTemplate:e.QUALITY_EMAIL_TEMPLATE, imapHost:e.QUALITY_IMAP_HOST, imapUser:e.QUALITY_IMAP_USER,
    imapPassword:e.QUALITY_IMAP_PASSWORD, mailFrom:e.QUALITY_EMAIL_FROM,
    tgApiId:Number(e.QUALITY_TELEGRAM_API_ID), tgApiHash:e.QUALITY_TELEGRAM_API_HASH,
    tgSession:e.QUALITY_TELEGRAM_SESSION, tgBot:e.QUALITY_TELEGRAM_TARGET,
    controlToken:e.QUALITY_CONTROL_BOT_TOKEN, controlChats:(e.QUALITY_CONTROL_CHAT_IDS||'').split(',').map(s=>s.trim()).filter(x=>/^\d+$/.test(x)),
    dir:e.QUALITY_DATA_DIR||'./data', schedule:e.QUALITY_SCHEDULE==='true', scheduleUi:e.QUALITY_UI_SCHEDULE==='true',
    targetEnabled:e.QUALITY_TARGET_ENABLED==='true', port:Number(e.PORT||3000),
    browser:e.QUALITY_BROWSER!=='false', browserRemote:e.QUALITY_BROWSER_REMOTE==='true',
    browserWorkerToken:e.QUALITY_BROWSER_WORKER_TOKEN, browserControl:origin('QUALITY_BROWSER_CONTROL_URL')
  };
  return c;
}
export async function request(c,path,{method='GET',token,body,form}={}) {
  need(c.api,'URL da API não configurada');
  check(path.startsWith('/')&&!path.startsWith('//'),'Rota inválida');
  const res=await fetch(c.api+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},body:form??(body?JSON.stringify(body):undefined),redirect:'error',signal:AbortSignal.timeout(45000)});
  const data=await res.json().catch(()=>({}));
  return {http:res.status,data};
}
export async function guard(c, fn=fetch) {
  need(c.targetEnabled && c.api && c.targetKey?.length>=32,'Alvo de homologação não habilitado; configure chave exclusiva e QUALITY_TARGET_ENABLED');
  let r;
  try {r=await fn(c.api+'/quality360-target',{headers:{'x-quality360-target-key':c.targetKey},redirect:'error',signal:AbortSignal.timeout(12000)});}
  catch {throw new Blocked('Não foi possível confirmar isolamento da API');}
  const d=await r.json().catch(()=>({}));
  const reasons={
    HOMOLOGATION_DISABLED:'API: QUALITY360_HOMOLOGATION precisa ser true.',
    TELEGRAM_ENV_NOT_TEST:'API: TELEGRAM_ENV precisa ser teste.',
    NON_TEST_TRANSPORTERS:'API: há transportador fora de teste. Revise os cadastros e use base dedicada; nenhuma operação será realizada.',
    TARGET_KEY_INVALID:'API: chave dedicada ausente ou inválida.'
  };
  if(r.status===409&&d.protocol===1&&Object.hasOwn(reasons,d.code))throw new Blocked(reasons[d.code]);
  if(r.status===404)throw new Blocked('API: endpoint de atestado indisponível ou chave divergente. Confira deploy e QUALITY360_TARGET_KEY nos dois serviços.');
  need(r.ok && d.protocol===1 && d.environment==='teste' && d.isolated===true,'API sem atestado de homologação (HTTP '+r.status+'); nenhuma operação será realizada');
}
export async function success(c,path,options) {
  const r=await request(c,path,options);
  check(r.http>=200 && r.http<300 && r.data.status==='sucesso', 'Resposta inesperada na operação: HTTP '+r.http+' / '+safeCode(r.data.codigo));
  return r.data;
}
export const safeCode=(v)=> typeof v==='string'&&/^[A-Z0-9_-]{1,60}$/.test(v)?v:'SEM_CODIGO';

