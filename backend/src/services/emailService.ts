/**
 * Integração com a Resend (https://resend.com) para o e-mail de convite de ativação de conta
 * (Fase C do plano — ver claude/Mapeamento_Portais_e_Personas.md, Ponto 2, no Project).
 *
 * A chave de API (RESEND_API_KEY) é configurada pelo próprio usuário direto no Easypanel — este
 * arquivo só lê `process.env.RESEND_API_KEY`, nunca recebe nem grava a chave em nenhum outro lugar.
 * Sem essa variável configurada, o envio é pulado (com um aviso no log) em vez de falhar a
 * requisição inteira — assim o resto do fluxo de cadastro (criar tenant/apólice) continua
 * funcionando normalmente em ambientes de desenvolvimento/teste sem Resend configurado.
 *
 * Usa a API REST da Resend diretamente via `fetch` (disponível globalmente desde o Node 18,
 * e o Dockerfile de produção já usa Node 20) em vez do pacote `resend` — evita adicionar uma
 * dependência nova só para um único POST simples.
 */

const RESEND_API_URL = 'https://api.resend.com/emails';

export interface ActivationEmailParams {
  to: string;
  nomeDestinatario: string;
  razaoSocial: string;
  activationUrl: string;
  ambiente?: 'teste'|'producao';
}

export interface SendEmailResult {
  enviado: boolean;
  motivo?: string;
}

export interface BackofficeActivationEmailParams extends ActivationEmailParams {
  perfil: string;
}

const escapeEmailHtml=(value:string)=>value.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');

function buildActivationEmailHtml(params: ActivationEmailParams): string {
  const primeiroNome = (params.nomeDestinatario || '').trim().split(/\s+/)[0] || params.nomeDestinatario;
  return `<!doctype html>
<html lang="pt-BR">
  <body style="margin:0;padding:0;background-color:#f4f5f7;font-family:Arial,Helvetica,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f5f7;padding:32px 0;">
      <tr>
        <td align="center">
          <table role="presentation" width="480" cellpadding="0" cellspacing="0" style="background-color:#ffffff;border-radius:12px;overflow:hidden;">
            <tr>
              <td style="padding:32px 32px 8px 32px;">
                <p style="margin:0;font-size:13px;letter-spacing:0.04em;text-transform:uppercase;color:#6b7280;">Arckatech</p>
                ${params.ambiente==='teste'?'<p style="margin:8px 0;color:#92400e;font-size:13px;font-weight:600;">HOMOLOGAÇÃO · Convite de teste, sem efeito em produção.</p>':''}
                <h1 style="margin:8px 0 0 0;font-size:20px;color:#111827;">Você foi convidado para o Portal do Segurado</h1>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 32px;">
                <p style="margin:0 0 12px 0;font-size:14px;line-height:1.6;color:#374151;">Olá, ${escapeEmailHtml(primeiroNome)},</p>
                <p style="margin:0 0 12px 0;font-size:14px;line-height:1.6;color:#374151;">
                  A empresa <strong>${escapeEmailHtml(params.razaoSocial)}</strong> foi cadastrada no Portal do Segurado Arckatech.
                  Para acessar, defina sua senha e aceite o Termo de Uso clicando no botão abaixo.
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:8px 32px 24px 32px;" align="center">
                <a href="${escapeEmailHtml(params.activationUrl)}" style="display:inline-block;background-color:#111827;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:12px 24px;border-radius:8px;">
                  Definir senha e ativar minha conta
                </a>
              </td>
            </tr>
            <tr>
              <td style="padding:0 32px 32px 32px;">
                <p style="margin:0;font-size:12px;line-height:1.6;color:#9ca3af;">
                  Se o botão não funcionar, copie e cole este link no navegador:<br />
                  <span style="word-break:break-all;">${escapeEmailHtml(params.activationUrl)}</span>
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

/**
 * Envia o e-mail de convite de ativação. Nunca lança — falhas (chave ausente, erro de rede,
 * resposta não-2xx da Resend) são logadas e devolvidas em `motivo`, para quem chamar decidir o
 * que mostrar ao usuário (ex: "cadastro criado, mas não foi possível enviar o e-mail").
 */
export async function sendActivationInviteEmail(params: ActivationEmailParams): Promise<SendEmailResult> {
  const apiKey = process.env.RESEND_API_KEY;
  const fromEmail = process.env.RESEND_FROM_EMAIL || 'convites@arckatech.com.br';

  if (!apiKey) {
    console.warn(
      `[emailService] RESEND_API_KEY não configurada — e-mail de convite para ${params.to} NÃO enviado (só logado). Configure a variável de ambiente no Easypanel para habilitar o envio real.`
    );
    return { enviado: false, motivo: 'RESEND_API_KEY não configurada no ambiente do servidor.' };
  }

  try {
    const response = await fetch(RESEND_API_URL, {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [params.to],
        subject: `${params.ambiente==='teste'?'[HOMOLOGAÇÃO] ':''}Convite: acesso ao Portal do Segurado — ${params.razaoSocial}`,
        html: buildActivationEmailHtml(params)
      })
    });

    if (!response.ok) {
      console.error(`[emailService] Falha ao enviar convite de ativação via Resend (HTTP ${response.status}).`);
      return { enviado: false, motivo: `A Resend recusou o envio (HTTP ${response.status}).` };
    }

    return { enviado: true };
  } catch (err: any) {
    console.error(`[emailService] Erro de rede ao chamar a API da Resend (destinatário ${params.to}):`, err);
    return { enviado: false, motivo: 'Erro de rede ao tentar enviar o e-mail.' };
  }
}

export async function sendBackofficeActivationInviteEmail(
  params: BackofficeActivationEmailParams
): Promise<SendEmailResult> {
  const apiKey = process.env.RESEND_API_KEY;
  const fromEmail = process.env.RESEND_FROM_EMAIL || 'convites@arckatech.com.br';

  if (!apiKey) {
    console.warn(
      `[emailService] RESEND_API_KEY não configurada — convite backoffice para ${params.to} não enviado.`
    );
    return { enviado: false, motivo: 'RESEND_API_KEY não configurada no ambiente do servidor.' };
  }

  const primeiroNome =
    (params.nomeDestinatario || '').trim().split(/\s+/)[0] || params.nomeDestinatario;
  const html = `<!doctype html>
<html lang="pt-BR">
  <body style="margin:0;padding:0;background-color:#f4f5f7;font-family:Arial,Helvetica,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f5f7;padding:32px 0;">
      <tr><td align="center">
        <table role="presentation" width="480" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:12px;">
          <tr><td style="padding:32px;">
            <p style="margin:0 0 8px;color:#6b7280;font-size:13px;">Arckatech</p>
            <h1 style="margin:0 0 20px;color:#111827;font-size:20px;">Ative seu acesso ao Portal Arckatech</h1>
            <p style="color:#374151;font-size:14px;line-height:1.6;">Olá, ${primeiroNome}.</p>
            <p style="color:#374151;font-size:14px;line-height:1.6;">
              Você foi convidado como <strong>${params.perfil}</strong> da empresa
              <strong>${params.razaoSocial}</strong>. Defina sua senha para ativar o acesso.
            </p>
            <p style="margin:24px 0;text-align:center;">
              <a href="${params.activationUrl}" style="display:inline-block;background:#111827;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;font-size:14px;font-weight:600;">
                Definir senha
              </a>
            </p>
            <p style="font-size:12px;color:#9ca3af;line-height:1.6;">
              Se o botão não funcionar, copie e cole este link:<br />
              <span style="word-break:break-all;">${params.activationUrl}</span>
            </p>
          </td></tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>`;

  try {
    const response = await fetch(RESEND_API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [params.to],
        subject: `Convite: acesso Arckatech — ${params.razaoSocial}`,
        html
      })
    });

    if (!response.ok) {
      return {
        enviado: false,
        motivo: `A Resend recusou o envio (HTTP ${response.status}).`
      };
    }
    return { enviado: true };
  } catch {
    return { enviado: false, motivo: 'Erro de rede ao tentar enviar o e-mail.' };
  }
}

/**
 * Notificação de Embarques Retroativos (pacote de 23/09, compartilhado pelo usuário) — envia à
 * corretora nova quando uma Troca de Parceria (`POST /admin/policies/:id/trocar-parceria`) tem
 * `vigencia_inicio` no passado.
 */
export interface PartnerChangeEmailParams {
  to: string;
  nomeDestinatario: string;
  numeroApolice: string;
  papel: 'lider' | 'cocorretora' | 'assessoria';
  dataRetroativa: string;
  prazoLimite: string;
  respostaUrl: string;
}

function papelEmPortugues(papel: PartnerChangeEmailParams['papel']): string {
  if (papel === 'lider') return 'Corretora Líder';
  if (papel === 'cocorretora') return 'Cocorretora';
  return 'Assessoria';
}

function buildPartnerChangeEmailHtml(params: PartnerChangeEmailParams): string {
  const primeiroNome = (params.nomeDestinatario || '').trim().split(/\s+/)[0] || params.nomeDestinatario;
  const dataFormatada = new Date(params.dataRetroativa).toLocaleDateString('pt-BR');
  const prazoFormatado = new Date(params.prazoLimite).toLocaleString('pt-BR');
  return `<!doctype html>
<html lang="pt-BR">
  <body style="margin:0;padding:0;background-color:#f4f5f7;font-family:Arial,Helvetica,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f5f7;padding:32px 0;">
      <tr>
        <td align="center">
          <table role="presentation" width="480" cellpadding="0" cellspacing="0" style="background-color:#ffffff;border-radius:12px;overflow:hidden;">
            <tr>
              <td style="padding:32px 32px 8px 32px;">
                <p style="margin:0;font-size:13px;letter-spacing:0.04em;text-transform:uppercase;color:#6b7280;">Arckatech</p>
                <h1 style="margin:8px 0 0 0;font-size:20px;color:#111827;">Você foi vinculado como ${papelEmPortugues(params.papel)}</h1>
              </td>
            </tr>
            <tr>
              <td style="padding:16px 32px;">
                <p style="margin:0 0 12px 0;font-size:14px;line-height:1.6;color:#374151;">Olá, ${primeiroNome},</p>
                <p style="margin:0 0 12px 0;font-size:14px;line-height:1.6;color:#374151;">
                  Sua corretora passou a ser ${papelEmPortugues(params.papel)} da apólice <strong>${params.numeroApolice}</strong>,
                  com vigência retroativa a partir de <strong>${dataFormatada}</strong>.
                  Você precisa decidir se assume a responsabilidade pelos embarques já realizados desde essa data.
                </p>
                <p style="margin:0 0 12px 0;font-size:14px;line-height:1.6;color:#374151;">
                  Prazo para responder: <strong>${prazoFormatado}</strong>. Sem resposta até lá, a notificação expira automaticamente.
                </p>
              </td>
            </tr>
            <tr>
              <td style="padding:8px 32px 24px 32px;" align="center">
                <a href="${params.respostaUrl}" style="display:inline-block;background-color:#111827;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:12px 24px;border-radius:8px;">
                  Responder agora
                </a>
              </td>
            </tr>
            <tr>
              <td style="padding:0 32px 32px 32px;">
                <p style="margin:0;font-size:12px;line-height:1.6;color:#9ca3af;">
                  Se o botão não funcionar, copie e cole este link no navegador:<br />
                  <span style="word-break:break-all;">${params.respostaUrl}</span>
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

/**
 * Notificação de Embarques Retroativos (pacote de 23/09, compartilhado pelo usuário) — envia à
 * corretora nova quando uma Troca de Parceria (`POST /admin/policies/:id/trocar-parceria`) tem
 * `vigencia_inicio` no passado. Mesmo padrão de "nunca lança" de `sendActivationInviteEmail`.
 */
export async function sendPartnerChangeNotificationEmail(params: PartnerChangeEmailParams): Promise<SendEmailResult> {
  const apiKey = process.env.RESEND_API_KEY;
  const fromEmail = process.env.RESEND_FROM_EMAIL || 'convites@arckatech.com.br';

  if (!apiKey) {
    console.warn(
      `[emailService] RESEND_API_KEY não configurada — notificação de embarque retroativo para ${params.to} NÃO enviada (só logada).`
    );
    return { enviado: false, motivo: 'RESEND_API_KEY não configurada no ambiente do servidor.' };
  }

  try {
    const response = await fetch(RESEND_API_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [params.to],
        subject: `Ação necessária: embarques retroativos da apólice ${params.numeroApolice}`,
        html: buildPartnerChangeEmailHtml(params)
      })
    });

    if (!response.ok) {
      const errBody = await response.text().catch(() => '');
      console.error(`[emailService] Falha ao enviar notificação de embarque retroativo (status ${response.status}) para ${params.to}: ${errBody}`);
      return { enviado: false, motivo: `A Resend recusou o envio (HTTP ${response.status}).` };
    }

    return { enviado: true };
  } catch (err: any) {
    console.error(`[emailService] Erro de rede ao chamar a API da Resend (destinatário ${params.to}):`, err);
    return { enviado: false, motivo: 'Erro de rede ao tentar enviar o e-mail.' };
  }
}
