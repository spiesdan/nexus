/**
 * BUSCA DE PRODUTO NO "CRIAR PEDIDO" — o caso do dono, no gate de PR.
 *
 * O catálogo real tem 1.196 produtos e 73 com SACO; os 100L existem. A tela
 * procurava a frase inteira e cortava em 8, então "saco lixo 100" não achava
 * nada e "saco" escondia o 100L. Este spec prende o aceite com os nomes e
 * códigos medidos em produção: "saco", "lixo 100", "100 litros" e o leitor de
 * código de barras (613 + Enter), além do vazio com mensagem.
 *
 * Escala: uma massa mínima (5 produtos) e um login, para o custo no smoke ser
 * o de um caso, não o de uma matriz. A limpeza é do afterAll.
 */
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

const creds = lerCreds();
const ORG = (creds as unknown as { org_id: string }).org_id;
const svc = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false } },
);

const CEM_LITROS = [
  { codigo: "613", nome: "SACO DE LIXO 100L C/100 AMARELO" },
  { codigo: "338", nome: "SACO DE LIXO 100L C/100 AZUL" },
  { codigo: "761", nome: "SACO DE LIXO 100L C/100 CINZA" },
  { codigo: "336", nome: "SACO DE LIXO 100L C/100 MARROM" },
  { codigo: "335", nome: "Saco de lixo 100L 100un colorido" },
];

test.beforeAll(async () => {
  // Zoologia de código: os códigos são os de produção. Em CI o banco é fresco;
  // num run local repetido, o afterAll anterior já limpou.
  await svc
    .from("catalog_products")
    .delete()
    .eq("organization_id", ORG)
    .in("codigo", CEM_LITROS.map((p) => p.codigo));
  const { error } = await svc
    .from("catalog_products")
    .insert(
      CEM_LITROS.map((p) => ({
        organization_id: ORG,
        ...p,
        preco_cents: 2590,
        controla_estoque: false,
      })),
    );
  expect(error, "semear os cinco 100L").toBeNull();
});

test.afterAll(async () => {
  await svc
    .from("catalog_products")
    .delete()
    .eq("organization_id", ORG)
    .in("codigo", CEM_LITROS.map((p) => p.codigo));
});

async function abrir(page: Page): Promise<void> {
  await loginComoAdmin(page, creds);
  await page.addInitScript(() => {
    for (let i = window.localStorage.length - 1; i >= 0; i--) {
      const chave = window.localStorage.key(i);
      if (chave?.startsWith("pedido-rascunho")) window.localStorage.removeItem(chave);
    }
  });
  await page.goto("/app/pedidos/novo");
  await expect(page.getByRole("heading", { level: 1, name: /novo pedido/i })).toBeVisible({
    timeout: 25_000,
  });
}

test("busca por palavra-chave acha os 100L, e o código 613 entra com Enter", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await abrir(page);
  const lista = page.locator("#resultados-produto");
  const opcoes = () => lista.getByRole("option");
  const campo = page.locator("#busca-produto");

  async function digitar(termo: string): Promise<void> {
    await campo.fill(termo);
    await expect(opcoes().first()).toBeVisible({ timeout: 20_000 });
  }

  // 1. O termo que o dono digitou e que escondia o 100L.
  await digitar("saco");
  await expect(opcoes().filter({ hasText: "AMARELO" })).toBeVisible();

  // 2/3. Palavra + número, e a frase inteira: o mesmo conjunto de cinco.
  for (const termo of ["lixo 100", "saco lixo 100"]) {
    await digitar(termo);
    for (const p of CEM_LITROS) {
      await expect(opcoes().filter({ hasText: p.nome }), `${termo}: ${p.codigo}`).toBeVisible();
    }
  }

  // 4. Unidade escrita por extenso.
  for (const termo of ["100 litros", "100un", "100 un"]) {
    await digitar(termo);
    await expect(opcoes().filter({ hasText: "AMARELO" }), termo).toBeVisible();
  }

  // 5. Nada casa de verdade: a tela diz isso.
  await campo.fill("zzz nao existe de verdade");
  await expect(page.getByTestId("produto-busca-vazia")).toBeVisible({ timeout: 15_000 });
  await expect(opcoes()).toHaveCount(0);

  // 7. Leitor de código de barras: código exato + Enter lança sem clique.
  await campo.fill("613");
  await campo.press("Enter");
  await expect(page.getByRole("spinbutton", { name: /Quantidade/ }).first()).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByText(/SACO DE LIXO 100L C\/100 AMARELO/).first()).toBeVisible();

  // Prova visual, com a lista aberta no termo do dono.
  await campo.fill("saco lixo 100");
  await expect(opcoes().first()).toBeVisible();
  for (const [largura, altura] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width: largura, height: altura });
    await campo.fill("saco lixo 100");
    await expect(opcoes().first()).toBeVisible();
    await lista.scrollIntoViewIfNeeded();
    const captura = test.info().outputPath(`busca-produto-${largura}.png`);
    await page.screenshot({ path: captura });
    await test.info().attach(`busca-produto-${largura}`, { path: captura, contentType: "image/png" });
  }
});
