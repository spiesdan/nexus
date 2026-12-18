/**
 * RASCUNHO DA NF-E DE VENDA AVULSA — salvar, recarregar, retomar e descartar.
 *
 * Prova o fluxo do operador na aba "NF-e de venda avulsa" de `/app/notas`:
 *  - "Salvar rascunho" persiste no servidor SEM chamar `/api/v1/invoices` nem
 *    `/api/v1/invoices/validar` (não é emissão nem pré-validação);
 *  - recarregar a página e reabrir a aba mostra o rascunho na lista;
 *  - "Retomar" restaura cliente, documento, frete e item (produto/código/NCM/
 *    quantidade/preço/desconto);
 *  - salvar de novo atualiza o mesmo rascunho via PATCH;
 *  - "Descartar" pede confirmação e remove no servidor (some da lista até
 *    depois de recarregar).
 *
 * O nome do cliente/produto leva carimbo para isolar a lista compartilhada do
 * e2e; o rascunho criado é apagado pela própria UI no fim do teste.
 */
import { expect, test } from "@playwright/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";
import { semearContato, semearProduto } from "./helpers/pedidos";

function cnpjDoCarimbo(carimbo: number): string {
  const base = String(carimbo).slice(-12).padStart(12, "0");
  const digito = (numeros: number[]): number => {
    const pesos =
      numeros.length === 12
        ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const soma = numeros.reduce((s, n, i) => s + n * pesos[i]!, 0);
    const resto = soma % 11;
    return resto < 2 ? 0 : 11 - resto;
  };
  const n = [...base].map(Number);
  const d1 = digito(n);
  const d2 = digito([...n, d1]);
  return `${base}${d1}${d2}`;
}

test("rascunho da NF-e avulsa salva sem emitir, recarrega, retoma e descarta", async ({ page }) => {
  test.setTimeout(240_000);
  const carimbo = Date.now();
  const cliente = `Cliente Rascunho Avulsa ${carimbo}`;
  const produto = `Produto Rascunho Avulsa ${carimbo}`;

  await loginComoAdmin(page, lerCreds());

  // Cadastro completo do cliente para a escolha no seletor não abrir pendências.
  const contatoId = await semearContato(page, cliente);
  const cadastro = await page.request.patch(`/api/v1/contacts/${contatoId}`, {
    data: {
      tipo_pessoa: "J",
      cnpj: cnpjDoCarimbo(carimbo),
      logradouro: "Rua do Rascunho",
      numero_end: "100",
      bairro: "Centro",
      cidade: "Mafra",
      uf: "SC",
      cep: "89300000",
    },
  });
  expect(cadastro.status(), "cadastro do cliente do rascunho").toBe(200);

  await semearProduto(page, produto, { ncm: "19059090", precoCents: 1000 });
  const buscaProduto = await page.request.get(
    `/api/v1/products?busca=${encodeURIComponent(produto)}&limite=10`,
  );
  expect(buscaProduto.status(), "buscar o produto semeado para o rascunho").toBe(200);
  const corpoProduto = (await buscaProduto.json()) as {
    data: Array<{ nome: string; codigo: string }>;
  };
  const codigoProduto = corpoProduto.data.find((p) => p.nome === produto)?.codigo ?? "";

  // Nenhuma chamada de emissão/pré-validação pode sair enquanto só se salva
  // rascunho; e editar itens na tela atualiza o total sem escrever rascunho.
  const chamadasDeEmissao: string[] = [];
  const escritasDeRascunho: string[] = [];
  page.on("request", (req) => {
    const url = new URL(req.url());
    if (
      req.method() !== "GET" &&
      (url.pathname === "/api/v1/invoices" || url.pathname === "/api/v1/invoices/validar")
    ) {
      chamadasDeEmissao.push(`${req.method()} ${url.pathname}`);
    }
    if (req.method() !== "GET" && url.pathname.startsWith("/api/v1/fiscal-invoice-drafts")) {
      escritasDeRascunho.push(`${req.method()} ${url.pathname}`);
    }
  });

  await page.goto("/app/notas?aba=emitir");
  await expect(page.getByRole("heading", { level: 1, name: /notas fiscais/i })).toBeVisible({
    timeout: 20_000,
  });
  await page.waitForTimeout(1_500);
  await page.getByRole("button", { name: "NF-e de venda avulsa" }).click();
  await expect(page.getByTestId("rascunho-lista")).toBeVisible({ timeout: 20_000 });

  // Escolhe o cliente pelo autocomplete, sobrescreve o documento e preenche o frete.
  await page.locator("#busca-cliente").fill(cliente);
  const opcaoCliente = page.getByRole("button", { name: new RegExp(cliente) }).first();
  await expect(opcaoCliente).toBeVisible({ timeout: 20_000 });
  await opcaoCliente.click();
  await expect(page.locator("#av-doc")).toHaveValue(/^\d{11,14}$/, { timeout: 20_000 });
  await page.locator("#av-doc").fill("11111111111");
  await page.locator("#av-frete").fill("450");

  // Adiciona o produto do catálogo e digita o preço (o catálogo não preenche preço).
  await page.locator("#busca-produto").fill(produto);
  const opcaoProduto = page.getByRole("option", { name: new RegExp(produto) }).first();
  await expect(opcaoProduto).toBeVisible({ timeout: 20_000 });
  await opcaoProduto.click();
  await expect(page.getByTestId("nfe-item")).toBeVisible({ timeout: 20_000 });
  await page.getByLabel("Preço unitário (R$)").fill("10");

  // O total aparece ao vivo, sem salvar nem emitir: subtotal no item,
  // Total dos produtos (sem frete) e Total da nota (com o frete de 450).
  const resumo = page.getByTestId("nfe-resumo-venda");
  await expect(resumo).toContainText("Resumo da venda");
  await expect(page.getByTestId("nfe-item-subtotal")).toHaveText("Subtotal: R$ 10,00");
  await expect(page.getByTestId("nfe-total-produtos")).toHaveText("R$ 10,00");
  await expect(page.getByTestId("nfe-total-nota")).toHaveText("R$ 14,50");
  await expect(resumo).toContainText("Frete");
  await expect(resumo).toContainText("R$ 4,50");

  // Editar quantidade e desconto recalcula na hora; o desconto entra no
  // subtotal e a linha informativa não é subtraída de novo.
  await page.getByLabel("Qtd.").fill("2");
  await expect(page.getByTestId("nfe-item-subtotal")).toHaveText("Subtotal: R$ 20,00");
  await expect(page.getByTestId("nfe-total-produtos")).toHaveText("R$ 20,00");
  await expect(page.getByTestId("nfe-total-nota")).toHaveText("R$ 24,50");
  await page.getByLabel("Desconto (%)").fill("10");
  await expect(page.getByTestId("nfe-item-subtotal")).toHaveText("Subtotal: R$ 18,00");
  await expect(page.getByTestId("nfe-total-produtos")).toHaveText("R$ 18,00");
  await expect(page.getByTestId("nfe-total-nota")).toHaveText("R$ 22,50");
  await expect(resumo).toContainText("Descontos nos itens");
  await expect(resumo).toContainText("R$ 2,00");
  await page.getByLabel("Qtd.").fill("1");
  await page.getByLabel("Desconto (%)").fill("0");
  await expect(page.getByTestId("nfe-item-subtotal")).toHaveText("Subtotal: R$ 10,00");
  await expect(page.getByTestId("nfe-total-produtos")).toHaveText("R$ 10,00");
  await expect(page.getByTestId("nfe-total-nota")).toHaveText("R$ 14,50");
  await expect(resumo).not.toContainText("Descontos nos itens");
  expect(escritasDeRascunho, "editar item/total ao vivo não pode chamar API").toEqual([]);
  expect(chamadasDeEmissao, "editar item/total ao vivo não pode emitir").toEqual([]);
  expect(resumo).toBeVisible();

  // 1. Salvar rascunho (POST) — sem emitir nem validar.
  const salvando = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/v1/fiscal-invoice-drafts") &&
      r.request().method() === "POST" &&
      r.ok(),
    { timeout: 20_000 },
  );
  await page.getByTestId("rascunho-salvar").click();
  const respostaSalvar = await salvando;
  expect(respostaSalvar.ok()).toBe(true);
  const criado = (await respostaSalvar.json()) as { data: { id: string } };
  const rascunhoId = criado.data.id;
  expect(rascunhoId, "POST do rascunho devolveu id").toBeTruthy();
  await expect(page.getByTestId("rascunho-feedback")).toContainText("Rascunho salvo");
  await expect(page.getByTestId("rascunho-feedback")).toContainText(/\d{2}:\d{2}/);
  expect(chamadasDeEmissao, "salvar rascunho não pode chamar /invoices").toEqual([]);

  // 2. Recarregar a página e reabrir a aba: o rascunho está persistido e listado.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: /notas fiscais/i })).toBeVisible({
    timeout: 20_000,
  });
  await page.waitForTimeout(1_200);
  await page.getByRole("button", { name: "NF-e de venda avulsa" }).click();
  const itemDoRascunho = page.getByTestId(`rascunho-item-${rascunhoId}`);
  await expect(itemDoRascunho).toBeVisible({ timeout: 20_000 });
  await expect(itemDoRascunho).toContainText(cliente);
  await expect(itemDoRascunho).toContainText(/Atualizado em/);

  // 3. Retomar restaura cliente, documento, frete e item do formulário avulso.
  await page.getByTestId(`rascunho-retomar-${rascunhoId}`).click();
  await expect(page.locator("#busca-cliente")).toHaveValue(cliente);
  await expect(page.locator("#av-doc")).toHaveValue("11111111111");
  await expect(page.locator("#av-frete")).toHaveValue("450");
  const itemRestaurado = page.getByTestId("nfe-item");
  await expect(itemRestaurado).toBeVisible();
  await expect(itemRestaurado).toContainText(produto);
  if (codigoProduto) await expect(itemRestaurado).toContainText(codigoProduto);
  await expect(itemRestaurado.getByTestId("nfe-item-ncm")).toHaveText("19059090");
  await expect(page.getByLabel("Qtd.")).toHaveValue("1");
  await expect(page.getByLabel("Preço unitário (R$)")).toHaveValue("10");
  await expect(page.getByLabel("Desconto (%)")).toHaveValue("0");
  // Retomar mostra o total imediatamente, sem precisar salvar de novo.
  await expect(page.getByTestId("nfe-resumo-venda")).toBeVisible();
  await expect(page.getByTestId("nfe-item-subtotal")).toHaveText("Subtotal: R$ 10,00");
  await expect(page.getByTestId("nfe-total-produtos")).toHaveText("R$ 10,00");
  await expect(page.getByTestId("nfe-total-nota")).toHaveText("R$ 14,50");
  await expect(page.getByTestId("nfe-resumo-venda")).toContainText("R$ 4,50");

  // 4. Salvar de novo usa PATCH no mesmo rascunho e continua sem emitir.
  const atualizando = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/api/v1/fiscal-invoice-drafts/${rascunhoId}`) &&
      r.request().method() === "PATCH" &&
      r.ok(),
    { timeout: 20_000 },
  );
  await page.getByTestId("rascunho-salvar").click();
  expect((await atualizando).ok()).toBe(true);
  await expect(page.getByTestId("rascunho-feedback")).toContainText("Rascunho salvo");
  expect(chamadasDeEmissao, "salvar rascunho de novo não pode chamar /invoices").toEqual([]);

  // 5. Descartar exige confirmação e remove no servidor.
  const apagando = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/api/v1/fiscal-invoice-drafts/${rascunhoId}`) &&
      r.request().method() === "DELETE",
    { timeout: 20_000 },
  );
  await page.getByTestId(`rascunho-descartar-${rascunhoId}`).click();
  await expect(page.getByRole("dialog")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("rascunho-confirmar-descarte")).toBeVisible();
  await page.getByTestId("rascunho-confirmar-descarte").click();
  expect((await apagando).ok()).toBe(true);
  await expect(page.getByTestId(`rascunho-item-${rascunhoId}`)).toHaveCount(0);

  // Recarregar de novo prova que sumiu do servidor, não só da memória da tela.
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: /notas fiscais/i })).toBeVisible({
    timeout: 20_000,
  });
  await page.waitForTimeout(1_200);
  await page.getByRole("button", { name: "NF-e de venda avulsa" }).click();
  await expect(page.getByTestId("rascunho-lista")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId(`rascunho-item-${rascunhoId}`)).toHaveCount(0);
});
