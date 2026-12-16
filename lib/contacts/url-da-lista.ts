/**
 * A URL DA LISTA DE CLIENTES E O RETORNO DO DETALHE.
 *
 * O filtro de cidade é o único que precisa sobreviver a abrir um cliente e
 * voltar (e a recarregar a lista): ele espelha em `?cidade=<Rótulo>/<UF>`.
 * Acentos viajam em UTF-8 pelo `URLSearchParams` (`Ribeirão Preto/SP` vira
 * `Ribeir%C3%A3o+Preto%2FSP`) e voltam decodificados na leitura.
 *
 * O detalhe recebe `?voltar=<caminho da lista>` no link da tabela. O destino é
 * validado antes de virar href para nunca aceitar URL externa, protocolo
 * relativo (`//host`) ou outro caminho que não a própria lista.
 */
import type { CidadeCanonica } from "./cidades";

export const CAMINHO_CLIENTES = "/app/contacts";

export interface FiltroCidadeDaUrl {
  cidade?: CidadeCanonica;
  uf?: string;
  ufDivergenteDe?: string;
}

function textoLimitado(valor: string | null | undefined): string | undefined {
  const limpo = valor?.trim();
  return limpo ? limpo : undefined;
}

function montarCidade(variantesBrutas: string[], uf?: string): CidadeCanonica | undefined {
  const variantes = variantesBrutas.map((v) => v.trim()).filter(Boolean);
  if (variantes.length === 0) return undefined;
  const ufNormalizada = textoLimitado(uf)?.toUpperCase() ?? "";
  const nome = variantes[0]!;
  return {
    nome,
    uf: ufNormalizada,
    rotulo: ufNormalizada ? `${nome}/${ufNormalizada}` : nome,
    variantes,
  };
}

/**
 * Lê o recorte de cidade/UF da query. `cidade` pode ser:
 *  - repetido com as variantes cruas do link do widget (`?cidade=Imbituva&cidade=IMBITUVA&uf_divergente_de=PR`);
 *  - um único rótulo canônico do seletor (`?cidade=Ribeirão Preto/SP`).
 *
 * Sem `cidade`, `uf` e `uf_divergente_de` não formam filtro: é o mesmo contrato
 * da página, que só liga o recorte quando há cidade.
 */
export function lerFiltroCidadeDaUrl(
  params: Pick<URLSearchParams, "getAll" | "get">,
  inicial?: { cidades?: string[]; uf?: string; ufDivergenteDe?: string },
): FiltroCidadeDaUrl {
  const daUrl = params.getAll("cidade");
  if (daUrl.length > 0) {
    const uf = textoLimitado(params.get("uf"))?.toUpperCase();
    const ufDivergenteDe = textoLimitado(params.get("uf_divergente_de"))?.toUpperCase();
    return {
      cidade: montarCidade(daUrl, uf),
      uf,
      ufDivergenteDe,
    };
  }
  if (inicial?.cidades && inicial.cidades.length > 0) {
    return {
      cidade: montarCidade(inicial.cidades, inicial.uf),
      uf: textoLimitado(inicial.uf)?.toUpperCase(),
      ufDivergenteDe: textoLimitado(inicial.ufDivergenteDe)?.toUpperCase(),
    };
  }
  return {};
}

/**
 * Grava a cidade canônica na query e tira os parâmetros derivados do drill-down
 * antigo (`uf`/`uf_divergente_de`): trocar ou remover a cidade não pode deixar
 * uma UF antiga filtrando em silêncio. Outros parâmetros desconhecidos ficam.
 */
export function queryComCidade(queryAtual: string, rotulo: string | null | undefined): string {
  const qs = new URLSearchParams(queryAtual.replace(/^\?/, ""));
  const limpo = rotulo?.trim();
  if (limpo) qs.set("cidade", limpo);
  else qs.delete("cidade");
  qs.delete("uf");
  qs.delete("uf_divergente_de");
  return qs.toString();
}

export function urlDaListaComQuery(query: string): string {
  const limpa = query.replace(/^\?/, "");
  return limpa ? `${CAMINHO_CLIENTES}?${limpa}` : CAMINHO_CLIENTES;
}

/** Só aceita de volta a própria lista; qualquer outro destino cai no padrão. */
export function destinoVoltarSeguro(bruto: string | null | undefined): string {
  if (!bruto) return CAMINHO_CLIENTES;
  const valor = bruto.trim();
  if (!valor || /[\r\n\\]/.test(valor) || valor.startsWith("//")) return CAMINHO_CLIENTES;
  try {
    const base = "https://nexus.invalid";
    const url = new URL(valor, base);
    if (url.origin !== base) return CAMINHO_CLIENTES;
    if (url.pathname !== CAMINHO_CLIENTES) return CAMINHO_CLIENTES;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return CAMINHO_CLIENTES;
  }
}

export function hrefDoContato(id: string, voltar?: string | null): string {
  const seguro = destinoVoltarSeguro(voltar);
  const params = new URLSearchParams();
  if (seguro !== CAMINHO_CLIENTES) params.set("voltar", seguro);
  const qs = params.toString();
  return `${CAMINHO_CLIENTES}/${encodeURIComponent(id)}${qs ? `?${qs}` : ""}`;
}

export function hrefDoDetalheDoContato(
  id: string,
  opcoes: { compras?: number; voltar?: string | null } = {},
): string {
  const params = new URLSearchParams();
  if (opcoes.compras !== undefined) params.set("compras", String(opcoes.compras));
  const seguro = destinoVoltarSeguro(opcoes.voltar);
  if (seguro !== CAMINHO_CLIENTES) params.set("voltar", seguro);
  const qs = params.toString();
  return `${CAMINHO_CLIENTES}/${encodeURIComponent(id)}${qs ? `?${qs}` : ""}`;
}
