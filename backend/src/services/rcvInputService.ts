import type { RCVInputContextDTO, RCVNormalizedInputContext, RCVPolicyConfigVersion, RCVTipoDocumentoAceito, TipoDocumento } from '../types';
import type { ParsedDocumentData } from './xmlParser';
import { RCVMethodBService, parseCanonicalBoarding } from './rcvMethodB';
import { RCVTransportService } from './rcvTransportService';

const UFS = new Set('AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO EX'.split(' '));
export function validRcvUf(value: unknown): boolean {
  return typeof value === 'string' && UFS.has(value.trim().toUpperCase());
}
export function rcvDocumentLabel(type: TipoDocumento): RCVTipoDocumentoAceito | undefined {
  return type === 'CTE' ? 'CT-e' : type === 'NFE' ? 'NF-e' : type === 'MDFE' ? 'MDF-e' : undefined;
}
function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}
function list(value: unknown): string[] | undefined {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string').map(v => v.trim()).filter(Boolean);
  return text(value)?.split('|').map(v => v.trim()).filter(Boolean);
}
function explicitTag(value: unknown): boolean | undefined {
  return value === true || value === '1' ? true : value === false || value === '0' ? false : undefined;
}

/** Contrato próprio, não modifica/assina XML fiscal. Metadados de MDF-e nativo têm precedência. */
export function resolveRcvInput(parsed: ParsedDocumentData, input?: RCVInputContextDTO): RCVInputContextDTO {
  const source = parsed.rcvInput;
  const t = parsed.tagsMap;
  const value = <K extends keyof RCVInputContextDTO>(key: K): RCVInputContextDTO[K] | undefined => input?.[key] ?? source?.[key];
  const boarding = text(value('boarding_datetime')) ?? text(t.ARCKATECH_EMBARQUE);
  const transport = text(value('transport_type')) ?? text(t.ARCKATECH_TRANSPORTE);
  const resolved: RCVInputContextDTO = {
    boarding_datetime: boarding,
    transport_type: transport as RCVInputContextDTO['transport_type'],
    plates: list(value('plates')) ?? list(t.ARCKATECH_PLACAS),
    drivers: list(value('drivers')) ?? list(t.ARCKATECH_MOTORISTAS),
    rcv_tag: explicitTag(value('rcv_tag')) ?? explicitTag(t.ARCKATECH_RCV)
  };
  if (parsed.tipoDocumento === 'MDFE') {
    // MOC MDF-e: ide/dhIniViagem (horário previsto), ide/tpEmit=2 (carga própria),
    // ide/tpTransp 1=ETC, 2=TAC, 3=CTC. Nenhum fallback de emissão ou metadado externo.
    resolved.boarding_datetime = text(parsed.mdfeBoardingDatetime);
    const mapping: Record<string, RCVInputContextDTO['transport_type']> = {'1':'ETC','2':'TAC','3':'CTC'};
    resolved.transport_type = String(parsed.mdfeTpEmit) === '2' ? 'Transporte Próprio' : mapping[String(parsed.mdfeTpTransp)];
  }
  return resolved;
}
export type RcvEligibility = { ok: true; context: RCVNormalizedInputContext } |
  { ok: false; code: string; context: RCVNormalizedInputContext; replacements?: Record<string,string> };

export function validateRcvInput(parsed: ParsedDocumentData, input: RCVInputContextDTO, config: RCVPolicyConfigVersion, attemptedAt: string): RcvEligibility {
  const label = rcvDocumentLabel(parsed.tipoDocumento);
  if (!label || !config.documentos_aceitos.includes(label)) return {ok:false,code:'ERR-RCV-054-DOCUMENTO',context:{}};
  if (!validRcvUf(parsed.ufOrigem) || !validRcvUf(parsed.ufDestino)) return {ok:false,code:'ERR-RCV-049-UF',context:{}};
  const mdfe = parsed.tipoDocumento === 'MDFE';
  if (!mdfe && config.exigir_tag_rcv && input.rcv_tag !== true) return {ok:false,code:'ERR-RCV-033-TAG',context:{}};
  if (!mdfe && config.modo === 'automatico') {
    // Autorização ausente admite fallback; autorização presente porém inválida não.
    const primary = config.referencia === 'sefaz' && parsed.dataAutorizacaoSefaz
      ? parsed.dataAutorizacaoSefaz : parsed.dataEmissao;
    if (typeof primary !== 'string' || !parseCanonicalBoarding(primary)) return {ok:false,code:'ERR-RCV-008-HORARIO',context:{}};
  }
  const transport = RCVTransportService.validate(input, mdfe ? {...config, exigir_tag_transporte: true} : config);
  if (!transport.ok) return {ok:false,code:transport.code,context:transport.context};
  if (mdfe || config.modo === 'embarque') {
    const validate = RCVMethodBService.validate(input, config, attemptedAt, mdfe);
    const context = {...transport.context,...validate.context};
    if (!validate.ok) return {ok:false,code:validate.code,context,replacements:{DATA_EMBARQUE: context.boarding_input_raw ?? 'não informada', PRAZO_LIMITE: validate.deadline_iso ?? 'não aplicável'}};
    return {ok:true,context};
  }
  return {ok:true,context:transport.context};
}
