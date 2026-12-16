/**
 * PROPAGAÇÃO DO PINO DO DESTINO PARA O CONTATO (cache).
 *
 * O pino da entrega mora no DESTINO; o contato é cache/prefill. Quando o
 * destino foi geocodificado, o contato do mesmo endereço precisa receber o
 * mesmo pino — mas só se o endereço for realmente o do cadastro. Se o pedido
 * tem outro endereço de entrega (o destino prevalece), o pino NÃO é copiado
 * para o contato: isso moveria o cadastro do cliente para a obra errada.
 *
 * Também nunca desfaz pino manual/entrada nem rebaixa um pino de porta por um
 * aproximado. Toda escrita usa CAS no estado lido (`geo_status`/`geo_fonte`/
 * `geo_em`) para não sobrescrever uma edição concorrente.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { limparTextoDoEndereco, partesDoEnderecoEmLinha } from "@/lib/contacts/endereco-em-linha";

import { normalizarNumero, ruaSemNumeroColado } from "./geocodificacao";
import { pinoTravado } from "./geocodificacao-automatica";

export interface DestinoParaPropagar {
  id: string;
  organization_id: string;
  contact_id?: string | null;
  endereco?: string | null;
  numero?: string | null;
  cidade?: string | null;
  uf?: string | null;
  cep?: string | null;
}

export interface ContatoParaPropagar {
  id: string;
  organization_id: string;
  logradouro: string | null;
  numero_end: string | null;
  cidade: string | null;
  uf: string | null;
  cep: string | null;
  latitude: number | null;
  longitude: number | null;
  geo_status: string | null;
  geo_fonte: string | null;
  geo_em: string | null;
}

export interface PatchDePino {
  latitude: number | null;
  longitude: number | null;
  geo_status: string;
  geo_fonte: string | null;
  geo_em: string;
}

function chave(valor: string | null | undefined): string {
  return (valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function chaveNumero(valor: string | null | undefined): string {
  const bruto = (valor ?? "").trim().toUpperCase();
  if (!bruto) return "";
  if (/^S\/?N$/.test(bruto)) return "SN";
  const digitos = normalizarNumero(bruto);
  return digitos ?? chave(bruto);
}

/** Endereço do destino é o MESMO declarado no cadastro do contato? */
export function mesmoEnderecoDoCadastro(
  destino: Pick<DestinoParaPropagar, "endereco" | "numero" | "cidade" | "uf">,
  contato: Pick<ContatoParaPropagar, "logradouro" | "numero_end" | "cidade" | "uf">,
): boolean {
  const partes = partesDoEnderecoEmLinha(destino.endereco);
  if (!partes.logradouro) return false;
  const ruaDestino = chave(partes.logradouro);
  const numeroDestino = chaveNumero(partes.numero_end ?? destino.numero);
  const cidadeDestino = chave(partes.cidade ?? destino.cidade);
  const ufDestino = (partes.uf ?? destino.uf ?? "").trim().toUpperCase();

  const numeroContato = contato.numero_end ?? null;
  const ruaContato = chave(
    ruaSemNumeroColado(limparTextoDoEndereco(contato.logradouro), normalizarNumero(numeroContato)),
  );
  const cidadeContato = chave(contato.cidade);
  const ufContato = (contato.uf ?? "").trim().toUpperCase();
  if (!ruaDestino || !ruaContato || !cidadeDestino || !cidadeContato || !ufDestino || !ufContato) {
    return false;
  }
  return (
    ruaDestino === ruaContato &&
    numeroDestino === chaveNumero(numeroContato) &&
    cidadeDestino === cidadeContato &&
    ufDestino === ufContato
  );
}

const RANK_FONTE: Record<string, number> = {
  cnefe: 4,
  "nominatim:numero": 4,
  entrada: 4,
  manual: 4,
  "nominatim:rua": 3,
  "nominatim:bairro": 2,
  "nominatim:cidade": 1,
  "aproximado:ibge-municipio": 1,
  "aproximado:cep": 1,
};

function rank(fonte: string | null | undefined, geoStatus: string | null | undefined): number {
  if (!fonte) return 0;
  const base = RANK_FONTE[fonte] ?? 1;
  // Aproximado nunca empata com porta, mesmo que a fonte antiga seja legada.
  return geoStatus === "ok" ? base : Math.min(base, 3);
}

export interface ResultadoDaPropagacao {
  atualizado: boolean;
  contato_id: string | null;
  motivo:
    | "ok"
    | "sem_contato"
    | "contato_ausente"
    | "endereco_diferente"
    | "pino_travado"
    | "pino_melhor_no_contato"
    | "sem_pino"
    | "cas_conflito"
    | "erro";
  antes?: {
    latitude: number | null;
    longitude: number | null;
    geo_status: string | null;
    geo_fonte: string | null;
    geo_em: string | null;
  };
  erro?: string;
}

/**
 * Copia o pino do destino para o contato quando o endereço é o mesmo e o
 * contato não tem decisão humana/pino melhor. Retorna o que aconteceu para a
 * auditoria de quem chamou.
 */
export async function propagarPinDoDestinoParaContato(
  admin: SupabaseClient,
  destino: DestinoParaPropagar,
  patch: PatchDePino,
): Promise<ResultadoDaPropagacao> {
  const contactId = destino.contact_id ?? null;
  if (!contactId) return { atualizado: false, contato_id: null, motivo: "sem_contato" };
  if (patch.latitude == null || patch.longitude == null) {
    return { atualizado: false, contato_id: contactId, motivo: "sem_pino" };
  }

  const { data: bruto, error: erroLeitura } = await admin
    .from("contacts")
    .select(
      "id, organization_id, logradouro, numero_end, cidade, uf, cep, latitude, longitude, geo_status, geo_fonte, geo_em",
    )
    .eq("id", contactId)
    .eq("organization_id", destino.organization_id)
    .maybeSingle();
  if (erroLeitura) {
    return { atualizado: false, contato_id: contactId, motivo: "erro", erro: erroLeitura.message };
  }
  const contato = bruto as unknown as ContatoParaPropagar | null;
  if (!contato) return { atualizado: false, contato_id: contactId, motivo: "contato_ausente" };
  if (!mesmoEnderecoDoCadastro(destino, contato)) {
    return { atualizado: false, contato_id: contactId, motivo: "endereco_diferente" };
  }
  if (pinoTravado({ geo_fonte: contato.geo_fonte })) {
    return { atualizado: false, contato_id: contactId, motivo: "pino_travado" };
  }
  const rankNovo = rank(patch.geo_fonte, patch.geo_status);
  const rankAtual = rank(contato.geo_fonte, contato.geo_status);
  // Um pino de porta já existente no contato não é rebaixado por aproximado.
  if (rankAtual === 4 && rankNovo < 4) {
    return { atualizado: false, contato_id: contactId, motivo: "pino_melhor_no_contato" };
  }
  if (
    rankAtual >= rankNovo &&
    contato.latitude === patch.latitude &&
    contato.longitude === patch.longitude &&
    contato.geo_status === patch.geo_status &&
    contato.geo_fonte === patch.geo_fonte
  ) {
    return { atualizado: false, contato_id: contactId, motivo: "pino_melhor_no_contato" };
  }

  const antes = {
    latitude: contato.latitude,
    longitude: contato.longitude,
    geo_status: contato.geo_status,
    geo_fonte: contato.geo_fonte,
    geo_em: contato.geo_em,
  };
  const novo = {
    latitude: patch.latitude,
    longitude: patch.longitude,
    geo_status: patch.geo_status,
    geo_fonte: patch.geo_fonte,
    geo_em: patch.geo_em,
  };

  let q = admin
    .from("contacts")
    .update(novo)
    .eq("id", contato.id)
    .eq("organization_id", destino.organization_id)
    .eq("geo_status", contato.geo_status ?? "pendente");
  q = contato.geo_fonte == null ? q.is("geo_fonte", null) : q.eq("geo_fonte", contato.geo_fonte);
  q = contato.geo_em == null ? q.is("geo_em", null) : q.eq("geo_em", contato.geo_em);
  const { data: gravado, error: erroUpdate } = await q.select("id");
  if (erroUpdate) {
    return { atualizado: false, contato_id: contactId, motivo: "erro", erro: erroUpdate.message, antes };
  }
  if (!Array.isArray(gravado) || gravado.length === 0) {
    return { atualizado: false, contato_id: contactId, motivo: "cas_conflito", antes };
  }
  return { atualizado: true, contato_id: contactId, motivo: "ok", antes };
}
