/**
 * CLIENTE COM CNPJ NO "CRIAR PEDIDO" — sugestão, busca e prova visual.
 *
 * O dono pediu duas coisas na mesma tela: ver o CNPJ junto ao nome/cidade na
 * sugestão do cliente e conseguir pesquisar o cliente pelo CNPJ. Este spec
 * prende o aceite com um contato real da organização de e2e:
 *  - o lote local acha por CNPJ formatado, só dígitos e trecho de 8 dígitos;
 *  - a sugestão mostra nome na 1ª linha e "CNPJ formatado · telefone · Cidade/UF"
 *    na 2ª, com o CNPJ também no nome acessível;
 *  - a busca remota recebe o texto digitado cru em ?search= e, quando o
 *    contato só tem CNPJ em source_metadata.mercos.documento (cnpj nulo), a
 *    sugestão mostra o CNPJ formatado lido de lá — nunca CPF;
 *  - capturas reais em 1440 e 390 com o app rodando.
 *
 * A resposta remota é interceptada só no caso do contato com metadado: o
 * Backend da busca por CNPJ entra em PR próprio; o contrato que este PR prova
 * é o do seletor (texto cru enviado + CNPJ do metadado exibido quando volta).
 */
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";
import { semearPedido, semearProduto } from "./helpers/pedidos";

const creds = lerCreds();
const ORG = (creds as unknown as { org_id: string }).org_id;
const svc = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false } },
);

const CARIMBO = `${Date.now()}`;
const CNPJ_LOCAL = "39053344700180";
const CNPJ_LOCAL_FORMATADO = "39.053.344/7001-80";
const CNPJ_META = "44556677000186";
const CNPJ_META_FORMATADO = "44.556.677/0001-86";
const CNPJ_REMOTO = "77889900000166";
const CNPJ_REMOTO_FORMATADO = "77.889.900/0001-66";
const NOME_LOCAL = `0 CNPJ E2E ${CARIMBO} Mercado Local`;
const NOME_META = `0 CNPJ E2E ${CARIMBO} Empresa Mercos`;
const NOME_REMOTO = `0 CNPJ E2E ${CARIMBO} Empresa Remota`;
let idLocal = "";

test.beforeAll(async () => {
  // Pedidos da execução anterior seguram o contato por FK; limpa antes.
  await svc
    .from("commercial_orders")
    .delete()
    .eq("organization_id", ORG)
    .like("cliente_nome", "0 CNPJ E2E%");
  await svc
    .from("contacts")
    .delete()
    .eq("organization_id", ORG)
    .like("display_name", "0 CNPJ E2E%");
  const { data: inseridos, error } = await svc.from("contacts").insert([
    {
      organization_id: ORG,
      display_name: NOME_LOCAL,
      name: NOME_LOCAL,
      fantasia: null,
      tipo_pessoa: "J",
      cnpj: CNPJ_LOCAL,
      phone_number: "+5547999999999",
      cidade: "Mafra",
      uf: "SC",
      source: "manual",
      source_metadata: {},
    },
    {
      organization_id: ORG,
      display_name: NOME_META,
      name: NOME_META,
      fantasia: null,
      tipo_pessoa: "J",
      cnpj: null,
      source_metadata: { mercos: { documento: CNPJ_META } },
      phone_number: "+5547988887777",
      cidade: "Canoinhas",
      uf: "SC",
      source: "mercos",
    },
  ])
    .select("id, display_name");
  expect(error, "semear contatos com CNPJ").toBeNull();
  idLocal =
    (inseridos ?? []).find((c) => c.display_name === NOME_LOCAL)?.id ?? "";
  expect(idLocal, "id do contato local semeado").not.toBe("");
});

test.afterAll(async () => {
  await svc
    .from("commercial_orders")
    .delete()
    .eq("organization_id", ORG)
    .like("cliente_nome", "0 CNPJ E2E%");
  await svc
    .from("contacts")
    .delete()
    .eq("organization_id", ORG)
    .like("display_name", "0 CNPJ E2E%");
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

test("cliente no Criar pedido: sugestão com CNPJ/cidade e busca por CNPJ", async ({ page }) => {
  test.setTimeout(180_000);
  await abrir(page);
  const campo = page.locator("#busca-cliente");

  // 1. Lote local: CNPJ formatado, só dígitos e trecho de 8 dígitos acham o
  // mesmo contato. A sugestão traz o CNPJ formatado, o telefone e a cidade/UF.
  for (const termo of [CNPJ_LOCAL_FORMATADO, CNPJ_LOCAL, "39.053.344", "39053344"]) {
    await campo.fill(termo);
    const opcao = page.getByRole("button", { name: new RegExp(NOME_LOCAL) }).first();
    await expect(opcao, termo).toBeVisible({ timeout: 15_000 });
    await expect(opcao).toContainText(`CNPJ ${CNPJ_LOCAL_FORMATADO}`);
    await expect(opcao).toContainText("+5547999999999");
    await expect(opcao).toContainText("Mafra/SC");
    const texto = (await opcao.textContent())?.trim() ?? "";
    expect(texto.startsWith(NOME_LOCAL), "nome deve abrir o textContent").toBe(true);
    const rotulo = (await opcao.getAttribute("aria-label")) ?? "";
    expect(rotulo).toContain(NOME_LOCAL);
    expect(rotulo).toContain(`CNPJ ${CNPJ_LOCAL_FORMATADO}`);
    expect(rotulo).toContain("+5547999999999");
    expect(rotulo).toContain("Mafra/SC");
  }

  // 1b. Contato do Mercos com cnpj nulo e CNPJ só em source_metadata: o
  // servidor resolve o documento e manda só o CNPJ seguro para o seletor.
  for (const termo of [CNPJ_META_FORMATADO, CNPJ_META, "44.556.677", "44556677"]) {
    await campo.fill(termo);
    const opcao = page.getByRole("button", { name: new RegExp(NOME_META) }).first();
    await expect(opcao, termo).toBeVisible({ timeout: 15_000 });
    await expect(opcao).toContainText(`CNPJ ${CNPJ_META_FORMATADO}`);
    await expect(opcao).toContainText("Canoinhas/SC");
    const texto = (await opcao.textContent())?.trim() ?? "";
    expect(texto.startsWith(NOME_META), "nome deve abrir o textContent").toBe(true);
  }

  // 2. Busca remota: o termo vai cru (com pontuação) em ?search= e um contato
  // que só tem CNPJ em source_metadata.mercos.documento aparece formatado.
  let searchRecebido: string | null = null;
  await page.route("**/api/v1/contacts?search=*", async (route) => {
    const url = new URL(route.request().url());
    searchRecebido = url.searchParams.get("search");
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: [
          {
            id: `remoto-${CARIMBO}`,
            organization_id: ORG,
            name: NOME_REMOTO,
            display_name: NOME_REMOTO,
            fantasia: null,
            phone_number: "+5547988887777",
            email: null,
            cidade: "Canoinhas",
            uf: "SC",
            cnpj: null,
            tipo_pessoa: "J",
            source_metadata: { mercos: { documento: CNPJ_REMOTO } },
          },
        ],
        meta: {},
      }),
    });
  });

  await campo.fill(CNPJ_REMOTO_FORMATADO);
  const opcaoRemota = page.getByRole("button", { name: new RegExp(NOME_REMOTO) }).first();
  await expect(opcaoRemota).toBeVisible({ timeout: 15_000 });
  await expect(opcaoRemota).toContainText(`CNPJ ${CNPJ_REMOTO_FORMATADO}`);
  await expect(opcaoRemota).toContainText("Canoinhas/SC");
  expect(searchRecebido, "a busca remota recebe o texto digitado cru").toBe(
    CNPJ_REMOTO_FORMATADO,
  );

  // 3. Prova visual real nas duas larguras, com o contato local achado pelo CNPJ:
  // sugestão com CNPJ/cidade e, após escolher, o estado selecionado mantendo
  // CNPJ formatado e Cidade/UF abaixo do campo (sem overflow horizontal).
  for (const [largura, altura] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width: largura, height: altura });
    await campo.fill(CNPJ_LOCAL_FORMATADO);
    const opcao = page.getByRole("button", { name: new RegExp(NOME_LOCAL) }).first();
    await expect(opcao).toBeVisible({ timeout: 15_000 });
    const captura = test.info().outputPath(`cliente-cnpj-${largura}.png`);
    await page.screenshot({ path: captura, fullPage: true });
    await test.info().attach(`cliente-cnpj-${largura}`, {
      path: captura,
      contentType: "image/png",
    });

    await opcao.click();
    await expect(campo).toHaveValue(NOME_LOCAL);
    const selecionado = page.locator("[data-cliente-selecionado]");
    await expect(selecionado).toHaveText(`CNPJ ${CNPJ_LOCAL_FORMATADO} · Mafra/SC`);
    await expect(campo).toHaveAttribute("aria-describedby", "cliente-selecionado-dados");
    const semOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 1,
    );
    expect(semOverflow, `sem overflow horizontal em ${largura}`).toBe(true);
    const capturaSelecionado = test.info().outputPath(`cliente-selecionado-${largura}.png`);
    await page.screenshot({ path: capturaSelecionado, fullPage: true });
    await test.info().attach(`cliente-selecionado-${largura}`, {
      path: capturaSelecionado,
      contentType: "image/png",
    });
  }
});

test("Trocar cliente na ficha do pedido: sugestão com CNPJ/cidade e busca por CNPJ", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await loginComoAdmin(page, creds);
  const produtoId = await semearProduto(page, `0 CNPJ E2E ${CARIMBO} Produto`);
  const pedido = await semearPedido(page, `0 CNPJ E2E ${CARIMBO} Pedido`, {
    produtoId,
    contactId: idLocal,
  });
  await page.goto(`/app/pedidos/${pedido.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 30_000 });

  await page.getByRole("button", { name: "Trocar cliente" }).click();
  const busca = page.getByPlaceholder(/Buscar cliente/);
  for (const [largura, altura] of [
    [1440, 900],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width: largura, height: altura });
    await busca.fill(CNPJ_LOCAL_FORMATADO);
    const opcao = page.getByRole("button", { name: new RegExp(NOME_LOCAL) }).first();
    await expect(opcao).toBeVisible({ timeout: 15_000 });
    await expect(opcao).toContainText(`CNPJ ${CNPJ_LOCAL_FORMATADO}`);
    await expect(opcao).toContainText("+5547999999999");
    await expect(opcao).toContainText("Mafra/SC");
    const semOverflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth <= window.innerWidth + 1 &&
        document.body.scrollWidth <= window.innerWidth + 1,
    );
    expect(semOverflow, `sem overflow horizontal em ${largura}`).toBe(true);
    const captura = test.info().outputPath(`trocar-cliente-cnpj-${largura}.png`);
    await page.screenshot({ path: captura, fullPage: true });
    await test.info().attach(`trocar-cliente-cnpj-${largura}`, {
      path: captura,
      contentType: "image/png",
    });
  }
});
