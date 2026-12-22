/**
 * O CÓDIGO IBGE DO MUNICÍPIO — a peça que faltava para o cadastro preencher a
 * NF-e sozinho.
 *
 * O `enderDest` da NF-e é um TLocal e exige `cMun` (7 dígitos). O cadastro de
 * contatos guarda cidade e UF, mas não o código — e era por isso que o
 * formulário de emissão pedia o endereço inteiro na mão, mesmo com o cliente
 * cadastrado. O comentário do sidecar dizia exatamente isso: "o cMun (IBGE) que
 * o cadastro de contatos não guarda".
 *
 * A tabela vem do serviço de localidades do IBGE
 * (`https://servicodados.ibge.gov.br/api/v1/localidades/municipios`), baixada
 * em 2026-11-03: 5.571 municípios. É dado oficial, versionado no repositório —
 * e não consulta em tempo de execução, porque instalação self-host pode estar
 * sem saída para a internet.
 *
 * Regenerar:
 *
 *     curl -s https://servicodados.ibge.gov.br/api/v1/localidades/municipios \
 *       | jq -c '[.[] | {nome, id, uf: (.microrregiao.mesorregiao.UF.sigla // .["regiao-imediata"]["regiao-intermediaria"].UF.sigla)}]'
 *
 * e regravar `municipios-ibge.json` no formato `"NOME SEM ACENTO/UF": "codigo|Nome Oficial"`.
 */
import tabela from "./municipios-ibge.json";

export interface MunicipioIbge {
  /** cMun — 7 dígitos, como o TLocal da NF-e exige. */
  codigo: string;
  /** xMun — o nome oficial do IBGE, sem o "cidade, estado" que o cadastro às vezes tem. */
  nome: string;
  uf: string;
}

const MAPA = tabela as Record<string, string>;

/**
 * O estado escrito por extenso, que o cadastro também traz.
 *
 * Medido nesta instalação: "Canoinhas, Santa Catarina" (UF vazia), "Irati,
 * Paraná" (UF vazia), "Três Barras, Santa Catarina". Sem esta tabela o nome do
 * estado depois da vírgula era jogado fora e a cidade com homônimo (Irati
 * existe em PR e SC) ficava sem código — pedindo UF a quem já tinha escrito o
 * estado, só que por extenso.
 */
const UF_POR_NOME: Record<string, string> = {
  ACRE: "AC",
  ALAGOAS: "AL",
  AMAPA: "AP",
  AMAZONAS: "AM",
  BAHIA: "BA",
  CEARA: "CE",
  "DISTRITO FEDERAL": "DF",
  "ESPIRITO SANTO": "ES",
  GOIAS: "GO",
  MARANHAO: "MA",
  "MATO GROSSO": "MT",
  "MATO GROSSO DO SUL": "MS",
  "MINAS GERAIS": "MG",
  PARA: "PA",
  PARAIBA: "PB",
  PARANA: "PR",
  PERNAMBUCO: "PE",
  PIAUI: "PI",
  "RIO DE JANEIRO": "RJ",
  "RIO GRANDE DO NORTE": "RN",
  "RIO GRANDE DO SUL": "RS",
  RONDONIA: "RO",
  RORAIMA: "RR",
  "SANTA CATARINA": "SC",
  "SAO PAULO": "SP",
  SERGIPE: "SE",
  TOCANTINS: "TO",
};

/** "São Bento do Sul" → "SAO BENTO DO SUL". */
export function normalizarMunicipio(valor: string): string {
  return valor
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

/**
 * Índice `NOME → [UFs]` construído uma vez.
 *
 * Sem isto, resolver nome sem UF varria as 5.571 chaves a cada pedido — e o
 * resumo por cidade de um mês inteiro faz isso por pedido. Medido no teste de
 * 20.001 linhas: sem índice, o resumo passava de 30 s.
 */
let INDICE_POR_NOME: Map<string, string[]> | null = null;

function ufsDoNome(nome: string): string[] {
  if (!INDICE_POR_NOME) {
    const indice = new Map<string, string[]>();
    for (const chave of Object.keys(MAPA)) {
      const [n, uf] = chave.split("/");
      if (!n || !uf) continue;
      const lista = indice.get(n);
      if (lista) lista.push(uf);
      else indice.set(n, [uf]);
    }
    for (const lista of indice.values()) lista.sort();
    INDICE_POR_NOME = indice;
  }
  return INDICE_POR_NOME.get(nome) ?? [];
}

/**
 * Índice `UF|NOME SEM ESPAÇO → [chaves]` para o fallback de grafia colada.
 *
 * O cadastro às vezes perde o espaço do nome ("majorvieira" em SC, quando o
 * IBGE tem "MAJOR VIEIRA/SC"). O fallback só vale na MESMA UF e só quando há
 * UMA chave candidata: se dois municípios distintos da mesma UF colidissem ao
 * tirar o espaço, devolve `null` em vez de escolher. A tabela atual tem 0
 * colisões assim (teste global em `municipio-ibge.test.ts`), mas a guarda mora
 * no código, não só no teste.
 */
let INDICE_SEM_ESPACO: Map<string, string[]> | null = null;

function chavesSemEspaco(nome: string, uf: string): string[] {
  if (!INDICE_SEM_ESPACO) {
    const indice = new Map<string, string[]>();
    for (const chave of Object.keys(MAPA)) {
      const [n, u] = chave.split("/");
      if (!n || !u) continue;
      const k = `${u}|${n.replace(/ /g, "")}`;
      const lista = indice.get(k);
      if (lista) lista.push(chave);
      else indice.set(k, [chave]);
    }
    INDICE_SEM_ESPACO = indice;
  }
  return INDICE_SEM_ESPACO.get(`${uf}|${nome.replace(/ /g, "")}`) ?? [];
}

/**
 * Resolve o município do cadastro no código do IBGE.
 *
 * O cadastro tem cidade escrita de três jeitos — "Mafra", "MAFRA" e
 * "Mafra, Santa Catarina" — e o `uf` às vezes vem vazio. A cidade é lida até a
 * vírgula; sem UF, só resolve quando o nome existe em um único estado (é o caso
 * de Mafra) — se houver homônimo, devolve `null` em vez de escolher no chute,
 * porque município errado na NF-e é rejeição na SEFAZ.
 *
 * Com UF, um nome colado que não existe exatamente naquela UF ainda tenta o
 * fallback de espaço NA MESMA UF ("majorvieira"/SC → "MAJOR VIEIRA"/SC), só
 * com casamento único. Nunca troca de UF: "rio negro"/SC continua `null`
 * (RIO NEGRO existe em PR e MS, não em SC).
 */
export function municipioIbge(
  cidade: string | null | undefined,
  uf: string | null | undefined,
): MunicipioIbge | null {
  const [cidadeBruta = "", estadoBruto = ""] = (cidade ?? "").split(",");
  const nome = normalizarMunicipio(cidadeBruta);
  if (!nome) return null;
  // UF de 2 letras manda; na falta dela, o estado escrito por extenso no mesmo
  // campo ("Mafra, Santa Catarina") é a informação que o cadastro deu.
  let sigla = normalizarMunicipio(uf ?? "");
  if (sigla.length !== 2) sigla = UF_POR_NOME[normalizarMunicipio(estadoBruto)] ?? "";

  if (sigla.length === 2) {
    let achado = MAPA[`${nome}/${sigla}`];
    if (!achado) {
      const candidatas = chavesSemEspaco(nome, sigla);
      if (candidatas.length === 1) achado = MAPA[candidatas[0] as string];
    }
    if (!achado) return null;
    const [codigo, oficial] = achado.split("|");
    return codigo && oficial ? { codigo, nome: oficial, uf: sigla } : null;
  }

  const candidatos = ufsDoNome(nome);
  if (candidatos.length !== 1) return null;
  const ufDoAchado = candidatos[0] as string;
  const valor = MAPA[`${nome}/${ufDoAchado}`];
  if (!valor) return null;
  const [codigo, oficial] = valor.split("|");
  return codigo && oficial ? { codigo, nome: oficial, uf: ufDoAchado } : null;
}

/** UFs em que o nome do município existe — base para decidir ambiguidade. */
export function ufsPossiveisDoMunicipio(cidade: string | null | undefined): string[] {
  const nome = normalizarMunicipio((cidade ?? "").split(",")[0] ?? "");
  if (!nome) return [];
  return [...ufsDoNome(nome)];
}
