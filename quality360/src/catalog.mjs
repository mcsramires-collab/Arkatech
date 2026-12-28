export const catalog=[
  {id:'health',title:'API — disponibilidade e isolamento',group:'Infraestrutura',priority:'P0',mode:'http',expected:'HTTP 200 ONLINE; atestado de teste'},
  {id:'portal',title:'Portal — página de login',group:'Portais',priority:'P0',mode:'browser',expected:'Formulário de login acessível'},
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
const terms={health:/\b(api online|health|disponibilidade|infraestrutura|smoke)\b/,portal:/\b(portal|navegador|tela)\b/,activation:/\b(cadastro|ativacao|ativar|convite|e-mail|email|login)\b/,m2m:/\b(api|postman|integracao)\b/,rctrc:/\b(54|rctrc|rctr-c)\b/,rcdc:/\b(55|rcdc|rcd-c)\b/,dual:/54.*55|55.*54|dois ramos/,rcv:/\b(rc-v|rcv|viagem)\b/,duplicate:/duplic/,cnpj:/cnpj.*(errad|incorret|inval|recus)|recus.*cnpj/,lmi:/\b(lmi|limite|excedente)\b/,suspension:/suspens|suspender|reativa/,channel:/\b(flags?|bloqueio|bloquear|permissao|canal)\b/,import:/importa|multipart/,cancel:/cancel/,report:/relatorio|carteira|consulta/,telegram:/telegram/,isolation:/isolamento|outra empresa|multi.?cnpj/};
export function plan(text) {
  const t=normalize(String(text||'').slice(0,1000));
  if(/\b(todos|tudo|completo|360|regressao)\b/.test(t))return catalog.map(x=>x.id);
  if(/\b(smoke|rapido)\b/.test(t))return ['health','portal'];
  if(/\b(whatsapp|sefaz|robot|robo|extensao|migracao|carta de correcao|cobertura adicional)\b/.test(t))return [];
  return catalog.filter(x=>terms[x.id]?.test(t)).map(x=>x.id);
}
export function selection(ids) {
  if(!Array.isArray(ids)||!ids.length||ids.length>catalog.length||ids.some(x=>!catalog.some(c=>c.id===x))) throw new Error('Selecione casos do catálogo');
  return [...new Set(ids)];
}
