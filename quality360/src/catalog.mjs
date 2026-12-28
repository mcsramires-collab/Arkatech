export const catalog=[
  {id:'health',title:'API — disponibilidade e isolamento',group:'Infraestrutura',priority:'P0',mode:'http',expected:'HTTP 200 ONLINE; atestado de teste'},
  {id:'portal',title:'Portal — página de login',group:'Portais',priority:'P0',mode:'browser',expected:'Formulário de login acessível'},
  {id:'insurer-smoke',title:'Seguradora — página de login corporativo',group:'Portais',priority:'P0',mode:'browser',expected:'Formulário de login corporativo acessível'},
  {id:'insurer-login',title:'Seguradora — login corporativo real',group:'Portais',priority:'P0',mode:'browser+HTTP',expected:'Sessão de seguradora e carteira acessível'},
  {id:'insurer-create',title:'Seguradora — cadastro visual → convite → Cargo Portal',group:'Cadastro',priority:'P0',mode:'browser+IMAP+HTTP',expected:'Wizard real, apólice 54 persistida, convite recebido e segurado ativado'},
  {id:'insurer-policy-55',title:'Seguradora — nova apólice 55 pela interface',group:'Cadastro',priority:'P0',mode:'browser+HTTP',expected:'Apólice 55 e condições confirmadas na API'},
  {id:'insurer-policy-59',title:'Seguradora — nova apólice RC-V pela interface',group:'Cadastro',priority:'P0',mode:'browser+HTTP',expected:'Apólice 59 e condições confirmadas na API'},
  {id:'insurer-channel',title:'Seguradora — bloquear e liberar canal API pela interface',group:'Regras',priority:'P0',mode:'browser+HTTP',expected:'Bloqueio visual impede averbação e liberação permite'},
  {id:'insurer-suspension',title:'Seguradora — suspender e reativar apólice pela interface',group:'Regras',priority:'P0',mode:'browser+HTTP',expected:'Suspensão visual causa ERR-4017 e reativação permite averbação'},
  {id:'insurer-report',title:'Seguradora — consultar documento averbado pela interface',group:'Relatórios',priority:'P0',mode:'browser+HTTP',expected:'Mesmo documento averbado na API e na tabela visual filtrada'},
  {id:'insurer-refusal',title:'Seguradora — consultar documento recusado pela interface',group:'Relatórios',priority:'P0',mode:'browser+HTTP',expected:'Recusa por LMG persistida e localizada na tabela visual'},
  {id:'cargo-report',title:'Segurado — consultar documento averbado pela interface',group:'Relatórios',priority:'P0',mode:'browser+HTTP',expected:'Chave e status Averbado encontrados no Cargo Portal'},
  {id:'cargo-refusal',title:'Segurado — consultar documento recusado pela interface',group:'Relatórios',priority:'P0',mode:'browser+HTTP',expected:'Número e motivo de recusa encontrados no Cargo Portal'},
  {id:'activation',title:'Cadastro → e-mail → ativação → login',group:'Cadastro',priority:'P0',mode:'browser+IMAP+HTTP',expected:'Convite recebido, senha definida, vínculo autenticado'},
  {id:'m2m',title:'API — autenticação client_id/client_secret',group:'Canais',priority:'P0',mode:'HTTP',expected:'Token de integração de teste, envio e consulta do mesmo protocolo'},
  {id:'rctrc',title:'Ramo 54 / RCTR-C',group:'Averbação',priority:'P0',mode:'HTTP',expected:'Sucesso e protocolo, persistência na consulta'},
  {id:'rcdc',title:'Ramo 55 / RCDC',group:'Averbação',priority:'P0',mode:'HTTP',expected:'Sucesso e protocolo do ramo 55'},
  {id:'dual',title:'Ramos 54 + 55 — registros separados',group:'Averbação',priority:'P0',mode:'HTTP',expected:'Envio 55 gera registros distintos 54 e 55'},
  {id:'rcv',title:'RC-V — aceite e viagem',group:'Averbação',priority:'P0',mode:'HTTP',expected:'Sucesso RC-V e viagem vinculada'},
  {id:'duplicate',title:'Duplicidade de documento',group:'Regras',priority:'P0',mode:'HTTP',expected:'Não emitir segunda averbação idêntica'},
  {id:'cnpj',title:'Recusa por CNPJ incorreto',group:'Regras',priority:'P0',mode:'HTTP',expected:'Não averbar com CNPJ incompatível'},
  {id:'lmi',title:'Valor acima do LMI',group:'Regras',priority:'P0',mode:'HTTP',expected:'ERR-4010, sem sucesso'},
  {id:'suspension',title:'Suspensão e reativação de apólice',group:'Regras',priority:'P0',mode:'HTTP',expected:'ERR-4017 durante suspensão, sucesso após reativação'},
  {id:'channel',title:'Bloqueio e liberação do canal API',group:'Regras',priority:'P0',mode:'HTTP',expected:'CHANNEL_BLOCKED e sucesso após liberar'},
  {id:'import',title:'Importação multipart do portal',group:'Canais',priority:'P0',mode:'HTTP',expected:'Um documento aceito, sem erros'},
  {id:'cancel',title:'Cancelamento fiscal',group:'Averbação',priority:'P0',mode:'HTTP',expected:'Cancelamento aceito e visível na consulta'},
  {id:'report',title:'Consulta na carteira da seguradora',group:'Relatórios',priority:'P0',mode:'HTTP',expected:'Mesmo identificador na visão segurado/seguradora'},
  {id:'telegram',title:'Telegram real: contato → vínculo → aprovação → XML → consulta → revogação',group:'Canais',priority:'P0',mode:'MTProto+HTTP',expected:'Aprovação notificada e XML averbado; após revogar não averba'},
  {id:'isolation',title:'Isolamento entre empresas',group:'Segurança',priority:'P0',mode:'HTTP',expected:'Outro segurado não enxerga nem cancela documento'},
];
const normalize=s=>s.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase();
const terms={'cargo-report':/(segurado|cargo).*consulta|consulta.*(segurado|cargo)/,'cargo-refusal':/(segurado|cargo).*recus|recus.*(segurado|cargo)/,'insurer-smoke':/seguradora.*(smoke|tela|pagina)|smoke.*seguradora/,'insurer-login':/seguradora.*login|login.*seguradora/,'insurer-create':/seguradora.*cadastro|cadastro.*seguradora/,'insurer-policy-55':/seguradora.*55|55.*seguradora/,'insurer-policy-59':/seguradora.*(59|rcv|rc-v)|(59|rcv|rc-v).*seguradora/,'insurer-channel':/seguradora.*(canal|flag|bloque)|(?:canal|flag|bloque).*seguradora/,'insurer-suspension':/seguradora.*(suspens|suspend|reativ)|(?:suspens|suspend|reativ).*seguradora/,'insurer-report':/seguradora.*consulta|consulta.*seguradora/,'insurer-refusal':/seguradora.*recus|recus.*seguradora/,health:/\b(api online|health|disponibilidade|infraestrutura|smoke)\b/,portal:/\b(portal|navegador|tela)\b/,activation:/\b(cadastro|ativacao|ativar|convite|e-mail|email|login)\b/,m2m:/\b(api|postman|integracao)\b/,rctrc:/\b(54|rctrc|rctr-c)\b/,rcdc:/\b(55|rcdc|rcd-c)\b/,dual:/54.*55|55.*54|dois ramos/,rcv:/\b(rc-v|rcv|viagem)\b/,duplicate:/duplic/,cnpj:/cnpj.*(errad|incorret|inval|recus)|recus.*cnpj/,lmi:/\b(lmi|limite|excedente)\b/,suspension:/suspens|suspender|reativa/,channel:/\b(flags?|bloqueio|bloquear|permissao|canal)\b/,import:/importa|multipart/,cancel:/cancel/,report:/relatorio|carteira|consulta/,telegram:/telegram/,isolation:/isolamento|outra empresa|multi.?cnpj/};
export function plan(text) {
  const t=normalize(String(text||'').slice(0,1000));
  if(/\b(todos|tudo|completo|360|regressao)\b/.test(t))return catalog.map(x=>x.id);
  if(/\b(smoke|rapido)\b/.test(t))return /seguradora/.test(t)?['health','insurer-smoke']:['health','portal'];
  if(/\b(whatsapp|sefaz|robot|robo|extensao|migracao|carta de correcao|cobertura adicional)\b/.test(t))return [];
  return catalog.filter(x=>terms[x.id]?.test(t)).map(x=>x.id);
}
export function selection(ids) {
  if(!Array.isArray(ids)||!ids.length||ids.length>catalog.length||ids.some(x=>!catalog.some(c=>c.id===x))) throw new Error('Selecione casos do catálogo');
  return [...new Set(ids)];
}
