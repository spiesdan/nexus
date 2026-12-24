import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";

import { credenciaisSupabaseDeTeste } from "../../scripts/lib/env-de-teste";
import { lerCreds, loginComoAdmin } from "./helpers/login-admin";

/**
 * S3-B — telas do RTC/IBS-CBS (#1248).
 *
 * O que esta spec mede com banco de verdade:
 *  1. um produto ativo com classificação efetiva incoerente aparece marcado
 *     ("RTC pendente") na lista e a ficha mostra o motivo vindo da prontidão;
 *  2. a tentativa de ativar o RTC com essa pendência fica bloqueada: o botão
 *     está `disabled`, a checklist nomeia o produto e o clique forçado não
 *     dispara nenhum PUT /api/v1/fiscal-settings (se a guarda de disabled for
 *     removida numa mutação, o PUT sai e o teste reprova);
 *  3. o cadastro manual da alíquota mensal (competência de teste 12/2099)
 *     pré-preenche a partilha oficial do Anexo I, mostra a memória de cálculo
 *     ao vivo e persiste p_ibs_sn/p_cbs_sn + memoria_calculo na lista.
 *
 * Tudo roda no banco efêmero do e2e; nada é gravado em produção. As linhas
 * alteradas (fiscal_settings.rtc_* e a alíquota de 12/2099) e o produto de
 * teste são restaurados/removidos no finally.
 */

const COLUNAS_RTC =
  "rtc_modo, rtc_cativsn, rtc_cst, rtc_cclass_trib, rtc_p_ibs_uf, rtc_p_ibs_mun, rtc_p_cbs";

type LinhaRtc = {
  rtc_modo: string | null;
  rtc_cativsn: string | null;
  rtc_cst: string | null;
  rtc_cclass_trib: string | null;
  rtc_p_ibs_uf: number | null;
  rtc_p_ibs_mun: number | null;
  rtc_p_cbs: number | null;
};

const RTC_BASE_COMPLETA: LinhaRtc = {
  rtc_modo: null,
  rtc_cativsn: "01",
  rtc_cst: "000",
  rtc_cclass_trib: "000001",
  rtc_p_ibs_uf: null,
  rtc_p_ibs_mun: null,
  rtc_p_cbs: null,
};

function clienteDeServico(): SupabaseClient {
  const env = credenciaisSupabaseDeTeste();
  return createClient(env.url, env.serviceRole, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

test.setTimeout(300_000);

test("RTC/IBS-CBS — pendência bloqueia ativação, produto mostra o que falta e alíquota grava memória", async ({
  page,
}) => {
  const creds = lerCreds() as unknown as { org_id?: string };
  const orgId = creds.org_id;
  if (!orgId) throw new Error(".e2e-creds.json sem org_id — rode seed-e2e-credentials.ts");

  const servico = clienteDeServico();
  const competenciaTeste = "2099-12-01";
  const competenciaMes = "2099-12";
  const carimbo = Date.now();
  const codigoProduto = `RTC${carimbo}`;
  const nomeProduto = `Produto RTC Pendente ${carimbo}`;
  let produtoId: string | null = null;
  let original: LinhaRtc | null = null;
  let configPreparada = false;

  try {
    // Base determinística: empresa com padrão completo, porém NÃO configurada
    // (rtc_modo null). O produto abaixo é o único com classificação efetiva
    // incoerente: ele sobrescreve só o CST (200) e herda o cClassTrib 000001.
    const { data: atual, error: erroLeitura } = await servico
      .from("fiscal_settings")
      .select(COLUNAS_RTC)
      .eq("organization_id", orgId)
      .maybeSingle();
    expect(erroLeitura, "ler fiscal_settings original").toBeNull();
    original = (atual as LinhaRtc | null) ?? null;
    if (original) {
      const { error } = await servico
        .from("fiscal_settings")
        .update(RTC_BASE_COMPLETA)
        .eq("organization_id", orgId);
      expect(error, "preparar fiscal_settings rtc_*").toBeNull();
    } else {
      const { error } = await servico
        .from("fiscal_settings")
        .insert({ organization_id: orgId, ...RTC_BASE_COMPLETA });
      expect(error, "criar fiscal_settings rtc_*").toBeNull();
    }
    configPreparada = true;
    await servico
      .from("fiscal_rtc_aliquotas_sn")
      .delete()
      .eq("organization_id", orgId)
      .eq("competencia", competenciaTeste);

    await loginComoAdmin(page, lerCreds());

    // 1. Produto pendente pela régua do servidor.
    const respostaProduto = await page.request.post("/api/v1/products", {
      data: {
        codigo: codigoProduto,
        nome: nomeProduto,
        preco_cents: 1000,
        controla_estoque: false,
        cst_ibscbs: "200",
      },
    });
    expect(respostaProduto.status(), "semear produto RTC pendente").toBe(201);
    const corpoProduto = (await respostaProduto.json()) as { data: { id: string } };
    produtoId = corpoProduto.data.id;

    const respostaProntidao = await page.request.get("/api/v1/fiscal-rtc/prontidao");
    expect(respostaProntidao.ok()).toBeTruthy();
    const prontidao = (await respostaProntidao.json()) as {
      data: {
        produtos_pendentes: Array<{ id: string; nome: string; pendencias: Array<{ motivo: string }> }>;
      };
    };
    const pendente = prontidao.data.produtos_pendentes.find((p) => p.id === produtoId);
    expect(pendente, "o produto semeado deve entrar em produtos_pendentes").toBeTruthy();
    expect(pendente!.pendencias.map((p) => p.motivo).join(" ")).toContain("não combina");

    // 2. Na lista ele aparece marcado; em "Mais informações > Dados fiscais",
    // o status e a herança. A ficha deixou de ter abas: os dados fiscais viram
    // um Accordion (abre sozinho quando o produto já tem dado fiscal/status).
    await page.goto(`/app/products?busca=${encodeURIComponent(codigoProduto)}`);
    const linhaDoProduto = page.getByTestId(`produto-${codigoProduto}`);
    await expect(linhaDoProduto).toBeVisible({ timeout: 20_000 });
    // A lista nova renderiza tabela (desktop) E cartões (390) no DOM; o mesmo
    // selo `rtc-pendente-<codigo>` aparece nos dois. Escopar na linha evita a
    // violação de strict mode sem depender de qual dos dois está visível.
    await expect(linhaDoProduto.getByTestId(`rtc-pendente-${codigoProduto}`)).toBeVisible({
      timeout: 20_000,
    });
    await page.getByTestId(`editar-${codigoProduto}`).click();
    await expect(page.getByTestId("form-editar-produto")).toBeVisible();
    const blocoFiscais = page.getByTestId("editar-bloco-fiscais");
    await expect(blocoFiscais).toBeVisible();
    if ((await blocoFiscais.getAttribute("aria-expanded")) !== "true") {
      await blocoFiscais.click();
    }
    await expect(blocoFiscais).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByTestId("editar-rtc-status")).toContainText(
      "produto com pendência para ativar",
    );
    await expect(page.getByTestId("editar-rtc-status")).toContainText("não combina");
    await expect(page.getByTestId("editar-rtc-heranca")).toContainText(
      "Herda o padrão da empresa: cAtivSN 01 · CST 000 · cClassTrib 000001",
    );

    // 3. Tentativa de ativar com pendência: botão bloqueado + nenhum PUT.
    await page.goto("/app/notas?aba=config");
    await expect(
      page.getByRole("heading", { level: 1, name: /notas fiscais/i }),
    ).toBeVisible({ timeout: 20_000 });
    // Hidratação antes de mexer em campos controlados.
    await page.waitForTimeout(1_200);
    const pendencias = page.getByTestId("rtc-pendencias");
    await expect(pendencias).toContainText(nomeProduto, { timeout: 20_000 });
    await expect(pendencias).toContainText("não combina com o CST efetivo");
    const itemPendente = page.getByTestId(`rtc-pendencia-produto-${produtoId}`);
    await expect(itemPendente).toBeVisible();
    await expect(itemPendente.getByRole("link", { name: nomeProduto })).toHaveAttribute(
      "href",
      /\/app\/products\?busca=/,
    );

    await page.getByTestId("rtc-modo").selectOption("simples");
    await expect(page.getByTestId("rtc-cativsn")).toHaveValue("01");
    await expect(page.getByTestId("rtc-cst")).toHaveValue("000");
    await expect(page.getByTestId("rtc-cclass-trib")).toHaveValue("000001");
    await expect(page.getByTestId("rtc-aliquota-aviso")).toContainText(
      "Sem a alíquota efetiva de 01/2027 cadastrada",
    );
    await expect(page.getByTestId("rtc-pendencia-aliquota")).toBeVisible();
    const botaoAtivar = page.getByTestId("rtc-ativar");
    await expect(botaoAtivar).toBeDisabled();

    let putsFiscalSettings = 0;
    page.on("request", (req) => {
      if (
        req.method() === "PUT" &&
        new URL(req.url()).pathname === "/api/v1/fiscal-settings"
      ) {
        putsFiscalSettings += 1;
      }
    });
    // Clique forçado no botão desabilitado: o browser não dispara o clique.
    // Se a guarda de disabled for removida, o PUT sai e o contador sobe.
    await botaoAtivar.click({ force: true, timeout: 1_500 }).catch(() => {});
    await page.waitForTimeout(600);
    expect(putsFiscalSettings, "nenhum PUT deve sair com a ativação bloqueada").toBe(0);

    // 4. Alíquota mensal manual: partilha oficial, preview e lista persistida.
    await page.getByTestId("rtc-aliquota-competencia").fill(competenciaMes);
    await page.getByTestId("rtc-aliquota-das").fill("9,45");
    await page.getByTestId("rtc-aliquota-anexo").selectOption("1");
    await page.getByTestId("rtc-aliquota-faixa").selectOption("1");
    await expect(page.getByTestId("rtc-aliquota-partilha-ibs")).toHaveValue("0.17");
    await expect(page.getByTestId("rtc-aliquota-partilha-cbs")).toHaveValue("15.33");
    const memoria = page.getByTestId("rtc-aliquota-memoria");
    await expect(memoria).toContainText("pIBS_SN 0,0161%");
    await expect(memoria).toContainText("pCBS_SN 1,4487%");
    await expect(memoria).toContainText("9.45% × 0.17% = 0.0161% (IBS)");
    await expect(memoria).toContainText("9.45% × 15.33% = 1.4487% (CBS)");

    const respostaPut = page.waitForResponse(
      (r) =>
        r.request().method() === "PUT" &&
        new URL(r.url()).pathname === "/api/v1/fiscal-rtc-aliquotas",
    );
    await page.getByTestId("rtc-aliquota-salvar").click();
    expect((await respostaPut).status()).toBe(200);

    const linha = page.getByTestId(`rtc-aliquota-item-${competenciaMes}`);
    await expect(linha).toBeVisible({ timeout: 20_000 });
    await expect(linha).toContainText("12/2099");
    await expect(linha).toContainText("Manual");
    await expect(linha).toContainText("9.45% × 0.17% = 0.0161% (IBS)");
    await expect(linha).toContainText("9.45% × 15.33% = 1.4487% (CBS)");
    await expect(linha).toContainText("Anexo 1 · 1ª faixa");

    const listaApi = await page.request.get("/api/v1/fiscal-rtc-aliquotas");
    expect(listaApi.ok()).toBeTruthy();
    const linhas = ((await listaApi.json()) as { data: Array<Record<string, unknown>> }).data;
    const salva = linhas.find((l) => String(l.competencia).startsWith(competenciaMes));
    expect(salva, "linha de 12/2099 deve existir no GET").toBeTruthy();
    expect(Number(salva!.p_ibs_sn)).toBeCloseTo(0.0161, 4);
    expect(Number(salva!.p_cbs_sn)).toBeCloseTo(1.4487, 4);
    expect(String(salva!.memoria_calculo)).toContain("9.45% × 15.33% = 1.4487%");
  } finally {
    // Restaura o banco do e2e: config original, alíquota de teste e produto.
    if (configPreparada) {
      if (original) {
        await servico
          .from("fiscal_settings")
          .update(original)
          .eq("organization_id", orgId)
          .then(() => undefined);
      } else {
        await servico
          .from("fiscal_settings")
          .delete()
          .eq("organization_id", orgId)
          .then(() => undefined);
      }
    }
    await servico
      .from("fiscal_rtc_aliquotas_sn")
      .delete()
      .eq("organization_id", orgId)
      .eq("competencia", competenciaTeste)
      .then(() => undefined);
    if (produtoId) {
      await page.request.delete(`/api/v1/products/${produtoId}`).catch(() => undefined);
      await servico
        .from("catalog_products")
        .delete()
        .eq("organization_id", orgId)
        .eq("id", produtoId)
        .then(() => undefined);
    }
  }
});
