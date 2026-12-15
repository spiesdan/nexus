/**
 * CORRIGIR UF DOS CLIENTES — a tela do gerente, de ponta a ponta.
 *
 * As rotas manager `/api/v1/contacts/uf/*` vêm do PR de execução da correção de
 * UF (parte 2/2) e ainda não estão na main. Aqui o `page.route` devolve o
 * contrato delas — com o hash do ensaio, o 409 de plano desatualizado, lote,
 * confirmação e legado — para provar a TELA: gerar ensaio, revisar, confirmar
 * o lote, confirmar homônimo, reverter e revogar. O restante (login, shell,
 * Clientes) é o app de verdade contra o banco local.
 *
 * A jornada roda em 1440 e 390 e falha se a página criar rolagem horizontal.
 */
import { mkdirSync } from "node:fs";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { lerCreds } from "./helpers/login-admin";

const PASTA = path.join(process.cwd(), "evidence", "2026-12-14-correcao-uf-tela");

const HASH = "a".repeat(64);
const HASH_2 = "b".repeat(64);
const C_CORRIGIVEL = "11111111-1111-4111-8111-111111111111";
const C_HOMONIMO = "22222222-2222-4222-8222-222222222222";
const C_SEM_PROVA = "33333333-3333-4333-8333-333333333333";
const C_BARRADO = "44444444-4444-4444-8444-444444444444";
const C_FORA = "55555555-5555-4555-8555-555555555555";
const LOTE_ID = "66666666-6666-4666-8666-666666666666";
const DECISAO_ID = "77777777-7777-4777-8777-777777777777";
const CONFIRMACAO_ID = "88888888-8888-4888-8888-888888888888";
const LEGADO_ID = "99999999-9999-4999-8999-999999999999";
const LEGADO_BLOQUEADO_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const RESUMO_1 = {
  total: 11,
  corrigiveis: 2,
  revisar_homonimo: 1,
  revisar_sem_prova: 1,
  barrados_nota: 1,
  fora: 1,
  ja_corretos: 4,
  sem_cidade: 1,
  confirmados: 0,
};

const RESUMO_2 = {
  total: 11,
  corrigiveis: 0,
  revisar_homonimo: 1,
  revisar_sem_prova: 1,
  barrados_nota: 1,
  fora: 1,
  ja_corretos: 6,
  sem_cidade: 1,
  confirmados: 0,
};

const ITEM_CORRIGIVEL = {
  contactId: C_CORRIGIVEL,
  categoria: "corrigivel",
  cidade: "Imbituva",
  ufAtual: null,
  ufCorreta: "PR",
  regra: "nome_unico_ibge",
  prova: {
    fonte: "ibge",
    cidade_crua: "Imbituva",
    municipio: "Imbituva",
    codigo_ibge: "4110102",
    ufs_possiveis: ["PR"],
  },
  motivo: 'UF vazia; "Imbituva" só existe em PR.',
};

const ITEM_HOMONIMO = {
  contactId: C_HOMONIMO,
  categoria: "revisar_homonimo",
  cidade: "Irati",
  ufAtual: "SC",
  ufCorreta: null,
  regra: null,
  prova: null,
  motivo: "O nome existe em PR, SC e o contato não tem CEP para desempatar.",
};

const ITEM_SEM_PROVA = {
  contactId: C_SEM_PROVA,
  categoria: "revisar_sem_prova",
  cidade: "Cidade Errada",
  ufAtual: "PR",
  ufCorreta: null,
  regra: null,
  prova: null,
  motivo: '"Cidade Errada" não é município do IBGE — grafia errada vai para revisão manual.',
};

const ITEM_BARRADO = {
  contactId: C_BARRADO,
  categoria: "barrado_nota",
  cidade: "Prudentópolis",
  ufAtual: "SC",
  ufCorreta: "PR",
  regra: "nome_unico_ibge",
  prova: {
    fonte: "ibge",
    cidade_crua: "Prudentópolis",
    municipio: "Prudentópolis",
    codigo_ibge: "4120606",
    ufs_possiveis: ["PR"],
  },
  motivo: "Tem NF-e viva ou emitida; nota passada não se reescreve.",
};

const ITEM_FORA = {
  contactId: C_FORA,
  categoria: "fora",
  cidade: null,
  ufAtual: null,
  ufCorreta: null,
  regra: null,
  prova: null,
  motivo: "Contato anonimizado — a correção não alcança dado apagado.",
};

const ENSAIO_1 = {
  hash: HASH,
  resumo: RESUMO_1,
  total_contatos: 11,
  gerado_em: "2026-12-15T12:00:00.000Z",
  itens: [ITEM_CORRIGIVEL, ITEM_HOMONIMO, ITEM_SEM_PROVA, ITEM_BARRADO, ITEM_FORA],
};

const ENSAIO_2 = {
  hash: HASH_2,
  resumo: RESUMO_2,
  total_contatos: 11,
  gerado_em: "2026-12-15T12:01:00.000Z",
  itens: [ITEM_HOMONIMO, ITEM_SEM_PROVA, ITEM_BARRADO, ITEM_FORA],
};

const LOTE = {
  id: LOTE_ID,
  plano_hash: HASH,
  resumo: RESUMO_1,
  aplicados: 2,
  pulados: 0,
  aplicado_em: "2026-12-15T12:00:00.000Z",
  criado_por: "u-1",
  revertido_em: null as string | null,
  revertido_por: null as string | null,
};

const DECISAO_CORRECAO = {
  id: DECISAO_ID,
  lote_id: LOTE_ID,
  contact_id: C_CORRIGIVEL,
  tipo: "correcao",
  de: null as string | null,
  para: "PR" as string | null,
  uf_confirmada: null as string | null,
  regra: "nome_unico_ibge" as string | null,
  prova: null,
  motivo: "UF vazia; Imbituva só existe em PR.",
  estado: "aplicada",
  ator_user_id: "u-1",
  em: "2026-12-15T12:00:00.000Z",
  revertida_em: null as string | null,
  revertida_por: null as string | null,
  revogada_em: null as string | null,
  revogada_por: null as string | null,
};

const DECISAO_CONFIRMACAO = {
  ...DECISAO_CORRECAO,
  id: CONFIRMACAO_ID,
  lote_id: null,
  contact_id: C_HOMONIMO,
  tipo: "confirmacao",
  de: null,
  para: null,
  uf_confirmada: "SC",
  regra: null,
  motivo: "Cliente confirmou que é de Irati/SC.",
  estado: "confirmada",
};

const LEGADO_REVERTIVEL = {
  id: LEGADO_ID,
  contact_id: C_CORRIGIVEL,
  contact_cidade: "Imbituva",
  uf_atual: "PR",
  antes: "SC",
  depois: "PR",
  estado: "revertivel",
  pode_reverter: true,
  ator_user_id: null,
  criado_em: "2026-12-05T12:00:00.000Z",
};

const LEGADO_BLOQUEADO = {
  ...LEGADO_REVERTIVEL,
  id: LEGADO_BLOQUEADO_ID,
  contact_id: C_BARRADO,
  contact_cidade: "Prudentópolis",
  estado: "fora_nota",
  pode_reverter: false,
};

type RegistroRequisicao = { method: string; path: string; body: unknown };

async function prepararRotasUf(page: Page): Promise<{ requisicoes: RegistroRequisicao[] }> {
  const requisicoes: RegistroRequisicao[] = [];
  const estado = {
    ensaios: 0,
    lote: { ...LOTE },
    decisaoCorrecao: { ...DECISAO_CORRECAO },
    confirmacao: { ...DECISAO_CONFIRMACAO } as typeof DECISAO_CONFIRMACAO | null,
    legado: [{ ...LEGADO_REVERTIVEL }, { ...LEGADO_BLOQUEADO }],
    decisoes: [] as (typeof DECISAO_CORRECAO | typeof DECISAO_CONFIRMACAO)[],
  };

  await page.route("**/api/v1/contacts/uf/**", async (route) => {
    const req = route.request();
    const method = req.method();
    const pathname = new URL(req.url()).pathname;
    let body: unknown = null;
    try {
      body = req.postDataJSON();
    } catch {
      body = null;
    }
    requisicoes.push({ method, path: pathname, body });
    const json = (status: number, payload: unknown) =>
      route.fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify(payload),
      });

    if (method === "GET" && pathname.endsWith("/historico")) {
      await json(200, {
        data: {
          lotes:
            estado.lote.aplicado_em && estado.lote.plano_hash === HASH && estado.ensaios > 0
              ? [estado.lote]
              : [],
          decisoes: estado.decisoes,
        },
      });
      return;
    }
    if (method === "GET" && pathname.endsWith("/legado")) {
      await json(200, { data: { correcoes: estado.legado } });
      return;
    }
    if (method === "POST" && pathname.endsWith("/ensaio")) {
      estado.ensaios += 1;
      await json(200, { data: estado.ensaios === 1 ? ENSAIO_1 : ENSAIO_2 });
      return;
    }
    if (method === "POST" && pathname.endsWith("/correcao")) {
      estado.decisoes = [estado.decisaoCorrecao, ...estado.decisoes];
      await json(200, {
        data: { lote_id: LOTE_ID, aplicados: 2, pulados: [], resumo: RESUMO_1 },
      });
      return;
    }
    if (method === "POST" && pathname.endsWith(`/correcao/lote/${LOTE_ID}/reverter`)) {
      estado.lote = {
        ...estado.lote,
        revertido_em: "2026-12-15T12:02:00.000Z",
        revertido_por: "u-1",
      };
      estado.decisaoCorrecao = {
        ...estado.decisaoCorrecao,
        estado: "revertida",
        revertida_em: "2026-12-15T12:02:00.000Z",
        revertida_por: "u-1",
      };
      estado.decisoes = estado.decisoes.map((d) =>
        d.id === DECISAO_ID ? estado.decisaoCorrecao : d,
      );
      await json(200, { data: { lote_id: LOTE_ID, revertidos: 2, pulados: [] } });
      return;
    }
    if (method === "POST" && pathname.endsWith("/confirmacao")) {
      estado.decisoes = [{ ...DECISAO_CONFIRMACAO }, ...estado.decisoes];
      await json(201, {
        data: {
          id: CONFIRMACAO_ID,
          contact_id: C_HOMONIMO,
          uf_confirmada: "SC",
          estado: "confirmada",
          em: "2026-12-15T12:01:00.000Z",
        },
      });
      return;
    }
    if (method === "POST" && pathname.endsWith(`/confirmacao/${CONFIRMACAO_ID}/revogar`)) {
      estado.decisoes = estado.decisoes.map((d) =>
        d.id === CONFIRMACAO_ID
          ? {
              ...d,
              estado: "revogada",
              revogada_em: "2026-12-15T12:03:00.000Z",
              revogada_por: "u-1",
            }
          : d,
      );
      await json(200, {
        data: {
          id: CONFIRMACAO_ID,
          contact_id: C_HOMONIMO,
          uf_confirmada: "SC",
          estado: "revogada",
        },
      });
      return;
    }
    if (method === "POST" && pathname.endsWith(`/legado/${LEGADO_ID}/reverter`)) {
      estado.legado = estado.legado.map((l) =>
        l.id === LEGADO_ID
          ? { ...l, uf_atual: "SC", estado: "divergente", pode_reverter: false }
          : l,
      );
      await json(200, {
        data: { revertido: true, contact_id: C_CORRIGIVEL, de: "PR", para: "SC" },
      });
      return;
    }

    await json(404, {
      error: { code: "not_found", message: `rota mockada não conhece ${method} ${pathname}` },
    });
  });

  return { requisicoes };
}

async function loginManager(page: Page): Promise<void> {
  const creds = lerCreds();
  await page.goto("/login");
  await page.locator("#email").fill(creds.users.manager!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/app/, { timeout: 30_000 });
}

async function semRolagemHorizontal(page: Page, momento: string): Promise<void> {
  const medidas = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    medidas.scrollWidth,
    `rolagem horizontal em ${momento}: ${medidas.scrollWidth}px > ${medidas.clientWidth}px`,
  ).toBeLessThanOrEqual(medidas.clientWidth + 1);
}

for (const largura of [1440, 390] as const) {
  test.describe(`correção de UF em ${largura}`, () => {
    test.use({ viewport: { width: largura, height: largura === 390 ? 844 : 1000 } });
    test.setTimeout(180_000);

    test.beforeEach(async ({ page }) => {
      mkdirSync(PASTA, { recursive: true });
      await page.addInitScript(() => {
        document.addEventListener("DOMContentLoaded", () => {
          const estilo = document.createElement("style");
          estilo.textContent = "nextjs-portal { display: none !important; }";
          document.head.appendChild(estilo);
        });
      });
      await loginManager(page);
    });

    test("gera ensaio, aplica com confirmação, confirma homônimo e reverte", async ({ page }) => {
      const { requisicoes } = await prepararRotasUf(page);

      await page.goto("/app/contacts");
      const porta = page.getByRole("link", { name: /Corrigir UF/ });
      await expect(porta, "a porta fica no cabeçalho de Clientes para o gestor").toBeVisible({
        timeout: 30_000,
      });
      await porta.click();
      await page.waitForURL(/\/app\/clientes\/corrigir-uf/);

      await expect(page.getByRole("heading", { name: "Corrigir UF dos clientes" })).toBeVisible({
        timeout: 30_000,
      });
      await expect(
        page.getByText("Nenhuma correção ou confirmação registrada ainda."),
      ).toBeVisible();
      await expect(page.getByTestId("legado-item")).toHaveCount(2);
      await expect(page.getByTestId(`reverter-legado-${LEGADO_ID}`)).toBeVisible();
      await expect(page.getByTestId(`reverter-legado-${LEGADO_BLOQUEADO_ID}`)).toHaveCount(0);

      // 1. Ensaio a seco: hash visível e cada categoria com o seu motivo.
      await page.getByTestId("gerar-ensaio").click();
      await expect(page.getByTestId("ensaio-hash")).toHaveText(HASH, { timeout: 20_000 });
      await expect(page.getByTestId("grupo-corrigivel")).toContainText("Imbituva");
      await expect(page.getByTestId("grupo-revisar_homonimo")).toContainText("Irati");
      await expect(page.getByTestId("grupo-barrado_nota")).toContainText("Prudentópolis");
      await expect(page.getByTestId("grupo-fora")).toContainText("Dados protegidos pela LGPD");
      await expect(page.getByTestId(`confirmar-homonimo-${C_HOMONIMO}`)).toContainText(
        "Confirmar UF atual (SC)",
      );
      await semRolagemHorizontal(page, `ensaio em ${largura}`);
      await page.screenshot({
        path: path.join(PASTA, `ensaio-${largura}.png`),
        fullPage: true,
      });
      await page.getByTestId("grupo-barrado_nota").scrollIntoViewIfNeeded();
      await page.screenshot({
        path: path.join(PASTA, `grupos-${largura}.png`),
        fullPage: false,
      });

      // 2. Aplicação em lote: nada é enviado sem marcar a revisão.
      await page.getByTestId("abrir-aplicacao").click();
      const dialogoAplicar = page.getByRole("dialog");
      await expect(dialogoAplicar).toBeVisible();
      await expect(dialogoAplicar).toContainText("Aplicar 2 correções de UF?");
      await expect(page.getByTestId("hash-confirmacao")).toHaveText(HASH);
      await expect(page.getByTestId("confirmar-acao")).toBeDisabled();
      await semRolagemHorizontal(page, `diálogo de aplicação em ${largura}`);
      await page.screenshot({
        path: path.join(PASTA, `confirmacao-aplicacao-${largura}.png`),
        fullPage: false,
      });

      await dialogoAplicar.getByLabel(/Revisei o ensaio/).check();
      await expect(page.getByTestId("confirmar-acao")).toBeEnabled();
      await page.getByTestId("confirmar-acao").click();
      await expect(page.getByTestId("resultado-aplicacao")).toContainText(
        "2 correção(ões) aplicada(s) no lote 66666666",
      );
      await expect(page.getByText("Nenhum ensaio gerado")).toBeVisible();
      await expect(page.getByTestId("lote-correcao")).toHaveCount(1);
      await expect(page.getByTestId(`reverter-lote-${LOTE_ID}`)).toBeVisible();
      await expect(page.getByTestId(`reverter-decisao-${DECISAO_ID}`)).toBeVisible();

      // 3. Homônimo: segundo ensaio, confirmação humana com motivo.
      await page.getByTestId("gerar-ensaio").click();
      await expect(page.getByTestId("ensaio-hash")).toHaveText(HASH_2, { timeout: 20_000 });
      await page.getByTestId(`confirmar-homonimo-${C_HOMONIMO}`).click();
      const dialogoConfirmar = page.getByRole("dialog");
      await expect(dialogoConfirmar).toContainText("Confirmar SC como UF correta?");
      await dialogoConfirmar
        .getByLabel("Motivo (opcional)")
        .fill("Cliente confirmou que é de Irati/SC.");
      await page.getByTestId("confirmar-acao").click();
      await expect(page.getByText("Nenhum ensaio gerado")).toBeVisible();
      await expect(page.getByTestId("decisao-confirmacao")).toContainText("UF confirmada · SC");
      await expect(page.getByTestId(`revogar-confirmacao-${CONFIRMACAO_ID}`)).toBeVisible();

      await semRolagemHorizontal(page, `histórico em ${largura}`);
      await page.screenshot({
        path: path.join(PASTA, `historico-${largura}.png`),
        fullPage: true,
      });

      // 4. Reversão do lote: o contato e o lote ficam marcados.
      await page.getByTestId(`reverter-lote-${LOTE_ID}`).click();
      const dialogoLote = page.getByRole("dialog");
      await expect(dialogoLote).toContainText("Reverter o lote 66666666?");
      await page.getByTestId("confirmar-acao").click();
      await expect(page.getByTestId("lote-correcao")).toContainText("Revertido");
      await expect(page.getByTestId(`reverter-lote-${LOTE_ID}`)).toHaveCount(0);
      await expect(page.getByTestId("decisao-correcao")).toContainText("Revertida");

      // 5. Revogação da confirmação do homônimo.
      await page.getByTestId(`revogar-confirmacao-${CONFIRMACAO_ID}`).click();
      const dialogoRevogar = page.getByRole("dialog");
      await expect(dialogoRevogar).toContainText("Revogar a confirmação de UF?");
      await page.getByTestId("confirmar-acao").click();
      await expect(page.getByTestId("decisao-confirmacao")).toContainText("Revogada");
      await expect(page.getByTestId(`revogar-confirmacao-${CONFIRMACAO_ID}`)).toHaveCount(0);

      // 6. Reversão do legado: o que ainda pode reverter; o bloqueado por NF-e
      //    continua sem botão nenhum.
      await page.getByTestId(`reverter-legado-${LEGADO_ID}`).click();
      const dialogoLegado = page.getByRole("dialog");
      await expect(dialogoLegado).toContainText("Reverter a correção antiga?");
      await page.getByTestId("confirmar-acao").click();
      await expect(page.getByTestId("legado-item").filter({ hasText: "Imbituva" })).toContainText(
        "Cadastro mudou desde a correção",
      );
      await expect(
        page.getByTestId("legado-item").filter({ hasText: "Prudentópolis" }),
      ).toContainText("Bloqueado por NF-e");
      await expect(page.getByTestId(`reverter-legado-${LEGADO_BLOQUEADO_ID}`)).toHaveCount(0);
      await semRolagemHorizontal(page, `estado final em ${largura}`);

      // 7. Os corpos que chegaram às rotas manager são os do contrato.
      expect(requisicoes).toContainEqual({
        method: "POST",
        path: "/api/v1/contacts/uf/correcao",
        body: { hash: HASH, confirmado: true },
      });
      expect(requisicoes).toContainEqual({
        method: "POST",
        path: "/api/v1/contacts/uf/confirmacao",
        body: {
          contact_id: C_HOMONIMO,
          uf: "SC",
          motivo: "Cliente confirmou que é de Irati/SC.",
        },
      });
      expect(requisicoes).toContainEqual({
        method: "POST",
        path: `/api/v1/contacts/uf/correcao/lote/${LOTE_ID}/reverter`,
        body: {},
      });
      expect(requisicoes).toContainEqual({
        method: "POST",
        path: `/api/v1/contacts/uf/confirmacao/${CONFIRMACAO_ID}/revogar`,
        body: {},
      });
      expect(requisicoes).toContainEqual({
        method: "POST",
        path: `/api/v1/contacts/uf/legado/${LEGADO_ID}/reverter`,
        body: {},
      });
    });
  });
}
