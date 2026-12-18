import type { SupabaseClient } from "@supabase/supabase-js";

import { cabeNoCredito, situacaoDeCredito } from "@/lib/comercial/credito";
import { contextoDoVendedor, vendedorDoPedido } from "@/lib/comercial/vendedor-do-pedido";
import { ehPlaceholderDeNome, nomeDeExibicao } from "@/lib/contacts/nome-de-exibicao";
import { validarEnderecoDeEntrega } from "@/lib/expedicao/exige-endereco";
import { linhaComRua } from "@/lib/expedicao/endereco-da-entrega";
import {
  calcularParcelas,
  COLUNAS_DO_PEDIDO,
  subtotalDoItem,
  type PedidoCreate,
} from "@/lib/schemas/pedidos";
import { precoEfetivo } from "@/lib/schemas/precos";
import { parcelasFecham } from "@/lib/comercial/parcelas";
import { ajustarEstoque } from "@/lib/estoque/ajustar";
import { logger } from "@/lib/logger";

/**
 * CRIAR PEDIDO — o serviço único, chamado pela rota REST e pela tool de IA.
 *
 * Extraído do POST /api/v1/commercial-orders sem mudar comportamento: a rota
 * continua dona de auth (requireRole), validação (Zod) e audit; o serviço é
 * dono das regras (políticas, tabelas, estoque, crédito, aprovação,
 * numeração, snapshot, compensação). Duas portas, uma regra — divergir as
 * duas seria vender diferente no WhatsApp e na tela.
 */

export interface ContextoDeCriacao {
  orgId: string;
  /** Quem cria (NULL quando é a IA — agente não é auth.users). */
  userId: string | null;
  /**
   * Override de estoque/crédito/preço liberado. A ROTA decide com o gate
   * manager; a TOOL passa sempre false (IA nunca ignora trava comercial).
   */
  podeIgnorar: boolean;
  /**
   * Preço negociado à mão com tabela aplicada. Flag própria: `podeIgnorar`
   * continua valendo só para estoque/crédito/aprovação.
   */
  podeIgnorarPreco?: boolean;
}

export type ResultadoDeCriacao =
  | {
      ok: true;
      pedido: Record<string, unknown>;
      itens: number;
      aprovacao_necessaria: boolean;
      /**
       * O POST já tinha criado este pedido antes (retry com a mesma
       * `chave_sincronizacao`). A rota devolve 200 em vez de 201 — e NÃO
       * audita `commercial_order.created` de novo, porque nada foi criado.
       */
      ja_existia: boolean;
    }
  | {
      ok: false;
      code: "validation_failed" | "internal_error" | "conflict";
      message: string;
      details?: Record<string, unknown>;
    };

interface PoliticaEfetiva {
  desconto_max_vendedor_pct: number;
  permite_estoque_negativo: boolean;
}

/**
 * A flag que decide o caminho de escrita. Desligada (default), o fluxo antigo
 * continua exatamente igual; ligada, pedido + itens + baixa vão para
 * `fn_criar_pedido_com_estoque` na mesma transação. Só o dono liga em produção.
 */
export function estoqueAtomicoHabilitado(): boolean {
  return process.env.ORDER_STOCK_ATOMIC === "true";
}

export async function criarPedidoComercial(
  supabase: SupabaseClient,
  admin: SupabaseClient,
  ctx: ContextoDeCriacao,
  entrada: PedidoCreate,
): Promise<ResultadoDeCriacao> {
  // ─── Idempotência da sincronização offline (0263) ──────────────────────────
  //
  // O sincronizador manda, o timeout estoura, ele manda de novo. A busca vem
  // ANTES de qualquer validação de negócio de propósito: um retry não precisa
  // revalidar crédito/estoque — ele precisa da resposta que o primeiro POST
  // deu. Revalidar aqui transformaria "já criei" em "agora o crédito estourou"
  // para o MESMO pedido, e o celular concluiria que o sync falhou.
  if (entrada.chave_sincronizacao) {
    const { data: existente, error: erroBusca } = await supabase
      .from("commercial_orders")
      .select(COLUNAS_DO_PEDIDO)
      .eq("organization_id", ctx.orgId)
      .eq("chave_sincronizacao", entrada.chave_sincronizacao)
      .maybeSingle();
    if (erroBusca) {
      return {
        ok: false,
        code: "internal_error",
        message: "Erro ao conferir a chave de sincronização.",
      };
    }
    if (existente) {
      const itensExistentes = await supabase
        .from("commercial_order_items")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", ctx.orgId)
        .eq("order_id", (existente as unknown as { id: string }).id);
      return {
        ok: true,
        pedido: existente as unknown as Record<string, unknown>,
        itens: itensExistentes.count ?? 0,
        // `false` aqui seria mentira: o pedido NÃO passou por aprovação agora.
        // Quem sincroniza lê `ja_existia` e não reexibe "aguardando gerente".
        aprovacao_necessaria: false,
        ja_existia: true,
      };
    }
  }

  // Políticas da org (defaults seguros quando sem linha).
  const { data: polDb } = await supabase
    .from("commercial_policies")
    .select("desconto_max_vendedor_pct, permite_estoque_negativo")
    .eq("organization_id", ctx.orgId)
    .maybeSingle();
  const politica: PoliticaEfetiva = {
    desconto_max_vendedor_pct: Number(
      (polDb as unknown as { desconto_max_vendedor_pct: number } | null)
        ?.desconto_max_vendedor_pct ?? 5,
    ),
    permite_estoque_negativo:
      (polDb as unknown as { permite_estoque_negativo: boolean } | null)
        ?.permite_estoque_negativo ?? false,
  };

  // Tabela de preço (se pedida): desconto + overrides por produto.
  let descontoTabelaPct = 0;
  const precoNaTabela = new Map<string, number | null>();
  if (entrada.price_table_id) {
    const [{ data: tab }, { data: itensTab }] = await Promise.all([
      supabase
        .from("price_tables")
        .select("desconto_pct, ativo")
        .eq("id", entrada.price_table_id)
        .eq("organization_id", ctx.orgId)
        .maybeSingle(),
      supabase
        .from("price_table_items")
        .select("product_id, preco_cents")
        .eq("price_table_id", entrada.price_table_id)
        .eq("organization_id", ctx.orgId),
    ]);
    const t = tab as unknown as { desconto_pct: number; ativo: boolean } | null;
    if (!t || !t.ativo) {
      return {
        ok: false,
        code: "validation_failed",
        message: "Tabela de preço inválida ou inativa.",
      };
    }
    descontoTabelaPct = Number(t.desconto_pct);
    for (const i of (itensTab ?? []) as unknown as {
      product_id: string;
      preco_cents: number | null;
    }[]) {
      precoNaTabela.set(i.product_id, i.preco_cents);
    }
  }

  // Produtos dos itens, numa query só — snapshot, estoque e base de preço.
  const idsProdutos = [
    ...new Set(entrada.itens.map((i) => i.product_id).filter(Boolean)),
  ] as string[];
  const produtos = new Map<
    string,
    {
      codigo: string;
      nome: string;
      controla_estoque: boolean;
      quantidade: number;
      preco_cents: number;
    }
  >();
  if (idsProdutos.length > 0) {
    const { data, error } = await supabase
      .from("catalog_products")
      .select("id, codigo, nome, controla_estoque, quantidade, preco_cents")
      .eq("organization_id", ctx.orgId)
      .in("id", idsProdutos);
    if (error) return { ok: false, code: "internal_error", message: "Erro ao ler os produtos." };
    for (const p of data ?? []) {
      produtos.set(
        p.id,
        p as {
          codigo: string;
          nome: string;
          controla_estoque: boolean;
          quantidade: number;
          preco_cents: number;
        },
      );
    }
  }

  // Monta os itens com snapshot + subtotal calculado no SERVIDOR.
  const itensMontados: {
    product_id: string | null;
    produto_codigo: string;
    produto_nome: string;
    quantidade: number;
    preco_unit_cents: number;
    desconto_pct: number;
    subtotal_cents: number;
  }[] = [];
  let descontoMaxItem = 0;
  for (const [pos, item] of entrada.itens.entries()) {
    const prod = item.product_id ? produtos.get(item.product_id) : undefined;
    if (item.product_id && !prod) {
      return {
        ok: false,
        code: "validation_failed",
        message: "Um dos produtos não existe.",
        details: { itens: [`item ${pos + 1}: produto não encontrado`] },
      };
    }
    // Preço efetivo (§12): com tabela, o SERVIDOR decide. Preço diferente do
    // efetivo = negociado: só com poder de gerente.
    let precoUnit = item.preco_unit_cents;
    if (prod && entrada.price_table_id) {
      const efetivo = precoEfetivo(
        prod.preco_cents,
        descontoTabelaPct,
        item.product_id ? (precoNaTabela.get(item.product_id) ?? null) : null,
      );
      if (efetivo !== item.preco_unit_cents && !ctx.podeIgnorarPreco) {
        return {
          ok: false,
          code: "validation_failed",
          message: `Preço fora da tabela em "${prod.nome}" (tabela: ${efetivo}).`,
          details: { itens: [`item ${pos + 1}: preço de tabela ${efetivo}`] },
        };
      }
      if (efetivo === item.preco_unit_cents) precoUnit = efetivo;
    }
    const semEstoque =
      prod &&
      prod.controla_estoque &&
      prod.quantidade < item.quantidade &&
      !politica.permite_estoque_negativo &&
      !(entrada.ignorar_estoque && ctx.podeIgnorar);
    if (semEstoque && prod) {
      return {
        ok: false,
        code: "validation_failed",
        message: `Estoque insuficiente para "${prod.nome}".`,
        details: {
          itens: [`item ${pos + 1}: disponível ${prod.quantidade}, pedido ${item.quantidade}`],
        },
      };
    }
    descontoMaxItem = Math.max(descontoMaxItem, item.desconto_pct);
    itensMontados.push({
      product_id: item.product_id ?? null,
      produto_codigo: prod?.codigo ?? "AVULSO",
      produto_nome: prod?.nome ?? "Item avulso",
      quantidade: item.quantidade,
      preco_unit_cents: precoUnit,
      desconto_pct: item.desconto_pct,
      subtotal_cents: subtotalDoItem(item.quantidade, precoUnit, item.desconto_pct),
    });
  }

  const subtotal = itensMontados.reduce((s, i) => s + i.subtotal_cents, 0);
  // Desconto geral: R$ + % (somam). % vira cents aqui, no servidor.
  const descontoPctGeral = entrada.desconto_pct ?? 0;
  const descontoGeralCents =
    entrada.desconto_cents + Math.round((subtotal * descontoPctGeral) / 100);
  if (descontoGeralCents > subtotal) {
    return { ok: false, code: "validation_failed", message: "Desconto maior que o subtotal." };
  }
  const total = subtotal - descontoGeralCents + entrada.frete_cents;

  // Aprovação (§14–15): maior desconto (item ou geral) acima do teto escala
  // para `em_analise` sozinho — salvo rascunho (intenção) ou gerente.
  const maiorDesconto = Math.max(descontoMaxItem, descontoPctGeral);
  let statusFinal = entrada.status;
  let aprovacaoNecessaria = false;
  if (
    entrada.status !== "rascunho" &&
    maiorDesconto > politica.desconto_max_vendedor_pct &&
    !ctx.podeIgnorar
  ) {
    statusFinal = "em_analise";
    aprovacaoNecessaria = true;
  }

  // Endereço de entrega é requisito do pedido COMPROMETIDO (rascunho e
  // retirada ficam de fora; retirada não tem entrega). A resposta nomeia o
  // campo que falta — a mesma régua da montagem da carga.
  if (statusFinal !== "rascunho" && entrada.modalidade_frete !== "retirada") {
    let partesDoContato: {
      logradouro: string | null;
      numero_end: string | null;
      complemento: string | null;
      bairro: string | null;
      cidade: string | null;
      uf: string | null;
      cep: string | null;
    } | null = null;
    if (entrada.contact_id) {
      const { data: contatoEndereco } = await supabase
        .from("contacts")
        .select("logradouro, numero_end, complemento, bairro, cidade, uf, cep")
        .eq("id", entrada.contact_id)
        .eq("organization_id", ctx.orgId)
        .maybeSingle();
      partesDoContato = (contatoEndereco as typeof partesDoContato) ?? null;
    }
    const linha = linhaComRua(entrada.endereco_entrega) ?? null;
    const validacao = validarEnderecoDeEntrega({
      partes: partesDoContato ?? {},
      linha,
    });
    if (!validacao.ok) {
      return {
        ok: false,
        code: "validation_failed",
        message: `Endereço de entrega incompleto — ${validacao.motivo}`,
        details: { endereco_entrega: [validacao.motivo] },
      };
    }
  }

  // Crédito: rascunho nunca barra; compromisso acima do limite sim.
  if (
    statusFinal !== "rascunho" &&
    entrada.contact_id &&
    !(entrada.ignorar_credito && ctx.podeIgnorar)
  ) {
    const situacao = await situacaoDeCredito(supabase, ctx.orgId, entrada.contact_id);
    if (!cabeNoCredito(situacao, total)) {
      return {
        ok: false,
        code: "validation_failed",
        message: "Cliente acima do limite de crédito.",
        details: {
          limite_cents: situacao.limite_cents,
          em_aberto_cents: situacao.em_aberto_cents,
          novo_total_cents: total,
        },
      };
    }
  }

  // Número atômico via 0209 (definer valida membership internamente; com
  // service role, o firewall é a org do contexto — fonte do JWT/token).
  const { data: numero, error: erroNumero } = await supabase.rpc("fn_proximo_numero_pedido", {
    p_org: ctx.orgId,
  });
  if (erroNumero || typeof numero !== "number") {
    return { ok: false, code: "internal_error", message: "Erro ao numerar o pedido." };
  }

  /**
   * O nome gravado no pedido sai do CADASTRO, não do que a tela mandou.
   *
   * Regra do dono (18/11/2026): nome fantasia primeiro; sem fantasia, razão
   * social/nome. A tela já manda o rótulo certo, mas o corpo da requisição não
   * é fonte confiável para o snapshot que vai para o PDF e para o financeiro —
   * e a tool de IA/mcp também cria pedido por aqui. Sem `contact_id` (cliente
   * avulso), o nome digitado é a única fonte e é preservado.
   */
  let nomeDoClienteDoPedido = entrada.cliente_nome;
  if (entrada.contact_id) {
    const { data: contato } = await supabase
      .from("contacts")
      .select("fantasia, display_name, name")
      .eq("id", entrada.contact_id)
      .eq("organization_id", ctx.orgId)
      .maybeSingle();
    if (contato) nomeDoClienteDoPedido = nomeDeExibicao(contato);
  }
  // Máscara de cadastro incompleto ('****') não vira nome de pedido — nem no
  // snapshot nem no PDF. A IA e a tela precisam de um nome de gente.
  if (ehPlaceholderDeNome(nomeDoClienteDoPedido)) {
    return { ok: false, code: "validation_failed", message: "Nome do cliente inválido." };
  }

  const parcelasDoPedido = calcularParcelas(total, entrada.condicao_pagamento);
  if (!parcelasFecham(parcelasDoPedido, total)) {
    return {
      ok: false,
      code: "validation_failed",
      message: "As parcelas não fecham com o total do pedido.",
    };
  }

  // Uma consulta por criação: a conta pode não vender e delegar a um padrão.
  const vendedorDoPedidoFinal = vendedorDoPedido(
    entrada,
    // `admin` só valida o vendedor padrão (RLS de user_organizations esconde
    // a linha de outra pessoa do client de sessão).
    await contextoDoVendedor(supabase, ctx.orgId, ctx.userId, admin),
  );

  if (estoqueAtomicoHabilitado()) {
    const { data, error } = await admin.rpc("fn_criar_pedido_com_estoque", {
      p_org: ctx.orgId,
      p_numero: numero,
      p_pedido: {
        contact_id: entrada.contact_id ?? null,
        cliente_nome: nomeDoClienteDoPedido,
        cliente_documento: entrada.cliente_documento ?? null,
        vendedor_user_id: vendedorDoPedidoFinal,
        status: statusFinal,
        origem: entrada.origem,
        moeda: entrada.moeda,
        subtotal_cents: subtotal,
        desconto_cents: descontoGeralCents,
        desconto_pct: descontoPctGeral > 0 ? descontoPctGeral : null,
        frete_cents: entrada.frete_cents,
        total_cents: total,
        condicao_pagamento: entrada.condicao_pagamento ?? null,
        exige_nf: entrada.exige_nf ?? false,
        forma_pagamento: entrada.forma_pagamento ?? null,
        price_table_id: entrada.price_table_id ?? null,
        informacoes_fiscais: entrada.informacoes_fiscais ?? null,
        observacoes: entrada.observacoes ?? null,
        obs_interna: entrada.obs_interna ?? null,
        endereco_entrega: entrada.endereco_entrega ?? null,
        transportadora_nome: entrada.transportadora_nome ?? null,
        modalidade_frete: entrada.modalidade_frete,
        previsao_entrega: entrada.previsao_entrega ?? null,
        parcelas: parcelasDoPedido,
        created_by: ctx.userId,
      },
      // A ordem do array de entrada é a ordem visual (topo → base, mais novo
      // primeiro); `posicao` crescente é a ordem de leitura/exibição.
      p_itens: itensMontados.map((item, posicao) => ({ ...item, posicao })),
      p_chave: entrada.chave_sincronizacao ?? null,
      p_baixar_estoque: statusFinal !== "rascunho",
      p_ignorar_estoque: Boolean(entrada.ignorar_estoque && ctx.podeIgnorar),
      p_permitir_negativo: politica.permite_estoque_negativo,
    });

    if (error) {
      const detalhe = error.message ?? "";
      const falta = /estoque_insuficiente:(.+)/.exec(detalhe);
      if (falta) {
        return {
          ok: false,
          code: "validation_failed",
          message: `Estoque insuficiente para "${falta[1]}".`,
        };
      }
      return { ok: false, code: "internal_error", message: "Erro ao salvar o pedido." };
    }

    const corpo = (data ?? {}) as {
      ja_existia?: boolean;
      pedido?: Record<string, unknown>;
    };
    return {
      ok: true,
      pedido: corpo.pedido ?? {},
      itens: itensMontados.length,
      aprovacao_necessaria: corpo.ja_existia ? false : aprovacaoNecessaria,
      ja_existia: Boolean(corpo.ja_existia),
    };
  }

  const { data: pedido, error: erroPedido } = await supabase
    .from("commercial_orders")
    .insert({
      organization_id: ctx.orgId,
      numero,
      contact_id: entrada.contact_id ?? null,
      cliente_nome: nomeDoClienteDoPedido,
      cliente_documento: entrada.cliente_documento ?? null,
      vendedor_user_id: vendedorDoPedidoFinal,
      status: statusFinal,
      origem: entrada.origem,
      moeda: entrada.moeda,
      subtotal_cents: subtotal,
      desconto_cents: descontoGeralCents,
      desconto_pct: descontoPctGeral > 0 ? descontoPctGeral : null,
      frete_cents: entrada.frete_cents,
      total_cents: total,
      condicao_pagamento: entrada.condicao_pagamento ?? null,
      // 0261: a marcação de NF e o prazo estruturado. `exige_nf` recebe
      // `false` quando ausente, e não `null` — a coluna é `not null` e o
      // default é `false` de propósito (ver a migration): "não pediu" é um
      // fato, e `null` seria indistinguível de "ninguém perguntou".
      exige_nf: entrada.exige_nf ?? false,
      forma_pagamento: entrada.forma_pagamento ?? null,
      price_table_id: entrada.price_table_id ?? null,
      informacoes_fiscais: entrada.informacoes_fiscais ?? null,
      observacoes: entrada.observacoes ?? null,
      obs_interna: entrada.obs_interna ?? null,
      endereco_entrega: entrada.endereco_entrega ?? null,
      transportadora_nome: entrada.transportadora_nome ?? null,
      modalidade_frete: entrada.modalidade_frete,
      previsao_entrega: entrada.previsao_entrega ?? null,
      parcelas: parcelasDoPedido,
      created_by: ctx.userId,
      // 0263: a chave que impede o pedido duplicado no retry do sync.
      chave_sincronizacao: entrada.chave_sincronizacao ?? null,
    })
    .select(COLUNAS_DO_PEDIDO)
    .single();

  if (erroPedido || !pedido) {
    // ─── A corrida entre dois ticks do sincronizador ───────────────────────
    //
    // Dois POSTs com a mesma chave ao mesmo tempo: os dois passam pela busca
    // (nenhum acha), os dois inserem, e a unique derruba o segundo com 23505.
    // O segundo NÃO é erro: o primeiro criou, e a resposta certa é reler e
    // devolver o pedido — o mesmo que a busca inicial devolveria.
    if (
      entrada.chave_sincronizacao &&
      (erroPedido?.code === "23505" || erroPedido?.message?.includes("duplicate"))
    ) {
      const { data: corrida } = await supabase
        .from("commercial_orders")
        .select(COLUNAS_DO_PEDIDO)
        .eq("organization_id", ctx.orgId)
        .eq("chave_sincronizacao", entrada.chave_sincronizacao)
        .maybeSingle();
      if (corrida) {
        return {
          ok: true,
          pedido: corrida as unknown as Record<string, unknown>,
          itens: entrada.itens.length,
          aprovacao_necessaria: false,
          ja_existia: true,
        };
      }
    }
    return { ok: false, code: "internal_error", message: "Erro ao salvar o pedido." };
  }
  const pedidoId = (pedido as unknown as { id: string }).id;

  // Mesmo contrato da RPC: o array veio em ordem visual (topo → base) e
  // `posicao` crescente é o que o GET, a tela e o PDF leem.
  const { error: erroItens } = await supabase.from("commercial_order_items").insert(
    itensMontados.map((item, pos) => ({
      organization_id: ctx.orgId,
      order_id: pedidoId,
      posicao: pos,
      ...item,
    })),
  );
  if (erroItens) {
    // Compensação: sem itens o pedido é casca. Apaga para não deixar órfão.
    await supabase.from("commercial_orders").delete().eq("id", pedidoId);
    return { ok: false, code: "internal_error", message: "Erro ao salvar os itens do pedido." };
  }

  // Baixa de estoque só fora do rascunho: rascunho é intenção, não venda.
  //
  // A baixa passa pelo `ajustarEstoque` (compare-and-swap): o `select` +
  // `update` antigo perdia uma das duas baixas quando dois pedidos saíam
  // juntos. O check `quantidade >= 0` do banco transformava a corrida em baixa
  // silenciosa, não em erro.
  if (statusFinal !== "rascunho") {
    for (const item of itensMontados) {
      if (!item.product_id) continue;
      const prod = produtos.get(item.product_id);
      if (!prod?.controla_estoque) continue;
      const ajuste = await ajustarEstoque(admin, {
        organizationId: ctx.orgId,
        productId: item.product_id,
        delta: -item.quantidade,
      });
      if (!ajuste.ok) {
        // A pré-checagem acima já recusou o caso comum; chegar aqui é corrida
        // entre dois pedidos. Não dá para desfazer o pedido inteiro sem
        // estornar os itens anteriores, então a falha fica VISÍVEL no log e no
        // saldo (que não foi decrementado).
        logger.error("[criar-pedido] baixa de estoque não aplicada", {
          organization_id: ctx.orgId,
          order_id: pedidoId,
          product_id: item.product_id,
          motivo: ajuste.motivo,
        });
      }
    }
  }

  return {
    ok: true,
    pedido: { ...(pedido as unknown as Record<string, unknown>), numero },
    itens: itensMontados.length,
    aprovacao_necessaria: aprovacaoNecessaria,
    ja_existia: false,
  };
}
