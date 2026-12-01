import { chromium } from "@playwright/test";
import * as fs from "node:fs";

// A senha das contas de teste é sorteada por execução do seed (01/12/2026) e
// mora em `.e2e-creds.json`, que é gitignored. Literal aqui publicava credencial
// de produção num repositório público.
function senhaDeTeste(): string {
  const doArquivo = (() => {
    try {
      return (JSON.parse(fs.readFileSync(".e2e-creds.json", "utf8")) as { password?: string })
        .password;
    } catch {
      return null;
    }
  })();
  const senha = process.env.E2E_PASSWORD ?? doArquivo;
  if (!senha) {
    console.error("Rode scripts/seed-e2e-credentials.ts antes: .e2e-creds.json não tem senha.");
    process.exit(1);
  }
  return senha;
}

const PASSWORD = senhaDeTeste();
const EMAIL = process.argv[2] || "e2e-agent@nexus.test";
(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  page.on("response", (r) => {
    if (r.url().includes("login") || r.url().includes("auth") || r.status() >= 400) {
      console.log("[resp]", r.status(), r.request().method(), r.url());
    }
  });
  await page.goto("http://localhost:3000/login", { waitUntil: "domcontentloaded" });
  await page.locator("#email").focus();
  await page.waitForTimeout(300);
  await page.locator("#email").pressSequentially(EMAIL, { delay: 30 });
  await page.locator("#password").focus();
  await page.waitForTimeout(200);
  await page.locator("#password").pressSequentially(PASSWORD, { delay: 30 });
  console.log("EMAIL VAL:", await page.locator("#email").inputValue());
  console.log("PASS LEN:", (await page.locator("#password").inputValue()).length);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForTimeout(6000);
  console.log("FINAL URL:", page.url());
  console.log("COOKIES:", (await ctx.cookies()).map((c) => c.name).join(","));
  const body = await page.locator("body").innerText();
  console.log("BODY SNIPPET:", body.slice(0, 600));
  await browser.close();
})();
