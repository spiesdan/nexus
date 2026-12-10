import { mkdirSync } from "node:fs";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

/**
 * CAPTURAS DO RELATÓRIO DIÁRIO — os estados que o CTO pediu, em 1440 e 390.
 *
 * A rota (`GET/PATCH /api/v1/settings/relatorio-diario`) está no PR #1212 e
 * ainda não está na main. Aqui o `page.route` devolve o contrato dela para
 * provar a TELA: desligado, ligado com telefone mascarado, editando,
 * salvando, erro de validação, erro de leitura, carregando e sucesso.
 *
 * O telefone mascarado usa o mesmo formato do `maskPhone` do servidor
 * (`(**) ****-1010`), não um exemplo inventado.
 */

const PASTA = path.join(process.cwd(), "evidence", "2026-12-10-relatorio-diario");
const CARD = "cartao-relatorio-diario";
const MASCARADO = "(**) ****-4321";

type Estado = "sem-config" | "ligado" | "erro" | "carregando";

interface Cenario {
  patch: "ok" | "lento";
}

async function prepararRota(page: Page, cenario: Cenario) {
  let estado: Estado = "carregando";
  let segurar: (() => void) | null = null;

  const config = (atual: Estado) => {
    if (atual === "sem-config") return { ativo: false, telefone: null, nome: null };
    if (atual === "ligado") return { ativo: true, telefone: MASCARADO, nome: "Bill" };
    return { ativo: false, telefone: MASCARADO, nome: "Bill" };
  };

  await page.route("**/api/v1/settings/relatorio-diario", async (route) => {
    const metodo = route.request().method();

    if (metodo === "PATCH") {
      if (cenario.patch === "lento") {
        // Nunca responde: é o estado "salvando".
        await new Promise<void>(() => undefined);
        return;
      }
      const corpo = route.request().postDataJSON() as {
        ativo: boolean;
        nome?: string;
        telefone?: string;
      };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            ativo: corpo.ativo,
            telefone: MASCARADO,
            nome: corpo.nome ?? "Bill",
          },
        }),
      });
      return;
    }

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

    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: config(estado) }),
    });
  });

  return {
    definir: async (proximo: Estado) => {
      estado = proximo;
      segurar?.();
      segurar = null;
      await page.reload();
      await expect(page.getByTestId(CARD)).toBeVisible();
    },
  };
}

async function capturar(page: Page, nome: string) {
  await page.getByTestId(CARD).scrollIntoViewIfNeeded();
  await page.getByTestId(CARD).screenshot({ path: path.join(PASTA, `${nome}.png`) });
}

for (const largura of [1440, 390] as const) {
  test.describe(`relatório diário em ${largura}`, () => {
    test.use({ viewport: { width: largura, height: largura === 390 ? 844 : 1000 } });
    test.setTimeout(120_000);

    test.beforeEach(async ({ page }) => {
      mkdirSync(PASTA, { recursive: true });
      await page.addInitScript(() => {
        document.addEventListener("DOMContentLoaded", () => {
          const estilo = document.createElement("style");
          estilo.textContent = "nextjs-portal { display: none !important; }";
          document.head.appendChild(estilo);
        });
      });
      await loginComoAdmin(page, lerCreds());
    });

    test("os estados da configuração", async ({ page }) => {
      const rota = await prepararRota(page, { patch: "ok" });

      // 1. Carregando.
      await page.goto("/app/settings/relatorios");
      await expect(page.getByTestId(CARD)).toBeVisible();
      await expect(page.getByText(/carregando o relatório diário/i)).toBeVisible();
      await capturar(page, `1-carregando-${largura}`);

      // 2. Desligado, sem configuração.
      await rota.definir("sem-config");
      await expect(page.getByText(/nenhum número configurado/i)).toBeVisible();
      await capturar(page, `2-desligado-${largura}`);

      // 3. Editando.
      await page.getByRole("button", { name: /configurar quem recebe/i }).click();
      await expect(page.getByTestId("form-relatorio-diario")).toBeVisible();
      await capturar(page, `3-editando-${largura}`);

      // 4. Erro de validação: telefone curto demais.
      await page.getByLabel(/quem recebe/i).fill("Bill");
      await page.getByLabel(/telefone do whatsapp/i).fill("123");
      await page.getByRole("button", { name: /^salvar$/i }).click();
      await expect(page.getByText(/telefone inválido/i)).toBeVisible();
      await capturar(page, `4-erro-validacao-${largura}`);

      // 5. Ligado, com o telefone mascarado do servidor.
      await rota.definir("ligado");
      await expect(page.getByText(MASCARADO)).toBeVisible();
      await expect(page.getByText("Ligado")).toBeVisible();
      await capturar(page, `5-ligado-${largura}`);

      // 6. Erro de leitura.
      await rota.definir("erro");
      await expect(page.getByText(/não foi possível ler o relatório diário/i)).toBeVisible();
      await capturar(page, `7-erro-${largura}`);
    });

    test("salvando e sucesso, com o PATCH respondendo", async ({ page }) => {
      // Salvando: PATCH pendurado.
      const lento = await prepararRota(page, { patch: "lento" });
      await page.goto("/app/settings/relatorios");
      await lento.definir("ligado");
      await page.getByRole("button", { name: /editar quem recebe/i }).click();
      await page.getByLabel(/telefone do whatsapp/i).fill("+5547999994321");
      await page.getByRole("button", { name: /^salvar$/i }).click();
      await expect(page.getByRole("button", { name: /salvando/i })).toBeVisible();
      await capturar(page, `6-salvando-${largura}`);
    });

    test("sucesso, com toast", async ({ page }) => {
      const rota = await prepararRota(page, { patch: "ok" });
      await page.goto("/app/settings/relatorios");
      await rota.definir("ligado");
      await page.getByRole("button", { name: /editar quem recebe/i }).click();
      await page.getByLabel(/telefone do whatsapp/i).fill("+5547999994321");
      await page.getByRole("button", { name: /^salvar$/i }).click();
      await expect(page.getByText(/relatório diário salvo/i)).toBeVisible();
      await page.screenshot({
        path: path.join(PASTA, `8-sucesso-${largura}.png`),
        fullPage: false,
      });
    });
  });
}
