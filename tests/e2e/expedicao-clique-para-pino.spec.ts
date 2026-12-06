import { expect, test, type Locator, type Page } from "@playwright/test";

import { criarCargaComPinos, type ParadaComPino } from "./helpers/carga-com-pinos";
import { lerCreds } from "./helpers/login-admin";

test.setTimeout(300_000);

/**
 * CLICAR NA PARADA LEVA O MAPA AO PINO — medido, não olhado.
 *
 * O gate lê `data-centro`/`data-zoom` do container do mapa e o retângulo do
 * marcador no DOM: não usa API interna da biblioteca. Cobre clique, Enter,
 * Espaço, foco, `prefers-reduced-motion`, parada sem coordenada e re-render.
 * A carga de 28 paradas fica no spec `-28`, que roda em critical/full.
 */

async function abrir(page: Page, cargaId: string, total: number): Promise<void> {
  await page.goto(`/app/expedicao/${cargaId}/rota`);
  await expect(page.locator("#bancada-lista")).toBeVisible({ timeout: 120_000 });
  await expect(page.locator("#bancada-lista [data-chave]")).toHaveCount(total, {
    timeout: 120_000,
  });
}

function item(page: Page, cliente: string): Locator {
  return page.locator("#bancada-lista [data-chave]").filter({ hasText: cliente }).first();
}

/** Distância da ponta do pino ao centro do CANVAS do mapa (px). */
async function distanciaAoCentro(page: Page, chave: string): Promise<number | null> {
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

async function camera(page: Page): Promise<{ centro: string; zoom: number }> {
  return page.locator("#etapa-mapa .maplibregl-map").evaluate((el) => ({
    centro: (el as HTMLElement).dataset.centro ?? "",
    zoom: Number((el as HTMLElement).dataset.zoom ?? 0),
  }));
}

async function esperarCamera(
  page: Page,
  parada: ParadaComPino,
  timeout = 10_000,
): Promise<{ centro: string; zoom: number }> {
  // O zoom inicial pode já ser 15 (fit de carga curta); o que prova o clique é
  // o PINO chegar ao centro. E `data-centro` é escrito no `move`: espera a
  // condição ficar ESTÁVEL (três leituras seguidas no alvo), em vez de dormir
  // um tempo fixo e ler no meio do ajuste do popup.
  await expect
    .poll(async () => (await distanciaAoCentro(page, parada.chave)) ?? Number.POSITIVE_INFINITY, {
      timeout,
    })
    .toBeLessThanOrEqual(40);

  let estaveis = 0;
  let anterior = "";
  await expect
    .poll(
      async () => {
        const cur = await camera(page);
        const [lng, lat] = cur.centro.split(",").map(Number);
        const noAlvo =
          Math.abs((lng ?? 0) - (parada.longitude ?? 0)) < 0.0005 &&
          Math.abs((lat ?? 0) - (parada.latitude ?? 0)) < 0.0005 &&
          cur.zoom >= 15;
        estaveis = noAlvo && cur.centro === anterior ? estaveis + 1 : 0;
        anterior = cur.centro;
        return estaveis >= 3;
      },
      { timeout, intervals: [250] },
    )
    .toBe(true);
  return camera(page);
}
function assertCentro(cur: { centro: string; zoom: number }, parada: ParadaComPino): void {
  expect(cur.zoom, "zoom do mapa abaixo de 15").toBeGreaterThanOrEqual(15);
  const [lng, lat] = cur.centro.split(",").map(Number);
  expect(Math.abs((lng ?? 0) - (parada.longitude ?? 0)), "centro lng longe do pino").toBeLessThan(
    0.0005,
  );
  expect(Math.abs((lat ?? 0) - (parada.latitude ?? 0)), "centro lat longe do pino").toBeLessThan(
    0.0005,
  );
}

test.beforeEach(async ({ page }) => {
  const creds = lerCreds();
  await page.goto("/login");
  await page.locator("#email").fill(creds.users.manager!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/app\//, { timeout: 60_000 });
});

test("clique, teclado, reduce, sem coordenada e re-render", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { id, paradas } = await criarCargaComPinos(page, 2, 1);
  expect(paradas).toHaveLength(3);
  const comPinoArr = paradas.filter((p) => p.comCoordenada);
  const semPinoArr = paradas.filter((p) => !p.comCoordenada);
  // O retorno inteiro vai na mensagem: a falha antiga era `semPino undefined`,
  // que não dizia se faltou parada, se a terceira herdou pino da memória de
  // `endereco_entradas` ou se o GET /rota devolveu outra forma.
  expect(comPinoArr, `GET /rota: ${JSON.stringify(paradas)}`).toHaveLength(2);
  expect(semPinoArr, `GET /rota: ${JSON.stringify(paradas)}`).toHaveLength(1);
  const comPino = comPinoArr[0]!;
  const segundoPino = comPinoArr[1]!;
  const semPino = semPinoArr[0]!;
  // A parada sem pino é uma fixture deliberada (rua/cidade únicas e cidade
  // inexistente). O motivo tem de ser explícito; "sem coordenada" sozinho não
  // distingue endereço pendente de pino que a memória emprestou de outra carga.
  expect(semPino.geo_status, `GET /rota: ${JSON.stringify(paradas)}`).toMatch(
    /^(pendente|nao_encontrado)$/,
  );
  expect(semPino.geo_motivo ?? "", `GET /rota: ${JSON.stringify(paradas)}`).toMatch(
    /Aguardando geocodificação|Não localizado/,
  );

  await abrir(page, id, 3);

  // (a) clique centraliza em zoom de rua e abre o balão.
  await item(page, comPino.cliente).click();
  const depoisDoClique = await esperarCamera(page, comPino);
  assertCentro(depoisDoClique, comPino);
  expect(await distanciaAoCentro(page, comPino.chave)).toBeLessThanOrEqual(40);
  await expect(page.locator(".maplibregl-popup-content")).toContainText(comPino.cliente);

  // (b) Enter e Espaço no item fazem o mesmo e o foco NÃO vai para o balão.
  const segundo = item(page, segundoPino.cliente);
  await segundo.focus();
  await page.keyboard.press("Enter");
  const porEnter = await esperarCamera(page, segundoPino);
  assertCentro(porEnter, segundoPino);
  expect(await paginaAtivaTemChave(page)).toBe(segundoPino.chave);

  await item(page, comPino.cliente).focus();
  await page.keyboard.press("Space");
  const porEspaco = await esperarCamera(page, comPino);
  assertCentro(porEspaco, comPino);
  expect(await paginaAtivaTemChave(page)).toBe(comPino.chave);

  // (c) reduce: salto, sem voo; mede imediatamente.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const outroItem = item(page, segundoPino.cliente);
  await outroItem.click();
  // Prova do CAMINHO, não do relógio da máquina: o mapa marca "salto" quando
  // prefere-reduced-motion usa `jumpTo`; "voo" reprova mesmo que termine.
  await expect
    .poll(
      () =>
        page
          .locator("#etapa-mapa .maplibregl-map")
          .evaluate((el) => (el as HTMLElement).dataset.movimento ?? ""),
      { timeout: 3_000 },
    )
    .toBe("salto");
  const reduzido = await esperarCamera(page, segundoPino);
  expect(reduzido.zoom, "reduce não saltou para o zoom de rua").toBeGreaterThanOrEqual(15);
  expect(await distanciaAoCentro(page, segundoPino.chave)).toBeLessThanOrEqual(40);

  // (e) re-render não move a câmera: recolher a lista muda estado, não seleção.
  const antesDoRecolher = await camera(page);
  const recolher = page.getByRole("button", { name: "Recolher lista" });
  if (await recolher.isVisible().catch(() => false)) {
    await recolher.click();
    await page.waitForTimeout(500);
    const depoisDoRecolher = await camera(page);
    expect(depoisDoRecolher.centro, "re-render moveu o centro").toBe(antesDoRecolher.centro);
    expect(depoisDoRecolher.zoom, "re-render mudou o zoom").toBe(antesDoRecolher.zoom);
  }

  // A lista pode ter sido recolhida no teste de re-render; o item sem pino
  // precisa estar visível para o clique/foco.
  const mostrarLista = page.getByRole("button", { name: "Mostrar lista" });
  if (await mostrarLista.isVisible().catch(() => false)) {
    await mostrarLista.click();
    await page.waitForTimeout(300);
  }

  // (d) sem coordenada: mapa não muda e o foco vai para a linha do bloco.
  const antesDoSemPino = await camera(page);
  await item(page, semPino.cliente).click();
  await page.waitForTimeout(500);
  const depoisDoSemPino = await camera(page);
  expect(depoisDoSemPino.centro, "parada sem coordenada moveu o mapa").toBe(antesDoSemPino.centro);
  expect(depoisDoSemPino.zoom).toBe(antesDoSemPino.zoom);
  expect(await paginaAtivaTemChaveFora(page)).toBe(semPino.chave);
});

test("390: clique centraliza o pino com a lista fechada", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { id, paradas } = await criarCargaComPinos(page, 1, 0);
  const parada = paradas[0]!;
  await abrir(page, id, 1);

  await item(page, parada.cliente).click();
  await page.getByTestId("alternar-mapa").click();
  const cur = await esperarCamera(page, parada);
  expect(cur.zoom).toBeGreaterThanOrEqual(15);
  expect(await distanciaAoCentro(page, parada.chave)).toBeLessThanOrEqual(40);
});

async function paginaAtivaTemChave(page: Page): Promise<string | null> {
  return page.evaluate(() => document.activeElement?.getAttribute("data-chave") ?? null);
}

async function paginaAtivaTemChaveFora(page: Page): Promise<string | null> {
  return page.evaluate(() => document.activeElement?.getAttribute("data-chave-fora") ?? null);
}
