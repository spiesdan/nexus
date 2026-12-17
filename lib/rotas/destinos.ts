/**
 * O DESTINO DA ENTREGA — identidade estável do endereço, com snapshot.
 *
 * O problema que isto resolve (prompt §2): até aqui, coordenada e geocodificação
 * moravam em `contacts`. Dois pedidos do MESMO cliente para endereços
 * diferentes já viravam duas paradas na lista (`agruparParadas`), mas caíam no
 * mesmo pino do mapa — porque o pino era do contato, não do endereço. Corrigir
 * um pino movia o outro, e mudar o cadastro do cliente movia silenciosamente o
 * destino de uma entrega já planejada.
 *
 * A regra: o destino é o ENDEREÇO EFETIVO do pedido no momento em que ele
 * entra na carga. Desse momento em diante ele é imutável — o cadastro do
 * cliente pode mudar à vontade que a entrega histórica não se mexe. Mudou o
 * endereço? Muda a chave, nasce outro destino, e a parada antiga fica onde
 * estava.
 *
 * Quem NÃO mora aqui: nome do cliente, telefone, itens (são do contato/pedido),
 * e a atribuição de veículo (é da parada, migration 0307).
 */
import {
  enderecoEmLinha,
  limparTextoDoEndereco,
  partesDoEnderecoEmLinha,
} from "@/lib/contacts/endereco-em-linha";
import { linhaComRua } from "@/lib/expedicao/endereco-da-entrega";

export interface ContatoParaDestino {
  id: string;
  /** Endereço legado do Mercos, quando as colunas estão vazias. */
  source_metadata?: unknown;
  logradouro: string | null;
  numero_end: string | null;
  complemento: string | null;
  bairro: string | null;
  cidade: string | null;
  uf: string | null;
  cep: string | null;
  latitude?: number | null;
  longitude?: number | null;
  geo_fonte?: string | null;
}

export interface SnapshotDoDestino {
  contact_id: string | null;
  /** Chave de agrupamento — a MESMA que `agruparParadas` usa para a parada. */
  chave: string;
  endereco: string | null;
  numero: string | null;
  complemento: string | null;
  bairro: string | null;
  cidade: string | null;
  uf: string | null;
  cep: string | null;
  latitude: number | null;
  longitude: number | null;
  geo_status: string;
  geo_fonte: string | null;
}

/**
 * Normaliza o nome do cliente avulso exatamente como `agruparParadas` faz.
 * Duas normalizações diferentes criariam duas paradas para a mesma porta.
 */
export function nomeAvulsoNormalizado(nome: string): string {
  return nome
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * A chave do destino. `contact_id` identifica o CLIENTE; o endereço identifica
 * o DESTINO. Sem endereço, a chave cai no cliente (comportamento antigo) — e
 * nesse caso não há snapshot geográfico para herdar, o que a tela declara.
 */
export function chaveDoDestino(contactId: string | null, nomeCliente: string, endereco: string | null): string {
  const base = contactId ?? `avulso:${nomeAvulsoNormalizado(nomeCliente)}`;
  const destino = (endereco ?? "").trim();
  return destino ? `${base}::${destino}` : base;
}

/**
 * O endereço efetivo do pedido: o do pedido quando tem rua; senão o do
 * cadastro. Mesma prioridade de `_carga.ts` — a parada e o destino não podem
 * discordar sobre qual endereço é o da entrega.
 */
export function enderecoEfetivo(enderecoDoPedido: string | null, contato: ContatoParaDestino | null): string | null {
  const doPedido = linhaComRua(enderecoDoPedido);
  if (doPedido) return doPedido;
  // Cadastro sem logradouro só tem localidade ("Canoinhas/SC", "Centro,
  // Canoinhas/SC"): não é endereço de entrega, é ausência de rua. Sem esta
  // guarda o snapshot nascia `pendente` com "endereco" de cidade e podia
  // acabar geocodificado como centroide.
  if (!contato || !limparTextoDoEndereco(contato.logradouro).trim()) return null;
  return linhaComRua(enderecoEmLinha(contato));
}

/**
 * O snapshot do destino a partir do cadastro. `endereco` é a linha formatada
 * (a identidade); as partes soltas vêm do contato para o romaneio e a tela não
 * precisarem reprocessar texto.
 */
export function snapshotDoDestino(
  contato: ContatoParaDestino | null,
  nomeCliente: string,
  enderecoDoPedido: string | null,
): SnapshotDoDestino {
  const endereco = enderecoEfetivo(enderecoDoPedido, contato);
  const linhaDoPedido = linhaComRua(enderecoDoPedido);
  const partesDoPedido = linhaDoPedido ? partesDoEnderecoEmLinha(linhaDoPedido) : null;
  // O pedido só pode COMPLETAR com o cadastro quando rua e número são os
  // mesmos. Pedido em Mafra/900 com cadastro em Canoinhas/530 é outro
  // endereço: número, cidade e CEP do contato não participam do destino (o
  // defeito medido no QA do CNEFE). Quando a linha do pedido não tem rua, o
  // endereço efetivo É o do cadastro e a herança continua valendo.
  const mesmoEndereco =
    partesDoPedido != null &&
    contato != null &&
    chaveDeRua(partesDoPedido.logradouro) === chaveDeRua(contato.logradouro) &&
    chaveDeNumero(partesDoPedido.numero_end) === chaveDeNumero(contato.numero_end);
  const doPedido = partesDoPedido != null;
  const completa = (doPedidoValor: string | null | undefined, doContato: string | null | undefined) =>
    doPedidoValor ?? (doPedido && !mesmoEndereco ? null : (doContato ?? null));
  // Coordenada do contato só vale para o MESMO endereço; herdá-la para outro
  // endereço era o defeito original ("a coordenada vinha do contact_id").
  // Sem endereço efetivo (contato só com cidade/UF) não há pino a herdar.
  const herdaGeo = Boolean(endereco) && contato?.latitude != null && (!doPedido || mesmoEndereco);
  return {
    contact_id: contato?.id ?? null,
    chave: chaveDoDestino(contato?.id ?? null, nomeCliente, endereco),
    endereco,
    numero: doPedido
      ? (partesDoPedido?.numero_end ?? (mesmoEndereco ? contato?.numero_end ?? null : null))
      : (contato?.numero_end ?? null),
    complemento: completa(partesDoPedido?.complemento, contato?.complemento),
    bairro: completa(partesDoPedido?.bairro, contato?.bairro),
    cidade: completa(partesDoPedido?.cidade, contato?.cidade),
    uf: completa(partesDoPedido?.uf, contato?.uf),
    cep: completa(partesDoPedido?.cep, contato?.cep),
    latitude: herdaGeo ? (contato?.latitude ?? null) : null,
    longitude: herdaGeo ? (contato?.longitude ?? null) : null,
    // Sem endereço não há o que geocodificar: já nasce "não encontrado", em
    // vez de "pendente" para sempre (pendente sem alvo é fila infinita).
    geo_status: endereco ? (herdaGeo ? "ok" : "pendente") : "nao_encontrado",
    geo_fonte: herdaGeo ? (contato?.geo_fonte ?? null) : null,
  };
}

/** Rua comparável para decidir se o pedido é o MESMO endereço do cadastro. */
function chaveDeRua(valor: string | null | undefined): string {
  return (valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Número comparável: "053" = 53; "S/N" = "SN"; vazio fica vazio. */
function chaveDeNumero(valor: string | null | undefined): string {
  const v = (valor ?? "").trim().toUpperCase();
  if (!v) return "";
  if (/^S\/?N$/.test(v)) return "SN";
  const digitos = v.match(/\d+/);
  return digitos ? String(Number(digitos[0])) : v;
}
