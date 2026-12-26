import { dbStore } from './dbStore';
import type { DocumentIngestionSource } from '../types';

export const channels = ['TELEGRAM','WHATSAPP','PORTAL','API','TMS','SEFAZ'] as const;
export interface Contact {
  id:string; tenant:string; phone:string; name:string; chat?:number;
  status:'PENDENTE'|'ATIVO'|'REVOGADO'|'RECUSADO';
  by?:string; updated:string; notify?:boolean;
}
export interface ChannelBlock { tenant:string; owner:string; channel:string; by:string }
export function allowed(tenant:string, channel:DocumentIngestionSource) {
  return !dbStore.channelBlocks.some(b=>b.tenant===tenant && b.channel===channel);
}
