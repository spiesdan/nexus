/**
 * A política de retenção — regra PURA, sem banco e sem env, para a poda da fila
 * e o expurgo da auditoria (issue #261).
 *
 * ─── Por que um módulo, e não `z.coerce.number()` em `lib/env.ts` ───────────
 *
 * `lib/env.ts` LANÇA quando o schema recusa, e no Next isso acontece na primeira
 * requisição — com healthcheck TCP puro, o contêiner fica `healthy` com 100% das
 * respostas em 500. É a mesma armadilha documentada em `AI_BUDGET_ENFORCEMENT`:
 * um `z.coerce.number().int().positive()` aqui transformaria
 * `JOB_QUEUE_RETENTION_DAYS=noventa` — digitado às 2h por quem está tentando
 * liberar espaço — no derrubador do produto inteiro. As duas chaves entram como
 * `z.string()` e são interpretadas AQUI, onde lixo resolve para o lado seguro.
 *
 * ─── O piso não é sugestão ──────────────────────────────────────────────────
 *
 * Este módulo devolve o número que o CHAMADOR pede ao banco; para a FILA e a
 * AUDITORIA o piso de verdade mora dentro de `fn_podar_fila_de_jobs` e
 * `fn_expurgar_auditoria_vencida` (`greatest(..., piso)`), porque só lá ele vale
 * para QUALQUER chamador — inclusive um `psql` na mão. Repeti-lo aqui serve para
 * outra coisa: para o operador ver no log que o valor dele foi elevado, em vez
 * de descobrir pela ausência de efeito. Os dois lados usam as mesmas constantes
 * deste arquivo, e `tests/invariants/retencao-poda-e-expurgo.test.ts` compara os
 * dois.
 *
 * ⚠️ A CAPTAÇÃO É A EXCEÇÃO, e por isso o aviso NÃO diz mais "o piso também é
 * aplicado dentro da função do banco": para `webhook_lead_captures` isso seria
 * FALSO. A poda dela é um DELETE do admin client (`lib/webhooks/retencao-da-
 * captacao.ts`), não uma `security definer` — não há função onde enfiar o piso,
 * e o alcance dele termina no TypeScript. Uma frase que promete uma proteção
 * inexistente é pior que a ausência da frase: ela faz quem lê parar de checar.
 */

/** 90 dias. Longe o bastante do horizonte em que "1º outbound" ainda diz algo. */
export const RETENCAO_FILA_DIAS_PADRAO = 90;
/** Piso da fila: abaixo disso a cascata em `send_ledger` alcança lead vivo. */
export const RETENCAO_FILA_DIAS_PISO = 7;
/** 1825 dias = os 5 anos da regra L-10 (`docs/business-rules`, L-10). */
export const RETENCAO_AUDITORIA_DIAS_PADRAO = 1825;
/** Piso da auditoria: o knob nunca vira apagador de rastro recente. */
export const RETENCAO_AUDITORIA_DIAS_PISO = 90;
/**
 * 365 dias para o HISTÓRICO de leads captados (`webhook_lead_captures`).
 *
 * Muito mais longo que a fila e mais curto que a auditoria, e as duas pontas
 * têm razão: a linha não é despejo de depuração (é o que a aba "Leads
 * recebidos" mostra, e a pergunta útil — "de qual campanha veio quem fechou?" —
 * é de meses atrás), mas também não é rastro legal de 5 anos. Um ano fiscal
 * inteiro, a ~1 kB por formulário: 300 leads/dia dão ~110 MB.
 */
/**
 * Quantos dias de PASSADO o espelho da agenda conectada guarda.
 *
 * `calendar_external_events` é cache do que o Google já tem: reconstruível pelo
 * sync, apagado em cascata quando a conexão sai. Sem prazo, "espelho" vira só um
 * nome mais simpático para um arquivo permanente de compromissos de terceiros —
 * guardado por um produto que declarou não ser o controlador daquele dado.
 *
 * O corte é por `ends_at`, nunca por `created_at`: compromisso futuro não
 * envelhece, e apagá-lo faria a agenda marcar em cima de hora ocupada.
 */
export const RETENCAO_ESPELHO_AGENDA_DIAS_PADRAO = 90;

/**
 * Piso BAIXO de propósito, ao contrário do da auditoria.
 *
 * 90 dias de piso existem lá para o knob não virar apagador de rastro depois de
 * um incidente. Aqui é cache: quem quiser mais passado pede ao sync, que repõe.
 * Piso alto não protegeria ninguém — só guardaria mais tempo dado de terceiro.
 */
export const RETENCAO_ESPELHO_AGENDA_DIAS_PISO = 7;

export const RETENCAO_CAPTACAO_DIAS_PADRAO = 365;
/**
 * Piso da captação: o knob nunca vira apagador de ORIGEM.
 *
 * A tabela guarda de onde o contato veio — a página, o IP, a campanha, o
 * consentimento implícito de ter preenchido. Trinta dias é o mínimo em que essa
 * pergunta ainda tem chance de ser feita.
 *
 * ⚠️ DIFERENÇA DECLARADA em relação aos dois pisos acima: aqueles moram DENTRO
 * de uma função do banco (`greatest(..., piso)`), o que os faz valer até para
 * um `psql` na mão. Este mora no TypeScript que apaga
 * (`lib/webhooks/retencao-da-captacao.ts`), porque a poda da captação é um
 * DELETE do admin client, não uma `security definer` — não há função onde
 * enfiá-lo. O alcance é menor e está escrito aqui em vez de presumido.
 */
export const RETENCAO_CAPTACAO_DIAS_PISO = 30;

/**
 * Retenção da TELEMETRIA DE IA: `knowledge_searches` (created_at),
 * `flywheel_judge_verdicts` (judged_at) e `flywheel_distiller_proposals`
 * (proposed_at).
 *
 * 180 dias: cobre dois trimestres de comparação de recall/flywheel sem manter
 * para sempre telemetria de busca e propostas de conjunto. Piso próprio de
 * 30 dias — abaixo disso a janela de investigação de um incidente recente
 * some; o piso mora no TypeScript (poda em admin client, em lotes por idade e
 * sem seletor de organização), por isso a isenção declarada em
 * `retencao-todo-piso-tem-dono`: não existe função SQL onde enfiá-lo.
 */
export const RETENCAO_TELEMETRIA_IA_DIAS_PADRAO = 180;
export const RETENCAO_TELEMETRIA_IA_DIAS_PISO = 30;

/**
 * Retenção da LINHA RESUMIDA de `agent_step_approvals` (args originais já
 * apagados em toda decisão/expiração/anonimização): 30 dias de histórico na
 * fila; a decisão em si fica em `api_audit_log` pela política de auditoria.
 * Piso próprio de 30 dias (não encurta mais que isso); pendente expira em 24h
 * independentemente desta retenção. Poda em admin client em lotes por idade
 * (sem seletor de organização), logo o piso também mora no TypeScript.
 */
export const RETENCAO_APROVACOES_IA_DIAS_PADRAO = 30;
export const RETENCAO_APROVACOES_IA_DIAS_PISO = 30;

/**
 * Retenção L5 das tabelas de SSO da Expedição (`expedicao_sso_replay` e
 * `expedicao_sso_sessoes`): 7 dias após `expira_em` (o jti vale 60 s e a
 * sessão 20 min; a janela curta evita guardar IP/hash além do necessário).
 * Piso 1 dia; o expurgo SQL rejeita prazo <= 0/nulo (fail-closed).
 */
export const RETENCAO_EXPEDICAO_SSO_DIAS_PADRAO = 7;
export const RETENCAO_EXPEDICAO_SSO_DIAS_PISO = 1;

/**
 * Retenção L5 dos tokens curtos Fleetbase do BFF
 * (`expedicao_bff_tokens_fleetbase`, A-03b): 7 dias após `expira_em` ou
 * `revogado_em` (o token vale 15–30 min; a janela curta evita guardar
 * ciphertext além do necessário). Piso 1 dia; o expurgo SQL
 * (`fn_expedicao_bff_tokens_expurgar`) rejeita prazo/limite nulo ou <=0
 * (fail-closed), por isso o piso mora no TypeScript.
 */
export const RETENCAO_EXPEDICAO_BFF_TOKENS_DIAS_PADRAO = 7;
export const RETENCAO_EXPEDICAO_BFF_TOKENS_DIAS_PISO = 1;

/**
 * Tempo de vida (retenção L5) dos arquivos/provas do BFF
 * (`expedicao_bff_arquivos` + objeto no bucket privado `expedicao-provas`):
 * 30 dias por padrão, piso 1 dia. O expurgo roda em admin client no cron
 * `data-retention` (remove objeto do storage e metadado, fail-closed se o
 * storage recusar) e exige `expira_em` obrigatório no upload.
 */
export const RETENCAO_EXPEDICAO_BFF_ARQUIVOS_DIAS_PADRAO = 30;
export const RETENCAO_EXPEDICAO_BFF_ARQUIVOS_DIAS_PISO = 1;

/** Prazo de vida de um pedido de aprovação pendente (B-7): 24 horas. */
export const PRAZO_APROVACAO_PENDENTE_HORAS = 24;

export interface RetencaoInterpretada {
  /** Dias a pedir ao banco. Nunca abaixo do piso, nunca `NaN`. */
  readonly dias: number;
  /**
   * Frase pronta em pt-BR quando o valor do operador NÃO foi usado como escrito.
   * `null` quando a chave está ausente (o caso normal) ou foi aceita inteira.
   * Nunca a frase tranquilizadora: se o número dele não valeu, o log diz.
   */
  readonly aviso: string | null;
}

/**
 * Interpreta o valor cru de uma variável de ambiente de retenção.
 *
 * Ausente ou vazio → o padrão, sem aviso (é o caminho de toda instalação que
 * nunca editou `.env`, e a doutrina de packaging exige que ele funcione).
 * Não-numérico, zero ou negativo → o padrão, COM aviso.
 * Abaixo do piso → o piso, COM aviso.
 */
export function interpretarRetencao(
  bruto: string | undefined,
  opcoes: { readonly chave: string; readonly padrao: number; readonly piso: number },
): RetencaoInterpretada {
  const texto = (bruto ?? "").trim();
  if (texto === "") return { dias: opcoes.padrao, aviso: null };

  // `Number()` e não `parseInt`: `parseInt("90dias")` devolve 90 em silêncio, e
  // aceitar sufixo faria `JOB_QUEUE_RETENTION_DAYS=90d` virar 90 sem o operador
  // saber que o `d` foi ignorado. Aqui ele é lixo, e lixo tem aviso.
  const numero = Number(texto);
  if (!Number.isFinite(numero) || !Number.isInteger(numero) || numero <= 0) {
    return {
      dias: opcoes.padrao,
      aviso:
        `${opcoes.chave}="${texto}" não é um número inteiro de dias — ` +
        `usando o padrão de ${opcoes.padrao} dias.`,
    };
  }

  if (numero < opcoes.piso) {
    return {
      dias: opcoes.piso,
      aviso:
        `${opcoes.chave}=${numero} está abaixo do piso de ${opcoes.piso} dias — ` +
        `usando ${opcoes.piso}.`,
    };
  }

  return { dias: numero, aviso: null };
}
