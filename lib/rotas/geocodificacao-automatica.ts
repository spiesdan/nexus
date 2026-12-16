/**
 * A RÉGUA DA GEOCODIFICAÇÃO AUTOMÁTICA — quem entra na fila e por quê.
 *
 * O pino de uma entrega mora no DESTINO (`shipment_destinations`, 0308); o
 * cadastro do contato é cache/prefill. Esta régua é a única dona de três
 * decisões, para a rota síncrona, a fila assíncrona e o backfill não divergirem:
 *
 *   1. o endereço está completo para o geocodificador?
 *   2. o pino atual pode ser refeito (não é decisão humana)?
 *   3. qual motivo a tela mostra quando não há coordenada?
 *
 * Endereço "completo" aqui é o mínimo que vira consulta: logradouro + cidade
 * (a medição de produção é exatamente "3.938 contatos com logradouro+cidade").
 * CEP sozinho também localiza o município — é o último recurso de
 * `consultasDeEmergencia`. Número, bairro e UF NÃO entram nessa conta: são
 * precisão, não validade. Sem eles o pino pode ser aproximado, mas existe.
 *
 * O que NUNCA entra na fila: pino marcado à mão (`manual`), confirmado por
 * entrada (`entrada`) ou ponto confirmado de mapa/POI (`google:poi`).
 * Trabalho de campo não é desfeito por um cron.
 */
import {
  limparComplemento,
  formatarCep,
  parseLinhaEndereco,
  type PartesEndereco,
} from "./geocodificacao";
import { FONTE_ENTRADA, FONTE_MANUAL, FONTE_POI_GOOGLE } from "./entradas";

export type GeoStatusDoPino = "pendente" | "ok" | "nao_encontrado" | "ambiguo" | "erro";

/** O mínimo que uma parada/destino precisa expor para a régua decidir. */
export interface PinoParaGeocodificar {
  latitude?: number | null;
  longitude?: number | null;
  geo_status?: string | null;
  geo_fonte?: string | null;
  /** Presente = o pino veio de uma entrada marcada (0311). */
  entrada?: unknown | null;
}

const ROTULO_DO_CAMPO: Record<string, string> = {
  logradouro: "logradouro (rua)",
  cidade: "cidade (ou CEP)",
};

export function rotuloDoCampo(campo: string): string {
  return ROTULO_DO_CAMPO[campo] ?? campo;
}

/**
 * Completa as partes soltas com o que a linha do endereço souber.
 *
 * O pedido avulso (sem contato) só tem a linha ("RUA X, 65 — BAIRRO,
 * CIDADE/UF, CEP"); o cadastro pode ter a linha e as partes. As partes
 * preenchidas vencem, e a linha preenche o que faltar. Sem isso, um destino
 * avulso com endereço perfeitamente localizável era classificado "incompleto".
 */
export function partesEfetivas(
  partes: PartesEndereco,
  linhaDoEndereco?: string | null,
): PartesEndereco {
  const daLinha = linhaDoEndereco?.trim() ? parseLinhaEndereco(linhaDoEndereco) : {};
  return {
    logradouro: partes.logradouro ?? daLinha.logradouro ?? null,
    numero_end: partes.numero_end ?? daLinha.numero_end ?? null,
    bairro: partes.bairro ?? daLinha.bairro ?? null,
    cidade: partes.cidade ?? daLinha.cidade ?? null,
    uf: partes.uf ?? daLinha.uf ?? null,
    cep: partes.cep ?? daLinha.cep ?? null,
  };
}

/**
 * Os campos que faltam para o endereço virar consulta. Lista vazia = completo.
 *
 * A ordem é a da leitura humana: primeiro a rua, depois o município. A UF e o
 * CEP não aparecem aqui de propósito (ver cabeçalho): ausência deles é pino
 * aproximado, não endereço inválido.
 */
export function camposFaltandoDoEndereco(partes: PartesEndereco): string[] {
  const faltando: string[] = [];
  if (!limparComplemento(partes.logradouro ?? "").trim()) faltando.push("logradouro");
  const cidade = (partes.cidade ?? "").trim();
  const cep = formatarCep(partes.cep);
  if (!cidade && !cep) faltando.push("cidade");
  return faltando;
}

export function enderecoGeocodificavel(partes: PartesEndereco): boolean {
  return camposFaltandoDoEndereco(partes).length === 0;
}

/** "Endereço incompleto: falta logradouro (rua) e cidade (ou CEP)." */
export function motivoDoEnderecoIncompleto(campos: string[]): string | null {
  if (campos.length === 0) return null;
  const rotulos = campos.map(rotuloDoCampo);
  const lista =
    rotulos.length === 1
      ? rotulos[0]
      : `${rotulos.slice(0, -1).join(", ")} e ${rotulos[rotulos.length - 1]}`;
  return `Endereço incompleto: falta ${lista}.`;
}

/** O pino é decisão humana e o geocodificador não pode desfazê-la. */
export function pinoTravado(pino: Pick<PinoParaGeocodificar, "geo_fonte" | "entrada">): boolean {
  return (
    pino.geo_fonte === FONTE_MANUAL ||
    pino.geo_fonte === FONTE_ENTRADA ||
    pino.geo_fonte === FONTE_POI_GOOGLE ||
    Boolean(pino.entrada)
  );
}

/**
 * Precisa (e pode) geocodificar de novo?
 *
 * `ok` com coordenada está resolvido — mesmo aproximado, porque reconsultar o
 * mesmo endereço devolve o mesmo ponto e a tela já diz "aproximado". O que
 * entra é estado diferente de `ok` OU coordenada ausente (linha inconsistente:
 * status `ok` sem pino).
 */
export function precisaGeocodificar(pino: PinoParaGeocodificar): boolean {
  if (pinoTravado(pino)) return false;
  const status = (pino.geo_status ?? "pendente") as string;
  const semCoordenada = pino.latitude == null || pino.longitude == null;
  // `aproximado` tem pino utilizável (é a regra explícita para centroide/CEP/
  // rua/bairro/cidade): fica resolvido e não entra em loop de reconsulta.
  const resolvido = status === "ok" || status === "aproximado";
  return !resolvido || semCoordenada;
}

/**
 * O motivo que a tela mostra. Derivado do estado + endereço, sem coluna nova:
 * `geo_status` já é o fato, e os campos que faltam estão gravados na própria
 * linha do endereço.
 */
export function motivoDaGeocodificacao(
  pino: Pick<PinoParaGeocodificar, "geo_status">,
  camposFaltando: string[] = [],
): string | null {
  const incompleto = motivoDoEnderecoIncompleto(camposFaltando);
  if (incompleto) return incompleto;
  switch (pino.geo_status ?? "pendente") {
    case "ok":
    case "aproximado":
      return null;
    case "pendente":
      return "Aguardando geocodificação no servidor.";
    case "nao_encontrado":
      return "Não localizado no OpenStreetMap — rua/cidade não encontrada.";
    case "ambiguo":
      return "Mais de um resultado possível; confirme o pino no mapa.";
    case "erro":
      return "Falha do provedor de geocodificação; nova tentativa automática.";
    default:
      return "Estado de geocodificação desconhecido.";
  }
}
