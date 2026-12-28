import type {
  RCVBoardingAudit,
  RCVInputContextDTO,
  RCVNormalizedInputContext,
  RCVPolicyConfigVersion
} from '../types';
import { isCnpjDvValid, normalizeCnpj } from '../utils/cnpj';
import { normalizeCanonicalTransport } from './rcvTransportService';

const ZONE = 'America/Sao_Paulo';

type DateTimeParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  millisecond: number;
};

export type RCVMethodBValidation =
  | {
      ok: true;
      context: RCVNormalizedInputContext;
      boarding_ms: number;
    }
  | {
      ok: false;
      code:
        | 'ERR-RCV-046'
        | 'ERR-RCV-047'
        | 'ERR-RCV-055-PLACA'
        | 'ERR-RCV-055-MOTORISTA';
      message: string;
      context: RCVNormalizedInputContext;
      deadline_iso?: string;
    };

type NormalizedValues = {
  valid: string[];
  invalid: string[];
};

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function normalizePlateValues(values: string[] | undefined): NormalizedValues {
  const valid: string[] = [];
  const invalid: string[] = [];

  for (const rawValue of Array.isArray(values) ? values : []) {
    const raw = String(rawValue ?? '').trim();
    if (!raw) continue;
    // RF-RCV-055: remove hífen/espaços e converte para maiúsculas.
    const normalized = raw.toUpperCase().replace(/[\s-]+/g, '');
    const isOldBrazilian = /^[A-Z]{3}\d{4}$/.test(normalized);
    const isMercosur = /^[A-Z]{3}\d[A-Z]\d{2}$/.test(normalized);
    if (isOldBrazilian || isMercosur) valid.push(normalized);
    else invalid.push(raw);
  }

  return { valid: unique(valid), invalid: unique(invalid) };
}

function normalizeCpf(value: string): string {
  return value.replace(/[^0-9]/g, '');
}

function isValidCpf(value: string): boolean {
  const cpf = normalizeCpf(value);
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;

  const digit = (length: number, factorStart: number): number => {
    let sum = 0;
    for (let index = 0; index < length; index += 1) {
      sum += Number(cpf[index]) * (factorStart - index);
    }
    const remainder = (sum * 10) % 11;
    return remainder === 10 ? 0 : remainder;
  };

  return digit(9, 10) === Number(cpf[9]) && digit(10, 11) === Number(cpf[10]);
}

function normalizeDriverValues(values: string[] | undefined): NormalizedValues {
  const valid: string[] = [];
  const invalid: string[] = [];

  for (const rawValue of Array.isArray(values) ? values : []) {
    const raw = String(rawValue ?? '').trim();
    if (!raw) continue;

    const digits = normalizeCpf(raw);
    if (digits.length === 11 && isValidCpf(digits)) {
      valid.push(digits);
      continue;
    }

    // CNPJ usa a utilidade oficial do projeto, inclusive formato alfanumérico 2026.
    const cnpj = normalizeCnpj(raw);
    const repeatedCnpj = /^([0-9A-Z])\1{13}$/.test(cnpj);
    if (!repeatedCnpj && isCnpjDvValid(cnpj)) {
      valid.push(cnpj);
      continue;
    }

    invalid.push(raw);
  }

  return { valid: unique(valid), invalid: unique(invalid) };
}

function identityContext(
  input: RCVInputContextDTO | undefined
): Pick<
  RCVNormalizedInputContext,
  'transport_type' | 'plates' | 'plates_invalid' | 'drivers' | 'drivers_invalid'
> {
  const plates = normalizePlateValues(input?.plates);
  const drivers = normalizeDriverValues(input?.drivers);
  const transportType = normalizeCanonicalTransport((input as any)?.transport_type);
  return {
    ...(transportType ? { transport_type: transportType } : {}),
    ...(plates.valid.length ? { plates: plates.valid } : {}),
    ...(plates.invalid.length ? { plates_invalid: plates.invalid } : {}),
    ...(drivers.valid.length ? { drivers: drivers.valid } : {}),
    ...(drivers.invalid.length ? { drivers_invalid: drivers.invalid } : {})
  };
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function validParts(parts: DateTimeParts): boolean {
  return (
    parts.month >= 1 &&
    parts.month <= 12 &&
    parts.day >= 1 &&
    parts.day <= daysInMonth(parts.year, parts.month) &&
    parts.hour >= 0 &&
    parts.hour <= 23 &&
    parts.minute >= 0 &&
    parts.minute <= 59 &&
    parts.second >= 0 &&
    parts.second <= 59 &&
    parts.millisecond >= 0 &&
    parts.millisecond <= 999
  );
}

function partsInZone(epochMs: number): Omit<DateTimeParts, 'millisecond'> {
  const values = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: ZONE,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    })
      .formatToParts(new Date(epochMs))
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, part.value])
  );

  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
    second: Number(values.second)
  };
}

function formatOffset(minutes: number): string {
  const sign = minutes >= 0 ? '+' : '-';
  const absolute = Math.abs(minutes);
  return `${sign}${String(Math.floor(absolute / 60)).padStart(2, '0')}:${String(
    absolute % 60
  ).padStart(2, '0')}`;
}

/**
 * Converte um horário civil sem offset para um instante usando a base IANA.
 * Não usa "-03:00" fixo: o offset é resolvido pelo Intl para a data informada.
 */
function saoPauloLocalToEpoch(parts: DateTimeParts): number | undefined {
  const targetCivilUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
    0
  );
  let candidate = targetCivilUtc;

  for (let i = 0; i < 4; i += 1) {
    const observed = partsInZone(candidate);
    const observedCivilUtc = Date.UTC(
      observed.year,
      observed.month - 1,
      observed.day,
      observed.hour,
      observed.minute,
      observed.second,
      0
    );
    const delta = targetCivilUtc - observedCivilUtc;
    if (delta === 0) break;
    candidate += delta;
  }

  candidate += parts.millisecond;
  const verified = partsInZone(candidate);
  if (
    verified.year !== parts.year ||
    verified.month !== parts.month ||
    verified.day !== parts.day ||
    verified.hour !== parts.hour ||
    verified.minute !== parts.minute ||
    verified.second !== parts.second
  ) {
    return undefined;
  }
  return candidate;
}

function localSaoPauloIso(epochMs: number): string {
  const parts = partsInZone(epochMs);
  const offsetMinutes =
    (Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second
    ) -
      Math.floor(epochMs / 1000) * 1000) /
    60_000;
  const milliseconds = new Date(epochMs).getUTCMilliseconds();
  return `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(
    2,
    '0'
  )}-${String(parts.day).padStart(2, '0')}T${String(parts.hour).padStart(
    2,
    '0'
  )}:${String(parts.minute).padStart(2, '0')}:${String(parts.second).padStart(
    2,
    '0'
  )}.${String(milliseconds).padStart(3, '0')}${formatOffset(offsetMinutes)}`;
}

export function parseCanonicalBoarding(rawInput: string): RCVBoardingAudit | undefined {
  const raw = rawInput.trim();
  // Data sem hora é inválida por desenho (RF-RCV-046 / E-17).
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})?$/.exec(
      raw
    );
  if (!match) return undefined;

  const [, y, mo, d, h, mi, s = '0', fraction = '0', offsetToken] = match;
  const parts: DateTimeParts = {
    year: Number(y),
    month: Number(mo),
    day: Number(d),
    hour: Number(h),
    minute: Number(mi),
    second: Number(s),
    millisecond: Number(fraction.padEnd(3, '0'))
  };
  if (!validParts(parts)) return undefined;

  if (offsetToken) {
    if (offsetToken !== 'Z') {
      const sign = offsetToken.startsWith('-') ? -1 : 1;
      const [oh, om] = offsetToken.slice(1).split(':').map(Number);
      if (oh > 23 || om > 59) return undefined;
      // Evita aceitar offsets que Date.parse não entende de forma consistente.
      const total = sign * (oh * 60 + om);
      if (Math.abs(total) > 14 * 60) return undefined;
    }

    const epochMs = Date.parse(raw);
    if (!Number.isFinite(epochMs)) return undefined;
    const normalizedOffset = offsetToken === 'Z' ? '+00:00' : offsetToken;
    return {
      raw,
      instant_utc: new Date(epochMs).toISOString(),
      timezone: ZONE,
      interpretation: 'EXPLICIT_OFFSET',
      original_offset: normalizedOffset,
      local_sao_paulo: localSaoPauloIso(epochMs)
    };
  }

  const epochMs = saoPauloLocalToEpoch(parts);
  if (epochMs === undefined) return undefined;
  const civilAsUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
    parts.millisecond
  );
  const offsetMinutes = Math.round((civilAsUtc - epochMs) / 60_000);
  return {
    raw,
    instant_utc: new Date(epochMs).toISOString(),
    timezone: ZONE,
    interpretation: 'AMERICA_SAO_PAULO_DEFAULT',
    original_offset: formatOffset(offsetMinutes),
    local_sao_paulo: localSaoPauloIso(epochMs)
  };
}

function saoPauloCivilDate(epochMs: number): { year: number; month: number; day: number } {
  const parts = partsInZone(epochMs);
  return { year: parts.year, month: parts.month, day: parts.day };
}

function addCivilDays(
  date: { year: number; month: number; day: number },
  days: number
): { year: number; month: number; day: number } {
  const utc = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return {
    year: utc.getUTCFullYear(),
    month: utc.getUTCMonth() + 1,
    day: utc.getUTCDate()
  };
}

function endOfSaoPauloCivilDay(epochMs: number, addDays = 0): number | undefined {
  const civil = addCivilDays(saoPauloCivilDate(epochMs), addDays);
  return saoPauloLocalToEpoch({
    ...civil,
    hour: 23,
    minute: 59,
    second: 59,
    millisecond: 999
  });
}

export class RCVMethodBService {
  /**
   * Valida somente o contexto canônico. Adaptadores de XML/TMS/Extensão são responsáveis
   * por mapear o layout de origem para RCVInputContextDTO — a lista técnica desses layouts
   * continua sendo C-30 e não é inventada aqui.
   */
  static validate(
    input: RCVInputContextDTO | undefined,
    config: RCVPolicyConfigVersion,
    acceptedAtIso: string,
    mdfe = false
  ): RCVMethodBValidation {
    const identities = identityContext(input);
    const raw = typeof input?.boarding_datetime === 'string' ? input.boarding_datetime.trim() : undefined;

    // Ordem técnica determinística: embarque → placa → motorista → prazo.
    // Ela não estabelece prioridade securitária; apenas evita múltiplos retornos contraditórios.
    if (!raw) {
      return {
        ok: false,
        code: 'ERR-RCV-046',
        message:
          'RC-V Método B recusado: data e hora de embarque são obrigatórias e não há fallback para emissão/autorização.',
        context: {
          boarding_validation_error: 'MISSING',
          ...identities
        }
      };
    }

    const boarding = parseCanonicalBoarding(raw);
    if (!boarding) {
      return {
        ok: false,
        code: 'ERR-RCV-046',
        message:
          'RC-V Método B recusado: data/hora de embarque inválida, incompleta ou não interpretável.',
        context: {
          boarding_input_raw: raw,
          boarding_validation_error: 'INVALID',
          ...identities
        }
      };
    }

    const context: RCVNormalizedInputContext = {
      boarding,
      boarding_input_raw: raw,
      ...identities
    };

    if (!mdfe && config.exigir_placa && !context.plates?.length) {
      return {
        ok: false,
        code: 'ERR-RCV-055-PLACA',
        message:
          'RC-V Método B recusado: ao menos uma placa nacional válida é obrigatória nesta apólice.',
        context
      };
    }

    if (!mdfe && config.exigir_motorista && !context.drivers?.length) {
      return {
        ok: false,
        code: 'ERR-RCV-055-MOTORISTA',
        message:
          'RC-V Método B recusado: ao menos um CPF/CNPJ de motorista válido é obrigatório nesta apólice.',
        context
      };
    }

    const acceptedMs = Date.parse(acceptedAtIso);
    if (!Number.isFinite(acceptedMs)) {
      return {
        ok: false,
        code: 'ERR-RCV-047',
        message: 'RC-V Método B recusado: horário da averbação inválido para cálculo de prazo.',
        context: { ...context, boarding_validation_error: 'DEADLINE_EXCEEDED' }
      };
    }

    const boardingMs = Date.parse(boarding.instant_utc);
    const rule = mdfe ? config.prazo_mdfe : config.prazo_outros;
    let deadlineMs: number | undefined;

    if (rule.regra === 'antes') {
      deadlineMs = boardingMs;
      if (acceptedMs >= boardingMs) {
        return {
          ok: false,
          code: 'ERR-RCV-047',
          message:
            'RC-V Método B recusado: a averbação deve ocorrer estritamente antes do embarque.',
          context: { ...context, boarding_validation_error: 'DEADLINE_EXCEEDED' },
          deadline_iso: boarding.instant_utc
        };
      }
    } else if (rule.regra === 'dia') {
      deadlineMs = endOfSaoPauloCivilDay(boardingMs, 0);
    } else if (rule.regra === 'apos') {
      deadlineMs = endOfSaoPauloCivilDay(boardingMs, rule.dias ?? 0);
    }

    if (
      deadlineMs !== undefined &&
      rule.regra !== 'antes' &&
      Number.isFinite(deadlineMs) &&
      acceptedMs > deadlineMs
    ) {
      return {
        ok: false,
        code: 'ERR-RCV-047',
        message:
          'RC-V Método B recusado: a averbação ocorreu depois do prazo civil permitido em America/Sao_Paulo.',
        context: { ...context, boarding_validation_error: 'DEADLINE_EXCEEDED' },
        deadline_iso: new Date(deadlineMs).toISOString()
      };
    }

    return { ok: true, context, boarding_ms: boardingMs };
  }
}

