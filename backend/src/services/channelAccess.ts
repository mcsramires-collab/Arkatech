import { dbStore } from './dbStore';
import type { DocumentIngestionSource, Tenant } from '../types';
import { sameCnpj } from '../utils/cnpj';

export const channels = ['TELEGRAM','WHATSAPP','PORTAL','API','TMS','SEFAZ'] as const;
export interface Contact {
  id:string; tenant:string; phone:string; name:string; chat?:number;
  status:'PENDENTE'|'ATIVO'|'REVOGADO'|'RECUSADO';
  by?:string; updated:string; notify?:boolean; notifyAttemptAt?:number;
}
export interface ChannelBlock { tenant:string; owner:string; channel:string; by:string }
export function allowed(tenant:string, channel:DocumentIngestionSource) {
  return !dbStore.channelBlocks.some(b=>b.tenant===tenant && b.channel===channel);
}

export type TelegramEnvironment = 'teste'|'producao';
export interface TelegramCompanyRequest {
  id:string; ambiente:TelegramEnvironment; cnpj:string; phone:string; name:string; chat:number;
  status:'PENDENTE'|'ATIVO'|'RECUSADO';
  created:string; updated:string; by?:string; resolvedTenant?:string; notify?:boolean; notifyAttemptAt?:number;
}
export function telegramEnvironment():TelegramEnvironment {
  return process.env.TELEGRAM_ENV==='producao'?'producao':'teste';
}
export function telegramTenantEligible(t:Tenant, ambiente=telegramEnvironment()) {
  return t.role==='TRANSPORTADOR' && t.status==='ATIVO' && !!t.conta_ativada &&
    t.ambiente===ambiente && allowed(t.id,'TELEGRAM');
}

// Exact principal or explicitly active additional registration; never infer by root.
export function matchesTelegramCompany(t:Tenant,cnpj:string){
  return sameCnpj(t.cnpj,cnpj)||dbStore.tenantCnpjsAdicionais.some(c=>c.tenant_id===t.id&&c.status==='ATIVO'&&sameCnpj(c.cnpj,cnpj));
}
