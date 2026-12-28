import type { Averbacao, Policy, RCVTrip, RCVTripDocumentLink, RCVTripEvent, Tenant } from '../types';

export interface RCVTripPublication {
  id: string;
  trip_id: string;
  version: number;
  insurer_id: string;
  payload: {
    schema_version: '1.0';
    event_id: string;
    trip: RCVTrip;
    previous_version?: number;
    billing: { competence?: string; previous_competence?: string; active_trip: boolean; active_documents: number; adjustment_only: true };
    documents: Array<{ link_id: string; document_key: string; document_type: string; status: string; protocolo?: string; valor_considerado?: number }>;
    event_ids: string[];
  };
  status: 'PENDING' | 'SENDING' | 'RETRY' | 'BLOCKED_CONFIG' | 'CONFIRMED';
  attempts: number;
  next_attempt_at?: string;
  last_error?: string;
  confirmed_at?: string;
}

interface PublicationStore {
  rcvPublications: RCVTripPublication[];
  rcvTrips: RCVTrip[];
  rcvTripDocumentLinks: RCVTripDocumentLink[];
  rcvTripEvents: RCVTripEvent[];
  policies: Policy[];
  tenants: Tenant[];
  averbacoes: Averbacao[];
  persist(): void;
}

/** Captura imutável, no mesmo snapshot do domínio. Versões publicadas não são sobrescritas. */
export function captureRcvPublications(store: PublicationStore, only?: RCVTrip): void {
  for (const trip of only ? [only] : store.rcvTrips) {
    if (!trip.initial_published_at) continue;
    const id = `rcv-trip:${trip.id}:${trip.version}`;
    if (store.rcvPublications.some(p=>p.id === id)) continue;
    const policy = store.policies.find(p=>p.id===trip.policy_id && p.tenant_id===trip.tenant_id);
    const tenant = store.tenants.find(t=>t.id===trip.tenant_id);
    if (!policy || tenant?.ambiente !== 'producao') continue;
    const links = store.rcvTripDocumentLinks.filter(l=>l.trip_id===trip.id && l.tenant_id===trip.tenant_id && l.policy_id===trip.policy_id);
    const ids = [...links.map(l=>l.averbacao_id), ...(trip.manifest_averbacao_id ? [trip.manifest_averbacao_id] : [])];
    // Nunca despacha massa de homologação ou uma viagem sem prova de aceite externo.
    if (!ids.length || ids.some(id => {
      const a=store.averbacoes.find(a=>a.id===id && a.tenant_id===trip.tenant_id);
      return !a || a.tp_amb_sefaz===2 || !a.protocolo_seguradora;
    })) continue;
    const prior = store.rcvPublications.filter(p=>p.trip_id===trip.id).sort((a,b)=>b.version-a.version)[0];
    if (prior && prior.version>=trip.version) continue;
    store.rcvPublications.push({
      id, trip_id:trip.id, version:trip.version, insurer_id:policy.insurer_id, status:'PENDING', attempts:0,
      payload: {
        schema_version:'1.0', event_id:id, trip:structuredClone(trip), previous_version:prior?.version,
        billing:{ competence:trip.billing_competence, previous_competence:prior?.payload.billing.competence,
          active_trip:trip.status==='FECHADA', active_documents:links.filter(l=>l.status==='VIGENTE').length, adjustment_only:true },
        documents:links.map(l=>{
          const a=store.averbacoes.find(a=>a.id===l.averbacao_id);
          return {link_id:l.id,document_key:l.document_key,document_type:l.document_type,status:l.status,
            protocolo:a?.protocolo_seguradora,valor_considerado:a?.valor_considerado_averbacao};
        }),
        event_ids:store.rcvTripEvents.filter(e=>e.trip_id===trip.id && e.trip_version===trip.version).map(e=>e.id)
      }
    });
  }
}

let running = false;
export async function processRcvPublications(store: PublicationStore, limit=20): Promise<{confirmed:number; retried:number; blocked:number}> {
  const result={confirmed:0,retried:0,blocked:0};
  if (running) return result;
  running=true;
  try {
    captureRcvPublications(store);
    store.persist();
    const outstanding=store.rcvPublications.filter(p=>p.status!=='CONFIRMED').sort((a,b)=>a.version-b.version);
    const earliest=new Map<string,RCVTripPublication>();
    for(const p of outstanding) if(!earliest.has(p.trip_id)) earliest.set(p.trip_id,p);
    const due=[...earliest.values()].filter(p=>!p.next_attempt_at || Date.parse(p.next_attempt_at)<=Date.now()).slice(0,Math.max(1,Math.min(100,limit)));
    for(const item of due) {
      const suffix=item.insurer_id.toUpperCase().replace(/[^A-Z0-9]/g,'_');
      const url=process.env['RCV_TRIP_ADAPTER_URL_'+suffix], token=process.env['RCV_TRIP_ADAPTER_TOKEN_'+suffix];
      if (!url || !token) {
        item.status='BLOCKED_CONFIG'; item.last_error='Adapter de viagem não configurado para a seguradora.';
        item.next_attempt_at=new Date(Date.now()+60_000).toISOString(); result.blocked++; store.persist(); continue;
      }
      item.status='SENDING'; item.attempts++; item.next_attempt_at=undefined; store.persist();
      try {
        const res=await fetch(url,{method:'POST',headers:{'content-type':'application/json','authorization':'Bearer '+token,'idempotency-key':item.id},
          body:JSON.stringify(item.payload),signal:AbortSignal.timeout(15000),redirect:'error'});
        const response=await res.json() as {accepted?:boolean;event_id?:string;version?:number};
        if(!res.ok || response.accepted!==true || response.event_id!==item.id || response.version!==item.version) {
          throw new Error('Sem ACK compatível da versão RC-V (HTTP '+res.status+').');
        }
        item.status='CONFIRMED'; item.confirmed_at=new Date().toISOString(); item.last_error=undefined;
        result.confirmed++;
      } catch {
        item.status='RETRY'; item.last_error='Envio não confirmado; repetir com a mesma chave de idempotência.';
        item.next_attempt_at=new Date(Date.now()+Math.min(15*60_000,30_000*2**Math.min(item.attempts-1,5))).toISOString();
        result.retried++;
      }
      store.persist();
    }
  } finally { running=false; }
  return result;
}
