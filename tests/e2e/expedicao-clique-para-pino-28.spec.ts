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

test("28 pinos: foco novo cancela o salto atrasado e mantém o pino 27 no centro", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { id, paradas } = await criarCargaComPinos(page, 28, 0);
  expect(paradas).toHaveLength(28);
  await page.goto(`/app/expedicao/${id}/rota`);
  await expect(page.locator("#bancada-lista")).toBeVisible({ timeout: 120_000 });
  await expect(page.locator("#bancada-lista [data-chave]")).toHaveCount(28, {
    timeout: 120_000,
  });

  const tempos: number[] = [];
  const parada = (indice: number) => paradas[indice]!;
  const linhaDe = (indice: number) =>
    page
      .locator("#bancada-lista [data-chave]")
      .filter({ hasText: parada(indice).cliente })
      .first();

  async function centralizar(indice: number): Promise<void> {
    const alvo = parada(indice);
    const inicio = Date.now();
    await linhaDe(indice).click();
    await expect
      .poll(async () => (await distancia(page, alvo.chave)) ?? Number.POSITIVE_INFINITY, {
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
    const dist = await distancia(page, alvo.chave);
    expect(dist, `pino ${indice} fora do DOM`).not.toBeNull();
    expect(dist!, `pino ${indice} longe do centro`).toBeLessThanOrEqual(40);
  }

  // Ponto de partida.
  await centralizar(0);

  // A corrida medida no critical: o foco da 13 tem um fallback de 1200 ms que
  // reabre o balão e agenda o jumpTo. Clicar na 27 ANTES disso (aqui, 300 ms
  // depois) deixa o salto atrasado da 13 para 900 ms depois da 27. É um
  // timing forçado, não uma espera torcida: sem o conserto, o mapa volta para
  // a 13 e o pino 27 fica a 596,27 px do centro. O QA mediu 300 ms como o
  // ponto determinístico (mutado 3/3 failed; com 600 ms, 1/3 ainda escapava).
  //
  // Os dois cliques são disparados dentro da página, no mesmo relógio do
  // fallback. Medir o retorno de `locator.click()` do Playwright colocava o
  // scroll e a checagem de estabilidade do 27 dentro do orçamento de 1200 ms
  // do mapa; no critical da main de 22/12 esse retorno levou 1228 ms sob carga
  // (28 ms acima) sem o mapa ter piorado. Aqui o timer de 300 ms enfileira o
  // clique da 27 antes do fallback de 1200 ms da 13 pela ordem dos timers, e a
  // janela de amostragem abaixo continua cobrindo o salto atrasado inteiro.
  const corrida = await page.evaluate(
    async ({ chave13, chave27 }) => {
      const linha = (chave: string): HTMLButtonElement => {
        const el = document.querySelector<HTMLButtonElement>(
          `#bancada-lista [data-chave="${CSS.escape(chave)}"]`,
        );
        if (!el) throw new Error(`linha ${chave} não está na lista`);
        return el;
      };
      const inicio = Date.now();
      linha(chave13).click();
      await new Promise((resolve) => setTimeout(resolve, 300));
      linha(chave27).click();
      return { inicio, fim: Date.now() };
    },
    { chave13: parada(13).chave, chave27: parada(27).chave },
  );
  expect(
    corrida.fim - corrida.inicio,
    "o clique 27 precisa terminar antes dos 1200 ms da 13",
  ).toBeLessThan(1_200);
  const inicio27 = Date.now();
  await expect
    .poll(async () => (await distancia(page, parada(27).chave)) ?? Number.POSITIVE_INFINITY, {
      timeout: 10_000,
    })
    .toBeLessThanOrEqual(40);
  await page.waitForTimeout(150);
  tempos.push(Date.now() - inicio27);

  // Amostra a janela inteira: a qualquer leitura >40 px reprova. A última
  // amostra passa de 2,6 s, bem depois do jumpTo de 1200 ms da 13.
  const amostras: number[] = [];
  const inicioDaJanela = Date.now();
  const fimDaJanela = inicioDaJanela + 2_600;
  while (Date.now() < fimDaJanela) {
    const d = await distancia(page, parada(27).chave);
    expect(d, `pino 27 fora do DOM durante a janela`).not.toBeNull();
    expect(
      d!,
      `pino 27 saiu do centro ${Date.now() - inicioDaJanela} ms após o clique 13→27`,
    ).toBeLessThanOrEqual(40);
    amostras.push(d!);
    await page.waitForTimeout(100);
  }
  expect(amostras.length, "amostras da janela do salto atrasado").toBeGreaterThanOrEqual(15);

  const ordenados = [...tempos].sort((a, b) => a - b);
  const p95 = ordenados[Math.floor(ordenados.length * 0.95)] ?? ordenados.at(-1) ?? 0;
  test.info().annotations.push({
    type: "p95-clique-ao-fim",
    description: `${p95} ms (${tempos.join(", ")} ms)`,
  });
  expect(p95, "clique ao fim do movimento acima de 5 s").toBeLessThanOrEqual(5_000);
});
