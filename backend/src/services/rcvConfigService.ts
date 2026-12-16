import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { dbStore } from './dbStore';
import {
  RCVJanelaNormalizada,
  RCVPolicyConfigVersion,
  RCVPrazoNormalizado,
  RCVPrazoRegra,
  RCVTipoDocumentoAceito,
  RCVTipoTransporte
} from '../types';

const TIPOS_DOCUMENTO: RCVTipoDocumentoAceito[] = ['MDF-e', 'CT-e', 'NF-e', 'Documentos não fiscais'];
const TIPOS_TRANSPORTE: RCVTipoTransporte[] = ['ETC', 'CTC', 'TAC', 'Transporte Próprio'];
const CHAVE_COMPOSICAO = 'rcv:composicao-v2';

export class RCVConfigValidationError extends Error {}

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .reduce<Record<string, unknown>>((acc, key) => {
        acc[key] = stable((value as Record<string, unknown>)[key]);
        return acc;
      }, {});
  }
  return value;
}

function hashConfig(value: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
}

function extractRCVSource(config: Record<string, any>): Record<string, any> {
  return Object.fromEntries(
    Object.entries(config)
      .filter(([key]) => key.startsWith('rcv:'))
      .map(([key, value]) => [key, JSON.parse(JSON.stringify(value))])
  );
}

function isRecord(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function readBoolean(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') throw new RCVConfigValidationError(`${field} deve ser booleano.`);
  return value;
}

function readEnum<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    throw new RCVConfigValidationError(`${field} possui valor inválido.`);
  }
  return value as T;
}

function readList<T extends string>(value: unknown, allowed: readonly T[], field: string): T[] {
  if (!Array.isArray(value)) throw new RCVConfigValidationError(`${field} deve ser uma lista.`);
  const invalid = value.find((item) => typeof item !== 'string' || !allowed.includes(item as T));
  if (invalid !== undefined) throw new RCVConfigValidationError(`${field} contém valor inválido: ${String(invalid)}.`);
  return [...new Set(value as T[])];
}

function intervalSeconds(value: unknown, field: string, required: boolean): number | undefined {
  if (!isRecord(value)) {
    if (!required) return undefined;
    throw new RCVConfigValidationError(`${field} deve ser um intervalo.`);
  }
  const unit = readEnum(value.unidade, ['Minutos', 'Horas'] as const, `${field}.unidade`);
  const raw = typeof value.valor === 'string' || typeof value.valor === 'number'
    ? String(value.valor).replace(',', '.').trim()
    : '';
  const numeric = Number(raw);
  if (!raw || !Number.isFinite(numeric)) {
    if (!required) return undefined;
    throw new RCVConfigValidationError(`${field}.valor deve ser numérico.`);
  }
  const seconds = numeric * (unit === 'Horas' ? 3600 : 60);
  if (required && seconds + 1e-6 < 60) {
    throw new RCVConfigValidationError(`${field} deve ter pelo menos 1 minuto.`);
  }
  return seconds;
}

function normalizeWindow(value: unknown, field: string, required: boolean): RCVJanelaNormalizada {
  if (!isRecord(value)) {
    if (!required) return {};
    throw new RCVConfigValidationError(`${field} deve ser uma janela.`);
  }
  return {
    padrao: intervalSeconds(value.padrao, `${field}.padrao`, required),
    municipal: intervalSeconds(value.municipal, `${field}.municipal`, required),
    intraestadual: intervalSeconds(value.intraestadual, `${field}.intraestadual`, required),
    interestadual: intervalSeconds(value.interestadual, `${field}.interestadual`, required)
  };
}

function normalizeDeadline(value: unknown, field: string, active: boolean): RCVPrazoNormalizado {
  // A UI só valida o prazo quando a seção é aplicável. Campos inativos podem carregar resíduos
  // de versões anteriores do formulário e não devem impedir o salvamento da configuração atual.
  if (!active) {
    if (!isRecord(value)) return { regra: 'nunca' };
    const regra = ['antes', 'dia', 'apos', 'nunca'].includes(String(value.regra))
      ? value.regra as RCVPrazoRegra
      : 'nunca';
    if (regra !== 'apos') return { regra };
    const dias = Number(value.dias);
    return Number.isInteger(dias) && dias >= 1 ? { regra, dias } : { regra: 'nunca' };
  }

  if (!isRecord(value)) throw new RCVConfigValidationError(`${field} deve ser informado.`);
  const regra = readEnum<RCVPrazoRegra>(value.regra, ['antes', 'dia', 'apos', 'nunca'], `${field}.regra`);
  if (regra !== 'apos') return { regra };
  const dias = Number(value.dias);
  if (!Number.isInteger(dias) || dias < 1) {
    throw new RCVConfigValidationError(`${field}.dias deve ser um inteiro maior ou igual a 1.`);
  }
  return { regra, dias };
}

function activeSeconds(
  mode: 'automatico' | 'embarque',
  additional: boolean,
  byRoute: boolean,
  principal: RCVJanelaNormalizada,
  averbacao: RCVJanelaNormalizada,
  embarque: RCVJanelaNormalizada
): number[] {
  const routes: (keyof RCVJanelaNormalizada)[] = byRoute
    ? ['municipal', 'intraestadual', 'interestadual']
    : ['padrao'];
  const windows = mode === 'embarque' ? [embarque] : [principal, ...(additional ? [averbacao] : [])];
  return windows.flatMap((window) => routes.map((route) => window[route] as number));
}

function validateWindowCaps(
  mode: 'automatico' | 'embarque',
  additional: boolean,
  byRoute: boolean,
  principal: RCVJanelaNormalizada,
  averbacao: RCVJanelaNormalizada,
  embarque: RCVJanelaNormalizada
): void {
  const windows = mode === 'embarque'
    ? [{ name: 'embarque', value: embarque }]
    : [
        { name: 'principal', value: principal },
        ...(additional ? [{ name: 'averbacao', value: averbacao }] : [])
      ];

  const capsSeconds: Record<keyof RCVJanelaNormalizada, number> = {
    padrao: 24 * 3600,
    municipal: 2 * 3600,
    intraestadual: 12 * 3600,
    interestadual: 24 * 3600
  };
  const routes: (keyof RCVJanelaNormalizada)[] = byRoute
    ? ['municipal', 'intraestadual', 'interestadual']
    : ['padrao'];

  for (const window of windows) {
    for (const route of routes) {
      const value = window.value[route];
      if (typeof value === 'number' && value > capsSeconds[route] + 1e-9) {
        const label = route === 'padrao'
          ? 'janela única'
          : route === 'municipal'
            ? 'janela municipal'
            : route === 'intraestadual'
              ? 'janela intermunicipal na mesma UF'
              : 'janela interestadual';
        const capHours = capsSeconds[route] / 3600;
        throw new RCVConfigValidationError(
          `RC-V ${window.name}: ${label} não pode exceder ${capHours}h.`
        );
      }
    }
  }
}

export class RCVConfigService {
  public static hasVersionableConfig(config: Record<string, any>): boolean {
    return isRecord(config[CHAVE_COMPOSICAO]);
  }

  public static validateAndNormalize(
    policyId: string,
    businessConfig: Record<string, any>,
    createdBy?: string
  ): Omit<RCVPolicyConfigVersion, 'id' | 'version' | 'config_hash' | 'created_at'> {
    const source = businessConfig[CHAVE_COMPOSICAO];
    if (!isRecord(source)) {
      throw new RCVConfigValidationError(`${CHAVE_COMPOSICAO} é obrigatório para versionar a configuração RC-V.`);
    }

    const documentos = readList<RCVTipoDocumentoAceito>(
      businessConfig['rcv:documentos-aceitos'] ?? ['MDF-e'],
      TIPOS_DOCUMENTO,
      'rcv:documentos-aceitos'
    );
    const transportes = readList<RCVTipoTransporte>(
      businessConfig['rcv:transporte-aceitos'] ?? TIPOS_TRANSPORTE,
      TIPOS_TRANSPORTE,
      'rcv:transporte-aceitos'
    );
    // RF-RCV-054 (decisão reconciliada em 04/11/2026): salvar exige ao menos um
    // tipo de documento e um tipo de transporte. O backend é a última barreira,
    // independentemente do que a versão atual do portal permita selecionar.
    if (documentos.length === 0) {
      throw new RCVConfigValidationError('RC-V exige pelo menos um tipo de documento aceito.');
    }
    if (transportes.length === 0) {
      throw new RCVConfigValidationError('RC-V exige pelo menos um tipo de transporte aceito.');
    }
    const modo = readEnum(source.modo, ['automatico', 'embarque'] as const, 'rcv:composicao-v2.modo');
    const referencia = readEnum(source.referencia, ['emissao', 'sefaz'] as const, 'rcv:composicao-v2.referencia');
    const adicional = readBoolean(source.adicional, 'rcv:composicao-v2.adicional');
    const porTrajeto = readBoolean(source.porTrajeto, 'rcv:composicao-v2.porTrajeto');
    const placa = readBoolean(source.placa, 'rcv:composicao-v2.placa');
    const motorista = readBoolean(source.motorista, 'rcv:composicao-v2.motorista');

    const temNaoMdfe = documentos.some((item) => item !== 'MDF-e');
    const principal = normalizeWindow(source.principal, 'rcv:composicao-v2.principal', temNaoMdfe && modo === 'automatico');
    const averbacao = normalizeWindow(
      source.averbacao,
      'rcv:composicao-v2.averbacao',
      temNaoMdfe && modo === 'automatico' && adicional
    );
    const embarque = normalizeWindow(source.embarque, 'rcv:composicao-v2.embarque', temNaoMdfe && modo === 'embarque');
    const publicacao = intervalSeconds(source.publicacao, 'rcv:composicao-v2.publicacao', temNaoMdfe);

    const prazoMdfe = normalizeDeadline(
      source.prazoMdfe,
      'rcv:composicao-v2.prazoMdfe',
      documentos.includes('MDF-e')
    );
    const prazoOutros = normalizeDeadline(
      source.prazoOutros,
      'rcv:composicao-v2.prazoOutros',
      temNaoMdfe && modo === 'embarque'
    );

    if (!documentos.includes('MDF-e') && prazoMdfe.regra === 'apos') {
      // O campo pode continuar presente no payload por compatibilidade, mas não produz efeito.
    }
    if (modo !== 'embarque' && prazoOutros.regra === 'apos') {
      // Idem: preserva compatibilidade do shape, mas a regra só é ativa no método de embarque.
    }

    if (temNaoMdfe) {
      validateWindowCaps(modo, adicional, porTrajeto, principal, averbacao, embarque);
      const active = activeSeconds(modo, adicional, porTrajeto, principal, averbacao, embarque);
      const maxWindow = Math.max(...active);
      if ((publicacao as number) + 1e-6 < maxWindow) {
        throw new RCVConfigValidationError('O prazo de publicação deve ser maior ou igual à maior janela ativa.');
      }
    }

    if (documentos.includes('MDF-e') && prazoMdfe.regra === 'apos' && prazoMdfe.dias === undefined) {
      throw new RCVConfigValidationError('Prazo do MDF-e inválido.');
    }
    if (modo === 'embarque' && temNaoMdfe && prazoOutros.regra === 'apos' && prazoOutros.dias === undefined) {
      throw new RCVConfigValidationError('Prazo dos demais documentos inválido.');
    }

    const replicacao = Boolean(businessConfig['rcv:replicacao-automatica'] ?? true);
    const exigirTag = Boolean(businessConfig['rcv:exigir-tag'] ?? false);
    if (temNaoMdfe && replicacao === exigirTag) {
      throw new RCVConfigValidationError(
        'Com documento não-MDF-e aceito, exatamente uma opção deve ficar ativa: replicação automática ou exigir tag RC-V.'
      );
    }

    return {
      policy_id: policyId,
      schema_version: 2,
      documentos_aceitos: documentos,
      transportes_aceitos: transportes,
      exigir_tag_transporte: Boolean(businessConfig['rcv:exigir-tag-transporte'] ?? false),
      replicacao_automatica: replicacao,
      exigir_tag_rcv: exigirTag,
      modo,
      referencia,
      adicional,
      por_trajeto: porTrajeto,
      exigir_placa: placa,
      exigir_motorista: motorista,
      janela_principal_segundos: principal,
      janela_averbacao_segundos: averbacao,
      janela_embarque_segundos: embarque,
      publicacao_segundos: publicacao,
      prazo_mdfe: prazoMdfe,
      prazo_outros: prazoOutros,
      source_config: extractRCVSource(businessConfig),
      created_by: createdBy
    };
  }

  public static captureFromBusinessSettings(
    policyId: string,
    businessConfig: Record<string, any>,
    createdBy?: string
  ): { version: RCVPolicyConfigVersion; created: boolean } | null {
    if (!this.hasVersionableConfig(businessConfig)) return null;

    const normalized = this.validateAndNormalize(policyId, businessConfig, createdBy);
    const { source_config: _sourceConfig, created_by: _createdBy, ...semanticConfig } = normalized;
    const hash = hashConfig(semanticConfig);
    const versions = dbStore.rcvPolicyConfigVersions
      .filter((item) => item.policy_id === policyId)
      .sort((a, b) => b.version - a.version);
    const current = versions[0];
    if (current?.config_hash === hash) return { version: current, created: false };

    const version: RCVPolicyConfigVersion = {
      ...normalized,
      id: uuidv4(),
      version: (current?.version ?? 0) + 1,
      config_hash: hash,
      created_at: new Date().toISOString()
    };
    dbStore.rcvPolicyConfigVersions.push(version);
    return { version, created: true };
  }

  public static getVersions(policyId: string): RCVPolicyConfigVersion[] {
    return dbStore.rcvPolicyConfigVersions
      .filter((item) => item.policy_id === policyId)
      .sort((a, b) => b.version - a.version);
  }
}
