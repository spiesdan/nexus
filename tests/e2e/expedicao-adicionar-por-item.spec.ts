import { expect, test } from "@playwright/test";

import {
  placaDoCarimbo,
  preencherEquipeNaNovaCarga,
  semearContatoComEndereco,
} from "./helpers/expedicao";
import { lerCreds, loginComoAdmin } from "./helpers/login-admin";
import { rotuloDoPedido, semearPedido, semearProduto } from "./helpers/pedidos";

test.setTimeout(300_000);
test.use({ viewport: { width: 390, height: 844 } });

/**
 * A2 — ADICIONAR O PEDIDO MARCADO NA PRÓPRIA LINHA (390).
 *
 * Medido em 28/11/2026: o botão de adicionar só existia no rodapé do painel
 * de disponíveis. Em carga longa, marcar o pedido do topo e incluí-lo exigia
 * rolar a lista inteira até o fim. Aqui se mede o caminho novo, no viewport
 * em que o defeito dói: marcar o único resultado (topo), clicar em
 * "Adicionar" na própria linha — visível e alcançável sem rolar — e provar
 * que o pedido entra na carga com UM POST.
 */
test("painel: adiciona o pedido marcado na própria linha, sem descer até o rodapé", async ({
  page,
}) => {
  const carimbo = Date.now();
  const sufixo = String(carimbo).slice(-6);
  await loginComoAdmin(page, lerCreds());

  const produtoId = await semearProduto(page, `Produto A2 Linha ${sufixo}`);
  const clienteNaCarga = `Cliente A2 Carga ${sufixo}`;
  const contatoNaCarga = await semearContatoComEndereco(page, clienteNaCarga);
  const pedidoNaCarga = await semearPedido(page, clienteNaCarga, {
    produtoId,
    contactId: contatoNaCarga,
  });

  const clienteDisponivel = `Cliente A2 Disponível ${sufixo}`;
  const contatoDisponivel = await semearContatoComEndereco(page, clienteDisponivel);
  const pedidoDisponivel = await semearPedido(page, clienteDisponivel, {
    produtoId,
    contactId: contatoDisponivel,
  });
  const numeroDisponivel = rotuloDoPedido(pedidoDisponivel.numero);

  // Carga MONTANDO com o primeiro pedido.
  await page.goto("/app/expedicao");
  await page.getByRole("link", { name: "Nova carga" }).click();
  await page.waitForURL(/\/app\/expedicao\/nova$/);
  await page
    .locator("label")
    .filter({ hasText: rotuloDoPedido(pedidoNaCarga.numero) })
    .getByRole("checkbox")
    .check();
  await preencherEquipeNaNovaCarga(page, {
    placa: placaDoCarimbo(carimbo),
    motorista: `Motorista A2 ${sufixo}`,
  });
  await page.getByRole("button", { name: /^Confirmar carga/ }).click();
  await page.waitForURL(/\/app\/expedicao\/[0-9a-f-]+$/, { timeout: 30_000 });

  // O painel começa recolhido: é o caminho real da operação.
  await page.getByText("Adicionar pedidos", { exact: true }).click();
  const painel = page.getByTestId("painel-pedidos-disponiveis");
  await expect(painel).toBeVisible({ timeout: 20_000 });

  // Busca pelo número: o pedido vira o ÚNICO resultado — topo da lista.
  await painel.getByLabel("Buscar pedido disponível").fill(numeroDisponivel);
  const linha = painel.locator("li").filter({ hasText: numeroDisponivel });
  await expect(linha.getByRole("checkbox")).toBeVisible({ timeout: 20_000 });
  await linha.getByRole("checkbox").check();

  const botao = linha.getByTestId(`adicionar-pedido-${pedidoDisponivel.id}`);
  await expect(botao, "o botão tem de estar na linha marcada, não só no rodapé").toBeVisible();
  // A prova do "sem rolar": o botão está dentro da viewport de 390×844.
  await expect(botao).toBeInViewport();
  // Evidência visual para o QA: a linha marcada com a ação ao lado.
  await page.screenshot({
    path: test.info().outputPath("a2-painel-adicionar-390.png"),
    fullPage: false,
  });

  let posts = 0;
  page.on("request", (req) => {
    if (
      req.method() === "POST" &&
      /\/api\/v1\/shipments\/[0-9a-f-]+\/orders$/.test(new URL(req.url()).pathname)
    ) {
      posts += 1;
    }
  });

  const rolagemAntes = await page.evaluate(() => window.scrollY);
  await botao.click();
  await expect(painel).not.toContainText(numeroDisponivel, { timeout: 30_000 });
  const rolagemDepois = await page.evaluate(() => window.scrollY);

  // Um clique = um POST; o lote continua existindo no rodapé, intacto.
  expect(posts, "o botão da linha dispara um único POST").toBe(1);
  // O clique não rolou a página para alcançar o botão.
  expect(Math.abs(rolagemDepois - rolagemAntes)).toBeLessThanOrEqual(2);
  await expect(page.getByText("Paradas (2)")).toBeVisible({ timeout: 20_000 });
});
