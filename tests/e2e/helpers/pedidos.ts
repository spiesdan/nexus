import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect, type Page } from "@playwright/test";

import { credenciaisSupabaseDeTeste } from "../../../scripts/lib/env-de-teste";

import { lerCreds } from "./login-admin";

/**
 * Seeds de pedido/produto/contato pela API autenticada (cookie da sessão do
 * teste). Usados pelas specs de jornada que PRECISAM de um pedido pronto como
 * precondição — a criação pela tela não é o que elas medem (isso é a Jornada
 * 1, `jornada-venda.spec.ts`).
 *
 * Todos os caminhos devolvem 201 com o shape `{ data: … }` de `ok()`: produto
 * e pedido trazem `id` direto; contato traz `data.contact.id`.
 */

interface OpcoesDeProduto {
  precoCents?: number;
  /** Padrão `false`: a maior parte das jornadas não mede estoque. */
  controlaEstoque?: boolean;
  /** NCM de 8 dígitos — a pre-validação do SPED cobra por item (jornada fiscal). */
  ncm?: string;
}

export async function semearProduto(page: Page, nome: string, opcoes: OpcoesDeProduto = {}) {
  const codigo = `E2E${Date.now()}${Math.floor(Math.random() * 900 + 100)}`;
  const resposta = await page.request.post("/api/v1/products", {
    data: {
      codigo,
      nome,
      preco_cents: opcoes.precoCents ?? 4990,
      controla_estoque: opcoes.controlaEstoque ?? false,
      ...(opcoes.ncm ? { ncm: opcoes.ncm } : {}),
    },
  });
  expect(resposta.status(), `não deu para semear o produto "${nome}"`).toBe(201);
  const corpo = (await resposta.json()) as { data: { id: string } };
  return corpo.data.id;
}

let servicoDeProduto: SupabaseClient | null = null;

function clienteDeServico(): SupabaseClient {
  if (!servicoDeProduto) {
    const env = credenciaisSupabaseDeTeste();
    servicoDeProduto = createClient(env.url, env.serviceRole, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }
  return servicoDeProduto;
}

/**
 * Semeia produto com service role — para specs que navegam como manager.
 * `POST /api/v1/products` é admin+, e o manager não pode criar produto; a
 * precondição vai direto ao banco da organização do seed, sem afrouxar a rota.
 */
export async function semearProdutoComoServico(
  nome: string,
  opcoes: OpcoesDeProduto = {},
): Promise<string> {
  const creds = lerCreds() as unknown as { org_id?: string };
  const orgId = creds.org_id;
  if (!orgId) throw new Error(".e2e-creds.json sem org_id — rode seed-e2e-credentials.ts");
  const codigo = `E2E${Date.now()}${Math.floor(Math.random() * 900 + 100)}`;
  const { data, error } = await clienteDeServico()
    .from("catalog_products")
    .insert({
      organization_id: orgId,
      codigo,
      nome,
      preco_cents: opcoes.precoCents ?? 4990,
      controla_estoque: opcoes.controlaEstoque ?? false,
      ...(opcoes.ncm ? { ncm: opcoes.ncm } : {}),
    })
    .select("id")
    .single();
  expect(error, `não deu para semear o produto "${nome}"`).toBeNull();
  expect(data?.id, `produto "${nome}" sem id`).toBeTruthy();
  return (data as { id: string }).id;
}

export async function semearContato(page: Page, nome: string) {
  const resposta = await page.request.post("/api/v1/contacts", {
    data: { display_name: nome, source: "manual" },
  });
  expect(resposta.status(), `não deu para semear o contato "${nome}"`).toBe(201);
  // O corpo é `{ data: { contact: { id } } }`, não `{ data: { id } }`.
  const corpo = (await resposta.json()) as { data: { contact: { id: string } } };
  return corpo.data.contact.id;
}

interface OpcoesDePedido {
  produtoId: string;
  contactId?: string;
  status?: "rascunho" | "em_analise" | "aprovado" | "concluido";
  precoCents?: number;
  condicao?: string;
  /**
   * Endereço de entrega do pedido. Default: um endereço completo de e2e.
   * `null` usa o endereço do contato (necessário nas specs que medem o
   * cadastro como fonte da parada).
   */
  enderecoEntrega?: string | null;
}

export async function semearPedido(page: Page, clienteNome: string, opcoes: OpcoesDePedido) {
  const resposta = await page.request.post("/api/v1/commercial-orders", {
    data: {
      ...(opcoes.contactId ? { contact_id: opcoes.contactId } : {}),
      cliente_nome: clienteNome,
      ...(opcoes.enderecoEntrega === null
        ? {}
        : {
            endereco_entrega:
              opcoes.enderecoEntrega ?? "Rua E2E, 100 — Centro, Mafra/SC, 89300-000",
          }),
      status: opcoes.status ?? "aprovado",
      origem: "vendedor",
      desconto_cents: 0,
      frete_cents: 0,
      ...(opcoes.condicao ? { condicao_pagamento: opcoes.condicao } : {}),
      itens: [
        {
          product_id: opcoes.produtoId,
          quantidade: 1,
          preco_unit_cents: opcoes.precoCents ?? 4990,
        },
      ],
    },
  });
  expect(resposta.status(), `não deu para semear o pedido de "${clienteNome}"`).toBe(201);
  const corpo = (await resposta.json()) as { data: { id: string; numero: number } };
  return { id: corpo.data.id, numero: corpo.data.numero };
}

/** `PED-0001` — o formato do `numeroDoPedido` de `lib/format/moeda.ts`. */
export function rotuloDoPedido(numero: number): string {
  return `PED-${String(numero).padStart(4, "0")}`;
}

interface OpcoesDeFila {
  produtoId?: string;
  /** Preço base; cada pedido soma o índice para os totais não ficarem idênticos. */
  precoBaseCents?: number;
  /** POSTs simultâneos. A ordem da fila não depende disto — a lista é lida por página. */
  concorrencia?: number;
}

/**
 * N pedidos elegíveis para a fila da nova carga, com um prefixo ÚNICO no nome
 * do cliente.
 *
 * O prefixo é o que isola a medição: a organização do e2e acumula pedidos de
 * outras specs, então a fila sem filtro não tem um total previsível. A busca
 * remota por esse prefixo devolve exatamente estes N — é o conjunto que o
 * cabeçalho, a paginação e a seleção passam a medir.
 *
 * Semeia pela API autenticada, como as outras specs. Em lotes simultâneos
 * porque 205 pedidos em série custam minutos de relógio de CI — o número do
 * pedido vem de `fn_proximo_numero_pedido`, que é serial no banco, e a lista é
 * medida por página, não pela ordem em que os POSTs terminaram.
 */
export async function semearPedidosEmFila(
  page: Page,
  prefixo: string,
  quantidade: number,
  opcoes: OpcoesDeFila = {},
): Promise<{ produtoId: string; numeros: number[] }> {
  const produtoId = opcoes.produtoId ?? (await semearProduto(page, `Produto ${prefixo}`));
  const numeros: number[] = new Array<number>(quantidade);
  const concorrencia = Math.max(1, Math.min(opcoes.concorrencia ?? 8, quantidade));
  let proximo = 0;

  async function trabalhador(): Promise<void> {
    while (proximo < quantidade) {
      const i = proximo;
      proximo += 1;
      const { numero } = await semearPedido(page, `${prefixo} ${String(i + 1).padStart(3, "0")}`, {
        produtoId,
        precoCents: (opcoes.precoBaseCents ?? 1000) + i + 1,
      });
      numeros[i] = numero;
    }
  }

  await Promise.all(Array.from({ length: concorrencia }, () => trabalhador()));
  return { produtoId, numeros };
}
