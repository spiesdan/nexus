/**
 * O PLANO DO BACKFILL — classificação pura, compartilhada entre dry-run e
 * execução. O script só faz I/O; a régua mora aqui para o ensaio provar o que
 * a execução faria.
 */
import type { PartesEndereco } from "./geocodificacao";
import {
  camposFaltandoDoEndereco,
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
