import { dbStore } from './dbStore';
import { RCVConfigService, RCVConfigValidationError } from './rcvConfigService';

function baseConfig() {
  const intervalo = { valor: '60', unidade: 'Minutos' };
  const janela = {
    padrao: { ...intervalo },
    municipal: { ...intervalo },
    intraestadual: { ...intervalo },
    interestadual: { ...intervalo }
  };
  return {
    'rcv:documentos-aceitos': ['MDF-e', 'CT-e'],
    'rcv:transporte-aceitos': ['ETC', 'CTC', 'TAC', 'Transporte Próprio'],
    'rcv:exigir-tag-transporte': false,
    'rcv:replicacao-automatica': true,
    'rcv:exigir-tag': false,
    'rcv:composicao-v2': {
      modo: 'automatico',
      referencia: 'emissao',
      adicional: false,
      porTrajeto: false,
      placa: false,
      motorista: false,
      principal: janela,
      averbacao: janela,
      embarque: janela,
      publicacao: { valor: '60', unidade: 'Minutos' },
      prazoMdfe: { regra: 'antes', dias: '2' },
      prazoOutros: { regra: 'antes', dias: '2' }
    }
  };
}

describe('RCVConfigService', () => {
  const previous = [...dbStore.rcvPolicyConfigVersions];

  beforeEach(() => {
    dbStore.rcvPolicyConfigVersions = [];
  });

  afterAll(() => {
    dbStore.rcvPolicyConfigVersions = previous;
  });

  it('normaliza intervalos para segundos e preserva o contrato funcional', () => {
    const config = baseConfig();
    config['rcv:composicao-v2'].principal.padrao = { valor: '1,5', unidade: 'Horas' };
    config['rcv:composicao-v2'].publicacao = { valor: '90', unidade: 'Minutos' };

    const normalized = RCVConfigService.validateAndNormalize('policy-rcv', config);

    expect(normalized.janela_principal_segundos.padrao).toBe(5400);
    expect(normalized.publicacao_segundos).toBe(5400);
    expect(normalized.documentos_aceitos).toEqual(['MDF-e', 'CT-e']);
    expect(normalized.schema_version).toBe(2);
  });

  it('rejeita publicação menor que a maior janela ativa', () => {
    const config = baseConfig();
    config['rcv:composicao-v2'].principal.padrao = { valor: '61', unidade: 'Minutos' };
    config['rcv:composicao-v2'].publicacao = { valor: '60', unidade: 'Minutos' };

    expect(() => RCVConfigService.validateAndNormalize('policy-rcv', config))
      .toThrow('prazo de publicação');
  });

  it('rejeita intervalo ativo inferior a um minuto', () => {
    const config = baseConfig();
    config['rcv:composicao-v2'].principal.padrao = { valor: '0,5', unidade: 'Minutos' };

    expect(() => RCVConfigService.validateAndNormalize('policy-rcv', config))
      .toThrow('pelo menos 1 minuto');
  });

  it('exige exatamente um modo de chegada quando há documento não-MDF-e', () => {
    const config = baseConfig();
    config['rcv:replicacao-automatica'] = true;
    config['rcv:exigir-tag'] = true;

    expect(() => RCVConfigService.validateAndNormalize('policy-rcv', config))
      .toThrow('exatamente uma opção');
  });

  it('aceita apólice somente MDF-e sem ativar janelas de composição', () => {
    const config = baseConfig();
    config['rcv:documentos-aceitos'] = ['MDF-e'];
    config['rcv:composicao-v2'].principal.padrao = { valor: '0,5', unidade: 'Minutos' };
    config['rcv:composicao-v2'].publicacao = { valor: '', unidade: 'Minutos' };

    const normalized = RCVConfigService.validateAndNormalize('policy-rcv', config);

    expect(normalized.documentos_aceitos).toEqual(['MDF-e']);
    expect(normalized.publicacao_segundos).toBeUndefined();
  });

  it('rejeita prazo apos com dias fracionários', () => {
    const config = baseConfig();
    config['rcv:composicao-v2'].prazoMdfe = { regra: 'apos', dias: '1,5' };

    expect(() => RCVConfigService.validateAndNormalize('policy-rcv', config))
      .toThrow('inteiro maior ou igual a 1');
  });

  it('ignora prazoOutros inválido quando o método automático o torna inativo', () => {
    const config = baseConfig();
    config['rcv:composicao-v2'].prazoOutros = { regra: 'apos', dias: '1,5' };

    const normalized = RCVConfigService.validateAndNormalize('policy-rcv', config);

    expect(normalized.modo).toBe('automatico');
    expect(normalized.prazo_outros).toEqual({ regra: 'nunca' });
  });

  it('ignora prazoMdfe residual quando MDF-e não é documento aceito', () => {
    const config = baseConfig();
    config['rcv:documentos-aceitos'] = ['CT-e'];
    config['rcv:composicao-v2'].prazoMdfe = { regra: 'apos', dias: 'inválido' };

    const normalized = RCVConfigService.validateAndNormalize('policy-rcv', config);

    expect(normalized.documentos_aceitos).toEqual(['CT-e']);
    expect(normalized.prazo_mdfe).toEqual({ regra: 'nunca' });
  });

  it('cria versão somente quando a semântica RC-V muda', () => {
    const config = baseConfig();
    const first = RCVConfigService.captureFromBusinessSettings('policy-rcv', config, 'user-a');
    const repeated = RCVConfigService.captureFromBusinessSettings(
      'policy-rcv',
      { ...config, 'outra:regra': 'não deve versionar RC-V' },
      'user-b'
    );
    const changed = structuredClone(config);
    changed['rcv:composicao-v2'].publicacao = { valor: '2', unidade: 'Horas' };
    const second = RCVConfigService.captureFromBusinessSettings('policy-rcv', changed, 'user-b');

    expect(first?.created).toBe(true);
    expect(first?.version.version).toBe(1);
    expect(repeated?.created).toBe(false);
    expect(repeated?.version.version).toBe(1);
    expect(second?.created).toBe(true);
    expect(second?.version.version).toBe(2);
    expect(dbStore.rcvPolicyConfigVersions).toHaveLength(2);
  });

  it('não versiona blob sem rcv:composicao-v2', () => {
    expect(RCVConfigService.captureFromBusinessSettings('policy-rcv', { foo: 'bar' })).toBeNull();
  });

  it('rejeita configuração sem nenhum tipo de documento (RF-RCV-054)', () => {
    const config = baseConfig();
    config['rcv:documentos-aceitos'] = [];

    expect(() => RCVConfigService.validateAndNormalize('policy-rcv', config))
      .toThrow('pelo menos um tipo de documento');
  });

  it('rejeita configuração sem nenhum tipo de transporte (RF-RCV-054)', () => {
    const config = baseConfig();
    config['rcv:transporte-aceitos'] = [];

    expect(() => RCVConfigService.validateAndNormalize('policy-rcv', config))
      .toThrow('pelo menos um tipo de transporte');
  });

  it('aceita os tetos exatos de 2h/12h/24h por trajeto (RF-RCV-057)', () => {
    const config = baseConfig();
    config['rcv:composicao-v2'].porTrajeto = true;
    config['rcv:composicao-v2'].principal.municipal = { valor: '2', unidade: 'Horas' };
    config['rcv:composicao-v2'].principal.intraestadual = { valor: '12', unidade: 'Horas' };
    config['rcv:composicao-v2'].principal.interestadual = { valor: '24', unidade: 'Horas' };
    config['rcv:composicao-v2'].publicacao = { valor: '24', unidade: 'Horas' };

    const normalized = RCVConfigService.validateAndNormalize('policy-rcv', config);

    expect(normalized.janela_principal_segundos.municipal).toBe(7200);
    expect(normalized.janela_principal_segundos.intraestadual).toBe(43200);
    expect(normalized.janela_principal_segundos.interestadual).toBe(86400);
  });

  it('rejeita janela municipal acima de 2h quando por trajeto está ativo', () => {
    const config = baseConfig();
    config['rcv:composicao-v2'].porTrajeto = true;
    config['rcv:composicao-v2'].principal.municipal = { valor: '121', unidade: 'Minutos' };
    config['rcv:composicao-v2'].publicacao = { valor: '24', unidade: 'Horas' };

    expect(() => RCVConfigService.validateAndNormalize('policy-rcv', config))
      .toThrow('janela municipal não pode exceder 2h');
  });

  it('rejeita janela intermunicipal acima de 12h quando por trajeto está ativo', () => {
    const config = baseConfig();
    config['rcv:composicao-v2'].porTrajeto = true;
    config['rcv:composicao-v2'].principal.intraestadual = { valor: '721', unidade: 'Minutos' };
    config['rcv:composicao-v2'].publicacao = { valor: '24', unidade: 'Horas' };

    expect(() => RCVConfigService.validateAndNormalize('policy-rcv', config))
      .toThrow('janela intermunicipal na mesma UF não pode exceder 12h');
  });

  it('rejeita janela única acima de 24h', () => {
    const config = baseConfig();
    config['rcv:composicao-v2'].principal.padrao = { valor: '1441', unidade: 'Minutos' };
    config['rcv:composicao-v2'].publicacao = { valor: '25', unidade: 'Horas' };

    expect(() => RCVConfigService.validateAndNormalize('policy-rcv', config))
      .toThrow('janela única não pode exceder 24h');
  });

  it('usa erro de validação específico para payload inválido', () => {
    expect(() => RCVConfigService.validateAndNormalize('policy-rcv', {
      ...baseConfig(),
      'rcv:documentos-aceitos': ['AVIÃO']
    })).toThrow(RCVConfigValidationError);
  });
});
