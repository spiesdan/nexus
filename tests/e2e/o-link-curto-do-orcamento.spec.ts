import { expect, test } from "@playwright/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";
import { semearContato, semearPedido, semearProduto } from "./helpers/pedidos";

test.setTimeout(300_000);

/**
 * O LINK CURTO `/o/<12>` ABRE NO NAVEGADOR — e o inválido cai numa tela só.
 *
 * A unidade já prova o HMAC, o resolvedor e o 404 da API; o que faltava era a
 * PÁGINA. Este arquivo mede o que o cliente recebe ao tocar no link do
 * orçamento: o código válido renderiza o documento, e um código de 12 chars
 * que não existe não revela se o link expirou, foi revogado ou nunca existiu.
 *
 * O código válido é emitido pelo MESMO endpoint que o botão da tela usa
 * (`POST /commercial-orders/<id>/orcamento` com `enviar: false`). Não há
 * fixture paralela: o teste não inventa um HMAC nem escreve em
 * `orcamento_links`; ele pede o link ao produto, como o vendedor pede.
 *
 * O caso inválido exige 404 de verdade: `app/o/[token]/page.tsx` agora chama
 * `notFound()` e a tela única mora em `app/o/[token]/not-found.tsx`. O status
 * é o que impede um código adivinhado de anunciar "existe" a métrica, cache
 * intermediário ou scanner.
 */
test.describe("link curto do orçamento", () => {
  test("código válido abre a página pública do orçamento", async ({ page, browser }) => {
    const carimbo = Date.now();
    const cliente = `Cliente E2E Link Curto ${carimbo}`;
    const produto = `Produto E2E Link Curto ${carimbo}`;

    await loginComoAdmin(page, lerCreds());
    const produtoId = await semearProduto(page, produto);
    const contatoId = await semearContato(page, cliente);
    const pedido = await semearPedido(page, cliente, {
      produtoId,
      contactId: contatoId,
      status: "rascunho",
      precoCents: 12490,
    });

    const emissao = await page.request.post(`/api/v1/commercial-orders/${pedido.id}/orcamento`, {
      data: { enviar: false },
    });
    expect(emissao.status(), "a emissão do link curto precisa responder 200").toBe(200);
    const corpo = (await emissao.json()) as { data: { url: string } };
    const caminho = new URL(corpo.data.url).pathname;
    expect(
      caminho,
      "a emissão tem de devolver /o/<12> no alfabeto Crockford, não o token v1",
    ).toMatch(/^\/o\/[0-9A-HJKMNP-TV-Z]{12}$/);

    // Contexto SEM cookies: a página é pública de verdade, não abre por causa
    // da sessão do admin que acabou de emitir o link.
    const anonimo = await browser.newContext();
    const publica = await anonimo.newPage();
    try {
      const resposta = await publica.goto(new URL(caminho, page.url()).toString());
      expect(resposta?.status(), "link válido responde 200").toBe(200);

      await expect(
        publica.getByRole("heading", { level: 1, name: `Orçamento #${pedido.numero}` }),
      ).toBeVisible({ timeout: 30_000 });
      await expect(publica.getByText(cliente, { exact: false })).toBeVisible();
      await expect(publica.getByText("Total", { exact: true })).toBeVisible();
    } finally {
      await anonimo.close();
    }
  });

  test("código de 12 chars inexistente cai na tela única, sem vazar existência", async ({
    page,
  }) => {
    // 60 bits: `ZZZZZZZZZZZZ` é sintaticamente válido e não é emitido por
    // nenhuma fixture. A chance de colisão é 1/2^60; o teste não depende de
    // um código expirado/revogado, só da ausência de linha.
    const resposta = await page.goto("/o/ZZZZZZZZZZZZ");
    expect(resposta?.status(), "código inexistente tem de responder 404").toBe(404);

    await expect(
      page.getByRole("heading", { level: 1, name: "Link inválido ou vencido" }),
    ).toBeVisible();
    await expect(page.getByText(/Orçamento #\d+/)).toHaveCount(0);
    await expect(page.getByText(/Este link expirou|Este link foi revogado/i)).toHaveCount(0);
  });
});
