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

/** Linha de contato lida para o backfill (cache/prefill). */
export interface LinhaContatoParaBackfill {
  id: string;
  organization_id: string;
  logradouro: string | null;
  numero_end: string | null;
  complemento: string | null;
  bairro: string | null;
  cidade: string | null;
  uf: string | null;
  cep: string | null;
  latitude: number | null;
  longitude: number | null;
  geo_status: string | null;
  geo_fonte: string | null;
}

/**
 * Contatos de uma carga excluída (`--excluir-carga`) ficam fora do alvo
 * `contatos` também: a carga intocada vale para os dois alvos, não só para
 * `shipment_destinations`. Um contato entra no conjunto quando é o cliente de
 * algum pedido embarcado em uma das cargas excluídas.
 */
export function itensDeContatosDoBackfill(
  linhas: readonly LinhaContatoParaBackfill[],
  contatosExcluidos: ReadonlySet<string>,
): { itens: ItemDoBackfill[]; ignorados: number } {
  const itens: ItemDoBackfill[] = [];
  let ignorados = 0;
  for (const l of linhas) {
    if (contatosExcluidos.has(l.id)) {
      ignorados += 1;
      continue;
    }
    itens.push({
      tipo: "contato",
      id: l.id,
      organization_id: l.organization_id,
      endereco: null,
      partes: {
        logradouro: l.logradouro,
        numero_end: l.numero_end,
        complemento: l.complemento,
        bairro: l.bairro,
        cidade: l.cidade,
        uf: l.uf,
        cep: l.cep,
      },
      latitude: l.latitude,
      longitude: l.longitude,
      geo_status: l.geo_status,
      geo_fonte: l.geo_fonte,
    });
  }
  return { itens, ignorados };
}

interface ConsultaDoBackfill extends PromiseLike<{ data: unknown; error: { message: string } | null }> {
  eq: (coluna: string, valor: unknown) => ConsultaDoBackfill;
}

interface ClienteDoBackfill {
  from: (tabela: string) => {
    select: (colunas: string) => {
      in: (coluna: string, valores: string[]) => ConsultaDoBackfill;
    };
  };
}

function grupos<T>(lista: T[], tamanho: number): T[][] {
  const saida: T[][] = [];
  for (let i = 0; i < lista.length; i += tamanho) saida.push(lista.slice(i, i + tamanho));
  return saida;
}

/**
 * Lê os `contact_id` dos pedidos das cargas em `--excluir-carga`. É a lista
 * que impede `--alvo contatos --excluir-carga <id>` de atualizar o cadastro
 * usado pela carga que o operador mandou não tocar.
 */
export async function carregarContatosDasCargasExcluidas(
  admin: unknown,
  orgId: string | null,
  excluirCargas: readonly string[],
): Promise<Set<string>> {
  const contatos = new Set<string>();
  const cargas = [...new Set(excluirCargas.filter(Boolean))];
  if (cargas.length === 0) return contatos;
  const sb = admin as ClienteDoBackfill;

  const idsPedidos: string[] = [];
  for (const grupo of grupos(cargas, 200)) {
    let q = sb.from("shipment_orders").select("order_id").in("shipment_id", grupo);
    if (orgId) q = q.eq("organization_id", orgId);
    const { data, error } = await q;
    if (error) throw new Error(`shipment_orders das cargas excluídas: ${error.message}`);
    for (const linha of (data ?? []) as unknown as { order_id: string | null }[]) {
      if (linha.order_id) idsPedidos.push(linha.order_id);
    }
  }
  const unicos = [...new Set(idsPedidos)];
  if (unicos.length === 0) return contatos;

  for (const grupo of grupos(unicos, 200)) {
    let q = sb.from("commercial_orders").select("id, contact_id").in("id", grupo);
    if (orgId) q = q.eq("organization_id", orgId);
    const { data, error } = await q;
    if (error) throw new Error(`pedidos das cargas excluídas: ${error.message}`);
    for (const linha of (data ?? []) as unknown as { contact_id: string | null }[]) {
      if (linha.contact_id) contatos.add(linha.contact_id);
    }
  }
  return contatos;
}
