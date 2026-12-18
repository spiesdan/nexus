import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";

import { carregarEnvLocal } from "../../scripts/lib/env-de-teste";

import { lerCreds } from "./helpers/login-admin";
import { rotuloDoPedido, semearPedido, semearProdutoComoServico } from "./helpers/pedidos";

test.setTimeout(300_000);

const env = carregarEnvLocal();
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function entrar(page: Page): Promise<void> {
  const creds = lerCreds();
  await page.goto("/login");
  await page.locator("#email").fill(creds.users.manager!.email);
  await page.locator("#password").fill(creds.password);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/app\//, { timeout: 60_000 });
}

async function criarContato(page: Page, nome: string): Promise<string> {
  const resp = await page.request.post("/api/v1/contacts", {
    data: { display_name: nome, source: "manual", cidade: "Mafra", uf: "SC" },
  });
  expect(resp.status(), "não deu para semear o contato").toBe(201);
  return ((await resp.json()) as { data: { contact: { id: string } } }).data.contact.id;
}

/**
 * VISÃO GERAL DE CLIENTE — PR B: recorrentes + histórico paginado.
 *
 * Recorrência é DIA distinto: o produto do contato 1 tem 4 pedidos no dia A e
 * 3 no dia B (recorrente, "a cada 19 dias"); o produto do contato 2 tem 7
 * pedidos no MESMO dia e NÃO pode aparecer em recorrentes. O histórico mostra
 * 5 na página 1 e 2 na página 2; `?compras=99` cai na última válida (2) e
 * `?compras=0` na 1, nunca vazio com "Página 3 de 2".
 */
test("cliente 360: recorrência por dia e histórico de 5 por página", async ({ page }) => {
  const carimbo = Date.now();
  const sufixo = String(carimbo).slice(-6);
  await entrar(page);
  const produtoId = await semearProdutoComoServico(`Produto B ${sufixo}`);
  const contatoId = await criarContato(page, `Cliente B ${sufixo}`);

  const pedidos: { id: string; numero: number }[] = [];
  for (let i = 0; i < 7; i += 1) {
    pedidos.push(
      await semearPedido(page, `Cliente B ${sufixo} ${i}`, {
        produtoId,
        contactId: contatoId,
        precoCents: 10000 + i,
      }),
    );
  }
  // 4 no dia A (40 dias atrás), 3 no dia B (21 dias atrás) → 2 dias
  // distintos, mediana 19 dias. A última compra fica recente (21 dias,
  // atraso ~2 < 8 do "Mercado E2E Recompra") para este contato não subir
  // para o topo da lista do radar, que ordena atrasadas por atraso desc.
  // O âncora é um só para as duas datas não cruzarem a meia-noite entre si.
  const agora = Date.now();
  const isoDeDiasAtras = (dias: number) =>
    new Date(agora - dias * 24 * 60 * 60 * 1000).toISOString();
  const diaA = pedidos.slice(0, 4).map((p) => p.id);
  const diaB = pedidos.slice(4).map((p) => p.id);
  await admin
    .from("commercial_orders")
    .update({ created_at: isoDeDiasAtras(40) })
    .in("id", diaA);
  await admin
    .from("commercial_orders")
    .update({ created_at: isoDeDiasAtras(21) })
    .in("id", diaB);

  const rascunho = await semearPedido(page, `Rascunho B ${sufixo}`, {
    produtoId,
    contactId: contatoId,
    status: "rascunho",
    precoCents: 99999,
  });

  await page.goto(`/app/contacts/${contatoId}`);
  const recorrentes = page.getByTestId("visao-recorrentes");
  const historico = page.getByTestId("visao-historico");
  await expect(recorrentes).toBeVisible({ timeout: 30_000 });
  await expect(recorrentes).toContainText(`Produto B ${sufixo}`);
  await expect(recorrentes).toContainText("a cada 19 dias");
  await expect(historico).toBeVisible();

  const linhas = historico.locator("tbody tr");
  await expect(linhas).toHaveCount(5);
  await expect(historico).toContainText("Página 1 de 2");
  await expect(historico).not.toContainText(rotuloDoPedido(rascunho.numero));

  // A página aberta é anunciada como atual; a outra não. Sem isso, leitor de
  // tela ouve dois links iguais e não sabe onde está.
  const paginacao = page.getByRole("navigation", { name: "Paginação do histórico" });
  await expect(paginacao.getByRole("link", { name: "Página 1", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(
    paginacao.getByRole("link", { name: "Página 2", exact: true }),
  ).not.toHaveAttribute("aria-current", "page");

  await historico.getByRole("link", { name: "Próxima" }).click();
  await page.waitForURL(/compras=2/);
  await expect(page.getByTestId("visao-historico").locator("tbody tr")).toHaveCount(2);
  await expect(page.getByTestId("visao-historico")).toContainText("Página 2 de 2");
  await expect(paginacao.getByRole("link", { name: "Página 2", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );

  // Página fora do intervalo: cai na última válida, não no vazio.
  await page.goto(`/app/contacts/${contatoId}?compras=99`);
  await expect(page).toHaveURL(/compras=2/);
  await expect(page.getByTestId("visao-historico").locator("tbody tr")).toHaveCount(2);

  // Página 0: cai na 1.
  await page.goto(`/app/contacts/${contatoId}?compras=0`);
  await expect(page.getByTestId("visao-historico").locator("tbody tr")).toHaveCount(5);
  await expect(page.getByTestId("visao-historico")).toContainText("Página 1 de 2");

  // "Ver produtos" troca a aba pelo estado controlado (o clique via DOM num
  // TabsTrigger Radix ficava inerte no Chromium real). Clique e teclado.
  const verProdutos = page.getByRole("button", { name: "Ver produtos" });
  await verProdutos.click();
  await expect(page.getByRole("tab", { name: "Produtos", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("tabpanel")).toBeVisible();

  await page.getByRole("tab", { name: "Visão geral", exact: true }).click();
  await verProdutos.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tab", { name: "Produtos", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );

  // Mesmo comportamento em 390.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("tab", { name: "Visão geral", exact: true }).click();
  await page.getByRole("button", { name: "Ver produtos" }).click();
  await expect(page.getByRole("tab", { name: "Produtos", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("tabpanel")).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });

  // 7 pedidos no MESMO dia não são recorrência — em outro contato, para não
  // mexer na paginação acima.
  const contatoMesmoDia = await criarContato(page, `Cliente Mesmo Dia ${sufixo}`);
  const produtoMesmoDia = await semearProdutoComoServico(`Produto Mesmo Dia ${sufixo}`);
  for (let i = 0; i < 7; i += 1) {
    await semearPedido(page, `Cliente Mesmo Dia ${sufixo} ${i}`, {
      produtoId: produtoMesmoDia,
      contactId: contatoMesmoDia,
      precoCents: 10000 + i,
    });
  }
  await page.goto(`/app/contacts/${contatoMesmoDia}`);
  await expect(page.getByTestId("visao-recorrentes")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("visao-recorrentes")).not.toContainText(
    `Produto Mesmo Dia ${sufixo}`,
  );

  await page.setViewportSize({ width: 390, height: 844 });
  const historicoNoCelular = page.getByTestId("visao-historico");
  await expect(historicoNoCelular.getByTestId("historico-mobile")).toBeVisible();
  await expect(historicoNoCelular.locator("table")).toBeHidden();
  await expect(historicoNoCelular.getByTestId("historico-mobile").locator("li")).toHaveCount(5);
  await expect(historicoNoCelular).toContainText("1–5 de 7");
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, "a aba não pode ter scroll horizontal em 390").toBeLessThanOrEqual(1);
});

/**
 * A CASCA SEGURA A ROLAGEM — E O MENU NÃO SAI DA TELA.
 *
 * Na ficha do cliente, o histórico paginado traz um `span.sr-only`
 * ("Página 1 de N"). `sr-only` é `position: absolute`; sem ancestral
 * posicionado, ele usa o bloco inicial como referência, escapa do `main` que
 * rola e estica o documento. A janela então rola para além da casca, levando
 * TopBar e Sidebar embora (medido em produção em 15/12/2026).
 *
 * A prova é o viewport real nos dois tamanhos do aceite: o documento não pode
 * passar da altura da janela, a janela não rola, o menu fica ancorado e o
 * conteúdo chega ao fim pelo `main`.
 */
test("cliente 360: documento não rola para além do menu em 1440x900 e 390x844", async ({
  page,
}) => {
  await entrar(page);
  const sufixo = String(Date.now()).slice(-6);
  const produtoId = await semearProdutoComoServico(`Produto Scroll ${sufixo}`);
  const contatoId = await criarContato(page, `Cliente Scroll ${sufixo}`);
  for (let i = 0; i < 7; i += 1) {
    await semearPedido(page, `Cliente Scroll ${sufixo} ${i}`, {
      produtoId,
      contactId: contatoId,
      precoCents: 10000 + i,
    });
  }

  await page.goto(`/app/contacts/${contatoId}`);
  const historico = page.getByTestId("visao-historico");
  await expect(historico).toBeVisible({ timeout: 30_000 });
  // O span que causava o estouro precisa continuar no DOM: é ele que prova
  // que o `main` posicionado contém o `absolute`, em vez de o teste passar
  // porque a paginação sumiu.
  await expect(page.getByText("Página 1 de 2", { exact: true })).toBeAttached();

  // O #1276 ancorou o `sr-only` no `main`; o complemento é a casca usar a
  // viewport DINÂMICA (`dvh`): em celular real `100vh` (`h-screen`/
  // `min-h-screen`) é maior que a área visível e deixa rolar para baixo mesmo
  // com o conteúdo cabendo. A checagem de classe trava a unidade; a geometria
  // abaixo prova o documento parado nos dois viewports.
  const casca = await page.evaluate(() => ({
    body: document.body.className,
    shell: document.querySelector("[data-dock]")?.className ?? "",
    main: getComputedStyle(document.querySelector("main#conteudo")!).position,
  }));
  expect(casca.body, "body usa min-h-dvh").toContain("min-h-dvh");
  expect(casca.body, "body não usa min-h-screen (100vh)").not.toContain("min-h-screen");
  expect(casca.shell, "casca usa h-dvh").toContain("h-dvh");
  expect(casca.shell, "casca não usa h-screen (100vh)").not.toContain("h-screen");
  expect(casca.main, "main ancora o absolute/sr-only").toBe("relative");

  for (const viewport of [
    { nome: "1440x900", width: 1440, height: 900 },
    { nome: "390x844", width: 390, height: 844 },
  ]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await expect(historico).toBeVisible();

    // Tenta rolar a janela (não o main) até o fim. Antes da correção o
    // documento esticava e a janela saía do zero levando o menu junto.
    const janela = await page.evaluate(() => {
      const raiz = document.scrollingElement!;
      window.scrollTo(0, 999_999);
      const header = document.querySelector("header")!;
      const aside = document.querySelector("aside");
      return {
        scrollHeight: raiz.scrollHeight,
        innerHeight: window.innerHeight,
        scrollY: window.scrollY,
        headerTop: header.getBoundingClientRect().top,
        asideTop: aside?.getBoundingClientRect().top ?? null,
        asideBottom: aside?.getBoundingClientRect().bottom ?? null,
      };
    });
    expect(
      janela.scrollHeight,
      `${viewport.nome}: o documento não pode passar da altura da janela`,
    ).toBeLessThanOrEqual(viewport.height + 1);
    expect(janela.scrollY, `${viewport.nome}: a janela não pode rolar`).toBe(0);
    expect(janela.headerTop, `${viewport.nome}: TopBar ancorada no topo`).toBe(0);
    if (viewport.width >= 1024) {
      expect(janela.asideTop, `${viewport.nome}: Sidebar no topo`).toBe(0);
      expect(janela.asideBottom, `${viewport.nome}: Sidebar ocupa a viewport`).toBe(
        viewport.height,
      );
    }

    // O conteúdo continua rolando pelo main, até o fim, sem mover a casca.
    const conteudo = await page.evaluate(() => {
      const main = document.querySelector<HTMLElement>("main#conteudo")!;
      main.scrollTop = main.scrollHeight;
      const header = document.querySelector("header")!;
      return {
        scrollTop: main.scrollTop,
        scrollHeight: main.scrollHeight,
        clientHeight: main.clientHeight,
        headerTop: header.getBoundingClientRect().top,
        docScrollY: window.scrollY,
      };
    });
    expect(conteudo.scrollTop, `${viewport.nome}: o main precisa rolar`).toBeGreaterThan(0);
    expect(
      Math.abs(conteudo.scrollHeight - conteudo.clientHeight - conteudo.scrollTop),
      `${viewport.nome}: o main precisa chegar ao fim`,
    ).toBeLessThanOrEqual(1);
    expect(conteudo.headerTop, `${viewport.nome}: TopBar fica visível ao rolar`).toBe(0);
    expect(conteudo.docScrollY, `${viewport.nome}: rolar o main não rola a janela`).toBe(0);

    // O menu acessível do viewport: Sidebar no desktop, dock no mobile.
    if (viewport.width >= 1024) {
      await expect(page.getByRole("navigation", { name: "Navegação principal" }).first()).toBeVisible();
    } else {
      await expect(page.getByRole("navigation", { name: "Navegação rápida" })).toBeVisible();
    }
  }
});
