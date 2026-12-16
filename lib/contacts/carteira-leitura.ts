/**
 * CARTEIRA DE CLIENTES — leitura (F1b): filtros compartilhados entre a lista de
 * contatos e o resumo por cidade/UF, mais o agrupamento canônico do IBGE.
 *
 * A lista (`GET /api/v1/contacts`) e o resumo (`GET /api/v1/contacts/carteira/resumo`)
 * precisam recortar EXATAMENTE o mesmo conjunto: se um filtro existir só de um
 * lado, o total do grupo não bate com os itens que a tela carrega. Por isso as
 * condições moram aqui e os dois caminhos chamam estas funções.
 */
import { hashCpf } from "@/lib/contacts/cpf";
import { phoneLookupVariants } from "@/lib/channels/phone-variants";
import { FUSO_PADRAO, janelaDoDia } from "@/lib/comercial/janela-do-dia";
import { municipioIbge } from "@/lib/fiscal/municipio-ibge";
import { contactListQuerySchema, type ContactListQuery } from "@/lib/schemas";

/** O mínimo de um query builder do Supabase que os filtros usam. */
interface ConsultaFiltravel {
  eq(column: string, value: unknown): ConsultaFiltravel;
  is(column: string, value: unknown): ConsultaFiltravel;
  in(column: string, values: readonly string[]): ConsultaFiltravel;
  or(filters: string): ConsultaFiltravel;
  lt(column: string, value: unknown): ConsultaFiltravel;
  gte(column: string, value: unknown): ConsultaFiltravel;
  contains(column: string, value: unknown): ConsultaFiltravel;
}

export type FiltrosDaCarteira = Pick<
  ContactListQuery,
  | "search"
  | "tag"
  | "source"
  | "cidade"
  | "uf"
  | "uf_divergente_de"
  | "sem_cidade"
  | "carteira_status"
  | "proxima_acao"
>;

/**
 * Lê a query string da lista/resumo com o MESMO parser Zod. A rota de contatos
 * e a de resumo chamam isto para não divergirem na leitura de `cidade`
 * repetida (variantes IBGE) nem nos filtros novos da Carteira.
 */
export function lerQueryDeContatos(url: URL) {
  return contactListQuerySchema.safeParse({
    search: url.searchParams.get("search") ?? undefined,
    tag: url.searchParams.get("tag") ?? undefined,
    source: url.searchParams.get("source") ?? undefined,
    // Repetido (`?cidade=CANOINHAS&cidade=Canoinhas`): o seletor manda as
    // variantes da cidade canônica para o `IN` do handler.
    cidade: url.searchParams.getAll("cidade").length
      ? url.searchParams.getAll("cidade")
      : undefined,
    uf: url.searchParams.get("uf") ?? undefined,
    // Link da linha divergente do widget: contatos da cidade com UF diferente
    // da resolvida (inclui os sem UF), nunca o `?uf=` genérico.
    uf_divergente_de: url.searchParams.get("uf_divergente_de") ?? undefined,
    sem_cidade: url.searchParams.get("sem_cidade") ?? undefined,
    carteira_status: url.searchParams.get("carteira_status") ?? undefined,
    proxima_acao: url.searchParams.get("proxima_acao") ?? undefined,
    cursor: url.searchParams.get("cursor") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
    order_by: url.searchParams.get("order_by") ?? undefined,
    order_dir: url.searchParams.get("order_dir") ?? undefined,
  });
}

/** O dia de HOJE no fuso padrão (Brasil), como `YYYY-MM-DD`. */
export function diaDeHojeNoFuso(agora: Date = new Date(), timeZone: string = FUSO_PADRAO): string {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(agora);
  const valor = (tipo: Intl.DateTimeFormatPartTypes) =>
    partes.find((p) => p.type === tipo)?.value ?? "";
  return `${valor("year")}-${valor("month")}-${valor("day")}`;
}

/** A janela UTC do dia de hoje no fuso padrão: `de` inclusivo, `ate` exclusivo. */
export function janelaDeHojeNoFuso(
  agora: Date = new Date(),
  timeZone: string = FUSO_PADRAO,
): { de: string; ate: string } {
  const janela = janelaDoDia(diaDeHojeNoFuso(agora, timeZone), timeZone);
  // `janelaDoDia` só devolve null para dia malformado; o dia vem do Intl.
  if (!janela) throw new Error("dia de hoje inválido para janelaDoDia");
  return janela;
}

/**
 * Escopo obrigatório da leitura de contatos: organização explícita (vale até
 * para service role, que bypassa RLS) e o recorte LGPD/dup: anonimizado e
 * mesclado nunca entram na lista nem no resumo.
 */
export function aplicarEscopoDeContatos<T>(query: T, organizationId: string): T {
  const atual = query as unknown as ConsultaFiltravel;
  return atual
    .eq("organization_id", organizationId)
    .is("is_merged_into", null)
    .eq("is_anonymized", false) as unknown as T;
}

/**
 * Aplica os filtros da carteira (busca, tag, origem, cidade/UF por variantes,
 * status, próxima ação e "sem cidade/UF") sobre uma consulta já escopada.
 */
export function aplicarFiltrosDaCarteira<T>(
  query: T,
  q: FiltrosDaCarteira,
  agora: Date = new Date(),
): T {
  let atual = query as unknown as ConsultaFiltravel;

  if (q.search) {
    // ⚠️ `%` e `_` são curingas do LIKE, e `,`/`(`/`)` são delimitadores do DSL
    // do `.or()` — um nome com vírgula ("Silva, Maria") injetaria uma condição
    // extra na string do filtro. Mesmo escape de conversations/_handler.ts.
    const s = q.search
      .trim()
      .replace(/[%_]/g, (m) => `\\${m}`)
      .replace(/[,()]/g, " ");
    const digits = q.search.replace(/\D/g, "");
    const orParts = [
      `name.ilike.%${s}%`,
      `display_name.ilike.%${s}%`,
      `fantasia.ilike.%${s}%`,
      `email.ilike.%${s}%`,
      `phone_number.ilike.%${s}%`,
    ];
    if (digits.length >= 8) {
      // 10/11 dígitos sem DDI: no Brasil é DDD+local. Sem o 55, `3284793302`
      // não gera a variante com o 9 e o cadastro `+5532984793302` some da busca.
      const base =
        !digits.startsWith("55") && (digits.length === 10 || digits.length === 11)
          ? `55${digits}`
          : digits;
      for (const v of phoneLookupVariants(base)) {
        const d = v.replace(/\D/g, "");
        if (d && d !== digits) orParts.push(`phone_number.ilike.%${d}%`);
      }
    }
    if (digits.length >= 8 && digits.length <= 14 && digits.length !== 11) {
      // CNPJ: a coluna guarda 14 dígitos puros (medido em produção: 3.244
      // contatos, 0 com máscara). 11 dígitos puros ficam só com CPF/telefone.
      orParts.push(`cnpj.ilike.%${digits}%`);
      if (digits.length === 14) {
        // Importados do Mercos guardam o CNPJ só em source_metadata.mercos.
        orParts.push(`source_metadata->mercos->>documento.ilike.%${digits}%`);
      }
    }
    if (digits.length === 11) {
      orParts.push(`cpf_hash.eq.${hashCpf(digits)}`);
    }
    atual = atual.or(orParts.join(","));
  }

  if (q.tag) atual = atual.contains("tags", [q.tag]);
  if (q.source) atual = atual.eq("source", q.source);

  if (q.cidade !== undefined) {
    // As variantes vêm do seletor canônico (município do IBGE): todas as
    // grafias cruas daquela cidade, já lidas do banco pela rota de cidades.
    // `IN` exato é o que casa `UNIAO DA VITORIA` com `União da Vitória` sem
    // `unaccent` e sem migration. String única = lista de um (contrato antigo).
    const variantes = (Array.isArray(q.cidade) ? q.cidade : [q.cidade])
      .map((valor) => valor.trim())
      .filter((valor) => valor.length > 0);
    if (variantes.length > 0) atual = atual.in("cidade", variantes);
  }
  if (q.uf) atual = atual.eq("uf", q.uf);
  if (q.uf_divergente_de) {
    // Revisão de UF: tudo que NÃO é a UF resolvida, incluindo os sem UF. É o
    // link "corrigir clientes" da linha divergente do widget por cidade.
    atual = atual.or(`uf.is.null,uf.neq.${q.uf_divergente_de}`);
  }
  if (q.sem_cidade) {
    // O grupo "Sem cidade/UF": sem município preenchido OU sem UF. Inclui os
    // 11.382 contatos sem UF da Bill e os 159 só com cidade sem UF; nunca
    // chuta UF de homônimo.
    atual = atual.or("cidade.is.null,cidade.eq.,uf.is.null,uf.eq.");
  }
  if (q.carteira_status) {
    atual = atual.eq("carteira_status", q.carteira_status);
  }
  if (q.proxima_acao) {
    const janela = janelaDeHojeNoFuso(agora);
    if (q.proxima_acao === "sem") {
      atual = atual.is("proxima_acao_em", null);
    } else if (q.proxima_acao === "hoje") {
      atual = atual
        .gte("proxima_acao_em", janela.de)
        .lt("proxima_acao_em", janela.ate);
    } else {
      // Vencida: antes do início de hoje. Comparação com NULL é falsa no
      // Postgres, então agendamento vazio não entra aqui.
      atual = atual.lt("proxima_acao_em", janela.de);
    }
  }

  return atual as unknown as T;
}

// ---------------------------------------------------------------------------
// Resumo por cidade/UF
// ---------------------------------------------------------------------------

export const SEM_CIDADE_UF = "Sem cidade/UF";

export interface LinhaDoResumo {
  cidade?: string | null;
  uf?: string | null;
  carteira_status?: string | null;
}

export interface GrupoDoResumo {
  cidade: string;
  uf: string;
  rotulo: string;
  total: number;
  por_status: {
    nao_contatado: number;
    contatado: number;
    pedir_retorno: number;
  };
}

type StatusCarteira = keyof GrupoDoResumo["por_status"];

function statusValido(bruto: string | null | undefined): StatusCarteira {
  return bruto === "contatado" || bruto === "pedir_retorno" ? bruto : "nao_contatado";
}

function grupoVazio(cidade: string, uf: string, rotulo: string): GrupoDoResumo {
  return {
    cidade,
    uf,
    rotulo,
    total: 0,
    por_status: { nao_contatado: 0, contatado: 0, pedir_retorno: 0 },
  };
}

/**
 * Agrupa contatos por município canônico do IBGE + UF — a mesma régua de
 * `cidadeDoContato` no frontend: exige cidade E UF explícita (duas letras) e
 * município reconhecido. Sem isso, vai para "Sem cidade/UF", que nunca some
 * quando tem contatos. Irati/PR e Irati/SC são chaves distintas porque o nome
 * oficial é resolvido contra a UF; homônimo nunca se mistura.
 */
export function agruparCarteiraPorCidadeUf(linhas: LinhaDoResumo[]): GrupoDoResumo[] {
  const porChave = new Map<string, GrupoDoResumo>();
  const grupoSem = grupoVazio("", "", SEM_CIDADE_UF);

  for (const linha of linhas) {
    const status = statusValido(linha.carteira_status);
    const uf = (linha.uf ?? "").trim().toUpperCase();
    const cidade = (linha.cidade ?? "").trim().replace(/\s+/g, " ");
    const municipio = cidade && uf.length === 2 ? municipioIbge(cidade, uf) : null;

    if (!municipio) {
      grupoSem.total += 1;
      grupoSem.por_status[status] += 1;
      continue;
    }

    const rotulo = `${municipio.nome}/${municipio.uf}`;
    const grupo = porChave.get(rotulo) ?? grupoVazio(municipio.nome, municipio.uf, rotulo);
    grupo.total += 1;
    grupo.por_status[status] += 1;
    porChave.set(rotulo, grupo);
  }

  const collator = new Intl.Collator("pt-BR", { sensitivity: "base" });
  const grupos = [...porChave.values()].sort(
    (a, b) => collator.compare(a.rotulo, b.rotulo) || a.rotulo.localeCompare(b.rotulo),
  );
  // "Sem cidade/UF" sempre por último (o frontend usa a mesma ordem) e só
  // aparece quando existe contato no grupo — grupo vazio não vira zero falso.
  if (grupoSem.total > 0) grupos.push(grupoSem);
  return grupos;
}
