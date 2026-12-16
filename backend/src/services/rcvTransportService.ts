import type {
  RCVInputContextDTO,
  RCVNormalizedInputContext,
  RCVPolicyConfigVersion,
  RCVTipoTransporte
} from '../types';

const ALLOWED: readonly RCVTipoTransporte[] = [
  'ETC',
  'CTC',
  'TAC',
  'Transporte Próprio'
];

export type RCVTransportValidation =
  | {
      ok: true;
      context: Pick<
        RCVNormalizedInputContext,
        'transport_type' | 'transport_validation_error'
      >;
    }
  | {
      ok: false;
      code: 'ERR-RCV-031-TRANSPORTE';
      message: string;
      context: Pick<
        RCVNormalizedInputContext,
        'transport_type' | 'transport_validation_error'
      >;
    };

export function normalizeCanonicalTransport(value: unknown): RCVTipoTransporte | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return ALLOWED.includes(trimmed as RCVTipoTransporte)
    ? (trimmed as RCVTipoTransporte)
    : undefined;
}

export class RCVTransportService {
  /**
   * RF-RCV-031/054.
   *
   * Este serviço valida somente o contrato canônico. TM-02/C-30 continua responsável por mapear
   * tags/layouts externos para input.transport_type. Nenhuma tag de CT-e/NF-e é inventada aqui.
   */
  static validate(
    input: RCVInputContextDTO | undefined,
    config: RCVPolicyConfigVersion
  ): RCVTransportValidation {
    const raw = (input as any)?.transport_type;
    const normalized = normalizeCanonicalTransport(raw);

    if (!config.exigir_tag_transporte) {
      // Regra explícita: desligado = nenhuma restrição por tipo é aplicada ou alegada.
      return {
        ok: true,
        context: normalized ? { transport_type: normalized } : {}
      };
    }

    if (raw === undefined || raw === null || (typeof raw === 'string' && !raw.trim())) {
      return {
        ok: false,
        code: 'ERR-RCV-031-TRANSPORTE',
        message:
          'RC-V recusado: a apólice exige o tipo de transporte e nenhum valor foi informado.',
        context: { transport_validation_error: 'MISSING' }
      };
    }

    if (!normalized) {
      return {
        ok: false,
        code: 'ERR-RCV-031-TRANSPORTE',
        message:
          'RC-V recusado: o tipo de transporte informado não pertence ao contrato canônico aceito.',
        context: { transport_validation_error: 'INVALID' }
      };
    }

    if (!config.transportes_aceitos.includes(normalized)) {
      return {
        ok: false,
        code: 'ERR-RCV-031-TRANSPORTE',
        message:
          'RC-V recusado: o tipo de transporte informado não está habilitado nesta apólice.',
        context: {
          transport_type: normalized,
          transport_validation_error: 'NOT_ALLOWED'
        }
      };
    }

    return {
      ok: true,
      context: { transport_type: normalized }
    };
  }
}
