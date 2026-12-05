import { expect, test, type Page } from "@playwright/test";

import { criarCargaComPinos } from "./helpers/carga-com-pinos";
import { lerCreds } from "./helpers/login-admin";

test.setTimeout(300_000);

/**
 * CLIQUE COM 28 PINOS — o caso que o dono vê na Carga 062.
 *
 * Fica fora do smoke (cria 28 pedidos e 28 pinos manuais); roda em critical e
 * full. Mede o tempo do clique até o fim do movimento e centraliza em zoom de
 * rua, sem olho e sem API interna do mapa.
 */
test.beforeEach(async ({ page }) => {
  const creds = lerCreds();
  await page.goto("/login");
  await page.locator("#email").fill(creds.users.manager!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/app\//, { timeout: 60_000 });
});

async function distancia(page: Page, chave: string): Promise<number | null> {
  return page.evaluate((chaveParada) => {
    const canvas = document.querySelector<HTMLElement>("#etapa-mapa .maplibregl-canvas");
    const alvo = document.querySelector<HTMLElement>(
      `.maplibregl-marker:has([data-chave="${CSS.escape(chaveParada)}"])`,
    );
    if (!canvas || !alvo) return null;
    const c = canvas.getBoundingClientRect();
    const m = alvo.getBoundingClientRect();
    return Math.hypot(
      c.x + c.width / 2 - (m.x + m.width / 2),
      c.y + c.height / 2 - (m.y + m.height),
    );
  }, chave);
}

test("28 pinos: clique responde e centraliza", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { id, paradas } = await criarCargaComPinos(page, 28, 0);
  expect(paradas).toHaveLength(28);
  await page.goto(`/app/expedicao/${id}/rota`);
  await expect(page.locator("#bancada-lista")).toBeVisible({ timeout: 120_000 });
  await expect(page.locator("#bancada-lista [data-chave]")).toHaveCount(28, {
    timeout: 120_000,
  });

  const tempos: number[] = [];
  for (const indice of [0, 13, 27]) {
    const parada = paradas[indice]!;
    const linha = page.locator("#bancada-lista [data-chave]").filter({ hasText: parada.cliente });
    const inicio = Date.now();
    await linha.first().click();
    await expect
      .poll(async () => (await distancia(page, parada.chave)) ?? Number.POSITIVE_INFINITY, {
        timeout: 10_000,
      })
      .toBeLessThanOrEqual(40);
    await expect
      .poll(
        async () =>
          Number(
            await page
              .locator("#etapa-mapa .maplibregl-map")
              .evaluate((el) => (el as HTMLElement).dataset.zoom ?? 0),
          ),
        { timeout: 10_000 },
      )
      .toBeGreaterThanOrEqual(15);
    await page.waitForTimeout(150);
    tempos.push(Date.now() - inicio);

    const dist = await distancia(page, parada.chave);
    expect(dist, `pino ${indice} fora do DOM`).not.toBeNull();
    expect(dist!, `pino ${indice} longe do centro`).toBeLessThanOrEqual(40);
  }

  const ordenados = [...tempos].sort((a, b) => a - b);
  const p95 = ordenados[Math.floor(ordenados.length * 0.95)] ?? ordenados.at(-1) ?? 0;
  test.info().annotations.push({
    type: "p95-clique-ao-fim",
    description: `${p95} ms (${tempos.join(", ")} ms)`,
  });
  expect(p95, "clique ao fim do movimento acima de 5 s").toBeLessThanOrEqual(5_000);
});
