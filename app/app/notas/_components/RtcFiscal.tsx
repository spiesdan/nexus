"use client";

import * as React from "react";
import Link from "next/link";

import { nexusToast as toast } from "@/components/nexus-ui/feedback/nexus-toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import {
  avisoDaAliquotaDoMes,
  calcularAliquotaSn,
  rotuloDaCompetencia,
  type AliquotaSnCalculada,
} from "@/lib/fiscal/rtc-aliquotas";
import { competenciaDoMes, normalizarCompetencia } from "@/lib/fiscal/rtc-aliquotas";

import {
  bloqueiosDaProntidao,
  CATIVSN_NA_TELA,
  competenciaInicial,
  conflitoCativsn90,
  formatarPct,
  hrefDoProdutoPendente,
  MENSAGEM_CATIVSN_90,
  montarPayloadAliquota,
  numeroDoTexto,
  opcoesCativsn,
  partilhaOficialAnexoI,
  ROTULO_MODO,
  textoDeNumeroParaFormulario,
  textoDoErroApi,
  type ErroValidacaoAliquota,
  type LinhaAliquotaRtc,
  type ProntidaoRtc,
  type RtcConfigForm,
  type RtcModo,
} from "./rtc-referencia";

/**
 * RTC/IBS-CBS — a configuração da empresa e a rotina mensal da alíquota.
 *
 * ═══ Por que são DOIS blocos ═════════════════════════════════════════════════
 *
 * O RTC (modo, cAtivSN, CST/cClassTrib) muda raramente; a alíquota efetiva do
 * Simples muda TODO MÊS com o RBT12. Um cartão para cada coisa evita que a
 * competência de janeiro vire a de dezembro.
 *
 * ═══ O que esta tela NÃO faz ═════════════════════════════════════════════════
 *
 * Não inventa CST, cClassTrib, cAtivSN nem alíquota: todo valor vem do que a
 * pessoa/contadora informou ou dos campos já salvos. O cálculo do preview usa
 * a MESMA função do servidor (`calcularAliquotaSn`), e o que vale é o que o
 * servidor calcula e devolve. A escrita na Receita é só servidor (o token
 * nunca chega aqui).
 */
export function RtcFiscal({
  valor,
  aoMudar,
  aoAtivarRtc,
  salvando,
  erroServidor,
  versao,
  crt,
}: {
  valor: RtcConfigForm;
  aoMudar: (patch: Partial<RtcConfigForm>) => void;
  aoAtivarRtc: () => Promise<unknown>;
  salvando: boolean;
  erroServidor: string | null;
  /** Muda depois de salvar a configuração; recarrega prontidão e alíquotas. */
  versao: number;
  /** CRT atual da empresa; o Simples do RTC só cobre CRT 1. */
  crt?: string;
}) {
  const t = useT();

  // ── Prontidão (servidor) ──────────────────────────────────────────────────
  const [prontidao, setProntidao] = React.useState<ProntidaoRtc | null>(null);
  const [carregandoProntidao, setCarregandoProntidao] = React.useState(true);
  const [erroProntidao, setErroProntidao] = React.useState<string | null>(null);
  const [tentativa, setTentativa] = React.useState(0);

  // ── Alíquotas mensais ─────────────────────────────────────────────────────
  const [aliquotas, setAliquotas] = React.useState<LinhaAliquotaRtc[]>([]);
  const [carregandoAliquotas, setCarregandoAliquotas] = React.useState(true);
  const [erroLista, setErroLista] = React.useState<string | null>(null);
  const [tentativaLista, setTentativaLista] = React.useState(0);

  const carregarProntidao = React.useCallback(async () => {
    setCarregandoProntidao(true);
    setErroProntidao(null);
    try {
      const resposta = await apiClient.get<{ data: ProntidaoRtc }>(
        "/api/v1/fiscal-rtc/prontidao",
      );
      setProntidao(resposta?.data ?? null);
      if (!resposta?.data) setErroProntidao(t("A prontidão não retornou dados."));
    } catch (e) {
      setErroProntidao(textoDoErroApi(e));
    } finally {
      setCarregandoProntidao(false);
    }
  }, [t]);

  const carregarAliquotas = React.useCallback(async () => {
    setCarregandoAliquotas(true);
    setErroLista(null);
    try {
      const resposta = await apiClient.get<{ data: LinhaAliquotaRtc[] }>(
        "/api/v1/fiscal-rtc-aliquotas",
      );
      setAliquotas(Array.isArray(resposta?.data) ? resposta.data : []);
    } catch (e) {
      setErroLista(textoDoErroApi(e));
    } finally {
      setCarregandoAliquotas(false);
    }
  }, []);

  React.useEffect(() => {
    void carregarProntidao();
  }, [carregarProntidao, versao, tentativa]);

  React.useEffect(() => {
    void carregarAliquotas();
  }, [carregarAliquotas, versao, tentativaLista]);

  const opcoesCativ = React.useMemo(() => opcoesCativsn(), []);
  const bloqueios = React.useMemo(() => bloqueiosDaProntidao(prontidao), [prontidao]);

  const competenciaAlvo =
    prontidao?.competencia_alvo && /^\d{4}-\d{2}/.test(prontidao.competencia_alvo)
      ? prontidao.competencia_alvo
      : competenciaDoMes();

  // Validação local do bloco RTC (a mesma que o servidor cobra de novo).
  const pendenciasLocais = React.useMemo(() => {
    const lista: string[] = [];
    const modo = valor.modo;
    const cativsn = valor.cativsn.trim();
    const cst = valor.cst.trim();
    const cclass = valor.cclassTrib.trim();
    if (cativsn !== "" && !CATIVSN_NA_TELA.includes(cativsn as (typeof CATIVSN_NA_TELA)[number])) {
      lista.push(t("cAtivSN inválido: use a lista de mercadoria (01 a 04) ou 90."));
    }
    if (cst !== "" && !/^\d{3}$/.test(cst)) {
      lista.push(t("Informe o CST do IBS/CBS (3 dígitos)."));
    }
    if (cclass !== "" && !/^\d{6}$/.test(cclass)) {
      lista.push(t("Informe o cClassTrib do IBS/CBS (6 dígitos)."));
    }
    if (cst !== "" && cclass !== "" && cclass.slice(0, 3) !== cst) {
      lista.push(
        t("cClassTrib do IBS/CBS coerente com o CST (os 3 primeiros dígitos são o CST)."),
      );
    }
    if (conflitoCativsn90(cativsn, cclass)) lista.push(t(MENSAGEM_CATIVSN_90));
    if (modo === "simples") {
      if (cativsn === "") lista.push(t("Informe o cAtivSN da empresa."));
      if (cst === "") lista.push(t("Informe o CST do IBS/CBS (3 dígitos)."));
      if (cclass === "") lista.push(t("Informe o cClassTrib do IBS/CBS (6 dígitos)."));
    }
    if (modo === "regular") {
      if (cst === "") lista.push(t("Informe o CST do IBS/CBS (3 dígitos)."));
      if (cclass === "") lista.push(t("Informe o cClassTrib do IBS/CBS (6 dígitos)."));
      const pi = numeroDoTexto(valor.pIbsUf);
      const pm = numeroDoTexto(valor.pIbsMun);
      const pc = numeroDoTexto(valor.pCbs);
      if (
        pi === null ||
        pm === null ||
        pc === null ||
        pi < 0 ||
        pi > 100 ||
        pm < 0 ||
        pm > 100 ||
        pc < 0 ||
        pc > 100
      ) {
        lista.push(t("No regime regular, informe pIBSUF, pIBSMun e pCBS (0 a 100%)."));
      }
    }
    return [...new Set(lista)];
  }, [valor, t]);

  const erroLocalAtivar = React.useMemo(() => {
    if (valor.modo === "") {
      return t("Escolha o modo do RTC (Simples Nacional no DAS ou Regime regular) para ativar.");
    }
    return pendenciasLocais[0] ?? null;
  }, [valor.modo, pendenciasLocais, t]);

  // A prontidão salva com modo null não exige alíquota (modo não configurado).
  // Quando a pessoa escolhe Simples na tela, a linha da competência alvo passa
  // a ser necessária já para habilitar o botão — o servidor cobra de novo.
  const temLinhaAlvo = aliquotas.some(
    (l) => String(l.competencia).slice(0, 7) === String(competenciaAlvo).slice(0, 7),
  );
  const faltaLinhaModoSimples =
    !carregandoAliquotas && valor.modo === "simples" && !temLinhaAlvo;
  const bloqueioAliquota = bloqueios.faltaAliquota || faltaLinhaModoSimples;
  const podeAtivarAgora =
    bloqueios.podeAtivar && !faltaLinhaModoSimples && !carregandoAliquotas;

  const jaAtivo = Boolean(
    prontidao?.rtc_configurado &&
      prontidao.ok &&
      valor.modo !== "" &&
      prontidao.modo === valor.modo,
  );
  const podeClicarAtivar =
    !salvando &&
    prontidao !== null &&
    podeAtivarAgora &&
    erroLocalAtivar === null &&
    !jaAtivo;

  const motivoBloqueioAtivar = !prontidao
    ? t("Aguardando a prontidão do servidor.")
    : erroLocalAtivar
      ? erroLocalAtivar
      : !podeAtivarAgora
        ? t("Corrija as pendências listadas acima antes de ativar o RTC.")
        : null;

  // ── Formulário da alíquota mensal ─────────────────────────────────────────
  const [competenciaEditada, setCompetenciaEditada] = React.useState<string | null>(null);
  const [aliquotaDas, setAliquotaDas] = React.useState("");
  const [anexo, setAnexo] = React.useState("");
  const [faixa, setFaixa] = React.useState("");
  const [pIbsPartilha, setPIbsPartilha] = React.useState("");
  const [pCbsPartilha, setPCbsPartilha] = React.useState("");
  const [observacao, setObservacao] = React.useState("");
  const [salvandoAliquota, setSalvandoAliquota] = React.useState(false);
  const [errosAliquota, setErrosAliquota] = React.useState<ErroValidacaoAliquota[]>([]);
  const [erroGeralAliquota, setErroGeralAliquota] = React.useState<string | null>(null);
  const [buscandoRfb, setBuscandoRfb] = React.useState(false);
  const [erroRfb, setErroRfb] = React.useState<string | null>(null);
  const [okRfb, setOkRfb] = React.useState<string | null>(null);

  const competenciaSelecionada = competenciaEditada ?? competenciaInicial(prontidao);
  const competenciaYYYYMM = /^\d{4}-\d{2}$/.test(competenciaSelecionada)
    ? competenciaSelecionada
    : competenciaSelecionada.slice(0, 7);

  const errosPorCampo = React.useMemo(() => {
    const mapa: Record<string, string> = {};
    for (const e of errosAliquota) mapa[e.campo] = e.mensagem;
    return mapa;
  }, [errosAliquota]);

  const anexoNum = anexo === "" ? null : Number(anexo);
  const faixaNum = faixa === "" ? null : Number(faixa);
  const partilhaOficial = partilhaOficialAnexoI(anexoNum, faixaNum);

  const preview: AliquotaSnCalculada | null = React.useMemo(() => {
    const das = numeroDoTexto(aliquotaDas);
    const ibs = numeroDoTexto(pIbsPartilha);
    const cbs = numeroDoTexto(pCbsPartilha);
    if (das === null || ibs === null || cbs === null) return null;
    if (das < 0 || das > 100 || ibs < 0 || ibs > 100 || cbs < 0 || cbs > 100) return null;
    try {
      return calcularAliquotaSn({
        aliquotaDas: das,
        pIbsPartilha: ibs,
        pCbsPartilha: cbs,
        anexo: anexoNum,
        faixa: faixaNum,
      });
    } catch {
      return null;
    }
  }, [aliquotaDas, pIbsPartilha, pCbsPartilha, anexoNum, faixaNum]);

  const partilhaDiverge = React.useMemo(() => {
    if (!partilhaOficial) return false;
    const ibs = numeroDoTexto(pIbsPartilha);
    const cbs = numeroDoTexto(pCbsPartilha);
    if (ibs === null || cbs === null) return false;
    return (
      Math.abs(ibs - partilhaOficial.pIbs) > 0.00001 || Math.abs(cbs - partilhaOficial.pCbs) > 0.00001
    );
  }, [partilhaOficial, pIbsPartilha, pCbsPartilha]);

  const linhaAlvo = React.useMemo(
    () =>
      aliquotas.find(
        (l) => String(l.competencia).slice(0, 7) === String(competenciaAlvo).slice(0, 7),
      ) ?? null,
    [aliquotas, competenciaAlvo],
  );

  const modoParaAviso: RtcModo | null =
    valor.modo !== "" ? valor.modo : (prontidao?.modo ?? null);
  const avisoFaltaAliquota =
    avisoDaAliquotaDoMes(
      competenciaAlvo.length === 7 ? `${competenciaAlvo}-01` : competenciaAlvo,
      linhaAlvo !== null,
      modoParaAviso ?? (prontidao?.aliquota.necessaria ? "simples" : null),
    ) ??
    (prontidao?.aliquota.necessaria && !prontidao.aliquota.presente
      ? avisoDaAliquotaDoMes(
          competenciaAlvo.length === 7 ? `${competenciaAlvo}-01` : competenciaAlvo,
          false,
          "simples",
        )
      : null);

  function preencherComLinha(linha: LinhaAliquotaRtc) {
    setCompetenciaEditada(String(linha.competencia).slice(0, 7));
    setAliquotaDas(textoDeNumeroParaFormulario(linha.aliquota_das));
    setAnexo(linha.anexo != null ? String(linha.anexo) : "");
    setFaixa(linha.faixa != null ? String(linha.faixa) : "");
    setPIbsPartilha(textoDeNumeroParaFormulario(linha.p_ibs_partilha));
    setPCbsPartilha(textoDeNumeroParaFormulario(linha.p_cbs_partilha));
    setObservacao(linha.observacao ?? "");
    setErrosAliquota([]);
    setErroGeralAliquota(null);
  }

  function aoMudarCompetencia(valorMes: string) {
    setCompetenciaEditada(valorMes);
    setErrosAliquota([]);
    setErroGeralAliquota(null);
    const canonica = normalizarCompetencia(valorMes);
    if (!canonica) return;
    const existente = aliquotas.find(
      (l) => String(l.competencia).slice(0, 7) === canonica.slice(0, 7),
    );
    if (existente) preencherComLinha(existente);
  }

  function aoMudarAnexo(valorAnexo: string) {
    setAnexo(valorAnexo);
    const oficial = partilhaOficialAnexoI(
      valorAnexo === "" ? null : Number(valorAnexo),
      faixa === "" ? null : Number(faixa),
    );
    if (oficial) {
      setPIbsPartilha(String(oficial.pIbs));
      setPCbsPartilha(String(oficial.pCbs));
    }
  }

  function aoMudarFaixa(valorFaixa: string) {
    setFaixa(valorFaixa);
    const oficial = partilhaOficialAnexoI(
      anexo === "" ? null : Number(anexo),
      valorFaixa === "" ? null : Number(valorFaixa),
    );
    if (oficial) {
      setPIbsPartilha(String(oficial.pIbs));
      setPCbsPartilha(String(oficial.pCbs));
    }
  }

  function aplicarPartilhaOficial() {
    if (!partilhaOficial) return;
    setPIbsPartilha(String(partilhaOficial.pIbs));
    setPCbsPartilha(String(partilhaOficial.pCbs));
  }

  async function salvarAliquota() {
    setErroGeralAliquota(null);
    setErrosAliquota([]);
    const resultado = montarPayloadAliquota({
      competencia: competenciaYYYYMM,
      aliquotaDas,
      anexo,
      faixa,
      pIbsPartilha,
      pCbsPartilha,
      observacao,
    });
    if (!resultado.ok) {
      setErrosAliquota(resultado.erros);
      setErroGeralAliquota(resultado.erros[0]?.mensagem ?? t("Confira os campos da alíquota."));
      return;
    }
    setSalvandoAliquota(true);
    try {
      await apiClient.put("/api/v1/fiscal-rtc-aliquotas", resultado.payload);
      toast.success(
        t(`Alíquota de ${rotuloDaCompetencia(resultado.payload.competencia)} salva`),
      );
      await Promise.all([carregarAliquotas(), carregarProntidao()]);
    } catch (e) {
      setErroGeralAliquota(textoDoErroApi(e));
    } finally {
      setSalvandoAliquota(false);
    }
  }

  async function buscarNaReceita() {
    setErroRfb(null);
    setOkRfb(null);
    const competencia = normalizarCompetencia(competenciaYYYYMM);
    if (!competencia) {
      const msg = t("Competência inválida: informe mês e ano (ex.: 01/2027).");
      setErroRfb(msg);
      return;
    }
    setBuscandoRfb(true);
    try {
      const resposta = await apiClient.post<{
        data: { status: "ok"; linha: LinhaAliquotaRtc };
      }>("/api/v1/fiscal-rtc-aliquotas/consultar-rfb", { competencia });
      const linha = resposta?.data?.linha;
      if (linha) preencherComLinha(linha);
      setOkRfb(
        t(`Alíquota de ${rotuloDaCompetencia(competencia)} obtida da Receita.`),
      );
      toast.success(t("Alíquota obtida da Receita"));
      await Promise.all([carregarAliquotas(), carregarProntidao()]);
    } catch (e) {
      // 422 (sem API/URL configurada) ou 502 (falha na Receita): mostra a
      // mensagem do servidor, sem criar número nenhum.
      setErroRfb(textoDoErroApi(e));
    } finally {
      setBuscandoRfb(false);
    }
  }

  const badgeModo = valor.modo === "" ? "warning" : "success";

  return (
    <div className="space-y-5 border-t border-border pt-5" data-testid="rtc-secao">
      {/* ═══ 6. Configuração da empresa ═══════════════════════════════════ */}
      <fieldset className="space-y-4" aria-labelledby="rtc-titulo">
        <legend className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          <span className="mr-1.5 text-accent-ink">6</span>{" "}
          <span id="rtc-titulo">{t("RTC/IBS-CBS (Reforma tributária)")}</span>
        </legend>

        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={badgeModo} data-testid="rtc-modo-atual">
            {t(ROTULO_MODO[valor.modo])}
          </Badge>
          <span className="text-xs text-muted-foreground">
            {t("O modo define onde o IBS/CBS é recolhido; sem RTC configurado nada é ativado.")}
          </span>
        </div>

        <p className="rounded-lg border border-warning/40 bg-warning-bg p-3 text-sm text-warning-fg">
          {t(
            "Sem RTC configurado, a partir de 2027 a nota sai sem o destaque de IBS/CBS (grupo IBSCBS omitido) e com aviso na linha do tempo — o destinatário não toma o crédito. O sistema não liga o RTC sozinho.",
          )}
        </p>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="rtc-modo">{t("Modo do IBS/CBS")}</Label>
            <select
              id="rtc-modo"
              data-testid="rtc-modo"
              className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
              value={valor.modo}
              onChange={(e) =>
                aoMudar({ modo: e.target.value as RtcConfigForm["modo"] })
              }
            >
              <option value="">{t("Não configurado")}</option>
              <option value="simples">{t("Simples Nacional no DAS")}</option>
              <option value="regular">{t("Regime regular")}</option>
            </select>
            <p className="text-[12px] text-text-subtle">
              {t(
                "Salvar com “Não configurado” guarda os campos para depois, sem ativar o RTC.",
              )}
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="rtc-cativsn">{t("cAtivSN padrão da empresa")}</Label>
            <select
              id="rtc-cativsn"
              data-testid="rtc-cativsn"
              className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
              value={valor.cativsn}
              onChange={(e) => aoMudar({ cativsn: e.target.value })}
            >
              <option value="">{t("Selecione o código de atividade")}</option>
              {valor.cativsn !== "" && !CATIVSN_NA_TELA.includes(valor.cativsn as (typeof CATIVSN_NA_TELA)[number]) ? (
                <option value={valor.cativsn}>
                  {valor.cativsn} — {t("valor salvo fora da lista de mercadoria")}
                </option>
              ) : null}
              {opcoesCativ.map((opcao) => (
                <option key={opcao.valor} value={opcao.valor}>
                  {opcao.rotulo}
                </option>
              ))}
            </select>
            <p className="text-[12px] text-text-subtle">
              {t(
                "Códigos para NF-e de mercadoria (01 a 04) e operação não tributável (90). O produto pode sobrescrever este padrão.",
              )}
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="rtc-cst">{t("CST padrão do IBS/CBS")}</Label>
            <Input
              id="rtc-cst"
              data-testid="rtc-cst"
              inputMode="numeric"
              maxLength={3}
              placeholder={t("3 dígitos")}
              value={valor.cst}
              onChange={(e) =>
                aoMudar({ cst: e.target.value.replace(/\D/g, "").slice(0, 3) })
              }
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="rtc-cclass-trib">{t("cClassTrib padrão")}</Label>
            <Input
              id="rtc-cclass-trib"
              data-testid="rtc-cclass-trib"
              inputMode="numeric"
              maxLength={6}
              placeholder={t("6 dígitos")}
              value={valor.cclassTrib}
              onChange={(e) =>
                aoMudar({ cclassTrib: e.target.value.replace(/\D/g, "").slice(0, 6) })
              }
            />
            <p className="text-[12px] text-text-subtle">
              {t("Os 3 primeiros dígitos do cClassTrib precisam ser o CST.")}
            </p>
          </div>
        </div>

        {conflitoCativsn90(valor.cativsn, valor.cclassTrib) && valor.cativsn === "90" ? (
          <p
            role="alert"
            data-testid="rtc-aviso-cativsn-90"
            className="rounded-lg border border-error/40 bg-error-bg p-3 text-sm text-error-fg"
          >
            {t(MENSAGEM_CATIVSN_90)}
          </p>
        ) : null}

        {valor.modo === "regular" ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="rtc-pibsuf">{t("pIBSUF — IBS estadual (%)")}</Label>
              <Input
                id="rtc-pibsuf"
                data-testid="rtc-pibsuf"
                inputMode="decimal"
                value={valor.pIbsUf}
                onChange={(e) => aoMudar({ pIbsUf: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rtc-pibsmun">{t("pIBSMun — IBS municipal (%)")}</Label>
              <Input
                id="rtc-pibsmun"
                data-testid="rtc-pibsmun"
                inputMode="decimal"
                value={valor.pIbsMun}
                onChange={(e) => aoMudar({ pIbsMun: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rtc-pcbs">{t("pCBS — CBS (%)")}</Label>
              <Input
                id="rtc-pcbs"
                data-testid="rtc-pcbs"
                inputMode="decimal"
                value={valor.pCbs}
                onChange={(e) => aoMudar({ pCbs: e.target.value })}
              />
            </div>
          </div>
        ) : null}

        <div className="space-y-2 rounded-lg border border-border bg-surface/60 p-3 text-xs text-muted-foreground">
          <p>
            <strong className="text-text">{t("Limites do modelo:")}</strong>{" "}
            {t(
              "cobre Simples Nacional puro (CRT 1) e regime regular. Não cobre CRT 2 / excesso de sublimite nem receitas segregadas por anexo no mesmo mês (há uma linha de alíquota por competência, com um único par de alíquotas).",
            )}
          </p>
          <p>
            {t(
              "No Simples puro, o item com CST 200 / cClassTrib 200035 usa o mesmo par cheio de alíquota do 000001 (alíquota efetiva do DAS × partilha), sem redução de 60% e sem gRed. O campo de redução só se aplica no regime regular.",
            )}
          </p>
        </div>

        {/* Checklist de prontidão vindo do servidor */}
        <div
          data-testid="rtc-pendencias"
          className="space-y-2 rounded-lg border border-border bg-surface-elevated/50 p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-medium text-text">
              {t("Pendências para ativar o RTC")}
            </h3>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setTentativa((v) => v + 1);
                setTentativaLista((v) => v + 1);
              }}
              disabled={carregandoProntidao}
            >
              {t("Atualizar")}
            </Button>
          </div>

          {carregandoProntidao ? (
            <p className="text-sm text-muted-foreground">{t("Carregando pendências…")}</p>
          ) : erroProntidao ? (
            <div role="alert" className="space-y-1 text-sm text-error-fg">
              <p>{erroProntidao}</p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setTentativa((v) => v + 1)}
              >
                {t("Tentar de novo")}
              </Button>
            </div>
          ) : prontidao ? (
            <div className="space-y-2 text-sm">
              <p className="text-xs text-muted-foreground">
                {t(
                  "A prontidão considera o que já está salvo no servidor. Salve com “Não configurado” para guardar os campos e recalcular.",
                )}
              </p>
              {prontidao.rtc_configurado && prontidao.ok ? (
                <p className="font-medium text-success-fg" data-testid="rtc-prontidao-ok">
                  {t("RTC configurado e sem pendências.")}
                </p>
              ) : podeAtivarAgora ? (
                <p className="font-medium text-success-fg" data-testid="rtc-prontidao-ok">
                  {t("Nenhuma pendência encontrada: pronto para ativar.")}
                </p>
              ) : (
                <p className="font-medium text-warning-fg" data-testid="rtc-prontidao-bloqueada">
                  {t("Ainda há pendências que impedem a ativação do RTC:")}
                </p>
              )}

              {bloqueios.org.length > 0 ? (
                <ul className="list-disc space-y-1 pl-5" aria-label={t("Pendências da empresa")}>
                  {bloqueios.org.map((p) => (
                    <li
                      key={`${p.campo}-${p.motivo}`}
                      data-testid={`rtc-pendencia-org-${p.campo}`}
                    >
                      {p.motivo}
                    </li>
                  ))}
                </ul>
              ) : null}

              {bloqueioAliquota ? (
                <p data-testid="rtc-pendencia-aliquota" className="text-warning-fg">
                  {t(
                    `Alíquota efetiva do Simples de ${rotuloDaCompetencia(
                      prontidao.aliquota?.necessaria
                        ? (prontidao.aliquota?.competencia ?? prontidao.competencia_alvo)
                        : competenciaAlvo.length === 7
                          ? `${competenciaAlvo}-01`
                          : competenciaAlvo,
                    )} ainda não cadastrada.`,
                  )}
                </p>
              ) : null}

              {bloqueios.produtos.length > 0 ? (
                <div className="space-y-1">
                  <p className="font-medium text-warning-fg">
                    {t(
                      `Produtos ativos com pendência (${bloqueios.produtos.length} de ${prontidao.produtos_ativos} ativos):`,
                    )}
                  </p>
                  <ul className="space-y-1.5">
                    {bloqueios.produtos.map((produto) => (
                      <li
                        key={produto.id}
                        data-testid={`rtc-pendencia-produto-${produto.id}`}
                        className="rounded-md border border-warning/30 bg-warning-bg/40 px-2.5 py-2 text-xs"
                      >
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <Link
                            href={hrefDoProdutoPendente(produto)}
                            className="font-medium text-accent-ink underline-offset-4 hover:underline"
                          >
                            {produto.nome || produto.codigo}
                          </Link>
                          <span className="text-muted-foreground">
                            {produto.codigo}
                            {produto.ncm ? ` · NCM ${produto.ncm}` : ""}
                          </span>
                        </div>
                        <p className="mt-0.5 text-muted-foreground">
                          {t("Efetivo no item:")} CST {produto.cst_efetivo ?? "—"} · cClassTrib{" "}
                          {produto.cclass_trib_efetivo ?? "—"} · cAtivSN{" "}
                          {produto.cativsn_efetivo ?? "—"}
                        </p>
                        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-warning-fg">
                          {produto.pendencias.map((p) => (
                            <li key={`${p.campo}-${p.motivo}`}>{p.motivo}</li>
                          ))}
                        </ul>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : prontidao.produtos_ativos > 0 ? (
                <p className="text-xs text-muted-foreground" data-testid="rtc-produtos-ok">
                  {t(
                    `Nenhum produto ativo com pendência (${prontidao.produtos_ativos} ativos verificados).`,
                  )}
                </p>
              ) : null}

              {prontidao.avisos && prontidao.avisos.length > 0 ? (
                <div className="space-y-1" data-testid="rtc-avisos-prontidao">
                  <p className="text-xs font-medium text-muted-foreground">
                    {t("Avisos para revisão da contadora:")}
                  </p>
                  <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
                    {prontidao.avisos.map((aviso) => (
                      <li
                        key={`${aviso.produto_id}-${aviso.ncm ?? ""}`}
                        data-testid={`rtc-aviso-prontidao-${aviso.produto_id}`}
                      >
                        {aviso.nome || aviso.codigo}
                        {aviso.ncm ? ` · NCM ${aviso.ncm}` : ""}: {aviso.mensagem}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <p className="text-[12px] text-muted-foreground">
                {t("Competência alvo da prontidão:")}{" "}
                {rotuloDaCompetencia(
                  prontidao.competencia_alvo.length === 7
                    ? `${prontidao.competencia_alvo}-01`
                    : prontidao.competencia_alvo,
                )}
              </p>
            </div>
          ) : null}
        </div>

        {valor.modo === "simples" && crt !== undefined && crt !== "1" ? (
          <p
            role="status"
            data-testid="rtc-aviso-crt"
            className="rounded-lg border border-warning/40 bg-warning-bg p-3 text-sm text-warning-fg"
          >
            {t(
              `O CRT da empresa está ${crt || "vazio"}; no modo Simples o RTC exige CRT 1. A ativação será recusada pelo servidor (422).`,
            )}
          </p>
        ) : null}

        {erroServidor ? (
          <p
            role="alert"
            data-testid="rtc-erro-servidor"
            className="rounded-lg border border-error/40 bg-error-bg p-3 text-sm text-error-fg"
          >
            {erroServidor}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            data-testid="rtc-ativar"
            onClick={() => void aoAtivarRtc()}
            disabled={!podeClicarAtivar}
            title={motivoBloqueioAtivar ?? undefined}
          >
            {salvando ? t("Ativando…") : jaAtivo ? t("RTC ativado") : t("Ativar RTC")}
          </Button>
          {motivoBloqueioAtivar && !jaAtivo ? (
            <p
              data-testid="rtc-ativar-motivo"
              className="text-xs text-muted-foreground"
            >
              {motivoBloqueioAtivar}
            </p>
          ) : jaAtivo ? (
            <p className="text-xs text-success-fg">
              {t("RTC ativo. Para alterar valores já ativos, use “Salvar configuração” no fim da tela.")}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              {t(
                "A ativação valida de novo no servidor: com pendência ou dado inválido, nada é gravado.",
              )}
            </p>
          )}
        </div>
      </fieldset>

      {/* ═══ 7. Alíquota efetiva mensal do Simples ═════════════════════════ */}
      <fieldset
        className="space-y-4 border-t border-border pt-5"
        aria-labelledby="rtc-aliquota-titulo"
      >
        <legend className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          <span className="mr-1.5 text-accent-ink">7</span>{" "}
          <span id="rtc-aliquota-titulo">
            {t("Alíquota efetiva mensal do Simples (IBS/CBS)")}
          </span>
        </legend>

        <p className="text-xs text-muted-foreground">
          {t(
            "No Simples puro o IBS/CBS vai dentro do DAS e a alíquota efetiva muda todo mês com o RBT12. A linha vale só para a competência dela: sem a linha do mês, a nota não herda a do mês anterior.",
          )}
        </p>

        {avisoFaltaAliquota ? (
          <p
            role="status"
            data-testid="rtc-aliquota-aviso"
            className="rounded-lg border border-warning/40 bg-warning-bg p-3 text-sm text-warning-fg"
          >
            {avisoFaltaAliquota}
          </p>
        ) : null}

        <form
          data-testid="rtc-aliquota-form"
          className="space-y-4 rounded-lg border border-border p-3 sm:p-4"
          onSubmit={(e) => {
            e.preventDefault();
            void salvarAliquota();
          }}
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor="rtc-aliquota-competencia">{t("Competência")}</Label>
              <Input
                id="rtc-aliquota-competencia"
                data-testid="rtc-aliquota-competencia"
                type="month"
                value={competenciaYYYYMM}
                onChange={(e) => aoMudarCompetencia(e.target.value)}
              />
              <p className="text-[12px] text-text-subtle">
                {t("Mês/ano da apuração (ex.: 01/2027).")}
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rtc-aliquota-das">{t("Alíquota efetiva do DAS (%)")}</Label>
              <Input
                id="rtc-aliquota-das"
                data-testid="rtc-aliquota-das"
                inputMode="decimal"
                placeholder={t("Ex.: 9,45")}
                value={aliquotaDas}
                onChange={(e) => setAliquotaDas(e.target.value)}
              />
              {errosPorCampo.aliquota_das ? (
                <p className="text-[12px] text-error-fg">{errosPorCampo.aliquota_das}</p>
              ) : null}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rtc-aliquota-anexo">{t("Anexo do Simples")}</Label>
              <select
                id="rtc-aliquota-anexo"
                data-testid="rtc-aliquota-anexo"
                className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
                value={anexo}
                onChange={(e) => aoMudarAnexo(e.target.value)}
              >
                <option value="">{t("Não informado")}</option>
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={String(n)}>
                    {t("Anexo")} {n}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rtc-aliquota-faixa">{t("Faixa do anexo")}</Label>
              <select
                id="rtc-aliquota-faixa"
                data-testid="rtc-aliquota-faixa"
                className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm"
                value={faixa}
                onChange={(e) => aoMudarFaixa(e.target.value)}
              >
                <option value="">{t("Não informada")}</option>
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <option key={n} value={String(n)}>
                    {n}ª {t("faixa")}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="rtc-aliquota-partilha-ibs">{t("Partilha IBS (%)")}</Label>
              <Input
                id="rtc-aliquota-partilha-ibs"
                data-testid="rtc-aliquota-partilha-ibs"
                inputMode="decimal"
                placeholder={t("Percentual da alíquota efetiva destinado ao IBS")}
                value={pIbsPartilha}
                onChange={(e) => setPIbsPartilha(e.target.value)}
              />
              {errosPorCampo.p_ibs_partilha ? (
                <p className="text-[12px] text-error-fg">{errosPorCampo.p_ibs_partilha}</p>
              ) : null}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rtc-aliquota-partilha-cbs">{t("Partilha CBS (%)")}</Label>
              <Input
                id="rtc-aliquota-partilha-cbs"
                data-testid="rtc-aliquota-partilha-cbs"
                inputMode="decimal"
                placeholder={t("Percentual da alíquota efetiva destinado à CBS")}
                value={pCbsPartilha}
                onChange={(e) => setPCbsPartilha(e.target.value)}
              />
              {errosPorCampo.p_cbs_partilha ? (
                <p className="text-[12px] text-error-fg">{errosPorCampo.p_cbs_partilha}</p>
              ) : null}
            </div>
          </div>

          {partilhaOficial && !partilhaDiverge ? (
            <p
              data-testid="rtc-aliquota-partilha-oficial"
              className="rounded-lg border border-success/30 bg-success-bg p-2.5 text-xs text-success-fg"
            >
              {t(
                `Partilha oficial do Anexo I (2027–2028): CBS ${formatarPct(
                  partilhaOficial.pCbs,
                  2,
                )} · IBS ${formatarPct(partilhaOficial.pIbs, 2)}.`,
              )}
            </p>
          ) : null}

          {partilhaDiverge && partilhaOficial ? (
            <div
              role="status"
              data-testid="rtc-aliquota-partilha-divergencia"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/40 bg-warning-bg p-2.5 text-xs text-warning-fg"
            >
              <span>
                {t(
                  `A partilha informada difere da referência oficial do Anexo I 2027–2028 (CBS ${formatarPct(
                    partilhaOficial.pCbs,
                    2,
                  )} / IBS ${formatarPct(partilhaOficial.pIbs, 2)}). Confira antes de salvar.`,
                )}
              </span>
              <Button type="button" size="sm" variant="outline" onClick={aplicarPartilhaOficial}>
                {t("Usar partilha oficial")}
              </Button>
            </div>
          ) : null}

          {anexo !== "" && anexo !== "1" ? (
            <p
              data-testid="rtc-aliquota-partilha-nao-confirmada"
              className="rounded-lg border border-warning/40 bg-warning-bg p-2.5 text-xs text-warning-fg"
            >
              {t(
                "A partilha oficial dos Anexos II a V não está confirmada nesta tela. Informe os percentuais conforme a orientação da contadora.",
              )}
            </p>
          ) : anexo === "1" && !partilhaOficial ? (
            <p className="text-xs text-muted-foreground">
              {t("Escolha a faixa para aplicar a referência oficial do Anexo I.")}
            </p>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="rtc-aliquota-observacao">{t("Observação")}</Label>
            <textarea
              id="rtc-aliquota-observacao"
              data-testid="rtc-aliquota-observacao"
              maxLength={500}
              rows={2}
              className="min-h-16 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
              placeholder={t("Ex.: RBT12, origem da alíquota, segregação de receitas…")}
              value={observacao}
              onChange={(e) => setObservacao(e.target.value)}
            />
            {errosPorCampo.observacao ? (
              <p className="text-[12px] text-error-fg">{errosPorCampo.observacao}</p>
            ) : null}
          </div>

          {/* PREVIEW ao vivo com a MESMA conta do servidor */}
          <div
            data-testid="rtc-aliquota-memoria"
            aria-live="polite"
            className="space-y-1 rounded-lg border border-border bg-surface/70 p-3 text-sm"
          >
            <p className="font-medium text-text">{t("Prévia da memória de cálculo")}</p>
            {preview ? (
              <>
                <p className="tabular-nums" data-testid="rtc-aliquota-preview-valores">
                  pIBS_SN {formatarPct(preview.pIbsSn, 4).replace("%", "")}% · pCBS_SN{" "}
                  {formatarPct(preview.pCbsSn, 4).replace("%", "")}%
                </p>
                <p className="text-xs text-muted-foreground">{preview.memorial}</p>
              </>
            ) : (
              <p className="text-xs text-muted-foreground">
                {t(
                  "Preencha a alíquota efetiva do DAS e as partilhas (0 a 100%) para ver p_ibs_sn, p_cbs_sn e a memória de cálculo.",
                )}
              </p>
            )}
          </div>

          {erroGeralAliquota ? (
            <p
              role="alert"
              data-testid="rtc-aliquota-erro"
              className="rounded-lg border border-error/40 bg-error-bg p-3 text-sm text-error-fg"
            >
              {erroGeralAliquota}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="submit"
              data-testid="rtc-aliquota-salvar"
              disabled={salvandoAliquota || buscandoRfb}
            >
              {salvandoAliquota ? t("Salvando…") : t("Salvar alíquota")}
            </Button>
            <Button
              type="button"
              variant="outline"
              data-testid="rtc-aliquota-buscar-rfb"
              onClick={() => void buscarNaReceita()}
              disabled={buscandoRfb || salvandoAliquota}
            >
              {buscandoRfb ? t("Consultando…") : t("Buscar na Receita")}
            </Button>
            <span className="text-[12px] text-text-subtle">
              {t(
                "A busca na Receita depende da API configurada no servidor. Sem ela, o cadastro manual com memória de cálculo é o caminho.",
              )}
            </span>
          </div>

          {erroRfb ? (
            <p
              role="alert"
              data-testid="rtc-aliquota-rfb-erro"
              className="rounded-lg border border-warning/40 bg-warning-bg p-3 text-sm text-warning-fg"
            >
              {erroRfb}
            </p>
          ) : null}
          {okRfb ? (
            <p
              role="status"
              data-testid="rtc-aliquota-rfb-ok"
              className="rounded-lg border border-success/30 bg-success-bg p-3 text-sm text-success-fg"
            >
              {okRfb}
            </p>
          ) : null}
        </form>

        {/* Lista das linhas cadastradas */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-medium text-text">{t("Alíquotas mensais cadastradas")}</h3>
            <span className="text-xs text-muted-foreground" data-testid="rtc-aliquota-total">
              {aliquotas.length} {aliquotas.length === 1 ? t("competência") : t("competências")}
            </span>
          </div>

          <div data-testid="rtc-aliquota-lista" className="space-y-2">
            {carregandoAliquotas ? (
              <p className="text-sm text-muted-foreground">{t("Carregando alíquotas…")}</p>
            ) : erroLista ? (
              <div role="alert" className="space-y-1 text-sm text-error-fg">
                <p>{erroLista}</p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setTentativaLista((v) => v + 1)}
                >
                  {t("Tentar de novo")}
                </Button>
              </div>
            ) : aliquotas.length === 0 ? (
              <p
                data-testid="rtc-aliquota-vazia"
                className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground"
              >
                {t(
                  "Nenhuma alíquota cadastrada ainda. Cadastre a linha da competência para o Simples conseguir destacar IBS/CBS.",
                )}
              </p>
            ) : (
              <ul className="space-y-2" aria-label={t("Alíquotas mensais cadastradas")}>
                {aliquotas.map((linha) => {
                  const competenciaLinha = String(linha.competencia);
                  const mes = competenciaLinha.slice(0, 7);
                  const ehAlvo =
                    mes ===
                    String(competenciaAlvo).slice(0, 7);
                  return (
                    <li
                      key={competenciaLinha}
                      data-testid={`rtc-aliquota-item-${mes}`}
                      className="rounded-lg border border-border p-3 text-sm"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium tabular-nums">
                            {rotuloDaCompetencia(competenciaLinha)}
                          </span>
                          <Badge variant={linha.fonte === "rfb" ? "info" : "neutral"}>
                            {linha.fonte === "rfb" ? t("Receita") : t("Manual")}
                          </Badge>
                          {ehAlvo ? (
                            <Badge variant="success">{t("Competência alvo")}</Badge>
                          ) : null}
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          data-testid={`rtc-aliquota-editar-${mes}`}
                          onClick={() => preencherComLinha(linha)}
                        >
                          {t("Editar")}
                        </Button>
                      </div>

                      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs sm:grid-cols-3 lg:grid-cols-6">
                        <div>
                          <dt className="text-muted-foreground">{t("DAS efetivo")}</dt>
                          <dd className="tabular-nums">
                            {formatarPct(linha.aliquota_das, 2)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground">{t("Anexo / faixa")}</dt>
                          <dd>
                            {linha.anexo != null ? `${t("Anexo")} ${linha.anexo}` : "—"}
                            {" · "}
                            {linha.faixa != null ? `${linha.faixa}ª ${t("faixa")}` : "—"}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground">{t("Partilha IBS")}</dt>
                          <dd className="tabular-nums">
                            {formatarPct(linha.p_ibs_partilha, 2)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground">{t("Partilha CBS")}</dt>
                          <dd className="tabular-nums">
                            {formatarPct(linha.p_cbs_partilha, 2)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground">p_ibs_sn</dt>
                          <dd className="tabular-nums">
                            {formatarPct(linha.p_ibs_sn, 4).replace("%", "")}%
                          </dd>
                        </div>
                        <div>
                          <dt className="text-muted-foreground">p_cbs_sn</dt>
                          <dd className="tabular-nums">
                            {formatarPct(linha.p_cbs_sn, 4).replace("%", "")}%
                          </dd>
                        </div>
                      </dl>

                      <div className="mt-2 space-y-1 text-xs">
                        <p>
                          <span className="text-muted-foreground">
                            {t("Memória de cálculo:")}{" "}
                          </span>
                          <span data-testid={`rtc-aliquota-memoria-${mes}`}>
                            {linha.memoria_calculo}
                          </span>
                        </p>
                        {linha.observacao ? (
                          <p>
                            <span className="text-muted-foreground">{t("Observação:")} </span>
                            {linha.observacao}
                          </p>
                        ) : null}
                        {linha.updated_at ? (
                          <p className="text-muted-foreground">
                            {t("Atualizado em:")}{" "}
                            {formatarDataHora(linha.updated_at)}
                          </p>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </fieldset>
    </div>
  );
}

function formatarDataHora(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  return d.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
