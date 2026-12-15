/**
 * NORMALIZAÇÃO DO PEDIDO DO MERCOS — o JSONL cru do coletor vira o payload
 * que vai para os RPCs do banco.
 *
 * Módulo puro (sem navegador e sem Supabase) para que a regra de endereço e UF
 * seja testável: `cliente` carrega SÓ dados do bloco do pedido; o endereço da
 * ficha é enriquecimento à parte (`endereco_cliente`), só entra com o
 * documento que o validou e NUNCA fornece UF.
 */
import { CONSUMIDOR_FINAL } from "./cliente.mjs";
import { enderecoDeFichaParaPedido } from "./endereco-cliente.mjs";
import { STATUS } from "./status.mjs";

function moedaParaCents(valor) {
  const limpo = String(valor ?? "")
    .replace(/[^\d,.-]/g, "")
    .replace(/\./g, "")
    .replace(",", ".");
  const n = Math.round(Number.parseFloat(limpo || "0") * 100);
  return Number.isFinite(n) ? n : 0;
}

function dataIso(valor) {
  const m = String(valor ?? "").match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return new Date().toISOString();
  // Meio-dia em Brasília: o pedido é uma DATA, e gravar 00:00 UTC faria a
  // lista dele cair no dia anterior em qualquer tela que leia BRT.
  return `${m[3]}-${m[2]}-${m[1]}T15:00:00.000Z`;
}

export function normalizar(linha) {
  const bruto = JSON.parse(linha);
  const statusOrigem = bruto.status_lista ?? bruto.status_detalhe ?? null;
  const status = statusOrigem ? STATUS[statusOrigem] : null;
  if (!status) {
    return { erro: `status não lido na lista (${statusOrigem ?? "ausente"})`, numero: bruto.numero ?? null };
  }
  if (!bruto.numero) {
    return { erro: "número do pedido não encontrado", numero: null };
  }
  if (!bruto.bate) {
    return {
      erro: `soma dos itens ${bruto.soma_itens_cents} != total ${bruto.total_cents}`,
      numero: bruto.numero,
    };
  }

  const cli = bruto.cliente ?? {};
  // Razão social é o nome do cadastro. A fantasia pode ser o nome do
  // vendedor/evento ("event PRAZO - ..."), e era ela que virava o nome do
  // contato: pedido da TRANSGIRES nascia como "event PRAZO - TRANSGIRES".
  // O detalhe é a fonte limpa; a lista fica só como reserva.
  const nomeLista = [bruto.fantasia_lista, bruto.razao_lista]
    .map((x) => (x ?? "").trim())
    .filter(Boolean)
    .join(" - ");
  const clienteNome =
    (cli.razao || cli.fantasia || nomeLista || "").replace(/^[-\u2013]\s*/, "").trim() ||
    // Último recurso: o ERP não tem cliente nenhum no pedido e o cartão da
    // lista também não traz nome. O pedido não pode desaparecer — entra sob o
    // contato canônico CONSUMIDOR FINAL, a mesma regra usada na correção dos
    // pedidos históricos. Se o bloco do cliente voltar numa releitura, a
    // sincronização corrige o nome.
    CONSUMIDOR_FINAL;

  const itens = (bruto.itens ?? []).map((i) => ({
    codigo: i.codigo ?? null,
    descricao: i.descricao ?? "",
    quantidade: Number(i.quantidade ?? 1),
    preco_unit_cents: moedaParaCents(i.preco_liq),
    subtotal_cents: moedaParaCents(i.subtotal),
  }));

  // Endereço da ficha só vale com a prova do documento (o mesmo do cliente do
  // pedido). A UF sai sempre nula: vem do "<cidade>, <estado>" do pedido.
  const enderecoDaFicha = enderecoDeFichaParaPedido(cli.documento, cli.endereco);

  return {
    pedido: {
      numero: bruto.numero,
      status,
      status_origem: statusOrigem,
      cliente_nome: clienteNome.slice(0, 300),
      cliente_documento: cli.documento ?? null,
      // "Informações Adicionais" do pedido no ERP, como vieram. O banco decide
      // se isso significa "pago e entregue" — aqui é texto bruto.
      mercos_observacoes: bruto.informacoes_adicionais ?? null,
      // Quem emitiu o pedido no Mercos. O detalhe traz "Vendedor"; a lista
      // traz "emitido por". Guardamos os dois porque o detalhe pode falhar e a
      // lista já veio na varredura.
      vendedor: (bruto.vendedor || bruto.vendedor_lista || "").trim() || null,
      cliente: {
        razao: cli.razao ?? null,
        fantasia: cli.fantasia ?? null,
        documento: cli.documento ?? null,
        telefone: cli.telefone ?? null,
        // `cidade` vem como "<cidade>, <estado>" do bloco do pedido; o banco
        // separa cidade e UF por `fn_separar_cidade_uf`. `uf` fica nula: a
        // ficha do cliente não é fonte de UF.
        cidade: cli.cidade ?? null,
        logradouro: null,
        numero_end: null,
        complemento: null,
        bairro: null,
        cep: null,
        uf: null,
      },
      // Endereço da ficha validada vai em RPC separada (0348): se falhar, o
      // pedido entra de qualquer jeito.
      endereco_cliente: enderecoDaFicha,
      subtotal_cents: itens.reduce((soma, i) => soma + i.subtotal_cents, 0),
      desconto_cents: 0,
      frete_cents: moedaParaCents(bruto.valor_frete),
      total_cents: bruto.total_cents,
      condicao_pagamento: bruto.condicao_pagamento ?? null,
      created_at: dataIso(bruto.data_emissao),
      itens,
    },
  };
}
