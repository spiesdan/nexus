/**
 * PRONTIDÃO DO RTC: o que falta para a organização poder ativar/emitir.
 *
 * Função pura: recebe a configuração, os produtos ativos e a linha de alíquota
 * da competência alvo; devolve o checklist. Não lê banco, relógio nem env —
 * quem chama resolve a competência e carrega os dados. As regras vêm de
 * `rtc.ts`, `rtc-aliquotas.ts` e `classificacao-por-ncm.ts`; aqui só se compõe
 * o checklist, sem duplicar validação fiscal.
 *
 * COMPETÊNCIA ALVO: a competência corrente no fuso do estabelecimento
 * (`competenciaDaEmissao`, UF do emitente e `organizations.timezone` como
 * fallback) se ela já for >= 01/01/2027; antes da virada, a alvo é 2027-01-01.
 * Assim a prontidão de dezembro/2026 já olha a linha de janeiro/2027 que a
 * primeira nota de 2027 vai ler.
 *
 * LIMITAÇÃO CONHECIDA (documentada, não modelada): o RTC só modela CRT 1
 * (Simples Nacional sem excesso de sublimite) e UM par de alíquotas por
 * competência. Receitas segregadas por anexo no mesmo mês e o Anexo da Seiva
 * em 2027 ficam pendentes da contadora; CRT 2/3 não é modelado.
 */
import { competenciaDaEmissao } from "./competencia";
import { VIRADA_IBSCBS } from "./ibscbs-2027";
import {
  avisoDeClassificacaoPorNcm,
  classificacaoDoNcm,
  type ClassificacaoDoItem,
} from "./classificacao-por-ncm";
import { competenciaDoMesDoDia } from "./rtc-aliquotas";
import {
  motivoCativsn90Incompativel,
  motivoCativsnRecusado,
  pendenciasDosCamposRtc,
  rtcDaConfig,
  rtcDeTesteEm2027,
  type ConfigRtcDaOrg,
  type PendenciaRtc,
} from "./rtc";

export interface ConfigRtcCompleta extends ConfigRtcDaOrg {
  crt?: string | null;
  uf?: string | null;
}

export interface ProdutoParaProntidao {
  id: string;
  codigo: string;
  nome: string;
  ncm: string | null;
  cst_ibscbs: string | null;
  cclass_trib: string | null;
  cativsn: string | null;
}

export interface LinhaAliquotaParaProntidao {
  p_ibs_sn: number | string;
  p_cbs_sn: number | string;
}

export interface EntradaProntidaoRtc {
  config: ConfigRtcCompleta;
  produtosAtivos: readonly ProdutoParaProntidao[];
  aliquota: {
    competencia: string;
    linha: LinhaAliquotaParaProntidao | null;
  };
  competenciaAlvo: string;
}

export interface ProdutoPendenteRtc {
  id: string;
  codigo: string;
  nome: string;
  ncm: string | null;
  cst_efetivo: string | null;
  cclass_trib_efetivo: string | null;
  cativsn_efetivo: string | null;
  classificacao_ncm: ClassificacaoDoItem;
  pendencias: PendenciaRtc[];
}

export interface AvisoProdutoRtc {
  produto_id: string;
  codigo: string;
  nome: string;
  ncm: string;
  mensagem: string;
}

export interface ProntidaoRtc {
  ok: boolean;
  competencia_alvo: string;
  rtc_configurado: boolean;
  modo: "simples" | "regular" | null;
  pendencias_org: PendenciaRtc[];
  aliquota: {
    competencia: string;
    necessaria: boolean;
    presente: boolean;
    p_ibs_sn: number | null;
    p_cbs_sn: number | null;
  };
  produtos_ativos: number;
  produtos_pendentes: ProdutoPendenteRtc[];
  avisos: AvisoProdutoRtc[];
}

/**
 * Competência alvo da prontidão: mês corrente >= 2027-01-01, senão 2027-01-01.
 * A data vem do fuso do estabelecimento (UF do emitente; timezone da org só
 * como fallback), a mesma régua do `dhEmi` e da alíquota do mês.
 */
export function competenciaAlvoRtc(
  agora: Date = new Date(),
  uf?: string | null,
  fusoDaOrganizacao?: string | null,
): string {
  const dia = competenciaDaEmissao(agora, uf, fusoDaOrganizacao);
  if (dia < VIRADA_IBSCBS) return VIRADA_IBSCBS;
  return competenciaDoMesDoDia(dia) ?? VIRADA_IBSCBS;
}

function numero(v: number | string | null | undefined): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "string" ? Number(v) : v;
  return Number.isFinite(n) ? n : null;
}

/**
 * Monta o checklist de prontidão. `ok` só é true quando não falta nada na
 * organização (inclusive a alíquota do Simples da competência alvo) e nenhum
 * produto ativo tem pendência de classificação/cAtivSN efetivos.
 */
export function calcularProntidaoRtc(entrada: EntradaProntidaoRtc): ProntidaoRtc {
  const { config, produtosAtivos, aliquota, competenciaAlvo } = entrada;
  const pendenciasOrg = pendenciasDosCamposRtc(config);

  const modo = config.rtc_modo === "simples" || config.rtc_modo === "regular" ? config.rtc_modo : null;
  const necessaria = modo === "simples";
  const linha = aliquota.linha;
  const pIbs = numero(linha?.p_ibs_sn);
  const pCbs = numero(linha?.p_cbs_sn);

  if (necessaria) {
    if (!linha || pIbs === null || pCbs === null || pIbs < 0 || pIbs > 100 || pCbs < 0 || pCbs > 100) {
      pendenciasOrg.push({
        campo: "aliquota",
        motivo:
          `Sem a alíquota efetiva do Simples de ${competenciaAlvo} cadastrada. ` +
          "Cadastre a linha do mês com alíquota do DAS, partilha e memória de cálculo.",
      });
    } else {
      const rtcParaTeste = rtcDaConfig(config, { competencia: competenciaAlvo, pIbsSn: pIbs, pCbsSn: pCbs }, null);
      if (rtcParaTeste && rtcDeTesteEm2027(rtcParaTeste, competenciaAlvo)) {
        pendenciasOrg.push({
          campo: "aliquota",
          motivo:
            "alíquota e classificação de teste de 2026 (cClassTrib 000001, 0,10%/0,90%) numa competência de 2027",
        });
      }
    }
  } else if (modo === "regular") {
    const rates = [numero(config.rtc_p_ibs_uf), numero(config.rtc_p_ibs_mun), numero(config.rtc_p_cbs)];
    if (rates.every((r) => r !== null)) {
      const rtcParaTeste = rtcDaConfig(
        config,
        null,
        null,
      );
      if (rtcParaTeste && rtcDeTesteEm2027(rtcParaTeste, competenciaAlvo)) {
        pendenciasOrg.push({
          campo: "aliquota",
          motivo:
            "alíquota e classificação de teste de 2026 (cClassTrib 000001, 0,10%/0,90%) numa competência de 2027",
        });
      }
    }
  }

  const produtosPendentes: ProdutoPendenteRtc[] = [];
  const avisos: AvisoProdutoRtc[] = [];
  for (const produto of produtosAtivos) {
    const cstEfetivo = produto.cst_ibscbs ?? config.rtc_cst ?? null;
    const cclassEfetivo = produto.cclass_trib ?? config.rtc_cclass_trib ?? null;
    const cativsnEfetivo = produto.cativsn ?? config.rtc_cativsn ?? null;
    const pendencias: PendenciaRtc[] = [];

    const cstValido = cstEfetivo !== null && /^\d{3}$/.test(cstEfetivo);
    const cclassValido = cclassEfetivo !== null && /^\d{6}$/.test(cclassEfetivo);
    if (!cstEfetivo) {
      pendencias.push({
        campo: "cst_ibscbs",
        motivo: "Classificação efetiva ausente: informe o CST no produto ou na configuração fiscal.",
      });
    } else if (!cstValido) {
      pendencias.push({ campo: "cst_ibscbs", motivo: "CST do IBS/CBS efetivo tem 3 dígitos." });
    }
    if (!cclassEfetivo) {
      pendencias.push({
        campo: "cclass_trib",
        motivo: "Classificação efetiva ausente: informe o cClassTrib no produto ou na configuração fiscal.",
      });
    } else if (!cclassValido) {
      pendencias.push({ campo: "cclass_trib", motivo: "cClassTrib do IBS/CBS efetivo tem 6 dígitos." });
    }
    if (cstValido && cclassValido && cstEfetivo!.slice(0, 3) !== cclassEfetivo!.slice(0, 3)) {
      pendencias.push({
        campo: "cclass_trib",
        motivo: "cClassTrib efetivo não combina com o CST efetivo (os 3 primeiros dígitos são o CST).",
      });
    }

    const motivoCativsn = motivoCativsnRecusado(cativsnEfetivo);
    if (motivoCativsn) {
      pendencias.push({ campo: "cativsn", motivo: `cAtivSN efetivo: ${motivoCativsn}` });
    } else {
      const motivo90 = motivoCativsn90Incompativel(cativsnEfetivo, cclassEfetivo);
      if (motivo90) pendencias.push({ campo: "cativsn", motivo: motivo90 });
    }

    if (pendencias.length > 0) {
      produtosPendentes.push({
        id: produto.id,
        codigo: produto.codigo,
        nome: produto.nome,
        ncm: produto.ncm,
        cst_efetivo: cstEfetivo,
        cclass_trib_efetivo: cclassEfetivo,
        cativsn_efetivo: cativsnEfetivo,
        classificacao_ncm: classificacaoDoNcm(produto.ncm),
        pendencias,
      });
    }

    const aviso = avisoDeClassificacaoPorNcm(produto.ncm);
    if (aviso) {
      avisos.push({
        produto_id: produto.id,
        codigo: produto.codigo,
        nome: produto.nome,
        ncm: produto.ncm ?? "",
        mensagem: aviso,
      });
    }
  }

  const rtcConfigurado = modo !== null && pendenciasOrg.length === 0;
  return {
    ok: pendenciasOrg.length === 0 && produtosPendentes.length === 0,
    competencia_alvo: competenciaAlvo,
    rtc_configurado: rtcConfigurado,
    modo,
    pendencias_org: pendenciasOrg,
    aliquota: {
      competencia: aliquota.competencia,
      necessaria,
      presente: linha !== null,
      p_ibs_sn: linha && pIbs !== null ? pIbs : null,
      p_cbs_sn: linha && pCbs !== null ? pCbs : null,
    },
    produtos_ativos: produtosAtivos.length,
    produtos_pendentes: produtosPendentes,
    avisos,
  };
}
