import { expect, test } from "@playwright/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";
import {
  rotuloDoPedido,
  semearPedido,
  semearPedidosEmFila,
  semearProduto,
} from "./helpers/pedidos";

test.setTimeout(300_000);

/**
 * PAINEL "ADICIONAR PEDIDOS" — BUSCA E PÁGINA NO SERVIDOR.
 *
 * O defeito de produção: numa fila de 528 elegíveis, o painel pegava os 50
 * mais novos e filtrava em memória. O pedido 61º (19740) e o 51º (19768) não
 * existiam nessa página, então digitar o número não achava nada.
 *
 * Aqui a fila é isolada por um prefixo único e tem 61 pedidos: o alvo é o
 * PRIMEIRO semeado (o mais antigo do lote), que não cabe nos 50 mais novos.
 * A prova é o número aparecer depois da busca, com total e página escritos.
 */
const TOTAL = 61;
const PREFIXO = `PainelBusca ${Date.now()}`;

test("painel acha pedido fora dos 50 e escreve total e página", async ({ page }) => {
  await loginComoAdmin(page, lerCreds());
  const produtoId = await semearProduto(page, `Produto ${PREFIXO}`);

  // O pedido de controle é o que dá à carga um dono; os 61 ficam elegíveis.
  const controle = await semearPedido(page, `Controle ${PREFIXO}`, { produtoId });
  const criar = await page.request.post("/api/v1/shipments", {
    data: { order_ids: [controle.id] },
  });
  expect(criar.status(), "não deu para criar a carga").toBe(201);
  const cargaId = ((await criar.json()) as { data: { id: string } }).data.id;

  const { numeros } = await semearPedidosEmFila(page, PREFIXO, TOTAL, { concorrencia: 8 });
  expect(numeros).toHaveLength(TOTAL);
  // O MENOR número é o primeiro criado (a numeração é sequencial): é ele que
  // fica fora dos 50 mais novos, independentemente da ordem de conclusão dos
  // POSTs paralelos.
  const alvo = Math.min(...numeros);
  const rotuloAlvo = rotuloDoPedido(alvo);

  await page.goto(`/app/expedicao/${cargaId}`);
  await page.getByText("Adicionar pedidos", { exact: true }).click();
  const painel = page.getByTestId("painel-pedidos-disponiveis");
  await expect(painel).toBeVisible({ timeout: 30_000 });
  await expect(painel.getByTestId("painel-pedidos-total")).toContainText("página 1 de", {
    timeout: 30_000,
  });

  // O alvo é mais antigo que os 50 da primeira página: o filtro em memória
  // nunca o teria. A busca do servidor tem de trazê-lo.
  await expect(painel.locator("li").filter({ hasText: rotuloAlvo })).toHaveCount(0);

  const busca = painel.getByLabel("Buscar pedido disponível");
  await busca.fill(String(alvo));
  await busca.press("Enter");

  const linha = painel.locator("li").filter({ hasText: rotuloAlvo });
  await expect(linha).toBeVisible({ timeout: 20_000 });
  await expect(linha.getByRole("checkbox")).toBeEnabled();
  await expect(painel.getByTestId("painel-pedidos-total")).toContainText("1 de 1 pedidos");
  await expect(painel.getByTestId("painel-pedidos-total")).toContainText("página 1 de 1");

  // Número que não existe: a tela diz que não achou, não deixa o vazio mudo.
  await busca.fill("999999999");
  await busca.press("Enter");
  await expect(painel.getByText("Nenhum pedido com esse termo.")).toBeVisible({
    timeout: 20_000,
  });
  await expect(painel.getByTestId("painel-pedidos-total")).toContainText("0 de 0 pedidos");

  // Limpar volta à fila inteira, com a página escrita.
  await painel.getByRole("button", { name: "Limpar busca" }).click();
  await expect(painel.getByTestId("painel-pedidos-total")).not.toContainText("0 de 0", {
    timeout: 20_000,
  });
});

test("filtro por status vai ao servidor e volta à página 1", async ({ page }) => {
  await loginComoAdmin(page, lerCreds());
  const carimbo = Date.now();
  const produtoId = await semearProduto(page, `Produto Status ${carimbo}`);

  const controle = await semearPedido(page, `Controle Status ${carimbo}`, { produtoId });
  const criar = await page.request.post("/api/v1/shipments", {
    data: { order_ids: [controle.id] },
  });
  expect(criar.status(), "não deu para criar a carga").toBe(201);
  const cargaId = ((await criar.json()) as { data: { id: string } }).data.id;

  const aprovado = await semearPedido(page, `Aprovado ${carimbo}`, { produtoId });
  const concluido = await semearPedido(page, `Concluido ${carimbo}`, {
    produtoId,
    status: "concluido",
  });

  await page.goto(`/app/expedicao/${cargaId}`);
  await page.getByText("Adicionar pedidos", { exact: true }).click();
  const painel = page.getByTestId("painel-pedidos-disponiveis");
  await expect(painel).toBeVisible({ timeout: 30_000 });

  const linhaAprovado = painel.locator("li").filter({ hasText: rotuloDoPedido(aprovado.numero) });
  const linhaConcluido = painel.locator("li").filter({ hasText: rotuloDoPedido(concluido.numero) });
  await expect(linhaAprovado).toBeVisible({ timeout: 20_000 });

  await painel.getByLabel("Filtrar por status").selectOption("concluido");
  await expect(linhaConcluido).toBeVisible({ timeout: 20_000 });
  await expect(linhaAprovado).toHaveCount(0);
  await expect(painel.getByTestId("painel-pedidos-total")).toContainText("página 1 de");
});
