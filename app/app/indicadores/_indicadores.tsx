"use client";

import * as React from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { Card } from "@/components/ui/card";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";
import { comoMoeda } from "@/lib/format/moeda";
import { Saudacao } from "./_saudacao";
import { Briefing } from "./_briefing";
import { Funil } from "./_funil";
import { Atividade } from "./_atividade";
import { MetricsClient } from "../metrics/_components/MetricsClient";
import { PainelIndicadores } from "./_dashboard";

export interface CidadeIndicador {
  /** Identidade canônica cidade+UF vinda da Fase 1. */
  chave: string;
  cidade: string;
  uf: string | null;
  /** Mesma cidade com UFs diferentes no período: linha própria, com aviso. */
  ufDivergente: boolean;
  /** cMun do IBGE quando a cidade resolveu; null quando a chave é por nome. */
  codigoIbge?: string | null;
  /** true = o nome não resolve em nenhuma UF; a linha pede revisão manual. */
  revisar?: boolean;
  /**
   * Contatos do mês com UF diferente da resolvida (o que corrigir). Homônimo
   * real não entra aqui: Irati/PR e Irati/SC são cidades diferentes.
   */
  revisao?: {
    cidade: string;
    uf: string | null;
    /** Todas as grafias cruas do período para esta cidade (o link manda todas). */
    variantes: string[];
    /** UFs cruas divergentes; `""` = contato sem UF no cadastro. */
    ufsDivergentes: string[];
    contatos: number;
  } | null;
  pedidos: number;
  totalPedidosCents: number;
  faturadoCents: number;
  /**
   * `null` = a cidade não tem NENHUM título vinculado → "—".
   * `0` = tem título e nada pago → R$ 0,00.
   */
  recebidoCents: number | null;
  participacaoPct: number | null;
  ticketMedioCents: number;
  /** Contatos distintos com pedido no período. */
  clientes: number;
  /** Recorte de hoje, entregue pela Fase 1 no mesmo resumo. */
  dia: {
    pedidos: number;
    totalPedidosCents: number;
    faturadoCents: number;
    recebidoCents: number | null;
    participacaoPct: number | null;
    ticketMedioCents: number;
    clientes: number;
    ufDivergente: boolean;
  };
}

export interface TotaisDasCidades {
  pedidos: number;
  totalPedidosCents: number;
  faturadoCents: number;
  recebidoCents: number | null;
  clientes: number;
  dia: {
    pedidos: number;
    totalPedidosCents: number;
    faturadoCents: number;
    recebidoCents: number;
    clientes: number;
  };
}

export interface DadosIndicadores {
  mes: string;
  mesAtual: string;
  ehMesAtual: boolean;
  rotuloMes: string;
  /** Título da loja da organização ativa — nunca marca fixa. */
  nomeLoja: string;
  diaHoje: number;
  serie: {
    dia: number;
    vendas: number;
    vendaAc: number;
    metaAc: number | null;
    mesAnt: number | null;
    mesAno: number | null;
    projecao: number | null;
  }[];
  vendidoMes: number;
  qtdMes: number;
  vendidoHoje: number;
  objetivo: number | null;
  pctObjetivo: number | null;
  necessarioDia: number | null;
  diasUteisRestantes: number;
  previsaoMes: number;
  faturado: number;
  naoFaturado: number;
  carteira: {
    ativos: number;
    inativosRecentes: number;
    inativosAntigos: number;
    prospects: number;
    cicloDias: number;
    total: number;
  };
  positivacao: {
    compraram: number;
    base: number;
    pct: number;
    novos: number;
    ativos: number;
    inativosRecentes: number;
    inativosAntigos: number;
  };
  abc: { faixas: { faixa: string; clientes: number; cents: number; pct: number }[]; total: number };
  ranking: {
    id: string;
    nome: string;
    total: number;
    qtd: number;
    ticket: number;
    clientes: number;
    meta: number | null;
    pctMeta: number | null;
  }[];
  /** true quando a consulta de pedidos por cidade bateu o teto de 20.000. */
  cidadesCortado: boolean;
  cidades: CidadeIndicador[];
  /** Totais de TODAS as cidades (não do top-N), quando a API já os entrega. */
  cidadesTotais: TotaisDasCidades;
  /** Títulos sem pedido: fora do recorte, mas ditos no rodapé. */
  cidadesTitulosSemPedido?: { qtd: number; cents: number } | null;
  /** Contrato da Fase 1: títulos sem pedido em campos planos. */
  titulosSemPedidoQtd?: number;
  titulosSemPedidoCents?: number;
  /** Falha isolada da consulta por cidade — o resto do painel continua. */
  cidadesErro?: string | null;
  /** Consulta em andamento (o painel já tem os outros widgets). */
  cidadesCarregando?: boolean;
  filtroVendedor: string;
  vendedores: { id: string; nome: string }[];
  cortado: boolean;
  /** Flags por tenant da IA Fase 1 (default tudo desligado). */
  iaFase1?: { o01: boolean; o02: boolean; o08: boolean };
}

function brl(cents: number): string {
  return comoMoeda(cents, "BRL");
}

/**
 * `role="progressbar"` EXIGE NOME ACESSÍVEL.
 *
 * O axe reprovou as duas barras desta tela como `aria-progressbar-name`
 * (CRÍTICO): sem `aria-label`, o leitor de tela anuncia "barra de progresso,
 * 98%" sem dizer de quê — e há duas na mesma dobra (positivação e
 * faturado × não faturado). O rótulo vem de quem conhece o contexto, como
 * prop: a barra não adivinha.
 */
const CORES_CARTEIRA = ["#16a34a", "#eab308", "#dc2626", "#9ca3af"];

/**
 * Perguntas sobre indicadores — catálogo fechado (O-08 / Plano 05).
 * A rota NÃO usa modelo/provedor: devolve resposta calculada no servidor a
 * partir de `agregadosDoMes`, com fonte, período e definição da métrica.
 */
function PerguntarIA({ mes }: { mes: string }) {
  const t = useT();
  const sugestoes = [
    t("Quem vendeu mais este mês?"),
    t("Como está a carteira de clientes?"),
    t("Compare o faturado com o não faturado"),
  ];
  const [pergunta, setPergunta] = React.useState("");
  const [carregando, setCarregando] = React.useState(false);
  const [resposta, setResposta] = React.useState<string | null>(null);
  const [meta, setMeta] = React.useState<{
    metrica?: { rotulo: string; definicao: string } | null;
    periodo?: { rotulo: string; fonte: string } | null;
    status?: string;
  } | null>(null);
  const [grafico, setGrafico] = React.useState<{
    tipo: "barras" | "pizza" | "linha";
    titulo: string;
    dados: { rotulo: string; valor_cents: number }[];
  } | null>(null);

  async function perguntar(texto: string) {
    const q = texto.trim();
    if (q.length < 2 || carregando) return;
    setCarregando(true);
    setResposta(null);
    setMeta(null);
    setGrafico(null);
    try {
      const corpo = await apiClient.post<{
        data: {
          resposta: string;
          grafico: {
            tipo: "barras" | "pizza" | "linha";
            titulo: string;
            dados: { rotulo: string; valor_cents: number }[];
          } | null;
          metrica?: { rotulo: string; definicao: string } | null;
          periodo?: { rotulo: string; fonte: string } | null;
          status?: string;
        };
      }>("/api/v1/indicadores/perguntar", { pergunta: q, ano_mes: mes });
      setResposta(corpo.data.resposta);
      setGrafico(corpo.data.grafico);
      setMeta({
        metrica: corpo.data.metrica ?? null,
        periodo: corpo.data.periodo ?? null,
        status: corpo.data.status,
      });
    } catch (e) {
      showApiError(e);
    } finally {
      setCarregando(false);
    }
  }

  return (
    <Card className="hover-raise space-y-3 p-4">
      <p className="text-sm font-semibold tracking-wide">{t("PERGUNTAS SOBRE INDICADORES")}</p>
      <div className="flex gap-2">
        <input
          value={pergunta}
          onChange={(e) => setPergunta(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void perguntar(pergunta);
          }}
          placeholder={t("Pergunte algo… ex: quem vendeu mais este mês?")}
          className="h-9 flex-1 rounded-lg border bg-background px-3 text-sm"
        />
        <button
          type="button"
          disabled={carregando || pergunta.trim().length < 2}
          onClick={() => void perguntar(pergunta)}
          className="h-9 rounded-lg border bg-background px-3 text-sm underline underline-offset-4 disabled:opacity-50"
        >
          {carregando ? t("Calculando…") : t("Perguntar")}
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        {sugestoes.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => {
              setPergunta(s);
              void perguntar(s);
            }}
            className="rounded-full border px-3 py-1 text-xs underline underline-offset-4"
          >
            {s}
          </button>
        ))}
      </div>
      {resposta && <p className="text-sm">{resposta}</p>}
      {resposta && meta?.periodo ? (
        <div className="space-y-1 text-xs text-muted-foreground">
          <p>
            {t("Período")}: {meta.periodo.rotulo} · {t("Fonte")}: {meta.periodo.fonte}
          </p>
          {meta.metrica ? (
            <p>
              {t("Métrica")}: {meta.metrica.rotulo} — {meta.metrica.definicao}
            </p>
          ) : null}
        </div>
      ) : null}
      {grafico && grafico.dados.length > 0 && (
        <div>
          <p className="mb-2 text-sm font-medium">{grafico.titulo}</p>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              {grafico.tipo === "pizza" ? (
                <PieChart>
                  <Pie
                    data={grafico.dados}
                    dataKey="valor_cents"
                    nameKey="rotulo"
                    innerRadius={48}
                    outerRadius={72}
                    paddingAngle={2}
                  >
                    {grafico.dados.map((_, i) => (
                      <Cell key={i} fill={CORES_CARTEIRA[i % CORES_CARTEIRA.length]} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(v) => brl(Math.round(Number(v ?? 0)))} />
                  <Legend formatter={(valor) => <span className="text-text-muted">{valor}</span>} />
                </PieChart>
              ) : grafico.tipo === "linha" ? (
                <LineChart data={grafico.dados} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.4} />
                  <XAxis
                    dataKey="rotulo"
                    tick={{ fontSize: 11 }}
                    interval={0}
                    angle={-20}
                    height={52}
                  />
                  <YAxis
                    tickFormatter={(v: number) => `${Math.round(v / 100 / 1000)}k`}
                    tick={{ fontSize: 11 }}
                    width={44}
                  />
                  <Tooltip formatter={(v) => brl(Math.round(Number(v ?? 0)))} />
                  <Line
                    type="monotone"
                    dataKey="valor_cents"
                    name="Valor"
                    stroke="#16a34a"
                    strokeWidth={2}
                    dot={false}
                  />
                </LineChart>
              ) : (
                <BarChart data={grafico.dados} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.4} />
                  <XAxis
                    dataKey="rotulo"
                    tick={{ fontSize: 11 }}
                    interval={0}
                    angle={-20}
                    height={52}
                  />
                  <YAxis
                    tickFormatter={(v: number) => `${Math.round(v / 100 / 1000)}k`}
                    tick={{ fontSize: 11 }}
                    width={44}
                  />
                  <Tooltip formatter={(v) => brl(Math.round(Number(v ?? 0)))} />
                  <Bar dataKey="valor_cents" name="Valor" fill="#2563eb" radius={[4, 4, 0, 0]} />
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </Card>
  );
}

export function IndicadoresClient({
  dados,
  nome,
  hora,
  canCompare,
  currentUserId,
}: {
  dados: DadosIndicadores;
  nome: string | null;
  hora: number;
  canCompare: boolean;
  currentUserId: string;
}) {
  const t = useT();
  const [aba, setAba] = React.useState<"paineis" | "relatorios">("paineis");

  return (
    <div className="space-y-4 p-4 sm:space-y-6 sm:p-6">
      <h1 className="sr-only">{t("Indicadores")}</h1>
      <div className="rounded-xl border bg-card">
        <div className="flex gap-1 px-2 pt-1" role="tablist" aria-label={t("Indicadores")}>
          {(
            [
              ["paineis", t("PAINÉIS")],
              ["relatorios", t("RELATÓRIOS")],
            ] as const
          ).map(([chave, rotulo]) => (
            <button
              key={chave}
              type="button"
              role="tab"
              aria-selected={aba === chave}
              onClick={() => setAba(chave)}
              className={
                aba === chave
                  ? "border-b-2 border-text px-4 py-2 text-xs font-semibold tracking-wide text-text"
                  : "border-b-2 border-transparent px-4 py-2 text-xs font-semibold tracking-wide text-muted-foreground hover:text-text"
              }
            >
              {rotulo}
            </button>
          ))}
        </div>
      </div>

      {aba === "paineis" ? (
        <PainelIndicadores dados={dados} />
      ) : (
        <div className="space-y-4 sm:space-y-6">
          <Saudacao nome={nome} hora={hora} dados={dados} />
          <Briefing necessarioDia={dados.necessarioDia} />
          {dados.iaFase1?.o08 ? <PerguntarIA mes={dados.mes} /> : null}
          <div className="grid gap-4 lg:grid-cols-2">
            <Funil />
            <Atividade />
          </div>
          <section id="desempenho" className="scroll-mt-20 space-y-3">
            <h2 className="text-base font-medium text-text">{t("Desempenho")}</h2>
            <p className="text-sm text-muted-foreground">
              {canCompare
                ? t("Atrito, funil e performance por atendente nos últimos 30 dias.")
                : t("Atrito, seu funil e sua performance nos últimos 30 dias.")}
            </p>
            <MetricsClient canCompare={canCompare} currentUserId={currentUserId} />
          </section>
        </div>
      )}
    </div>
  );
}
