/**
 * Login de admin com MFA que sobrevive ao banco compartilhado.
 *
 * Duas coisas derrubam bateria inteira aqui, e nenhuma é bug de tela:
 *
 * 1. **O código TOTP não pode ser reusado.** Ele vale pela janela de 30 s, mas o
 *    servidor aceita cada um UMA vez (proteção contra replay). Testes que logam
 *    em sequência caem na mesma janela e mandam o mesmo código; o segundo é
 *    recusado. Por isso o último código enviado fica guardado no módulo.
 *
 * 2. **O segredo pode ter sido rotacionado por outra sessão.**
 *    `seed-e2e-credentials.ts` remove e reenrola o fator TOTP do admin, e várias
 *    frentes compartilham este Supabase local. Quando isso acontece no meio de
 *    uma execução, o `.e2e-creds.json` em disco aponta para um fator que não
 *    existe mais e todo login falha com "MFA falhou" — sintoma que lê como bug
 *    de senha, de relógio ou da tela de MFA. Medido nesta sessão: quatro vezes.
 *    A saída é re-semear UMA vez e tentar de novo, em vez de acusar a tela.
 *
 * 3. **O relógio desta máquina pode não ser o do servidor.** O GoTrue julga o
 *    TOTP pelo tempo do contêiner; o host pode andar à frente (medido: +47 s).
 *    A compensação mora em `utils/totp.ts` e é medida uma vez por run pelo
 *    `globalSetup` (`E2E_CLOCK_OFFSET_MS`) — todos os specs digitam TOTP com
 *    o relógio do servidor.
 */
import { execNpx } from "../utils/npx";
import * as fs from "node:fs";
import * as path from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { agoraNoServidor, generateTotp, medirDeslocamentoRelogio, msUntilNextTotpWindow } from "../utils/totp";

const CREDS_PATH = path.join(process.cwd(), ".e2e-creds.json");

export interface CredsE2E {
  password: string;
  users: Record<string, { email: string }>;
  admin_totp?: { secret: string; factor_id?: string };
  /** TOTP do `e2e-dono` — dono do servidor (`/admin/*` é superfície dele). */
  dono_totp?: { secret: string; factor_id?: string };
  /**
   * O agente que o seed de credenciais cria. **É um `rag_bot`** — a tela de
   * configuração por papéis é do `mcp_agent`, então não serve para ela.
   */
  default_agent_id?: string;
  /** `mcp_agent` + versão criados por `scripts/seed-e2e-capacidades.ts`. */
  capacidades?: { agent_id: string; version_id: string };
  /**
   * O cenário da agenda, escrito por `scripts/seed-e2e-agenda.ts`: tipo de
   * atendimento, jornada publicada e contato. Cada spec que precisa dele roda
   * o seed por si (é idempotente) — o CI não o roda em passo próprio.
   */
  agenda?: {
    tipo_id: string;
    tipo_slug: string;
    tipo_nome: string;
    dono_user_id: string;
    contato_id: string;
    contato_nome: string;
    fuso: string;
  };
}

export function lerCreds(): CredsE2E {
  if (!fs.existsSync(CREDS_PATH)) semearCredenciais();
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as CredsE2E;
}

/**
 * Re-semeia as credenciais **e reconstitui a cadeia que elas derrubam**.
 *
 * `seed-e2e-credentials.ts` reescreve o `.e2e-creds.json` INTEIRO. Os blocos
 * que os outros seeds acrescentam ao mesmo arquivo (`capacidades`, a credencial
 * de IA e a sessão de canal do follow-up) vão junto — e como este helper roda
 * no MEIO de um login, o efeito aparece longe da causa: um spec que já tinha
 * semeado sua fixture vê o campo sumir e falha dizendo "rode o seed antes",
 * logo depois de um seed que imprimiu sucesso. Medido nesta sessão, duas vezes.
 *
 * `seed-e2e-followup-agent` entra aqui porque é pré-requisito declarado de
 * `seed-e2e-capacidades` (que aborta com "Rode antes: …") e escreve no mesmo
 * arquivo. O bloco `capacidades` NÃO entra: nem todo spec precisa de um
 * `mcp_agent`, e quem precisa já o semeia — e precisa semear depois do login,
 * de qualquer forma.
 */
export function semearCredenciais(): CredsE2E {
  execNpx(["tsx", "scripts/seed-e2e-credentials.ts"], { stdio: "inherit" });
  execNpx(["tsx", "scripts/seed-e2e-followup-agent.ts"], { stdio: "inherit" });
  return JSON.parse(fs.readFileSync(CREDS_PATH, "utf8")) as CredsE2E;
}

let ultimoCodigoEnviado: string | null = null;

// Relógio (host↔GoTrue) mora em `utils/totp.ts` desde que o `globalSetup` do
// Playwright passou a medi-lo uma vez por run e publicar em
// `E2E_CLOCK_OFFSET_MS` — a explicação completa (e o sintoma de offset: todo
// código TOTP recusado, lido como bug de MFA) está lá. Aqui só importa.

type DesfechoMfa = "ok" | "rotacionado" | "bloqueado" | "falhou";

/**
 * Segundos que faltam para o teto por usuário do `verifyMfa` liberar a conta,
 * ou `null` quando não há travamento na tela.
 *
 * O teto (`AUTH_LIMITS.mfa`: 10 verificações por usuário em 5 min) é consumido
 * por TODA verificação, inclusive as que acertam — e a suíte loga o MESMO admin
 * dezenas de vezes. Em execução rápida o 11º login do bloco encontra a tela já
 * travada: os dígitos vêm `disabled` e o `alert` diz os segundos restantes.
 * Medido em 11/12/2026 no `expedicao-adicionar-por-item` (CI): 272s restantes,
 * e o helper lia isso como "fator rotacionado", re-semeava à toa e reprovava.
 * Re-semear não pode resolver: o balde é keyed no id do usuário, que o seed
 * reaproveita. Aqui a espera passa a ser possível.
 */
async function segundosAteDesbloquear(page: Page): Promise<number | null> {
  const alerta = page.getByRole("alert").filter({ hasText: /Muitas tentativas/ });
  if ((await alerta.count()) === 0) return null;
  const texto = (await alerta.first().textContent()) ?? "";
  const segundos = /(\d+)\s*s/.exec(texto)?.[1];
  return segundos ? Number(segundos) : 0;
}

/**
 * Soma tempo ao teste em curso. Fora do Playwright (scripts de captura que
 * importam este arquivo) não existe teste e não há o que estender.
 */
function estenderTimeoutDoTeste(extraMs: number): void {
  try {
    test.setTimeout(test.info().timeout + extraMs);
  } catch {
    // script avulso: sem teste, sem timeout a estender.
  }
}

async function tentarMfa(page: Page, secret: string, tentativas: number): Promise<DesfechoMfa> {
  for (let i = 0; i < tentativas; i++) {
    if ((await segundosAteDesbloquear(page)) !== null) return "bloqueado";

    if (
      msUntilNextTotpWindow(agoraNoServidor()) < 3_000 ||
      generateTotp(secret, agoraNoServidor()) === ultimoCodigoEnviado
    ) {
      await page.waitForTimeout(msUntilNextTotpWindow(agoraNoServidor()) + 300);
    }
    const codigo = generateTotp(secret, agoraNoServidor());
    ultimoCodigoEnviado = codigo;

    const digito = page.locator('input[aria-label="Dígito 1"]');
    try {
      await digito.waitFor({ state: "visible", timeout: 15_000 });
    } catch {
      // A tela de MFA pode SUMIR no meio da espera: outra sessão rodou o seed,
      // removeu o fator e o app devolveu a pessoa para `/login`. Devolver
      // `false` faz `loginCom` re-semear e tentar de novo UMA vez — em vez de
      // estourar um timeout que se lê como "a tela de MFA quebrou". Medido em
      // 19/11/2026 com duas sessões no mesmo Supabase local: 2 de 4 testes
      // pararam nesta linha, com a página de volta no formulário de login.
      return "rotacionado";
    }
    // O campo desabilita enquanto o código anterior é verificado OU quando o
    // fator foi removido/rotacionado por outro seed. Esperar 10s e clicar num
    // campo disabled queimava 5 min por login (medido no critical da 1.61.1).
    // Prazo curto: se continuar disabled, o desfecho diz ao `loginCom` o que
    // fazer — esperar o teto por usuário (o balde) ou re-semear (o fator).
    for (let espera = 0; espera < 12 && (await digito.isDisabled()); espera++) {
      await page.waitForTimeout(500);
    }
    if (await digito.isDisabled()) {
      // O disabled tem DUAS causas e elas pedem ações opostas. O alerta de
      // "Muitas tentativas" é o teto de verificações por usuário: re-semear é
      // inútil, porque o id não muda. Sem o alerta, o fator é que se foi.
      if ((await segundosAteDesbloquear(page)) !== null) return "bloqueado";
      console.warn("[e2e] MFA: Dígito 1 continuou disabled; re-semeando as credenciais");
      return "rotacionado";
    }
    await digito.click();
    await page.keyboard.type(codigo, { delay: 40 });
    try {
      await page.waitForURL(/\/app\//, { timeout: 10_000 });
      return "ok";
    } catch {
      await page.waitForTimeout(msUntilNextTotpWindow(agoraNoServidor()) + 300);
    }
  }
  return "falhou";
}

/**
 * Login genérico com MFA. O secret é relido DE CADA volta do retry: a
 * re-semeadura reenrola o fator no meio do caminho, e um secret lido antes do
 * retry seria o fator que já não existe. `rotulo` só nomeia a falha.
 */
async function loginCom(
  page: Page,
  creds: CredsE2E,
  chaveUser: "admin" | "dono",
  chaveTotp: "admin_totp" | "dono_totp",
  rotulo: string,
): Promise<CredsE2E> {
  let atuais = creds;
  await medirDeslocamentoRelogio();

  let resemeou = false;
  let esperasDeBloqueio = 0;
  let ultimoDesfecho: DesfechoMfa = "falhou";

  // Quatro voltas: uma tentativa normal, um re-seed e até duas esperas de
  // janela. O caso que estourou no CI gasta exatamente essas (código errado →
  // re-seed → bloqueio → espera → login bom).
  for (let volta = 0; volta < 4; volta++) {
    const email = atuais.users[chaveUser]!.email;
    const secret = atuais[chaveTotp]?.secret;
    if (!secret) {
      expect(false, `.e2e-creds.json sem ${chaveTotp} — rode seed-e2e-credentials.ts`).toBe(true);
    }
    await page.goto("/login");
    await page.locator("#email").fill(email);
    await page.locator("#password").fill(atuais.password);
    await page.getByRole("button", { name: /entrar/i }).click();

    // Espera o desfecho do login, e ele tem DOIS: `/login/mfa` quando o GoTrue
    // exige o segundo fator, `/app/…` quando não exige. Exigir só o primeiro
    // transformava uma condição do BANCO em timeout de 30 s que parece defeito
    // de tela.
    //
    // Medido em 19/11/2026 nesta máquina, com duas sessões usando o MESMO
    // Supabase local: `seed-e2e-credentials.ts` roda em paralelo, remove e
    // reenrola o fator TOTP do admin, e a verificação de uma das sessões perde
    // a corrida — o fator fica `unverified`. A partir daí o login do admin não
    // pede MFA e cai direto em `/app/inbox`; `waitForURL(/login/mfa)` estoura
    // em 3 de 4 testes, sem nenhuma tela errada. A consulta que confirma:
    //
    //   auth.admin.getUserById(admin).factors →
    //     [{ status: "unverified", factor_type: "totp" }]
    //
    // O CI não tem essa corrida (o seed roda UMA vez por job), e a suíte
    // continua a mesma: quem prova MFA é `auth`/`reset-password-mfa`, não este
    // helper. Aqui o que se quer é uma SESSÃO — com ou sem segundo fator.
    await page.waitForURL(/\/(login\/mfa|app\/)/, { timeout: 30_000 });
    if (!/\/login\/mfa/.test(new URL(page.url()).pathname)) return atuais;

    const desfecho = await tentarMfa(page, secret!, 3);
    if (desfecho === "ok") return atuais;
    ultimoDesfecho = desfecho;

    if (desfecho === "bloqueado" && esperasDeBloqueio < 2) {
      // Teto por usuário do `verifyMfa` (AUTH_LIMITS.mfa: 10 em 5 min) batido
      // pela própria suíte, que loga o mesmo admin dezenas de vezes. Esperar é
      // a única saída: o balde é do id, e re-semear não muda o id. O tempo de
      // espera entra no timeout do teste, senão a espera correta viraria
      // "timeout" — o defeito que este helper existe para não produzir.
      const segundos = (await segundosAteDesbloquear(page)) ?? 0;
      const esperaMs = (Math.max(segundos, 5) + 2) * 1000;
      // Janela fixa de 300 s do `checkRateLimit` (epoch), a mesma do balde
      // `auth:mfa:id`. Vai no log para o próximo vermelho mostrar ONDE a
      // suíte parou, em vez de só "failed after 2 attempts".
      const janela = new Date(Math.floor(Date.now() / 300_000) * 300_000).toISOString();
      esperasDeBloqueio++;
      estenderTimeoutDoTeste(esperaMs + 5_000);
      console.warn(
        `[e2e] MFA: mfa_locked em ${rotulo} — aguardando ${Math.round(esperaMs / 1000)}s ` +
          `na janela ${janela} (resemear não ajuda: o balde é do usuário)`,
      );

      await page.waitForTimeout(esperaMs);
      ultimoCodigoEnviado = null;
      volta--; // esperar o teto não gastou tentativa de código
      continue;
    }

    if (desfecho !== "bloqueado" && !resemeou) {
      // O segredo em disco não vale mais: outra sessão rodou o seed. Re-semeia
      // UMA vez e tenta de novo — na segunda falha o problema é outro e o teste
      // deve morrer dizendo isso, em vez de re-semear em círculo.
      console.warn("[e2e] MFA rotacionado; re-semeei as credenciais e sigo");
      resemeou = true;
      atuais = semearCredenciais();
      ultimoCodigoEnviado = null;
    }
  }

  expect(
    false,
    ultimoDesfecho === "bloqueado"
      ? `MFA de ${rotulo} ficou travado pelo teto por usuário (10 verificações em 5 min) ` +
          "mesmo depois de esperar a janela: a suíte loga a mesma conta rápido demais"
      : `MFA de ${rotulo} continuou disabled mesmo depois de re-semear as credenciais — não é o fator rotacionado`,
  ).toBe(true);
  return atuais;
}

/**
 * Loga como admin. Devolve as credenciais em vigor - que podem ter sido
 * re-semeadas no meio do caminho, e nesse caso são diferentes das que o chamador
 * tinha em mãos.
 */
export async function loginComoAdmin(page: Page, creds: CredsE2E): Promise<CredsE2E> {
  return loginCom(page, creds, "admin", "admin_totp", "admin");
}

/**
 * Loga como `e2e-dono` (dono do servidor). `/admin/*` é superfície EXCLUSIVA
 * dele: `requirePlatformAdmin` lê `platform_admins` e o `e2e-admin` não tem
 * linha lá (medido — cai em `/admin/forbidden`).
 */
export async function loginComoDono(page: Page, creds: CredsE2E): Promise<CredsE2E> {
  return loginCom(page, creds, "dono", "dono_totp", "dono");
}
