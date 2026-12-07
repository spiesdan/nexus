/**
 * O ENDEREÇO QUE FICOU SÓ NO METADADO DO MERCOS.
 *
 * Medido nesta instalação (07/12/2026): 485 contatos criados em 06/09/2026 têm
 * `logradouro`/`numero_end`/`bairro`/`cep` vazios e o endereço inteiro em
 * `contacts.source_metadata->'mercos'`. O importador legado não copiava para as
 * colunas; o atual copia. Sem fallback, o gate de endereço bloqueia a carga e o
 * romaneio diz "sem endereço" para um cadastro que TEM o dado.
 *
 * É o mesmo padrão de `documento-do-cadastro.ts`: as colunas vencem (correção
 * manual vale), e o metadado só preenche o que está vazio. O parser NUNCA
 * inventa rua: o campo "endereco" do Mercos vem "CONSEIÇÃO, 849" e o número só
 * é separado quando o último trecho é numérico.
 */
import type { EnderecoEstruturado } from "@/lib/contacts/endereco-em-linha";

export interface ContatoComEnderecoLegado extends EnderecoEstruturado {
  source_metadata?: unknown;
}

function texto(valor: unknown): string {
  return typeof valor === "string" ? valor.trim() : "";
}

/**
 * "CONSEIÇÃO, 849" → rua "CONSEIÇÃO", número "849".
 * "RUA DA IGREJA, 69" → rua "RUA DA IGREJA", número "69".
 * "RUA SETE, SN" → rua inteira, número null (SN não é numérico).
 * "RODOVIA SC 477, KM 89" → rua inteira, número null (não inventa).
 */
export function separarLogradouroENumero(endereco: string): {
  logradouro: string;
  numero_end: string | null;
} {
  const limpo = endereco.trim().replace(/\s+/g, " ");
  if (!limpo) return { logradouro: "", numero_end: null };

  const partes = limpo.split(",");
  const ultimo = partes[partes.length - 1]?.trim() ?? "";
  if (partes.length >= 2 && /^\d+[a-zA-Z]?$/.test(ultimo)) {
    return { logradouro: partes.slice(0, -1).join(",").trim(), numero_end: ultimo };
  }
  return { logradouro: limpo, numero_end: null };
}

/** O endereço estruturado que o importador do Mercos deixou no metadado. */
export function enderecoLegadoMercos(
  sourceMetadata: unknown,
): Partial<EnderecoEstruturado> | null {
  if (!sourceMetadata || typeof sourceMetadata !== "object") return null;
  const mercos = (sourceMetadata as Record<string, unknown>).mercos;
  if (!mercos || typeof mercos !== "object") return null;
  const dados = mercos as Record<string, unknown>;

  const { logradouro, numero_end } = separarLogradouroENumero(texto(dados.endereco));
  const numero = texto(dados.numero) || numero_end;
  const bairro = texto(dados.bairro);
  const cidade = texto(dados.cidade);
  const uf = texto(dados.uf).toUpperCase();
  const cep = texto(dados.cep);

  // Sem rua e sem cidade não há endereço utilizável — não devolve casca vazia.
  if (!logradouro && !cidade) return null;

  return {
    logradouro: logradouro || null,
    numero_end: numero || null,
    bairro: bairro || null,
    cidade: cidade || null,
    uf: uf || null,
    cep: cep || null,
  };
}

/**
 * Completa as colunas vazias com o legado do Mercos. Só age quando
 * `logradouro` está vazio: cadastro com rua preenchida é edição (ou import novo)
 * e não se mistura com o metadado antigo campo a campo.
 */
export function completarComEnderecoLegado<T extends ContatoComEnderecoLegado>(contato: T): T {
  if ((contato.logradouro ?? "").trim()) return contato;

  const legado = enderecoLegadoMercos(contato.source_metadata);
  if (!legado) return contato;

  const preencher = (atual: string | null | undefined, novo: string | null | undefined) =>
    (atual ?? "").trim() ? atual : (novo ?? null);

  return {
    ...contato,
    logradouro: preencher(contato.logradouro, legado.logradouro),
    numero_end: preencher(contato.numero_end, legado.numero_end),
    bairro: preencher(contato.bairro, legado.bairro),
    cidade: preencher(contato.cidade, legado.cidade),
    uf: preencher(contato.uf, legado.uf),
    cep: preencher(contato.cep, legado.cep),
  };
}
