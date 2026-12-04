import { expect, test } from "@playwright/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";
import { semearContato, semearPedido, semearProduto } from "./helpers/pedidos";

/**
 * CAPTURA DO ESTADO "PARADAS SEM COORDENADA" (PR #1019).
 *
 * Prova visual do F1 da repaginação da aba Rotas: com paradas na lista e
 * nenhuma localizada, o mapa diz "0 de 2 no mapa" e não "Nenhuma parada no
 * mapa". Roda no ambiente de e2e (Supabase local + app), não em produção.
 *
 * Não está registrado nas suítes de propósito: é ferramenta de captura, roda
 * sob demanda e grava em `evidence/repaginacao-rota/`.
 *
 *   E2E_BASE_URL=http://localhost:<porta> pnpm exec playwright test \
 *     tests/e2e/captura-mapa-vazio.spec.ts --project=chromium
 */
test.setTimeout(300_000);

test("captura 0 de N no mapa em 1440 e 390", async ({ page }) => {
  await loginComoAdmin(page, lerCreds());

  // Duas paradas com endereço (default do semearPedido) mas SEM coordenada:
  // continuam na lista e ficam fora do mapa. O gate de endereço impede que a
  // captura use pedido sem endereço, que é justamente o PED-19831.
  const carimbo = Date.now();
  const sufixo = String(carimbo).slice(-6);
  const produtoId = await semearProduto(page, `Produto Sem Coord ${sufixo}`);
  const pedidos = [];
  for (const letra of ["A", "B"]) {
    const nome = `Cliente Sem Coord ${letra} ${sufixo}`;
    const contato = await semearContato(page, nome);
    pedidos.push(await semearPedido(page, nome, { produtoId, contactId: contato }));
  }

  const criou = await page.request.post("/api/v1/shipments", {
    data: { order_ids: pedidos.map((p) => p.id) },
  });
  expect(criou.status(), await criou.text()).toBe(201);
  const carga = ((await criou.json()) as { data: { id: string } }).data;

  await page.goto(`/app/expedicao/${carga.id}/rota`);

  const mensagem = page.getByText("0 de 2 no mapa");
  for (const viewport of [
    { nome: "1440", width: 1440, height: 900 },
    { nome: "390", width: 390, height: 844 },
  ]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    if (viewport.nome === "390") {
      // No celular o mapa é a segunda vista do alternador.
      await page.getByTestId("alternar-mapa").click();
    }
    await expect(mensagem).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(/A lista e a ordem continuam valendo/)).toBeVisible();
    await page.screenshot({
      path: `evidence/repaginacao-rota/mapa-vazio-${viewport.nome}.png`,
      fullPage: true,
    });
  }

  // A lista continua com as duas paradas: o mapa vazio não apaga trabalho.
  await page.getByTestId("alternar-lista").click();
  await expect(page.locator("#bancada-lista [data-chave]")).toHaveCount(2);
});
