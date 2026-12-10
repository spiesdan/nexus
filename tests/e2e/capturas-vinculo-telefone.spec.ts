import { mkdirSync } from "node:fs";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";
import { agoraNoServidor, generateTotp, msUntilNextTotpWindow } from "./utils/totp";

/**
 * CAPTURAS DO VÍNCULO DE TELEFONE — os quatro estados da tela, mais
 * carregamento e erro, em 1440 e 390.
 *
 * A API do vínculo (lista, aprovar, recusar, revogar) é do PR B do backend e
 * ainda não existe no momento desta captura. O `page.route` abaixo devolve o
 * CONTRATO (docs/architecture/vinculo-telefone-usuario.md), não um mock solto
 * de teste: o que se prova aqui é a TELA — os quatro estados, o número inteiro
 * só na confirmação, o mascarado na lista. Quando o PR B entrar, esta spec
 * continua servindo de prova visual; a chamada real ganha o e2e da jornada.
 */

const PASTA = path.join(process.cwd(), "evidence", "2026-12-10-vinculo-telefone");
const CARD = "cartao-vinculo-telefone";
const NUMERO = "+5511987654321";
const NUMERO_LEGIVEL = "+55 11 98765-4321";
const NUMERO_MASCARADO = "+55 11 *****-4321";

type Estado = "sem-vinculo" | "pendente" | "ativo" | "erro" | "carregando";

async function prepararRota(page: Page) {
  let estado: Estado = "carregando";
  let segurar: (() => void) | null = null;

  const linha = (status: "pending" | "active") => ({
    id: `vinculo-${status}`,
    phone_e164: NUMERO,
    phone_masked: NUMERO_MASCARADO,
    status,
    created_at: new Date().toISOString(),
    approved_at: status === "active" ? new Date().toISOString() : null,
    revoked_at: null,
    challenge_expires_at: status === "pending" ? new Date(Date.now() + 600_000).toISOString() : null,
  });

  await page.route("**/api/v1/me/phone-links", async (route) => {
    if (route.request().method() !== "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            code: "123456",
            expires_at: new Date(Date.now() + 600_000).toISOString(),
            instructions: "vincular 123456",
          },
        }),
      });
      return;
    }

    // Carregando: a resposta fica presa até a captura, como uma rede lenta.
    if (estado === "carregando") {
      await new Promise<void>((resolve) => {
        segurar = resolve;
      });
    }

    if (estado === "erro") {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "internal_error", message: "Erro simulado" } }),
      });
      return;
    }

    const corpo =
      estado === "pendente"
        ? [linha("pending")]
        : estado === "ativo"
          ? [linha("active")]
          : [];

    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: { phone_links: corpo } }),
    });
  });

  return {
    /** Troca o estado, solta a resposta presa e recarrega a tela. */
    definir: async (proximo: Estado) => {
      estado = proximo;
      segurar?.();
      segurar = null;
      await page.reload();
      await expect(page.getByTestId(CARD)).toBeVisible();
    },
  };
}


/**
 * Gera o código com TOTP REAL. O código é de uso único e expira em 30s; se a
 * primeira tentativa cair numa janela já consumida pelo login, tenta de novo
 * na janela seguinte em vez de reprovar a captura por relógio.
 */
async function gerarCodigoComTotp(page: Page): Promise<void> {
  const segredo = lerCreds().admin_totp?.secret;
  expect(segredo, "admin_totp ausente em .e2e-creds.json").toBeTruthy();
  const copiar = page.getByRole("button", { name: /copiar código/i });
  const dialogo = page.getByRole("dialog");

  for (let tentativa = 0; tentativa < 3; tentativa++) {
    if (msUntilNextTotpWindow(agoraNoServidor()) < 4_000) {
      await page.waitForTimeout(msUntilNextTotpWindow(agoraNoServidor()) + 500);
    }
    const codigo = generateTotp(segredo!, agoraNoServidor());
    const campos = dialogo.getByRole("group", { name: /código de 6 dígitos/i }).locator("input");
    for (let i = 0; i < 6; i++) {
      await campos.nth(i).fill(codigo[i]!);
    }
    await page.getByRole("button", { name: /^gerar código$/i }).click();

    await Promise.race([
      copiar.waitFor({ state: "visible", timeout: 20_000 }),
      dialogo.getByRole("alert").waitFor({ state: "visible", timeout: 20_000 }),
    ]).catch(() => undefined);

    if (await copiar.isVisible().catch(() => false)) return;
  }

  throw new Error("não foi possível gerar o código com TOTP real em 3 janelas");
}

async function capturar(page: Page, nome: string) {
  await page.getByTestId(CARD).scrollIntoViewIfNeeded();
  await page.getByTestId(CARD).screenshot({ path: path.join(PASTA, `${nome}.png`) });
}

for (const largura of [1440, 390] as const) {
  test.describe(`vínculo de telefone em ${largura}`, () => {
    test.use({ viewport: { width: largura, height: largura === 390 ? 844 : 1000 } });

    // Login com TOTP real pode esperar a próxima janela de 30s; o default de
    // 30s do Playwright cobria só o login em dia de sorte.
    test.setTimeout(180_000);

    test.beforeEach(async ({ page }) => {
      mkdirSync(PASTA, { recursive: true });
      // O indicador de desenvolvimento do Next é um overlay que entraria na
      // prova; ele não é produto.
      await page.addInitScript(() => {
        document.addEventListener("DOMContentLoaded", () => {
          const estilo = document.createElement("style");
          estilo.textContent = "nextjs-portal { display: none !important; }";
          document.head.appendChild(estilo);
        });
      });
      await loginComoAdmin(page, lerCreds());
    });

    test("os quatro estados e as bordas", async ({ page }) => {
      const rota = await prepararRota(page);

      // 1. Carregando: a resposta da lista está presa até depois da captura.
      await page.goto("/app/settings/security");
      await expect(page.getByTestId(CARD)).toBeVisible();
      await expect(page.getByText(/carregando o telefone vinculado/i)).toBeVisible();
      await capturar(page, `1-carregando-${largura}`);

      // 2. Sem vínculo.
      await rota.definir("sem-vinculo");
      await expect(page.getByText(/nenhum telefone vinculado/i)).toBeVisible();
      await capturar(page, `2-sem-vinculo-${largura}`);

      // 3. Código gerado: passa pela prova real de MFA e pelo POST do contrato.
      //    No 390 a barra inferior fixa cobre o botão; o caminho de teclado é o
      //    mesmo que uma pessoa usando leitor de tela faria, e não depende da
      //    barra.
      const botaoGerar = page.getByRole("button", { name: /gerar código de vínculo/i });
      await botaoGerar.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("dialog")).toBeVisible();
      await gerarCodigoComTotp(page);
      await capturar(page, `3-codigo-gerado-${largura}`);

      // 4. Pedido pendente: mascarado na lista, inteiro só na aprovação.
      await rota.definir("pendente");
      await expect(page.getByText(NUMERO_MASCARADO)).toBeVisible();
      await capturar(page, `4-pendente-${largura}`);
      const botaoAprovar = page.getByRole("button", { name: /revisar e aprovar/i });
      await botaoAprovar.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByText(NUMERO_LEGIVEL)).toBeVisible();
      await page.screenshot({
        path: path.join(PASTA, `5-aprovacao-com-numero-${largura}.png`),
        fullPage: false,
      });
      await page.keyboard.press("Escape");

      // 5. Vínculo ativo.
      await rota.definir("ativo");
      await expect(page.getByRole("button", { name: /revogar vínculo/i })).toBeVisible();
      await capturar(page, `6-ativo-${largura}`);

      // 6. Erro de leitura.
      await rota.definir("erro");
      // O React Query tenta 3 vezes antes de virar erro: o estado só aparece
      // depois disso, e 5s não cobrem as esperas entre tentativas.
      await expect(page.getByText(/não foi possível ler o vínculo/i)).toBeVisible({
        timeout: 15_000,
      });
      await capturar(page, `7-erro-${largura}`);
    });
  });
}
