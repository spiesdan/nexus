import type { SupabaseClient } from "@supabase/supabase-js";

import { caminhoDoCertificadoNoSidecar } from "@/lib/fiscal/certificado";
import { classificacaoDoNcm } from "@/lib/fiscal/classificacao-por-ncm";
import { competenciaDaEmissao } from "@/lib/fiscal/competencia";
import { decidirIbsCbsDaCompetencia } from "@/lib/fiscal/ibscbs-2027";
import { competenciaDoMesDoDia } from "@/lib/fiscal/rtc-aliquotas";
import {
  motivoCativsn90Incompativel,
  motivoCativsnRecusado,
  rtcDaConfig,
  rtcDeTesteEm2027,
  rtcParaPayload,
  type AliquotaSnDoMes,
  type RtcDaEmissao,
  type RtcNoPayload,
} from "@/lib/fiscal/rtc";
import type { ExtrasFiscais } from "@/lib/schemas/fiscal";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptWebhookSecret } from "@/lib/webhooks/secrets";

/**
 * O PAYLOAD DO SPED — monta o contrato do sidecar a partir do pedido.
 *
 * Função pura (montarSpedPayload) + ida ao banco (carregarContextoSped) em
 * separado: a montagem é testável sem Postgres, e o que falta (NCM do
 * produto, endereço do emitente) volta como ERRO NOMEANDO O CAMPO — nunca
 * como presunção. Imposto presumido é crime fiscal; campo ausente é 422.
 */

export interface EmitenteSped {
  serie: string;
  natureza_operacao: string;
  cfop_padrao: string;
  emitente_documento: string | null;
  /**
   * Razão social do emitente — vai em `<emit><xNome>` e é o que sai impresso no
   * DANFE. Vem de `organizations.legal_name`, NUNCA do CNPJ.
   *
   * ─── O defeito que este campo corrige ─────────────────────────────────────
   *
   * O payload mandava `razao: emitente.emitente_documento`, porque
   * `fiscal_settings` não tem coluna de nome. Resultado medido na primeira
   * NF-e real (03/11/2026): o DANFE sairia com
   * `35.233.142/0001-83` no lugar do nome da empresa.
   *
   * O nome existe — `organizations.legal_name` é NOT NULL — e é a mesma razão
   * social que o relatório de LGPD usa como controlador. O que faltava era ler.
   */
  razao_social: string | null;
  ie: string | null;
  crt: string;
  logradouro: string | null;
  numero_end: string | null;
  bairro: string | null;
  municipio: string | null;
  codigo_municipio: string | null;
  uf: string | null;
  cep: string | null;
  ambiente: string;
  certificado_path: string | null;
  /** "stub" | "spednfe" — vem do select do carregarContextoSped; opcional para não quebrar quem monta emitente à mão. */
  provedor?: string;
  /**
   * Fuso IANA da organização (`organizations.timezone`). Decide a competência
   * da nota; vazio/inválido cai no padrão do produto.
   */
  timezone?: string | null;
  /**
   * RTC configurado pelo contador (modo, cAtivSN, CST/cClassTrib, alíquotas).
   * `null` = não configurado — em 2026 sai o grupo de teste; em 2027, sem grupo.
   */
  rtc?: RtcDaEmissao | null;
}

export interface ItemSped {
  codigo: string;
  descricao: string;
  ncm: string | null;
  cfop: string | null;
  unidade: string | null;
  quantidade: number;
  preco_cents: number;
  desconto_pct: number;
  /** CST/cClassTrib do item; ausente = a classificação pelo NCM. */
  cst_ibscbs?: string | null;
  cclass_trib?: string | null;
  /** Redução de alíquota do item, em % (0-99,99). Só no regime regular. */
  p_red_ibs?: number | null;
  p_red_cbs?: number | null;
  /** cAtivSN do item (NT 2026.005); ausente = o da configuração fiscal. */
  cativsn?: string | null;
}

export interface PayloadSped {
  config: Record<string, unknown>;
  certificado_arquivo: string;
  certificado_senha: string;
  pedido: Record<string, unknown>;
  itens: Record<string, unknown>[];
  /** Grupos da emissão (transporte/cobrança/adicionais/entrega) — null = sem extras. */
  extras: ExtrasFiscais | null;
}

export type FaltaSped = { ok: false; falta: string };
export type ProntoSped = { ok: true; payload: PayloadSped };

/** Devolve o que falta, em português direto, ou o payload pronto. */
export function montarPayloadSped(
  emitente: EmitenteSped,
  senhaCertificado: string,
  /**
   * De qual organização é este pedido.
   *
   * Existe só para o certificado: o sidecar valida que `certificado_arquivo`
   * está dentro de `/certs/`, e o `certificado_path` do banco é o NOME do
   * arquivo. Como o certificado é por organização, o caminho completo só pode
   * ser montado com o id. Passar o `ContextoSped` inteiro aqui seria mais
   * simples e acoplaria esta função (que é pura e testável sem banco) a uma
   * consulta.
   */
  organizationId: string,
  pedido: {
    numero: number;
    nome: string;
    documento: string | null;
    /**
     * IE do destinatário e o `indIEDest` que ela implica (1 com IE, 2 isento,
     * 9 não contribuinte). Vêm do cadastro; ausente = 9, que é o valor do
     * leiaute para "não contribuinte".
     */
    ie?: string | null;
    indicador_ie?: string | null;
    frete_cents: number;
  },
  itens: ItemSped[],
  extras?: ExtrasFiscais | null,
  /** Competência da nota e se o RTC/cAtivSN já está configurado (guarda de 2027). */
  opcoes: { dataCompetencia?: string } = {},
): ProntoSped | FaltaSped {
  if (!emitente.emitente_documento)
    return { ok: false, falta: "CNPJ do emitente (configuração fiscal)" };
  // A razão social é o `<xNome>` do emitente: sem ela o DANFE sai com o CNPJ
  // no lugar do nome. Não há default seguro — o valor mora no cadastro da
  // organização (`legal_name`), e presumir qualquer coisa imprime documento
  // fiscal errado. Recusar nomeia o campo.
  if (!emitente.razao_social?.trim()) {
    return { ok: false, falta: "Razão social do emitente (cadastro da organização)" };
  }
  if (!emitente.ie) return { ok: false, falta: "Inscrição Estadual (configuração fiscal)" };
  if (!emitente.uf) return { ok: false, falta: "UF do emitente (configuração fiscal)" };
  if (!emitente.codigo_municipio) {
    return { ok: false, falta: "Código IBGE do município (configuração fiscal)" };
  }
  if (!emitente.certificado_path) {
    return { ok: false, falta: "Certificado A1: coloque o .pfx em /certs e registre o caminho" };
  }
  if (!senhaCertificado) return { ok: false, falta: "Senha do certificado" };
  // O path do certificado é montado AQUI, a partir da organização, e não lido
  // do banco: o sidecar exige o caminho completo dentro de `/certs/` e o
  // `certificado_path` gravado é só o nome. `null` só acontece com organização
  // malformada, que `carregarContextoSped` já impede — mas o payload declara
  // `certificado_arquivo: string`, então a recusa é nomeada em vez de virar um
  // `null` no meio do envelope para o sidecar recusar com mensagem genérica.
  const caminhoCertificado = caminhoDoCertificadoNoSidecar(organizationId);
  if (!caminhoCertificado) {
    return { ok: false, falta: "Organização inválida para montar o caminho do certificado" };
  }
  if (itens.length === 0) return { ok: false, falta: "Ao menos 1 item" };

  for (const item of itens) {
    if (!item.ncm) return { ok: false, falta: `NCM do produto "${item.descricao}"` };
    // O cAtivSN do item vence o da configuração, mas precisa ser de mercadoria:
    // 05–14 são de serviço. A mensagem nomeia o item para a pessoa saber onde
    // corrigir, em vez de a nota sair com um código que o emissor não sustenta.
    if (item.cativsn != null && item.cativsn !== "") {
      const motivoCativsn = motivoCativsnRecusado(item.cativsn);
      if (motivoCativsn) {
        return { ok: false, falta: `Item "${item.descricao}": ${motivoCativsn}` };
      }
    }
  }

  // O local de entrega é um TLocal: o leiaute exige CNPJ ou CPF no grupo, e
  // quem vem do pedido é o do destinatário. Sem documento não há como
  // preencher — nomear em vez de emitir com o grupo pela metade.
  if (extras?.entrega && !pedido.documento) {
    return { ok: false, falta: "CPF/CNPJ do destinatário para o local de entrega" };
  }

  // ─── O AJUSTE DA NOTA FICA AQUI — NÃO VAI AO SIDECAR ───────────────────────
  //
  // `destinatario` e `itens` são a correção feita na tela depois de uma
  // rejeição. Ela já foi aplicada NESTE payload — o destinatário entrou em
  // `pedido`, os itens na lista acima. Mandá-los adiante entregaria ao emissor
  // um contrato que ele não conhece (e que ele, corretamente, ignoraria).
  const { destinatario: _ajusteDoDestinatario, itens: _ajusteDosItens, ...extrasDoXml } =
    extras ?? {};
  const extrasParaOSidecar =
    Object.keys(extrasDoXml).length > 0 ? (extrasDoXml as ExtrasFiscais) : null;

  // A competência segue a UF do emitente: é o mesmo fuso que o `dhEmi` usa no
  // sidecar. `organizations.timezone` fica só como fallback quando a UF falta.
  const competencia =
    opcoes.dataCompetencia ??
    competenciaDaEmissao(new Date(), emitente.uf, emitente.timezone);
  // O grupo de teste de 2026 não atravessa a virada, nem "configurado": a
  // recusa é pela competência, na camada pura, e o payload a repete aqui para
  // que um chamador manual (ou versão antiga) não a contorne.
  const rtcValido =
    emitente.rtc && !rtcDeTesteEm2027(emitente.rtc, competencia) ? emitente.rtc : null;
  const decisaoIbsCbs = decidirIbsCbsDaCompetencia({
    dataCompetencia: competencia,
    rtcConfigurado: rtcValido != null,
  });
  const rtcNoPayload: RtcNoPayload | null = rtcValido
    ? rtcParaPayload(rtcValido)
    : decisaoIbsCbs.incluir
      ? null
      : { incluir: false };

  const itensDoPayload = itens.map((i) => {
    // O item vence o padrão da empresa. A classificação explícita (cadastro
    // ou ajuste da nota) manda; sem ela, a lista fechada por NCM decide —
    // 200035 nos 7 NCMs do Anexo VIII, 000001 em todo o resto. A redução de
    // 60% acompanha o 200035 quando o item não traz o percentual — mas só no
    // regime regular: no Simples puro (gTribSN) o 200035 recebe o MESMO par
    // cheio do 000001, sem redutor e sem gRed (teste oficial na calculadora
    // da RFB, CRT 1, cAtivSN 01).
    const classificacao =
      i.cst_ibscbs && i.cclass_trib
        ? { cst: i.cst_ibscbs, cclassTrib: i.cclass_trib, reducao: null as number | null }
        : classificacaoDoNcm(i.ncm);
    const reducaoPadrao = classificacao.cclassTrib === "200035" ? 60 : null;
    const noSimplesPuro = rtcValido?.modo === "simples";
    return {
      codigo: i.codigo,
      descricao: i.descricao,
      ncm: i.ncm,
      cfop: i.cfop,
      unidade: i.unidade ?? "UN",
      quantidade: i.quantidade,
      preco_cents: i.preco_cents,
      desconto_pct: i.desconto_pct,
      cst_ibscbs: classificacao.cst,
      cclass_trib: classificacao.cclassTrib,
      p_red_ibs: noSimplesPuro ? null : (i.p_red_ibs ?? reducaoPadrao),
      p_red_cbs: noSimplesPuro ? null : (i.p_red_cbs ?? reducaoPadrao),
      // O código vai RESOLVIDO por item: o do cadastro vence, e o da
      // configuração é o padrão de quem não tem código próprio. O leiaute
      // põe o cAtivSN dentro do gTribSN de cada item, então mercadoria e
      // não tributável convivem na mesma nota.
      cativsn: i.cativsn ?? rtcNoPayload?.cativsn ?? null,
    };
  });

  // cAtivSN 90 só vale com cClassTrib de operação não tributável compatível.
  // Emissão FAIL-CLOSED: item efetivo (override do produto ou herança da
  // configuração) com 90 + cClassTrib incompatível reprova antes de montar o
  // payload — nada é transmitido, e o motivo nomeia o item.
  for (const item of itensDoPayload) {
    if (item.cativsn === "90") {
      const motivo90 = motivoCativsn90Incompativel(item.cativsn, item.cclass_trib);
      if (motivo90) {
        return { ok: false, falta: `Item "${item.descricao}": ${motivo90}` };
      }
    }
  }

  return {
    ok: true,
    payload: {
      config: {
        // A competência vai EXPLÍCITA: o sidecar roda em UTC e não pode
        // decidir a virada pelo próprio relógio. Só payload antigo, sem esta
        // chave, faz ele cair em `date('Y-m-d')`.
        data_competencia: competencia,
        // A guarda de 2027: sem RTC, o sidecar não escreve IBSCBS/IBSCBSTot.
        ibscbs_incluir: decisaoIbsCbs.incluir,
        ibscbs_aviso: decisaoIbsCbs.aviso,
        // O sidecar exige esta chave para saber que o RTC existe. Sem ela,
        // a partir de 2027 ele omite SEMPRE, mesmo quando o app manda incluir.
        rtc_configurado: rtcValido != null,
        rtc: rtcNoPayload,
        ambiente: emitente.ambiente,
        serie: emitente.serie,
        cnpj: emitente.emitente_documento,
        razao: emitente.razao_social.trim(),
        ie: emitente.ie,
        crt: emitente.crt,
        natureza: emitente.natureza_operacao,
        cfop: emitente.cfop_padrao,
        logradouro: emitente.logradouro,
        numero_end: emitente.numero_end,
        bairro: emitente.bairro,
        municipio: emitente.municipio,
        codigo_municipio: emitente.codigo_municipio,
        uf: emitente.uf,
        cep: emitente.cep,
      },
      certificado_arquivo: caminhoCertificado,
      certificado_senha: senhaCertificado,
      pedido: {
        numero_nota: pedido.numero,
        nome: pedido.nome,
        documento: pedido.documento,
        ie: pedido.ie ?? null,
        indicador_ie: pedido.indicador_ie ?? "9",
        frete_cents: pedido.frete_cents,
      },
      itens: itensDoPayload,
      extras: extrasParaOSidecar,
    },
  };
}

export interface ContextoSped {
  emitente: EmitenteSped;
  senhaCertificado: string | null;
  /**
   * De qual organização é este contexto.
   *
   * Existe pelo certificado: o `certificado_path` do banco é só o NOME do
   * arquivo, e o sidecar exige o caminho completo dentro de `/certs/`. Como o
   * certificado é por organização, o caminho só pode ser montado com o
   * `organization_id` — que vem do contexto, e não do campo que o navegador
   * um dia gravou.
   */
  orgId: string;
  /**
   * Competência da nota (`YYYY-MM-DD`) no fuso da organização, resolvida uma
   * única vez a partir do instante da emissão.
   *
   * O drain passa este valor no payload; nenhuma etapa do S2 pergunta a hora
   * de novo. É o que impede a nota das 23h30 de 31/12 de virar 2027 no meio do
   * caminho.
   */
  competencia: string;
}

/**
 * Lê config + senha (decifrada) com admin client. Fonte confiável: org do JWT.
 *
 * `instante` é o momento da EMISSÃO (o drain captura um só e reaproveita);
 * `dataCompetencia` existe para um chamador que já tenha resolvido o dia no
 * fuso da UF. Sem nenhum dos dois, o relógio é lido aqui — e só aqui.
 * `admin` é injetável para o teste da consulta da alíquota com admin falso;
 * em produção é o service role.
 */
export async function carregarContextoSped(
  orgId: string,
  opcoes?: {
    instante?: Date;
    dataCompetencia?: string | null;
    admin?: SupabaseClient;
  },
): Promise<ContextoSped | null> {
  const admin = opcoes?.admin ?? createAdminClient();
  const [{ data }, { data: org }] = await Promise.all([
    admin
      .from("fiscal_settings")
      .select(
        "serie, natureza_operacao, cfop_padrao, emitente_documento, ie, crt, " +
          "logradouro, numero_end, bairro, municipio, codigo_municipio, uf, cep, ambiente, provedor, " +
          "certificado_path, certificado_senha_encrypted, " +
          "rtc_modo, rtc_cativsn, rtc_cst, rtc_cclass_trib, " +
          "rtc_p_ibs_uf, rtc_p_ibs_mun, rtc_p_cbs",
      )
      .eq("organization_id", orgId)
      .maybeSingle(),
    // A razão social do emitente NÃO mora em `fiscal_settings`: mora no
    // cadastro da organização. É ela que vai no `<xNome>` do `<emit>` e sai
    // impressa no DANFE (a primeira NF-e real saiu com o CNPJ no lugar do
    // nome, porque o payload usava `emitente_documento`).
    admin
      .from("organizations")
      .select("legal_name, display_name, timezone")
      .eq("id", orgId)
      .maybeSingle(),
  ]);
  if (!data) return null;
  const cfg = data as unknown as Record<string, unknown> & {
    certificado_senha_encrypted: string | null;
  };
  let senha: string | null = null;
  if (cfg.certificado_senha_encrypted) {
    senha = await decryptWebhookSecret(admin, cfg.certificado_senha_encrypted);
  }
  const { certificado_senha_encrypted: _, ...emitente } = cfg;
  // `organizations.display_name` é outro conceito (nome da instalação/tenant) e
  // tem cadeia própria; fica fora da regra de rótulo de contato por isso.
  const organizacao = org as unknown as {
    legal_name: string | null;
    display_name: string | null;
    timezone: string | null;
  } | null;
  const fuso = organizacao?.timezone ?? null;
  // O instante da emissão vem de cima; a data é o dia civil da UF DO
  // EMITENTE (mesma base do `dhEmi`), com `organizations.timezone` só como
  // fallback quando a UF falta. A competência resolvida acompanha o contexto:
  // a busca da alíquota e a guarda de 2027 usam ESTE valor, sem segunda
  // leitura de relógio.
  const competencia =
    opcoes?.dataCompetencia && /^\d{4}-\d{2}-\d{2}$/.test(opcoes.dataCompetencia)
      ? opcoes.dataCompetencia
      : competenciaDaEmissao(
          opcoes?.instante ?? new Date(),
          (emitente as { uf?: string | null }).uf,
          fuso,
        );
  const competenciaDoMesDaNota = competenciaDoMesDoDia(competencia);

  // A alíquota do Simples é a EFETIVA do mês: sai do RBT12 e do anexo, e muda
  // todo mês. Buscar a linha da competência é o que impede a nota de janeiro
  // de sair com a alíquota de dezembro. Sem linha, `rtcDaConfig` devolve null
  // e a nota de 2027 sai sem o grupo (a decisão segura), nunca com a antiga.
  let aliquotaDoMes: AliquotaSnDoMes | null = null;
  const cfgRtc = emitente as unknown as { rtc_modo?: string | null };
  if (cfgRtc.rtc_modo === "simples" && competenciaDoMesDaNota) {
    const { data: linha } = await admin
      .from("fiscal_rtc_aliquotas_sn")
      .select("competencia, p_ibs_sn, p_cbs_sn")
      .eq("organization_id", orgId)
      .eq("competencia", competenciaDoMesDaNota)
      .maybeSingle();
    if (linha) {
      aliquotaDoMes = {
        competencia: (linha as { competencia: string }).competencia,
        pIbsSn: Number((linha as { p_ibs_sn: number }).p_ibs_sn),
        pCbsSn: Number((linha as { p_cbs_sn: number }).p_cbs_sn),
      };
    }
  }

  return {
    emitente: {
      ...(emitente as unknown as EmitenteSped),
      razao_social:
        organizacao?.legal_name?.trim() || organizacao?.display_name?.trim() || null,
      timezone: fuso,
      // As colunas `rtc_*` são planas no banco; o contrato do emissor usa um
      // bloco só. `rtcDaConfig` devolve `null` quando a configuração está
      // incompleta — e a nota de 2027 então sai sem o grupo, nunca com
      // alíquota parcial ou com o grupo de teste de 2026.
      rtc: rtcDaConfig(
        emitente as unknown as Parameters<typeof rtcDaConfig>[0],
        aliquotaDoMes,
        competencia,
      ),
    },
    senhaCertificado: senha,
    orgId,
    competencia,
  };
}
