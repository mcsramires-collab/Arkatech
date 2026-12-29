// Em desenvolvimento o Vite fala direto com o backend local.
 // Em produção, sempre usamos same-origin (/api/...) e o Nginx do frontend atua como BFF,
 // injetando a chave interna no servidor. A credencial nunca entra no bundle do navegador.
const API_BASE_URL = import.meta.env.DEV
  ? (import.meta.env.VITE_API_URL || 'http://localhost:3000')
  : '';

export class ApiClient {
  private static async request(endpoint: string, options: RequestInit = {}) {
    const url = `${API_BASE_URL}${endpoint}`;
    const headers = {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    };

    try {
      const response = await fetch(url, { ...options, headers });
      const data = await response.json();
      return data;
    } catch (err: any) {
      console.error(`Erro na requisição ${endpoint}:`, err);
      return { status: 'erro', mensagem: 'Falha de conexão com a API Backend ARCKATECH.' };
    }
  }

  static internalPassword(body:{email?:string;senha?:string;nova:string;code?:string}) {
    return this.request('/api/v1/auth/internal/password',{method:'POST',body:JSON.stringify(body)});
  }

  static internalForgot(email:string) {
    return this.request('/api/v1/auth/internal/forgot',{method:'POST',body:JSON.stringify({email})});
  }

  static labLogin(email:string, senha:string) {
    return this.request('/api/v1/auth/backoffice-login', {method:'POST',body:JSON.stringify({email,senha})});
  }

  static labLogout(token:string) {
    return this.request('/api/v1/auth/backoffice-logout', {method:'POST',headers:{Authorization:'Bearer '+token}});
  }

  static labPhones(token:string, selected?:{id:string;tenant:string;cnpj:string;kind?:'link'|'analysis'|'management'}, action:'approve'|'reject'='approve') {
    const body=selected ? {action,id:selected.id,tenant:selected.tenant,cnpj:selected.cnpj,...(selected.kind&&selected.kind!=='link'?{kind:selected.kind}:{})} : {action:'list'};
    return this.request('/api/v1/admin/test-lab/bot-contacts', {
      method:'POST',headers:{Authorization:'Bearer '+token},body:JSON.stringify(body)
    });
  }

  // Gestão de acessos individuais: todas as chamadas exigem sessão pessoal do ADM.
  static accountCompanies(token:string) {
    return this.request('/api/v1/admin/account-users',{headers:{Authorization:'Bearer '+token}});
  }
  static accountUsers(token:string,tenantId:string) {
    return this.request('/api/v1/admin/account-users/'+encodeURIComponent(tenantId),{headers:{Authorization:'Bearer '+token}});
  }
  static createAccountUser(token:string,tenantId:string,body:object) {
    return this.request('/api/v1/admin/account-users/'+encodeURIComponent(tenantId),{method:'POST',headers:{Authorization:'Bearer '+token},body:JSON.stringify(body)});
  }
  static updateAccountUser(token:string,tenantId:string,userId:string,body:object) {
    return this.request('/api/v1/admin/account-users/'+encodeURIComponent(tenantId)+'/'+encodeURIComponent(userId),{method:'PUT',headers:{Authorization:'Bearer '+token},body:JSON.stringify(body)});
  }

  // Dashboard & Stats
  static getDashboardStats() {
    return this.request('/api/v1/admin/dashboard-stats');
  }

  // Auth Token
  static getToken(clientId: string, clientSecret: string) {
    return this.request('/api/v1/auth/token', {
      method: 'POST',
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret })
    });
  }

  // Averbação
  static averbarDocumento(token: string, ramo: string, xmlContent: string, supplementedVars?: any) {
    return this.request('/api/v1/averbar', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({ ramo, xml_content: xmlContent, supplemented_vars: supplementedVars })
    });
  }

  static getAverbacoes(token: string) {
    return this.request('/api/v1/averbacoes', {
      headers: { Authorization: `Bearer ${token}` }
    });
  }

  // Recuperação por Link/Token
  static getRecoverySession(recoveryToken: string) {
    return this.request(`/api/v1/averbar/recuperar/${recoveryToken}`);
  }

  static submitRecovery(recoveryToken: string, supplementedVars: Record<string, any>) {
    return this.request('/api/v1/averbar/recuperar', {
      method: 'POST',
      body: JSON.stringify({ recovery_token: recoveryToken, supplemented_vars: supplementedVars })
    });
  }

  // Admin - Tenants
  static getTenants() {
    return this.request('/api/v1/admin/tenants');
  }

  static createTenant(tenantData: any) {
    return this.request('/api/v1/admin/tenants', {
      method: 'POST',
      body: JSON.stringify(tenantData)
    });
  }

  static updateTenant(id: string, updates: any) {
    return this.request(`/api/v1/admin/tenants/${id}`, {
      method: 'PUT',
      body: JSON.stringify(updates)
    });
  }

  // Admin - Seguradoras & Corretoras
  static getInsurers() {
    return this.request('/api/v1/admin/insurers');
  }

  static getBrokers() {
    return this.request('/api/v1/admin/brokers');
  }

  // Admin - Fase 2 (Seguradora): cadastro de cliente com resolução de conflito
  static lookupTenantByCnpj(cnpj: string) {
    return this.request(`/api/v1/admin/tenants/lookup?cnpj=${encodeURIComponent(cnpj)}`);
  }

  static createInsurerClient(payload: any) {
    return this.request('/api/v1/admin/insurer-clients', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  static assumePolicy(tenantId: string, payload: any) {
    return this.request(`/api/v1/admin/insurer-clients/${tenantId}/assume-policy`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  // Admin - Fase 2: Coberturas Adicionais da Seguradora
  static getInsurerCoverages(insurerId?: string) {
    const qs = insurerId ? `?insurer_id=${insurerId}` : '';
    return this.request(`/api/v1/admin/insurer-coverages${qs}`);
  }

  static createInsurerCoverage(payload: any) {
    return this.request('/api/v1/admin/insurer-coverages', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  static updateInsurerCoverage(id: string, updates: any) {
    return this.request(`/api/v1/admin/insurer-coverages/${id}`, {
      method: 'PUT',
      body: JSON.stringify(updates)
    });
  }

  static deleteInsurerCoverage(id: string) {
    return this.request(`/api/v1/admin/insurer-coverages/${id}`, {
      method: 'DELETE'
    });
  }

  // Admin - Fase 2: Aprovações e Delegação
  static getApprovalRequests(insurerId?: string, status?: string) {
    const params = new URLSearchParams();
    if (insurerId) params.set('insurer_id', insurerId);
    if (status) params.set('status', status);
    const qs = params.toString() ? `?${params.toString()}` : '';
    return this.request(`/api/v1/admin/approval-requests${qs}`);
  }

  static resolveApprovalRequest(id: string, status: 'APROVADO' | 'REJEITADO', resolvedBy: string) {
    return this.request(`/api/v1/admin/approval-requests/${id}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ status, resolved_by: resolvedBy })
    });
  }

  static getDelegationPermissions(insurerId?: string, brokerId?: string) {
    const params = new URLSearchParams();
    if (insurerId) params.set('insurer_id', insurerId);
    if (brokerId) params.set('broker_id', brokerId);
    const qs = params.toString() ? `?${params.toString()}` : '';
    return this.request(`/api/v1/admin/delegation-permissions${qs}`);
  }

  static setDelegationPermissions(insurerId: string, brokerId: string, actions: { action: string; requires_approval: boolean }[]) {
    return this.request('/api/v1/admin/delegation-permissions', {
      method: 'PUT',
      body: JSON.stringify({ insurer_id: insurerId, broker_id: brokerId, actions })
    });
  }

  // Fase 4 - Visão Corretora
  static getBrokerClients(brokerId: string, insurerId?: string) {
    const qs = insurerId ? `&insurer_id=${insurerId}` : '';
    return this.request(`/api/v1/broker/clients?broker_id=${brokerId}${qs}`);
  }

  static getBrokerAverbacoes(brokerId: string, apenasRecusadas = false) {
    return this.request(`/api/v1/broker/averbacoes?broker_id=${brokerId}${apenasRecusadas ? '&apenas_recusadas=true' : ''}`);
  }

  static createBrokerClient(payload: any) {
    return this.request('/api/v1/broker/clients', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  static getBrokerRelatorio(brokerId: string) {
    return this.request(`/api/v1/broker/relatorio?broker_id=${brokerId}`);
  }

  // Fase 5 - Portal do Transportador
  static getActivationStatus(tenantId: string) {
    return this.request(`/api/v1/tenant/activation-status?tenant_id=${tenantId}`);
  }

  static getTenantPolicies(tenantId: string) {
    return this.request(`/api/v1/tenant/policies?tenant_id=${tenantId}`);
  }

  static getTenantAverbacoes(tenantId: string) {
    return this.request(`/api/v1/tenant/averbacoes?tenant_id=${tenantId}`);
  }

  static getRecoveryPendentes(tenantId: string) {
    return this.request(`/api/v1/tenant/recovery-pendentes?tenant_id=${tenantId}`);
  }

  static corrigirRecoveryNoPortal(token: string, supplementedVars: Record<string, string>) {
    return this.request(`/api/v1/tenant/recovery/${token}/corrigir`, {
      method: 'POST',
      body: JSON.stringify({ supplemented_vars: supplementedVars })
    });
  }

  static getTenantNotificationPreferences(tenantUserId: string) {
    return this.request(`/api/v1/tenant/notification-preferences?tenant_user_id=${tenantUserId}`);
  }

  static setTenantNotificationPreference(tenantUserId: string, canal: string, ativo: boolean) {
    return this.request('/api/v1/tenant/notification-preferences', {
      method: 'PUT',
      body: JSON.stringify({ tenant_user_id: tenantUserId, canal, ativo })
    });
  }

  // Fase 6 - Visão Empresa (ADM/Agente)
  static getInternalTenants() {
    return this.request('/api/v1/internal/tenants');
  }

  static provisionInsurer(payload: { cnpj: string; razao_social: string; nome_fantasia?: string }) {
    return this.request('/api/v1/internal/insurers', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  static getInternalUsers(token:string) {
    return this.request('/api/v1/internal/users',{headers:{Authorization:'Bearer '+token}});
  }

  static createInternalUser(token:string,payload: { nome: string; email: string; role: 'ADM' | 'AGENTE'; rbac_profile_id?: string }) {
    return this.request('/api/v1/internal/users', {
      headers:{Authorization:'Bearer '+token},
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  static getGlobalRelatorio() {
    return this.request('/api/v1/internal/relatorio');
  }

  // Admin - Apólices & Regras
  static getPolicies() {
    return this.request('/api/v1/admin/policies');
  }

  static createPolicy(policyData: any) {
    return this.request('/api/v1/admin/policies', {
      method: 'POST',
      body: JSON.stringify(policyData)
    });
  }

  static updatePolicy(id: string, updates: any) {
    return this.request(`/api/v1/admin/policies/${id}`, {
      method: 'PUT',
      body: JSON.stringify(updates)
    });
  }

  static getPolicyRules() {
    return this.request('/api/v1/admin/policy-rules');
  }

  static createPolicyRule(ruleData: any) {
    return this.request('/api/v1/admin/policy-rules', {
      method: 'POST',
      body: JSON.stringify(ruleData)
    });
  }

  static updatePolicyRule(id: string, updates: any) {
    return this.request(`/api/v1/admin/policy-rules/${id}`, {
      method: 'PUT',
      body: JSON.stringify(updates)
    });
  }

  static deletePolicyRule(id: string) {
    return this.request(`/api/v1/admin/policy-rules/${id}`, {
      method: 'DELETE'
    });
  }

  static deletePolicy(id: string) {
    return this.request(`/api/v1/admin/policies/${id}`, {
      method: 'DELETE'
    });
  }

  // Admin - Regras de Obrigatoriedade por Tipo de Documento (padrão Sefaz)
  static getDocumentRules(tipoDocumento?: string) {
    const qs = tipoDocumento ? `?tipo_documento=${tipoDocumento}` : '';
    return this.request(`/api/v1/admin/document-rules${qs}`);
  }

  static createDocumentRule(ruleData: any) {
    return this.request('/api/v1/admin/document-rules', {
      method: 'POST',
      body: JSON.stringify(ruleData)
    });
  }

  static updateDocumentRule(id: string, updates: any) {
    return this.request(`/api/v1/admin/document-rules/${id}`, {
      method: 'PUT',
      body: JSON.stringify(updates)
    });
  }

  static deleteDocumentRule(id: string) {
    return this.request(`/api/v1/admin/document-rules/${id}`, {
      method: 'DELETE'
    });
  }

  // Admin - Response Templates Editáveis
  static getTemplates() {
    return this.request('/api/v1/admin/templates');
  }

  static updateTemplate(id: string, textoCustomizado: string) {
    return this.request(`/api/v1/admin/templates/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ texto_customizado: textoCustomizado })
    });
  }

  // MOCK Generator
  static generateMock(payload: {
    tenant_id: string;
    tipo_doc?: string;
    policy_id?: string;
    incluir_variaveis_apolice?: boolean;
    omitir_obrigatorias?: string[];
  }) {
    return this.request('/api/v1/admin/mock/generate', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  // Importação em lote de XMLs para validar averbação/recusa
  static async importarLote(tenantId: string, ramo: string, arquivos: FileList | File[]) {
    const formData = new FormData();
    formData.append('tenant_id', tenantId);
    formData.append('ramo', ramo);
    Array.from(arquivos).forEach((f) => formData.append('arquivos', f));

    try {
      const response = await fetch(`${API_BASE_URL}/api/v1/admin/importar-lote`, {
        method: 'POST',
        body: formData
      });
      return await response.json();
    } catch (err: any) {
      return { status: 'erro', mensagem: 'Falha de conexão ao importar o lote.' };
    }
  }

  // Relatório por cliente ou conjunto de clientes
  static getRelatorio(tenantIds: string[] = []) {
    const qs = tenantIds.length > 0 ? `?tenant_ids=${tenantIds.join(',')}` : '';
    return this.request(`/api/v1/admin/relatorio${qs}`);
  }

  // Documentação da API
  static getApiDocs() {
    return this.request('/api/v1/admin/docs');
  }

  // Laboratório de Testes
  static getTestLabCatalog() {
    return this.request('/api/v1/admin/test-lab/catalog');
  }

  static getTestLabCatalogAudit() {
    return this.request('/api/v1/admin/test-lab/catalog-audit');
  }

  static getTestLabStudioCapabilities() {
    return this.request('/api/v1/admin/test-lab/studio/capabilities');
  }

  static previewTestLabStudio(payload: any) {
    return this.request('/api/v1/admin/test-lab/studio/preview', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  static executeTestLabStudio(payload: any) {
    return this.request('/api/v1/admin/test-lab/studio/execute', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  static planTestLab(payload: any) {
    return this.request('/api/v1/admin/test-lab/plan', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  static executeTestLab(payload: any) {
    return this.request('/api/v1/admin/test-lab/execute', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
  }

  static getTestLabRuns(limit = 25) {
    return this.request(`/api/v1/admin/test-lab/runs?limit=${limit}`);
  }

  static getTestLabRun(id: string) {
    return this.request(`/api/v1/admin/test-lab/runs/${encodeURIComponent(id)}`);
  }

  static rerunTestLabFailed(id: string) {
    return this.request(`/api/v1/admin/test-lab/runs/${encodeURIComponent(id)}/rerun-failed`, {
      method: 'POST'
    });
  }

  static async downloadTestLabCsv(id: string) {
    const response = await fetch(
      `${API_BASE_URL}/api/v1/admin/test-lab/runs/${encodeURIComponent(id)}/export.csv`
    );
    if (!response.ok) {
      throw new Error('Não foi possível exportar o relatório do Laboratório.');
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `arckatech-test-lab-${id}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  // Batch Simulator Multi-Cliente
  static executeBatchSimulation(simData: any) {
    return this.request('/api/v1/admin/simulador/executar', {
      method: 'POST',
      body: JSON.stringify(simData)
    });
  }

  static getBatchHistory() {
    return this.request('/api/v1/admin/simulador/historico');
  }

  // Expurgo
  static purgeTestData(dias: number = 30) {
    return this.request('/api/v1/admin/expurgo', {
      method: 'POST',
      body: JSON.stringify({ dias })
    });
  }
}
