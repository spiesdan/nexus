import { expect, test, type Page, type Request } from "@playwright/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

/**
 * PRODUTOS — F1a/F1b: código automático, EAN e ficha/lista novas contra o
 * contrato 0395 (POST sem `codigo` gera P-000001; PATCH recusa `codigo`; EAN
 * GTIN-8/12/13/14 com dígito verificador, normalizado e único por org).
 *
 * A prova roda em 1440 e 390 com uma sessão só, em produtos próprios:
 *  - o cadastro manual não tem campo Código; o POST não manda `codigo` e a
 *    resposta traz o código gerado, visível na lista (linha/cartão) e na
 *    edição como "Código do produto" somente leitura;
 *  - EAN válido (com separadores) é normalizado e aceito; EAN com dígito
 *    errado vira erro inline no campo antes de qualquer POST; EAN repetido
 *    recebe 409 e vira erro inline no campo com a ficha aberta;
 *  - a busca da tela acha pelo código gerado e pelo EAN (filtro do servidor
 *    em page.tsx), em desktop (tabela + menu Ações) e celular (cartões + menu);
 *  - editar pelo menu Ações, abrir "Mais informações" no Accordion e salvar
 *    não muda o código nem manda `codigo` no PATCH; o nome novo aparece na lista.
 *
 * O código exato não é fixado em P-000001: o contador é por organização e
 * nunca reutiliza número — em banco compartilhado ou rerun o primeiro produto
 * novo pode ser P-000002+. A forma P-0000NN e a igualdade lista/edição/PATCH
 * são o que o teste garante; o valor inicial é coberto no unitário do contrato.
 */
test.setTimeout(420_000);
test.use({ locale: "pt-BR" });

const EAN_GTIN_13 = "7891234567895";
const EAN_GTIN_13_FORMATADO = "789-123 4567895";
const EAN_GTIN_8 = "96385074";
const EAN_INVALIDO = "7891234567890";
const ERRO_EAN_INVALIDO = "Código de barras inválido. Confira os números digitados.";
const ERRO_EAN_DUPLICADO = "Já existe um produto com este código de barras.";

type Cenario = {
  sufixo: string;
  mobile: boolean;
  viewport: { width: number; height: number };
  eanDigitado: string;
  eanGravado: string;
};

type ProdutoCriado = { id: string; codigo: string; ean: string | null };

const CENARIOS: Cenario[] = [
  {
    sufixo: "D",
    mobile: false,
    viewport: { width: 1440, height: 900 },
    eanDigitado: EAN_GTIN_13_FORMATADO,
    eanGravado: EAN_GTIN_13,
  },
  {
    sufixo: "M",
    mobile: true,
    viewport: { width: 390, height: 844 },
    eanDigitado: EAN_GTIN_8,
    eanGravado: EAN_GTIN_8,
  },
];

function itemNaLista(page: Page, codigo: string, mobile: boolean) {
  return page.getByTestId(`${mobile ? "cartao-produto" : "produto"}-${codigo}`);
}

async function esperarProdutoNaLista(page: Page, codigo: string, mobile: boolean) {
  const item = itemNaLista(page, codigo, mobile);
  await expect(item).toBeVisible({ timeout: 20_000 });
  await expect(item.getByText(codigo)).toBeVisible();
  return item;
}

async function buscarNaTela(page: Page, termo: string): Promise<void> {
  await page.locator("#busca-produto").fill(termo);
  await expect
    .poll(() => new URL(page.url()).searchParams.get("busca"), {
      timeout: 10_000,
      message: `a busca da tela não levou ${termo} para a URL`,
    })
    .toBe(termo);
}

async function abrirEdicaoPeloMenu(page: Page, codigo: string, mobile: boolean): Promise<void> {
  const gatilho = page.getByTestId(`${mobile ? "acoes-cartao" : "acoes"}-${codigo}`);
  await expect(gatilho).toBeVisible({ timeout: 20_000 });
  await gatilho.click();

  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Editar produto" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Inativar produto" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Destacar" })).toBeVisible();
  await expect(menu.getByText("Adicionar à tabela de preço")).toBeVisible();

  await menu.getByTestId(`acao-editar-${codigo}`).click();
  await expect(page.getByTestId("form-editar-produto")).toBeVisible({ timeout: 20_000 });
}

async function limparProdutos(page: Page, prefixo: string, ids: string[]): Promise<void> {
  for (const id of ids) {
    await page.request.delete(`/api/v1/products/${id}`).catch(() => undefined);
  }
  const resposta = await page.request
    .get(`/api/v1/products?busca=${encodeURIComponent(prefixo)}&limite=50`)
    .catch(() => null);
  if (!resposta?.ok()) return;
  const corpo = (await resposta.json().catch(() => null)) as {
    data?: Array<{ id: string; nome?: string }>;
  } | null;
  for (const produto of corpo?.data ?? []) {
    if (ids.includes(produto.id)) continue;
    if (typeof produto.nome === "string" && produto.nome.includes(prefixo)) {
      await page.request.delete(`/api/v1/products/${produto.id}`).catch(() => undefined);
    }
  }
}

test("cadastro sem Código gera P-0000NN, EAN inline e busca por EAN em 1440 e 390", async ({
  page,
}) => {
  await loginComoAdmin(page, lerCreds());
  const carimbo = `${Date.now()}${Math.floor(Math.random() * 1000)}`;

  for (const cenario of CENARIOS) {
    const prefixo = `E2E${carimbo}${cenario.sufixo}`;
    const nomeManual = `ZZ ${prefixo} Manual`;
    const nomeEditado = `ZZ ${prefixo} Editado`;
    const nomeDuplicado = `ZZ ${prefixo} Duplicado`;
    const ids: string[] = [];
    let postsDeProduto = 0;

    const contarPost = (req: Request) => {
      if (req.method() === "POST" && new URL(req.url()).pathname === "/api/v1/products") {
        postsDeProduto += 1;
      }
    };
    page.on("request", contarPost);

    try {
      await page.setViewportSize(cenario.viewport);
      await page.goto("/app/products");
      await expect(page.getByRole("heading", { level: 1, name: "Catálogo" })).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByTestId("novo-produto")).toBeVisible();

      // ── 1. Cadastro manual: sem campo Código, ficha em Sheet/Accordion ────
      await page.getByTestId("novo-produto").click();
      const formCriar = page.getByTestId("form-produto");
      await expect(formCriar).toBeVisible({ timeout: 20_000 });
      await expect(
        page.getByRole("heading", { level: 2, name: "Cadastrar produto" }),
      ).toBeVisible();
      await expect(page.getByTestId("produto-codigo")).toHaveCount(0);
      await expect(page.locator('input[data-testid="produto-codigo"]')).toHaveCount(0);
      await expect(
        page.getByText("O código do produto é gerado automaticamente ao salvar."),
      ).toBeVisible();
      await expect(page.getByTestId("produto-mais-informacoes")).toBeVisible();
      await expect(formCriar.getByRole("tab")).toHaveCount(0);

      const blocoCriar = page.getByTestId("produto-bloco-fiscais");
      await expect(blocoCriar).toHaveAttribute("aria-expanded", "false");
      await expect(page.getByTestId("produto-ncm")).toHaveCount(0);
      await blocoCriar.click();
      await expect(blocoCriar).toHaveAttribute("aria-expanded", "true");
      await expect(page.getByTestId("produto-ncm")).toBeVisible();
      await blocoCriar.click();
      await expect(blocoCriar).toHaveAttribute("aria-expanded", "false");

      await page.getByTestId("produto-nome").fill(nomeManual);
      await page.getByTestId("produto-preco").fill("10,00");
      await page.getByTestId("produto-ean").fill(EAN_INVALIDO);

      // ── 2. EAN inválido: erro inline no campo, sem POST ───────────────────
      await page.getByTestId("salvar-produto").click();
      await expect(page.getByTestId("produto-ean")).toHaveAttribute("aria-invalid", "true");
      await expect(page.locator("#produto-ean-error")).toHaveText(ERRO_EAN_INVALIDO);
      await expect(page.locator("#produto-ean-error")).toHaveAttribute("role", "alert");
      await expect(page.getByTestId("produto-ean")).toBeFocused();
      await expect(formCriar).toBeVisible();
      expect(postsDeProduto, "EAN inválido não pode disparar POST de produto").toBe(0);

      // ── 3. EAN válido (com separadores): normaliza, salva e gera o código ─
      await page.getByTestId("produto-ean").fill(cenario.eanDigitado);
      const respostaCriar = page.waitForResponse(
        (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/products",
        { timeout: 20_000 },
      );
      await page.getByTestId("salvar-produto").click();
      const resposta = await respostaCriar;
      const textoResposta = await resposta.text();
      expect(resposta.status(), textoResposta).toBe(201);
      const corpo = JSON.parse(textoResposta) as { data: ProdutoCriado };
      const criado = corpo.data;
      ids.push(criado.id);

      expect(criado.codigo, "código automático no formato P-0000NN").toMatch(/^P-\d{6,}$/);
      expect(criado.ean, "EAN normalizado para dígitos").toBe(cenario.eanGravado);
      const enviadoCriar = resposta.request().postDataJSON() as Record<string, unknown>;
      expect(enviadoCriar, "o cadastro manual não envia codigo").not.toHaveProperty("codigo");
      expect(enviadoCriar.nome).toBe(nomeManual);
      expect(enviadoCriar.ean).toBe(cenario.eanGravado);

      await expect(formCriar).toBeHidden({ timeout: 20_000 });

      // ── 4. Lista: código readonly na linha (1440) ou no cartão (390) ──────
      await buscarNaTela(page, criado.codigo);
      const item = await esperarProdutoNaLista(page, criado.codigo, cenario.mobile);
      if (cenario.mobile) {
        await expect(page.getByTestId("lista-produtos")).toBeHidden();
        await expect(item.getByText("Código do produto")).toBeVisible();
      } else {
        await expect(page.getByTestId("lista-produtos")).toBeVisible();
        await expect(page.getByTestId("lista-produtos-cartoes")).toBeHidden();
      }
      await expect(item.getByText(nomeManual)).toBeVisible();

      // ── 5. Busca por EAN (filtro do servidor em page.tsx) ─────────────────
      await buscarNaTela(page, cenario.eanGravado);
      await expect(itemNaLista(page, criado.codigo, cenario.mobile)).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByText("Nenhum produto encontrado")).toHaveCount(0);

      // ── 6. Edição pelo menu Ações: código readonly + Accordion + PATCH ────
      await abrirEdicaoPeloMenu(page, criado.codigo, cenario.mobile);
      const formEditar = page.getByTestId("form-editar-produto");
      await expect(formEditar.getByRole("tab")).toHaveCount(0);
      const codigoSomenteLeitura = page.getByTestId("editar-codigo");
      await expect(codigoSomenteLeitura).toHaveText(criado.codigo);
      await expect(
        page.locator('input[data-testid="editar-codigo"], textarea[data-testid="editar-codigo"]'),
      ).toHaveCount(0);
      await expect(page.getByText("Gerado automaticamente. Não pode ser alterado.")).toBeVisible();
      await expect(page.getByTestId("editar-ean")).toHaveValue(cenario.eanGravado);

      await expect(page.getByTestId("editar-mais-informacoes")).toBeVisible();
      const blocoEditar = page.getByTestId("editar-bloco-fiscais");
      await expect(blocoEditar).toBeVisible();
      if ((await blocoEditar.getAttribute("aria-expanded")) !== "true") {
        await blocoEditar.click();
      }
      await expect(blocoEditar).toHaveAttribute("aria-expanded", "true");
      await expect(page.getByTestId("editar-ncm")).toBeVisible();

      await page.getByTestId("editar-nome").fill(nomeEditado);
      await page.getByTestId("editar-preco").fill("12,50");
      const respostaEditar = page.waitForResponse(
        (r) =>
          r.request().method() === "PATCH" &&
          new URL(r.url()).pathname === `/api/v1/products/${criado.id}`,
        { timeout: 20_000 },
      );
      await page.getByTestId("salvar-edicao").click();
      const editada = await respostaEditar;
      const textoEditada = await editada.text();
      expect(editada.status(), textoEditada).toBe(200);
      const enviadoEditar = editada.request().postDataJSON() as Record<string, unknown>;
      expect(enviadoEditar, "o PATCH da edição não envia codigo").not.toHaveProperty("codigo");
      expect(enviadoEditar.nome).toBe(nomeEditado);
      expect(enviadoEditar.ean).toBe(cenario.eanGravado);
      await expect(formEditar).toBeHidden({ timeout: 20_000 });

      // O código continua o mesmo na lista depois de salvar a edição.
      const itemEditado = await esperarProdutoNaLista(page, criado.codigo, cenario.mobile);
      await expect(itemEditado.getByText(nomeEditado)).toBeVisible({ timeout: 20_000 });

      // ── 7. EAN duplicado: 409 do servidor vira erro inline no campo ───────
      await page.getByTestId("novo-produto").click();
      await expect(formCriar).toBeVisible({ timeout: 20_000 });
      await page.getByTestId("produto-nome").fill(nomeDuplicado);
      await page.getByTestId("produto-preco").fill("5,00");
      await page.getByTestId("produto-ean").fill(cenario.eanGravado);
      const respostaDuplicada = page.waitForResponse(
        (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/v1/products",
        { timeout: 20_000 },
      );
      await page.getByTestId("salvar-produto").click();
      const duplicada = await respostaDuplicada;
      const textoDuplicada = await duplicada.text();
      expect(duplicada.status(), textoDuplicada).toBe(409);
      await expect(page.getByTestId("produto-ean")).toHaveAttribute("aria-invalid", "true");
      await expect(page.locator("#produto-ean-error")).toHaveText(ERRO_EAN_DUPLICADO);
      await expect(page.locator("#produto-ean-error")).toHaveAttribute("role", "alert");
      await expect(formCriar).toBeVisible();

      // Só o primeiro produto existe: o duplicado não foi criado.
      const consulta = await page.request.get(
        `/api/v1/products?busca=${encodeURIComponent(cenario.eanGravado)}&limite=50`,
      );
      expect(consulta.ok()).toBeTruthy();
      const achados = (
        (await consulta.json()) as { data: Array<{ id: string; ean: string | null }> }
      ).data;
      expect(achados.filter((p) => p.ean === cenario.eanGravado).map((p) => p.id)).toEqual([
        criado.id,
      ]);
    } finally {
      page.off("request", contarPost);
      await limparProdutos(page, prefixo, ids);
    }
  }
});
