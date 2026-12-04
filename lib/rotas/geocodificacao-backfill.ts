/**
 * O PLANO DO BACKFILL — classificação pura, compartilhada entre dry-run e
 * execução. O script só faz I/O; a régua mora aqui para o ensaio provar o que
 * a execução faria.
 */
import type { PartesEndereco } from "./geocodificacao";
import {
  camposFaltandoDoEndereco,
  enderecoGeocodificavel,
  motivoDoEnderecoIncompleto,
  partesEfetivas,
  pinoTravado,
  precisaGeocodificar,
} from "./geocodificacao-automatica";

export type TipoDoBackfill = "contato" | "destino";

export interface ItemDoBackfill {
  tipo: TipoDoBackfill;
  id: string;
  organization_id: string;
  endereco: string | null;
  partes: PartesEndereco;
  latitude: number | null;
  longitude: number | null;
  geo_status: string | null;
  geo_fonte: string | null;
  entrada_id?: string | null;
}

export interface ItemClassificado {
  item: ItemDoBackfill;
  situacao: "geocodificar" | "travado" | "incompleto" | "resolvido";
  campos_faltando: string[];
  motivo: string | null;
}

export interface ResumoDoBackfill {
  total: number;
  geocodificar: number;
  travados: number;
  incompletos: number;
  resolvidos: number;
  por_tipo: Record<TipoDoBackfill, number>;
  exemplos_incompletos: { tipo: TipoDoBackfill; id: string; motivo: string }[];
}

export function classificarItem(item: ItemDoBackfill): ItemClassificado {
  const partes = partesEfetivas(item.partes, item.endereco);
  const campos = camposFaltandoDoEndereco(partes);
  const pino = {
    latitude: item.latitude,
    longitude: item.longitude,
    geo_status: item.geo_status,
    geo_fonte: item.geo_fonte,
    entrada: item.entrada_id ? { id: item.entrada_id } : null,
  };
  if (pinoTravado(pino)) {
    return { item, situacao: "travado", campos_faltando: campos, motivo: "pino manual/entrada" };
  }
  if (!precisaGeocodificar(pino)) {
    return { item, situacao: "resolvido", campos_faltando: campos, motivo: null };
  }
  if (campos.length > 0) {
    return {
      item,
      situacao: "incompleto",
      campos_faltando: campos,
      motivo: motivoDoEnderecoIncompleto(campos),
    };
  }
  return { item, situacao: "geocodificar", campos_faltando: [], motivo: null };
}

/**
 * Contagem do UNIVERSO de destinos de cargas abertas — a régua do aceite.
 *
 * Não é o mesmo que "geocodificáveis": o aceite do dono é "endereço completo
 * nunca fica sem coordenada", então a contagem precisa mostrar quantos estão
 * sem pino, quantos têm endereço preenchido e quantos são completos pela régua.
 */
export interface ContagemDeDestinos {
  total: number;
  sem_coordenada: number;
  com_endereco: number;
  completos: number;
  incompletos: number;
  pendentes: number;
  travados: number;
  geocodificaveis: number;
  sem_coordenada_completos: number;
  sem_coordenada_incompletos: number;
  sem_coordenada_geocodificaveis: number;
  sem_coordenada_travados: number;
}

export function contarDestinos(itens: ItemDoBackfill[]): ContagemDeDestinos {
  const contagem: ContagemDeDestinos = {
    total: 0,
    sem_coordenada: 0,
    com_endereco: 0,
    completos: 0,
    incompletos: 0,
    pendentes: 0,
    travados: 0,
    geocodificaveis: 0,
    sem_coordenada_completos: 0,
    sem_coordenada_incompletos: 0,
    sem_coordenada_geocodificaveis: 0,
    sem_coordenada_travados: 0,
  };
  for (const item of itens) {
    if (item.tipo !== "destino") continue;
    contagem.total += 1;
    const semCoord = item.latitude == null || item.longitude == null;
    if (semCoord) contagem.sem_coordenada += 1;
    if ((item.endereco ?? "").trim() || (item.partes.logradouro ?? "").trim()) {
      contagem.com_endereco += 1;
    }
    const completo = enderecoGeocodificavel(partesEfetivas(item.partes, item.endereco));
    if (completo) contagem.completos += 1;
    else contagem.incompletos += 1;
    if ((item.geo_status ?? "pendente") === "pendente") contagem.pendentes += 1;
    const travado = pinoTravado({
      geo_fonte: item.geo_fonte,
      entrada: item.entrada_id ? { id: item.entrada_id } : null,
    });
    if (travado) contagem.travados += 1;
    const geocodificavel = classificarItem(item).situacao === "geocodificar";
    if (geocodificavel) contagem.geocodificaveis += 1;
    if (semCoord) {
      if (completo) contagem.sem_coordenada_completos += 1;
      else contagem.sem_coordenada_incompletos += 1;
      if (travado) contagem.sem_coordenada_travados += 1;
      if (geocodificavel) contagem.sem_coordenada_geocodificaveis += 1;
    }
  }
  return contagem;
}

export function resumoDoBackfill(itens: ItemDoBackfill[]): ResumoDoBackfill {
  const resumo: ResumoDoBackfill = {
    total: itens.length,
    geocodificar: 0,
    travados: 0,
    incompletos: 0,
    resolvidos: 0,
    por_tipo: { contato: 0, destino: 0 },
    exemplos_incompletos: [],
  };
  for (const item of itens) {
    const c = classificarItem(item);
    resumo.por_tipo[item.tipo] += 1;
    if (c.situacao === "geocodificar") resumo.geocodificar += 1;
    else if (c.situacao === "travado") resumo.travados += 1;
    else if (c.situacao === "incompleto") resumo.incompletos += 1;
    else resumo.resolvidos += 1;
    if (c.situacao === "incompleto" && resumo.exemplos_incompletos.length < 10) {
      resumo.exemplos_incompletos.push({ tipo: item.tipo, id: item.id, motivo: c.motivo ?? "" });
    }
  }
  return resumo;
}

/** Estimativa declarada: 1 endereço/s, o mesmo ritmo do geocoder público. */
export function estimativaMinutos(quantidade: number, intervaloMs: number): number {
  if (quantidade <= 0) return 0;
  return Math.ceil((quantidade * intervaloMs) / 60_000);
}
