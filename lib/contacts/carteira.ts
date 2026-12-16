/**
 * CARTEIRA DE CLIENTES — domínio puro da tela operacional por cidade/UF.
 *
 * A tela `/app/contacts/carteira` não é a analítica `/app/carteira`: aqui o
 * operador organiza a carteira por rota (cidade canônica do IBGE + UF), filtra
 * por status rápido / próxima ação e vê a última tentativa de contato.
 *
 * Este arquivo concentra o que precisa ser verdade em TODO lugar:
 *  - status rápido e rótulos (sempre com texto + ícone/formato, nunca só cor);
 *  - CNPJ exibido só quando é CNPJ de verdade (14 dígitos E dígitos
 *    verificadores válidos) — CPF ou CNPJ inválido caem em "Sem CNPJ";
 *  - cidade/UF canônica: Irati/PR e Irati/SC nunca se misturam, e contato sem
 *    UF explícita vai para "Sem cidade/UF" em vez de ganhar uma UF inventada;
 *  - filtros refletidos na URL (o estado vive no cliente, a URL é espelho);
 *  - agrupamento por rota somando contagens de status.
 */
import { format, isValid as isValidDate } from "date-fns";
import type { Locale } from "date-fns";

import { formatarCnpj, isValidCnpj } from "@/lib/brasil/cnpj";
import { phoneForDisplay } from "@/lib/channels/phone-variants";
import type { CidadeCanonica } from "@/lib/contacts/cidades";
import { documentoDoMercosNormalizado } from "@/lib/contacts/documento-do-cadastro";
import { rotuloDoContato } from "@/lib/contacts/rotulo-do-contato";
import { municipioIbge } from "@/lib/fiscal/municipio-ibge";
import type { Contact } from "@/lib/types/contacts";

// ---------------------------------------------------------------------------
// Status rápido
// ---------------------------------------------------------------------------

export const CARTEIRA_STATUS = ["nao_contatado", "contatado", "pedir_retorno"] as const;
export type CarteiraStatus = (typeof CARTEIRA_STATUS)[number];

export const CARTEIRA_STATUS_LABEL: Record<CarteiraStatus, string> = {
  nao_contatado: "Não contatado",
  contatado: "Contatado",
  pedir_retorno: "Pedir retorno",
};

/** Variante semântica do Badge do design system (nunca só cor: sempre ícone + texto). */
export const CARTEIRA_STATUS_BADGE: Record<
  CarteiraStatus,
  "neutral" | "success" | "warning"
> = {
  nao_contatado: "neutral",
  contatado: "success",
  pedir_retorno: "warning",
};

export function statusDaCarteira(c: {
  carteira_status?: string | null;
}): CarteiraStatus {
  const s = c.carteira_status;
  return s === "contatado" || s === "pedir_retorno" || s === "nao_contatado"
    ? s
    : "nao_contatado";
}

// ---------------------------------------------------------------------------
// Próxima ação
// ---------------------------------------------------------------------------

export const PROXIMA_ACAO_FILTROS = ["atrasada", "hoje", "sem"] as const;
export type ProximaAcaoFiltro = (typeof PROXIMA_ACAO_FILTROS)[number];

export const PROXIMA_ACAO_FILTRO_LABEL: Record<ProximaAcaoFiltro, string> = {
  atrasada: "Atrasada",
  hoje: "Hoje",
  sem: "Sem próxima ação",
};

export type SituacaoProximaAcao = "sem" | "atrasada" | "hoje" | "futura";

function diaLocal(d: Date): string {
  const ano = d.getFullYear();
  const mes = String(d.getMonth() + 1).padStart(2, "0");
  const dia = String(d.getDate()).padStart(2, "0");
  return `${ano}-${mes}-${dia}`;
}

/** Compara no fuso local do navegador: vencida antes de hoje, hoje, ou futura. */
export function situacaoDaProximaAcao(
  em: string | null | undefined,
  agora: Date = new Date(),
): SituacaoProximaAcao {
  if (!em) return "sem";
  const data = new Date(em);
  if (!isValidDate(data)) return "sem";
  const alvo = diaLocal(data);
  const hoje = diaLocal(agora);
  if (alvo < hoje) return "atrasada";
  if (alvo === hoje) return "hoje";
  return "futura";
}

// ---------------------------------------------------------------------------
// Tipos do contrato enriquecido (F1b)
// ---------------------------------------------------------------------------

export interface UltimaTentativa {
  id?: string | null;
  tipo?: string | null;
  resultado?: string | null;
  observacao?: string | null;
  ocorrida_em?: string | null;
  created_at?: string | null;
  user_id?: string | null;
}

/** O contato como a Carteira consome de `GET /api/v1/contacts`. */
export interface ContatoDaCarteira extends Contact {
  carteira_status?: CarteiraStatus | null;
  proxima_acao_em?: string | null;
  proxima_acao_nota?: string | null;
  /** Derivado do backend; aceito como objeto ou lido das colunas acima. */
  proxima_acao?: { em?: string | null; nota?: string | null } | null;
  ultima_tentativa?: UltimaTentativa | null;
}

export interface ResumoDaCarteira {
  cidade: string;
  uf: string;
  rotulo: string;
  total: number;
  nao_contatado: number;
  contatado: number;
  pedir_retorno: number;
}

// ---------------------------------------------------------------------------
// Formatação de campos da linha/card
// ---------------------------------------------------------------------------

export function nomeDaCarteira(
  c: ContatoDaCarteira,
  t: (texto: string) => string = (texto) => texto,
): string {
  return rotuloDoContato(c, t);
}

/** Fantasia só aparece quando existe e é diferente do nome exibido. */
export function fantasiaDiferente(c: ContatoDaCarteira, nome: string): string | null {
  const fantasia = (c.fantasia ?? "").trim();
  if (!fantasia) return null;
  if (fantasia.toLocaleLowerCase("pt-BR") === nome.trim().toLocaleLowerCase("pt-BR")) {
    return null;
  }
  return fantasia;
}

/**
 * CNPJ do contato SÓ quando válido: 14 dígitos e dígitos verificadores certos.
 * Nunca devolve CPF (11 dígitos) nem número de 14 dígitos com DV inválido.
 */
export function cnpjValidoDoContato(c: ContatoDaCarteira): string | null {
  const candidatos = [c.cnpj, documentoDoMercosNormalizado(c)];
  for (const bruto of candidatos) {
    const digitos = String(bruto ?? "").replace(/\D/g, "");
    if (digitos.length === 14 && isValidCnpj(digitos)) return formatarCnpj(digitos);
  }
  return null;
}

export const SEM_CIDADE_UF = "Sem cidade/UF";

export interface CidadeDoContato {
  rotulo: string;
  nome: string | null;
  uf: string | null;
  sem: boolean;
}

/**
 * Cidade/UF canônica do contato, exigindo UF explícita no cadastro.
 * Sem cidade ou sem UF → "Sem cidade/UF" (nunca chuta UF de homônimo).
 */
export function cidadeDoContato(c: {
  cidade?: string | null;
  uf?: string | null;
}): CidadeDoContato {
  const uf = (c.uf ?? "").trim().toUpperCase();
  const cidade = (c.cidade ?? "").trim();
  if (!cidade || uf.length !== 2) {
    return { rotulo: SEM_CIDADE_UF, nome: null, uf: null, sem: true };
  }
  const municipio = municipioIbge(cidade, uf);
  if (!municipio) {
    return { rotulo: SEM_CIDADE_UF, nome: null, uf: null, sem: true };
  }
  return {
    rotulo: `${municipio.nome}/${municipio.uf}`,
    nome: municipio.nome,
    uf: municipio.uf,
    sem: false,
  };
}

export function telefoneDoContato(c: { phone_number?: string | null }): string {
  const bruto = (c.phone_number ?? "").trim();
  return bruto ? phoneForDisplay(bruto) : "";
}

const TIPO_TENTATIVA_LABEL: Record<string, string> = {
  ligacao: "Ligação",
  whatsapp: "WhatsApp",
  visita: "Visita",
  email: "E-mail",
  outro: "Outro",
};

export function rotuloTipoTentativa(tipo: string | null | undefined): string {
  const bruto = (tipo ?? "").trim();
  if (!bruto) return "Tentativa";
  const chave = bruto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  return TIPO_TENTATIVA_LABEL[chave] ?? bruto;
}

export function formatarDataCarteira(
  iso: string | null | undefined,
  locale?: Locale,
): string {
  if (!iso) return "—";
  const data = new Date(iso);
  if (!isValidDate(data)) return "—";
  return format(data, "dd/MM/yyyy", locale ? { locale } : undefined);
}

export interface ProximaAcaoDoContato {
  em: string | null;
  nota: string | null;
}

/** A próxima ação pode vir como objeto derivado ou pelas colunas do contato. */
export function proximaAcaoDoContato(c: ContatoDaCarteira): ProximaAcaoDoContato | null {
  const em = c.proxima_acao?.em ?? c.proxima_acao_em ?? null;
  const nota = c.proxima_acao?.nota ?? c.proxima_acao_nota ?? null;
  if (!em && !nota) return null;
  return { em: em || null, nota: nota || null };
}

// ---------------------------------------------------------------------------
// Filtros, URL e contrato da API
// ---------------------------------------------------------------------------

export const SEM_CIDADE_UF_VALOR = "sem_cidade";
export const AGRUPAMENTOS_CARTEIRA = ["rota", "lista"] as const;
export type AgrupamentoCarteira = (typeof AGRUPAMENTOS_CARTEIRA)[number];

export interface EstadoFiltrosCarteira {
  busca: string;
  /** "" = todas; "sem_cidade" = grupo sem cidade/UF; ou rótulo canônico "Nome/UF". */
  cidade: string;
  status: CarteiraStatus | "";
  proximaAcao: ProximaAcaoFiltro | "";
  agrupar: AgrupamentoCarteira;
}

export const FILTROS_CARTEIRA_PADRAO: EstadoFiltrosCarteira = {
  busca: "",
  cidade: "",
  status: "",
  proximaAcao: "",
  agrupar: "rota",
};

export type ParametrosDeBusca = Record<string, string | string[] | undefined> | URLSearchParams;

function primeiroParam(params: ParametrosDeBusca, chave: string): string | undefined {
  if (params instanceof URLSearchParams) return params.get(chave) ?? undefined;
  const valor = params[chave];
  return Array.isArray(valor) ? valor[0] : valor;
}

/**
 * Lê o estado da carteira de `searchParams`. Valores inválidos são ignorados
 * (nunca manda cidade crua sem UF para lugar nenhum).
 */
export function lerFiltrosDaCarteira(
  params: ParametrosDeBusca | null | undefined,
): EstadoFiltrosCarteira {
  if (!params) return { ...FILTROS_CARTEIRA_PADRAO };
  const busca = (primeiroParam(params, "busca") ?? "").trim();
  const statusBruto = primeiroParam(params, "status");
  const status = (CARTEIRA_STATUS as readonly string[]).includes(statusBruto ?? "")
    ? (statusBruto as CarteiraStatus)
    : "";
  const acaoBruta = primeiroParam(params, "acao");
  const proximaAcao = (PROXIMA_ACAO_FILTROS as readonly string[]).includes(acaoBruta ?? "")
    ? (acaoBruta as ProximaAcaoFiltro)
    : "";
  const agrupar: AgrupamentoCarteira =
    primeiroParam(params, "agrupar") === "lista" ? "lista" : "rota";

  let cidadeBruta = (primeiroParam(params, "cidade") ?? "").trim();
  if (cidadeBruta === SEM_CIDADE_UF || cidadeBruta === SEM_CIDADE_UF_VALOR) {
    cidadeBruta = SEM_CIDADE_UF_VALOR;
  } else if (cidadeBruta) {
    // Aceita "Nome/UF" (canônico na URL) ou "Nome" + `uf=UF`. Sem UF, descarta:
    // Irati/PR e Irati/SC são lugares diferentes.
    const ufSeparada = (primeiroParam(params, "uf") ?? "").trim().toUpperCase();
    if (!cidadeBruta.includes("/") && /^[A-Z]{2}$/.test(ufSeparada)) {
      cidadeBruta = `${cidadeBruta}/${ufSeparada}`;
    }
    const barra = cidadeBruta.lastIndexOf("/");
    const uf = barra > 0 ? cidadeBruta.slice(barra + 1).toUpperCase() : "";
    if (barra > 0 && /^[A-Z]{2}$/.test(uf)) {
      cidadeBruta = `${cidadeBruta.slice(0, barra).trim()}/${uf}`;
    } else {
      cidadeBruta = "";
    }
  }

  return { busca, cidade: cidadeBruta, status, proximaAcao, agrupar };
}

/**
 * Espelha o estado na query string: só filtros ativos; `agrupar=lista` aparece
 * quando o agrupamento por rota (padrão) é desligado. `cidade` sempre leva UF.
 */
export function montarQueryCarteira(estado: EstadoFiltrosCarteira): string {
  const qs = new URLSearchParams();
  const busca = estado.busca.trim();
  if (busca) qs.set("busca", busca);
  if (estado.cidade === SEM_CIDADE_UF_VALOR) {
    qs.set("cidade", SEM_CIDADE_UF_VALOR);
  } else if (estado.cidade) {
    const barra = estado.cidade.lastIndexOf("/");
    if (barra > 0) {
      const nome = estado.cidade.slice(0, barra).trim();
      const uf = estado.cidade.slice(barra + 1).toUpperCase();
      qs.set("cidade", `${nome}/${uf}`);
      qs.set("uf", uf);
    }
  }
  if (estado.status) qs.set("status", estado.status);
  if (estado.proximaAcao) qs.set("acao", estado.proximaAcao);
  if (estado.agrupar === "lista") qs.set("agrupar", "lista");
  return qs.toString();
}

/** Parâmetros aceitos por `GET /api/v1/contacts` e pelo resumo da carteira. */
export interface FiltrosApiCarteira {
  search?: string;
  /** Variantes IBGE da cidade escolhida (nunca texto cru sem UF). */
  cidade?: string[];
  uf?: string;
  sem_cidade?: boolean;
  carteira_status?: CarteiraStatus;
  proxima_acao?: ProximaAcaoFiltro;
}

/**
 * Traduz o estado da tela nos parâmetros do backend. Cidade canônica escolhida
 * vira as VARIANTES do IBGE daquela cidade/UF; "Sem cidade/UF" vira
 * `sem_cidade=1`; nunca envia o texto cru sem UF.
 */
export function montarFiltrosApiCarteira(
  estado: EstadoFiltrosCarteira,
  cidades: CidadeCanonica[],
): FiltrosApiCarteira {
  const filtros: FiltrosApiCarteira = {};
  const busca = estado.busca.trim();
  if (busca) filtros.search = busca;

  if (estado.cidade === SEM_CIDADE_UF_VALOR) {
    filtros.sem_cidade = true;
  } else if (estado.cidade) {
    const barra = estado.cidade.lastIndexOf("/");
    const nome = barra > 0 ? estado.cidade.slice(0, barra).trim() : estado.cidade.trim();
    const uf = barra > 0 ? estado.cidade.slice(barra + 1).trim().toUpperCase() : "";
    const canonica = cidades.find(
      (c) => c.rotulo === estado.cidade || (c.nome === nome && c.uf === uf),
    );
    if (canonica) {
      filtros.cidade = [...canonica.variantes];
      filtros.uf = canonica.uf;
    } else if (uf.length === 2) {
      // Cidade fora da lista (link antigo): mantém Nome/UF qualificado.
      filtros.cidade = [nome];
      filtros.uf = uf;
    }
  }

  if (estado.status) filtros.carteira_status = estado.status;
  if (estado.proximaAcao) filtros.proxima_acao = estado.proximaAcao;
  return filtros;
}

export function paramsDaApiCarteira(
  filtros: FiltrosApiCarteira,
  extras?: { cursor?: string; limit?: number },
): URLSearchParams {
  const qs = new URLSearchParams();
  if (filtros.search) qs.set("search", filtros.search);
  for (const variante of filtros.cidade ?? []) qs.append("cidade", variante);
  if (filtros.uf) qs.set("uf", filtros.uf);
  if (filtros.sem_cidade) qs.set("sem_cidade", "1");
  if (filtros.carteira_status) qs.set("carteira_status", filtros.carteira_status);
  if (filtros.proxima_acao) qs.set("proxima_acao", filtros.proxima_acao);
  if (extras?.limit) qs.set("limit", String(extras.limit));
  if (extras?.cursor) qs.set("cursor", extras.cursor);
  return qs;
}

// ---------------------------------------------------------------------------
// Resumo (agrupamento por cidade/UF)
// ---------------------------------------------------------------------------

function numero(valor: unknown): number {
  const n = typeof valor === "number" ? valor : Number(valor);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function objeto(valor: unknown): Record<string, unknown> | null {
  return valor && typeof valor === "object" && !Array.isArray(valor)
    ? (valor as Record<string, unknown>)
    : null;
}

function normalizarGrupo(
  bruto: unknown,
  rotuloFallback?: string,
): ResumoDaCarteira | null {
  const r = objeto(bruto);
  if (!r) return null;
  let cidade = typeof r.cidade === "string" ? r.cidade.trim() : "";
  let ufBruta = typeof r.uf === "string" ? r.uf.trim().toUpperCase() : "";
  const rotuloBruto =
    (typeof r.rotulo === "string" && r.rotulo.trim()) || rotuloFallback?.trim() || "";
  if ((!cidade || ufBruta.length !== 2) && rotuloBruto) {
    // Mapa por rótulo (`{ "Irati/PR": { total } }`) ou grupo só com rótulo.
    const barra = rotuloBruto.lastIndexOf("/");
    if (barra > 0 && /^[A-Za-z]{2}$/.test(rotuloBruto.slice(barra + 1))) {
      cidade = rotuloBruto.slice(0, barra).trim();
      ufBruta = rotuloBruto.slice(barra + 1).trim().toUpperCase();
    }
  }
  const sem = !cidade || ufBruta.length !== 2;
  const rotuloFinal = sem
    ? SEM_CIDADE_UF
    : (rotuloBruto && rotuloBruto.includes("/") ? rotuloBruto : `${cidade}/${ufBruta}`);
  const porStatus = objeto(r.por_status) ?? objeto(r.status) ?? {};
  const naoContatado = numero(r.nao_contatado ?? r.nao_contatados ?? porStatus.nao_contatado);
  const contatado = numero(r.contatado ?? r.contatados ?? porStatus.contatado);
  const pedirRetorno = numero(r.pedir_retorno ?? r.pedir_retornos ?? porStatus.pedir_retorno);
  const total = Math.max(
    numero(r.total ?? r.clientes),
    naoContatado + contatado + pedirRetorno,
  );
  return {
    cidade: sem ? "" : cidade,
    uf: sem ? "" : ufBruta,
    rotulo: rotuloFinal,
    total,
    nao_contatado: naoContatado,
    contatado,
    pedir_retorno: pedirRetorno,
  };
}

/**
 * Normaliza a resposta do resumo em lista de grupos. Aceita `{data:[...]}`,
 * `{data:{grupos:[...]}}`, `{grupos:[...]}` e mapa `{ "Irati/PR": {...} }`.
 * Payload desconhecido vira lista vazia (a tela recalcula pelos itens).
 */
export function normalizarResumoCarteira(payload: unknown): ResumoDaCarteira[] {
  let fonte: unknown = payload;
  const raiz = objeto(payload);
  if (raiz) {
    if (raiz.data !== undefined) fonte = raiz.data;
    else if (raiz.grupos !== undefined) fonte = raiz.grupos;
  }
  const fonteObj = objeto(fonte);
  if (fonteObj && fonteObj.grupos !== undefined) fonte = fonteObj.grupos;

  let bruta: unknown[] = [];
  if (Array.isArray(fonte)) {
    bruta = fonte;
  } else {
    const mapa = objeto(fonte);
    if (mapa) {
      bruta = Object.entries(mapa).map(([rotulo, valor]) => {
        const item = objeto(valor);
        return item ? { rotulo, ...item } : null;
      });
    }
  }
  const grupos: ResumoDaCarteira[] = [];
  for (const item of bruta) {
    const g = normalizarGrupo(item, objeto(item)?.rotulo as string | undefined);
    if (g) grupos.push(g);
  }
  return grupos;
}

// ---------------------------------------------------------------------------
// Agrupamento e ordenação
// ---------------------------------------------------------------------------

const collator = new Intl.Collator("pt-BR", { sensitivity: "base" });

function compararTexto(a: string, b: string): number {
  return collator.compare(a, b) || a.localeCompare(b);
}

/** Ordena por nome exibido em pt-BR (usado dentro do grupo e na lista única). */
export function ordenarContatosDaCarteira(
  contatos: ContatoDaCarteira[],
  t: (texto: string) => string = (texto) => texto,
): ContatoDaCarteira[] {
  return [...contatos].sort((a, b) =>
    compararTexto(rotuloDoContato(a, t), rotuloDoContato(b, t)),
  );
}

export interface GrupoDaCarteira {
  chave: string;
  rotulo: string;
  contatos: ContatoDaCarteira[];
  /** Total do recorte (resumo quando houver; senão, itens carregados). */
  total: number;
  nao_contatado: number;
  contatado: number;
  pedir_retorno: number;
  /** Quantos itens deste grupo já estão carregados na tela. */
  mostrando: number;
  /** true quando o resumo indica mais itens no grupo do que já carregamos. */
  temMais: boolean;
}

function chaveDoRotulo(rotulo: string): string {
  return rotulo.trim().toLocaleLowerCase("pt-BR");
}

/**
 * Agrupa os contatos carregados por cidade/UF canônica. Grupos vêm do resumo
 * quando disponível (total real do recorte), mas só é renderizado grupo com
 * pelo menos um item carregado. Ordem: alfabética pt-BR, "Sem cidade/UF" por
 * último. Irati/PR e Irati/SC são chaves distintas.
 */
export function agruparContatosDaCarteira(
  contatos: ContatoDaCarteira[],
  resumo: ResumoDaCarteira[] | null,
  t: (texto: string) => string = (texto) => texto,
): GrupoDaCarteira[] {
  const resumoPorChave = new Map<string, ResumoDaCarteira>();
  for (const g of resumo ?? []) {
    resumoPorChave.set(chaveDoRotulo(g.rotulo), g);
  }

  const porChave = new Map<string, ContatoDaCarteira[]>();
  for (const c of contatos) {
    const rotulo = cidadeDoContato(c).rotulo;
    const chave = chaveDoRotulo(rotulo);
    const lista = porChave.get(chave) ?? [];
    lista.push(c);
    porChave.set(chave, lista);
  }

  const grupos: GrupoDaCarteira[] = [];
  for (const [chave, lista] of porChave) {
    const rotulo = cidadeDoContato(lista[0]!).rotulo;
    const r = resumoPorChave.get(chave);
    const carregados = lista.length;
    const contados = {
      nao_contatado: lista.filter((c) => statusDaCarteira(c) === "nao_contatado").length,
      contatado: lista.filter((c) => statusDaCarteira(c) === "contatado").length,
      pedir_retorno: lista.filter((c) => statusDaCarteira(c) === "pedir_retorno").length,
    };
    const total = Math.max(r?.total ?? 0, carregados);
    grupos.push({
      chave,
      rotulo,
      contatos: ordenarContatosDaCarteira(lista, t),
      total,
      nao_contatado: r ? r.nao_contatado : contados.nao_contatado,
      contatado: r ? r.contatado : contados.contatado,
      pedir_retorno: r ? r.pedir_retorno : contados.pedir_retorno,
      mostrando: carregados,
      temMais: total > carregados,
    });
  }

  return grupos.sort((a, b) => {
    const aSem = a.rotulo === SEM_CIDADE_UF;
    const bSem = b.rotulo === SEM_CIDADE_UF;
    if (aSem !== bSem) return aSem ? 1 : -1;
    return compararTexto(a.rotulo, b.rotulo);
  });
}

/** Total anunciado na tela: resumo do recorte, nunca menor que o carregado. */
export function totalDaCarteira(
  contatosCarregados: number,
  resumo: ResumoDaCarteira[] | null,
): number {
  if (!resumo || resumo.length === 0) return contatosCarregados;
  const soma = resumo.reduce((acc, g) => acc + g.total, 0);
  return Math.max(soma, contatosCarregados);
}
