/**
 * Relatórios/exportações do console BFF (`/api/v1/expedicao/reports/**` e
 * `/api/v1/expedicao/exports/:id/download`).
 *
 * O arquivo gerado é PRIVADO e EFÊMERO: vive só na memória deste processo do
 * servidor (nunca em bucket público), com posse por organização, TTL curto e
 * limite de entradas; o download é um proxy autenticado com `no-store` que só
 * devolve o CSV da própria organização. A exportação não aceita `query_config`
 * (SQL/joins/tabelas livres) — só o formato e filtros opcionais ignorados para
 * tenant — e o CSV é montado a partir dos pedidos da company da sessão.
 */
import { randomUUID } from "node:crypto";

export const EXPORT_TTL_MS = 15 * 60_000;
/**
 * Cota POR ORGANIZAÇÃO (não global): uma org que cria exports só despeja os
 * exports mais antigos dela mesma; exports válidos de outras orgs nunca são
 * removidos pela atividade de uma org (sem DoS cross-tenant).
 */
export const MAX_EXPORTS_POR_ORG = 200;

export interface ExportRegistro {
  id: string;
  organizationId: string;
  companyUuid: string;
  formato: "csv" | "json";
  filename: string;
  conteudo: string;
  mime: string;
  criadoEm: number;
  expiraEm: number;
}

interface StoreGlobal {
  nexusConsoleExports?: Map<string, ExportRegistro>;
}

function store(): Map<string, ExportRegistro> {
  const g = globalThis as unknown as StoreGlobal;
  if (!g.nexusConsoleExports) g.nexusConsoleExports = new Map();
  return g.nexusConsoleExports;
}

function podar(agora: number, organizationId: string): void {
  const s = store();
  // Expirados de qualquer org saem primeiro (não são exports válidos).
  for (const [id, reg] of s) {
    if (reg.expiraEm <= agora) s.delete(id);
  }
  let daOrg = 0;
  for (const reg of s.values()) {
    if (reg.organizationId === organizationId) daOrg += 1;
  }
  // Eviction só dentro da própria organização, do mais antigo para o mais novo.
  for (const [id, reg] of s) {
    if (daOrg < MAX_EXPORTS_POR_ORG) break;
    if (reg.organizationId !== organizationId) continue;
    s.delete(id);
    daOrg -= 1;
  }
}

function celulaCsv(valor: unknown): string {
  let texto = "";
  if (typeof valor === "string") texto = valor;
  else if (typeof valor === "number" || typeof valor === "boolean") texto = String(valor);
  else if (valor && typeof valor === "object") texto = JSON.stringify(valor);
  // Fórmula de planilha (=, +, -, @) nunca inicia célula crua.
  if (/^[=+\-@\t\r]/.test(texto)) texto = `'${texto}`;
  if (/[",\r\n]/.test(texto)) return `"${texto.replace(/"/g, '""')}"`;
  return texto;
}

export function gerarCsvPedidos(pedidos: ReadonlyArray<Record<string, unknown>>): string {
  const cabecalho = ["id", "numero", "status", "cliente"];
  const linhas = pedidos.map((p) => {
    const meta = p.meta && typeof p.meta === "object" ? (p.meta as Record<string, unknown>) : {};
    const numero = p.numero ?? p.internal_id ?? meta.numero ?? "";
    return [p.id ?? "", numero, p.status ?? "", p.cliente ?? p.customer_id ?? ""].map(celulaCsv).join(",");
  });
  return `${[cabecalho.join(","), ...linhas].join("\r\n")}\r\n`;
}

export function registrarExportConsole(input: {
  organizationId: string;
  companyUuid: string;
  formato: "csv" | "json";
  pedidos: ReadonlyArray<Record<string, unknown>>;
  agoraMs?: number;
}): ExportRegistro {
  const agora = input.agoraMs ?? Date.now();
  podar(agora, input.organizationId);
  const id = randomUUID();
  const conteudo =
    input.formato === "csv"
      ? gerarCsvPedidos(input.pedidos)
      : JSON.stringify({ pedidos: input.pedidos });
  const registro: ExportRegistro = {
    id,
    organizationId: input.organizationId,
    companyUuid: input.companyUuid,
    formato: input.formato,
    filename: `pedidos-${id}.${input.formato}`,
    conteudo,
    mime: input.formato === "csv" ? "text/csv; charset=utf-8" : "application/json; charset=utf-8",
    criadoEm: agora,
    expiraEm: agora + EXPORT_TTL_MS,
  };
  store().set(id, registro);
  return registro;
}

export function obterExportConsole(input: {
  organizationId: string;
  exportId: string;
  agoraMs?: number;
}): ExportRegistro | null {
  const agora = input.agoraMs ?? Date.now();
  const reg = store().get(input.exportId);
  if (!reg) return null;
  if (reg.expiraEm <= agora) {
    store().delete(input.exportId);
    return null;
  }
  if (reg.organizationId !== input.organizationId) return null;
  return reg;
}

/** Limpa o store em memória (testes). */
export function limparExportsConsole(): void {
  store().clear();
}
