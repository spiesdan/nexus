import { expect, test, type Locator, type Page } from "@playwright/test";

import { lerCreds } from "./helpers/login-admin";
import { semearPedido, semearProdutoComoServico } from "./helpers/pedidos";

test.setTimeout(300_000);

/** O caso de 28 paradas semeia 28 pedidos: smoke fica com 1 e vazia. */
const SUITE = process.env.SUITE ?? "smoke";
const RODA_PESADO = SUITE === "critical" || SUITE === "full";

/**
 * A COLUNA DO MAPA NÃO PODE COBRIR A LISTA.
 *
 * Medido ao vivo na 3.10.1: ao rolar a página da rota, a lista e o bloco
 * "Fora do mapa" subiam por cima do mapa. A coluna do mapa tinha altura fixa
 * (`min(lista, viewport - header)`) e, DENTRO dela, o mapa com `min-h-[20rem]`
 * mais o bloco de até 256 px — a soma passava da altura e estourava a coluna.
 *
 * O gate mede RETÂNGULOS, não pixels de print:
 *   - a interseção entre mapa, lista e "Fora do mapa" é zero;
 *   - o mapa nunca fica abaixo do piso (20rem desktop; 50vh celular);
 *   - não há barra horizontal.
 *
 * Ele cobre os três tamanhos que expõem o defeito: 28 paradas (bloco cheio),
 * 1 parada (lista curta) e carga vazia. Os dados são semeados na hora — não
 * dependemos da Carga 062 de produção.
 */

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

function area(a: Box, b: Box): number {
  const largura = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const altura = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return largura * altura;
}

async function caixa(locator: Locator): Promise<Box | null> {
  if (!(await locator.isVisible().catch(() => false))) return null;
  return locator.boundingBox();
}

async function criarCarga(page: Page, quantidade: number): Promise<string> {
  const carimbo = Date.now();
  const produtoId = await semearProdutoComoServico(`Produto SOB ${carimbo}`);
  const pedidos: { id: string }[] = [];
  const lote = 6;
  for (let inicio = 0; inicio < quantidade; inicio += lote) {
    const fatia = Array.from({ length: Math.min(lote, quantidade - inicio) }, (_, k) => inicio + k);
    const criados = await Promise.all(
      fatia.map((i) =>
        semearPedido(page, `Cliente SOB ${carimbo} ${i + 1}`, {
          produtoId,
          // Endereço ÚNICO por pedido: sem isso o agrupamento por destino
          // colapsa os 28 em uma parada e o teste deixa de medir 28.
          enderecoEntrega: `Rua Sem Sobreposição ${i + 1}, ${100 + i} — Centro, Mafra/SC`,
        }),
      ),
    );
    pedidos.push(...criados);
  }

  const criar = await page.request.post("/api/v1/shipments", {
    data: { order_ids: pedidos.map((p) => p.id) },
  });
  expect(criar.status(), "não deu para criar a carga do teste").toBe(201);
  return ((await criar.json()) as { data: { id: string } }).data.id;
}

async function abrirRota(page: Page, cargaId: string, paradas: number): Promise<void> {
  await page.goto(`/app/expedicao/${cargaId}/rota`);
  await expect(page.locator("#bancada-lista")).toBeVisible({ timeout: 120_000 });
  if (paradas > 0) {
    await expect(page.locator("#bancada-lista [data-chave]")).toHaveCount(paradas, {
      timeout: 120_000,
    });
  }
}

async function medirPosicoes(page: Page, quantidade: number): Promise<void> {
  // O retângulo VISÍVEL da lista é o container que rola; o `#bancada-lista`
  // interno tem a altura do conteúdo (maior que a janela de propósito) e
  // compará-lo com o bloco acima daria interseção de um conteúdo recortado.
  const lista = page.getByTestId("bancada-coluna-lista");
  const coluna = lista;
  const mapa = page.locator("#etapa-mapa");
  const fora = page.getByTestId("fora-do-mapa");

  for (const posicao of ["topo", "meio", "fim"] as const) {
    await page.evaluate((p) => {
      const doc = document.documentElement;
      const alvo =
        p === "topo" ? 0 : p === "meio" ? (doc.scrollHeight - innerHeight) / 2 : doc.scrollHeight;
      window.scrollTo(0, alvo);
    }, posicao);
    // A lista também rola no próprio container; medir o fim dela é o caso
    // que o dono viu (a lista subindo por cima do mapa).
    await coluna.evaluate((el, p) => {
      const alvo =
        p === "topo" ? 0 : p === "meio" ? (el.scrollHeight - el.clientHeight) / 2 : el.scrollHeight;
      el.scrollTop = alvo;
    }, posicao);
    await page.waitForTimeout(120);

    const [bLista, bMapa, bFora] = await Promise.all([caixa(lista), caixa(mapa), caixa(fora)]);
    if (bLista && bMapa) {
      expect(area(bLista, bMapa), `${posicao}: lista e mapa se sobrepõem`).toBe(0);
    }
    if (bFora && bMapa) {
      expect(area(bFora, bMapa), `${posicao}: "Fora do mapa" cobre o mapa`).toBe(0);
    }
    if (bFora && bLista) {
      expect(area(bFora, bLista), `${posicao}: "Fora do mapa" cobre a lista`).toBe(0);
    }

    if (bMapa) {
      const minimo = (await page.evaluate(() => innerWidth)) < 1024 ? 0.5 * 844 : 320;
      expect(
        bMapa.height,
        `${posicao}: mapa abaixo do piso (${bMapa.height}px)`,
      ).toBeGreaterThanOrEqual(minimo - 6);
    }

    const rolagem = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth,
    }));
    expect(rolagem.scrollWidth, `${posicao}: barra horizontal`).toBeLessThanOrEqual(
      rolagem.innerWidth + 1,
    );
  }

  // p95 de rolagem: instrumenta rAF, rola a lista por um segundo e mede.
  await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('[data-testid="bancada-coluna-lista"]');
    if (!el) return;
    el.scrollTop = 0;
  });
  const quadros: number[] = [];
  const inicio = Date.now();
  while (Date.now() - inicio < 900) {
    const t0 = await page.evaluate(() => performance.now());
    await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('[data-testid="bancada-coluna-lista"]');
      if (el) el.scrollTop += 37;
    });
    const t1 = await page.evaluate(() => performance.now());
    quadros.push(t1 - t0);
    await page.waitForTimeout(16);
  }
  const validos = quadros.sort((a, b) => a - b);
  const p95 = validos[Math.floor(validos.length * 0.95)] ?? 0;
  test.info().annotations.push({
    type: "p95-rolagem",
    description: `${p95.toFixed(1)} ms (${quantidade} paradas)`,
  });
}

test.beforeEach(async ({ page }) => {
  const creds = lerCreds();
  await page.goto("/login");
  await page.locator("#email").fill(creds.users.manager!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/app\//, { timeout: 60_000 });
});

for (const quantidade of [28, 1, 0]) {
  test(`sem sobreposição — ${quantidade} parada(s), desktop e celular`, async ({ page }) => {
    test.skip(
      quantidade === 28 && !RODA_PESADO,
      "28 paradas semeiam 28 pedidos; smoke roda 1 e vazia",
    );
    const cargaId = await criarCarga(page, quantidade);

    for (const [largura, altura] of [
      [1440, 900],
      [390, 844],
    ] as const) {
      await page.setViewportSize({ width: largura, height: altura });
      await abrirRota(page, cargaId, quantidade);

      if (largura < 1024) {
        // No celular só uma vista aparece por vez: mede a lista (e o bloco) e
        // depois o mapa (e o bloco). Nenhum dos dois pode cobrir o outro.
        await page.getByTestId("alternar-lista").click();
        await medirPosicoes(page, quantidade);
        await page.getByTestId("alternar-mapa").click();
        await medirPosicoes(page, quantidade);
      } else {
        await medirPosicoes(page, quantidade);
      }
    }
  });
}
