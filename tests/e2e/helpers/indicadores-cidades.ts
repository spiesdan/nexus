import { expect, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

import { carregarEnvLocal } from "../../../scripts/lib/env-de-teste";

import { semearPedido, semearProduto } from "./pedidos";

/**
 * FIXTURE DO WIDGET "PEDIDOS POR CIDADE".
 *
 * Cidade vem do cadastro do contato; pedido sem contato é "Sem cidade". Cada
 * run usa nome de cidade com carimbo para não somar com o que outras specs
 * deixaram na mesma organização de e2e.
 */
export interface CidadeSemeada {
  cidade: string;
  uf: string | null;
  contatoId: string;
  pedidos: { id: string; numero: number; totalCents: number }[];
  /** Título em aberto, quando o caso precisa provar "R$ 0,00" no recebido. */
  tituloId: string | null;
}

async function criarContatoComCidade(
  page: Page,
  nome: string,
  cidade: string,
  uf: string | null,
): Promise<string> {
  const resposta = await page.request.post("/api/v1/contacts", {
    data: { display_name: nome, source: "manual", cidade, uf },
  });
  expect(resposta.status(), `não deu para semear o contato de ${cidade}`).toBe(201);
  const corpo = (await resposta.json()) as { data: { contact: { id: string } } };
  return corpo.data.contact.id;
}

async function criarTitulo(
  page: Page,
  contactId: string,
  orderId: string,
  valorCents: number,
): Promise<string> {
  const vencimento = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  const resposta = await page.request.post("/api/v1/financeiro/recebiveis", {
    data: {
      contact_id: contactId,
      order_id: orderId,
      valor_original_cents: valorCents,
      vencimento,
      parcelas: 1,
    },
  });
  expect(resposta.status(), "não deu para semear o título da cidade").toBe(201);
  const corpo = (await resposta.json()) as { data: { ids: string[] } };
  return corpo.data.ids[0]!;
}

async function adminDeTeste() {
  const env = carregarEnvLocal();
  return createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/** Move o pedido para outro dia do mês, para Hoje ≠ Mês sem esperar o relógio. */
export async function moverPedidoParaData(orderId: string, iso: string): Promise<void> {
  const admin = await adminDeTeste();
  const { error } = await admin
    .from("commercial_orders")
    .update({ created_at: iso })
    .eq("id", orderId);
  expect(error, `não deu para datar o pedido ${orderId}`).toBeNull();
}

/** Faturado do período: o número tem de mudar no toggle, não só o rótulo. */
export async function marcarPedidoFaturado(orderId: string): Promise<void> {
  const admin = await adminDeTeste();
  const { error } = await admin
    .from("commercial_orders")
    .update({ status: "faturado" })
    .eq("id", orderId);
  expect(error, `não deu para faturar o pedido ${orderId}`).toBeNull();
}

/**
 * Paga o título numa data QUALQUER. O recebido do dia vem do pedido criado no
 * dia, não da data do pagamento — é essa a regra que o caso prova.
 */
export async function pagarTitulo(
  page: Page,
  tituloId: string,
  valorCents: number,
  pagoEm: string,
): Promise<void> {
  const resposta = await page.request.post(
    `/api/v1/financeiro/recebiveis/${tituloId}/pagamentos`,
    { data: { valor_cents: valorCents, pago_em: pagoEm } },
  );
  expect(resposta.status(), "não deu para pagar o título da cidade").toBe(201);
}

/**
 * Cria uma cidade e seus pedidos. `valores` são os totais em centavos; o
 * primeiro pedido recebe o título quando `comTitulo` é true.
 */
export async function semearCidade(
  page: Page,
  produtoId: string,
  p: { cidade: string; uf: string | null; valores: number[]; comTitulo?: boolean },
): Promise<CidadeSemeada> {
  const sufixo = p.uf ?? "sem-uf";
  const contatoId = await criarContatoComCidade(
    page,
    `Cliente ${p.cidade} ${sufixo}`,
    p.cidade,
    p.uf,
  );
  const pedidos: CidadeSemeada["pedidos"] = [];
  for (let i = 0; i < p.valores.length; i += 1) {
    const totalCents = p.valores[i]!;
    const pedido = await semearPedido(page, `Cliente ${p.cidade} ${sufixo} ${i + 1}`, {
      produtoId,
      contactId: contatoId,
      precoCents: totalCents,
    });
    pedidos.push({ ...pedido, totalCents });
  }
  const tituloId =
    p.comTitulo && pedidos[0]
      ? await criarTitulo(page, contatoId, pedidos[0].id, pedidos[0].totalCents)
      : null;
  return { cidade: p.cidade, uf: p.uf, contatoId, pedidos, tituloId };
}

/** Um pedido sem contato: a linha "Sem cidade" do widget. */
export async function semearPedidoSemCidade(
  page: Page,
  produtoId: string,
  cliente: string,
  valorCents: number,
) {
  return semearPedido(page, cliente, { produtoId, precoCents: valorCents });
}

export async function semearProdutoDoCenario(page: Page, carimbo: number): Promise<string> {
  return semearProduto(page, `Produto Cidades ${carimbo}`);
}
