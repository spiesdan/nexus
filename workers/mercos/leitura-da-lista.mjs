/**
 * LEITURA DA LISTA DO MERCOS — falha de leitura é falha, não lista vazia.
 *
 * O silêncio de 14/12/2026: o coletor fazia
 *   await pagina.waitForSelector("#aba-pedidos-react-root", { timeout: 30_000 }).catch(() => {});
 * O catch vazio transformava um painel que NÃO renderizou em DOM vazio; o DOM
 * vazio virava `pedidos: []`; a lista de 0 virava `parouPor: "sem_novos"` e a
 * run terminava em `success` com `a_importar: 0`. O operador e o agente não
 * tinham como saber que os pedidos das últimas horas não entraram.
 *
 * A régua daqui:
 *  - painel não renderizou no timeout → tenta UMA vez de novo com timeout
 *    maior; se falhar de novo, erro nomeado (`mercos_leitura_falhou`);
 *  - painel renderizou e o parser viu 0 cartões → erro "layout do painel
 *    mudou", porque o servidor do Mercos não devolve lista vazia nesta conta
 *    (ignora as datas e devolve sempre a página mais recente);
 *  - única exceção: a PRIMEIRA coleta ever (`maior_numero_mercos` nulo, que o
 *    worker repassa como `--a-partir-de 0`) pode legitimamente ler 0 cartões
 *    e terminar em success 0.
 */

export const SELETOR_PAINEL_PEDIDOS = "#aba-pedidos-react-root";

/**
 * Conta do Mercos bloqueada temporariamente por pagamento não identificado.
 *
 * Medido em 14/12/2026 com a conta do dono: login funciona, mas `/pedidos/`
 * (e `/clientes/`, `/indicadores/`) responde 302 para `/meu_plano/` com
 * "Seu sistema foi bloqueado temporariamente porque não identificamos o seu
 * pagamento". O painel de pedidos nunca renderiza; esperar o seletor por 60s
 * só atrasa o diagnóstico. O bloqueio é externo: o dono precisa regularizar o
 * boleto no Mercos — o coletor não tenta contornar nem repetir login.
 */
export const ERRO_CONTA_BLOQUEADA = "mercos_conta_bloqueada";
export const AVISO_BLOQUEIO_PAGAMENTO = /bloqueado temporariamente|não identificamos o seu pagamento/i;
const CAMINHO_MEU_PLANO = /(?:^|\/)meu_plano\/?$/;

export function erroDeContaBloqueada() {
  const err = new Error(
    "mercos_conta_bloqueada: a conta do Mercos está bloqueada temporariamente por " +
      "pagamento não identificado; o dono precisa regularizar os boletos em aberto no Mercos",
  );
  err.name = "ErroDeContaBloqueadaDoMercos";
  err.codigo = ERRO_CONTA_BLOQUEADA;
  err.motivo = "conta bloqueada temporariamente por pagamento não identificado";
  return err;
}

export function ehUrlMeuPlano(url) {
  try {
    return CAMINHO_MEU_PLANO.test(new URL(String(url ?? "")).pathname);
  } catch {
    return false;
  }
}

export function ehBloqueioDePagamento({ url = "", texto = "" } = {}) {
  return ehUrlMeuPlano(url) || AVISO_BLOQUEIO_PAGAMENTO.test(String(texto ?? ""));
}

async function textoDaPagina(pagina) {
  try {
    if (typeof pagina.locator === "function") {
      const corpo = pagina.locator("body");
      if (corpo && typeof corpo.innerText === "function") {
        return await corpo.innerText({ timeout: 2_000 });
      }
    }
    if (typeof pagina.evaluate === "function") {
      return await pagina.evaluate(() => document.body?.innerText ?? "");
    }
  } catch {
    // Texto é diagnóstico adicional; a URL /meu_plano/ já basta.
  }
  return "";
}

async function paginaBloqueada(pagina) {
  const url = typeof pagina.url === "function" ? pagina.url() : "";
  if (ehUrlMeuPlano(url)) return true;
  return AVISO_BLOQUEIO_PAGAMENTO.test(await textoDaPagina(pagina));
}

/** Timeout da primeira tentativa, igual ao que já existia. */
export const TIMEOUT_PAINEL_MS = 30_000;

/**
 * Timeout da segunda tentativa. O problema é intermitente: às 13:02 de
 * 14/12/2026 o mesmo contêiner leu 40 pedidos na mesma janela em que às 13:07
 * não renderizou. O dobro de folga cobre a lentidão sem estourar o orçamento
 * do scrape (MERCOS_SCRAPE_TIMEOUT_MS padrão = 30 min).
 */
export const TIMEOUT_PAINEL_RETENTATIVA_MS = 60_000;

/** Erro nomeado: o worker e o health leem a mensagem, ninguém chuta "0 novos". */
export function erroDeLeitura(motivo) {
  const err = new Error(`mercos_leitura_falhou: ${motivo}`);
  err.name = "ErroDeLeituraDoMercos";
  err.motivo = motivo;
  return err;
}

/**
 * Abre a página da lista e exige que o painel de pedidos tenha renderizado.
 * Sem `.catch` silencioso: se o root não aparecer, tenta de novo com timeout
 * maior e, se ainda assim não aparecer, lança `mercos_leitura_falhou`.
 *
 * @param {{ goto: Function, waitForSelector: Function }} pagina
 * @param {string} url
 * @param {{ timeouts?: number[], log?: (mensagem: string) => void }} [opcoes]
 */
export async function abrirPaginaDaLista(pagina, url, opcoes = {}) {
  const timeouts =
    Array.isArray(opcoes.timeouts) && opcoes.timeouts.length > 0
      ? opcoes.timeouts
      : [TIMEOUT_PAINEL_MS, TIMEOUT_PAINEL_RETENTATIVA_MS];
  const log = typeof opcoes.log === "function" ? opcoes.log : () => {};
  let ultimoErro = null;

  for (let i = 0; i < timeouts.length; i++) {
    const timeout = timeouts[i];
    try {
      await pagina.goto(url, { waitUntil: "domcontentloaded", timeout });
      // A conta bloqueada redireciona /pedidos/ para /meu_plano/ antes de o
      // painel existir: erro nomeado imediato, sem esperar nem retentar.
      if (await paginaBloqueada(pagina)) throw erroDeContaBloqueada();
      await pagina.waitForSelector(SELETOR_PAINEL_PEDIDOS, { timeout });
      return { tentativas: i + 1 };
    } catch (err) {
      if (err instanceof Error && err.codigo === ERRO_CONTA_BLOQUEADA) throw err;
      if (await paginaBloqueada(pagina)) throw erroDeContaBloqueada();
      ultimoErro = err;
      const restam = i < timeouts.length - 1;
      if (restam) {
        log(
          `painel de pedidos não renderizou (tentativa ${i + 1}, timeout ${timeout}ms); ` +
            `repetindo com ${timeouts[i + 1]}ms`,
        );
      }
    }
  }

  const ultimoTimeout = timeouts[timeouts.length - 1];
  throw erroDeLeitura(
    `painel de pedidos não renderizou após ${timeouts.length} tentativa(s) ` +
      `(último timeout ${ultimoTimeout}ms): ${ultimoErro instanceof Error ? ultimoErro.message : String(ultimoErro)}`,
  );
}

/**
 * Decide o que significa uma página da lista depois que o painel renderizou.
 * Recebe só o que foi observado (cartões lidos, se é a primeira coleta) para
 * ser testável sem navegador.
 *
 * @param {{ cartoes: number, primeiraColeta: boolean }} entrada
 * @returns {{ vazia: boolean, parouPor?: string }}
 */
export function classificarPaginaDaLista({ cartoes, primeiraColeta }) {
  if (Number(cartoes) > 0) return { vazia: false };
  if (primeiraColeta) return { vazia: true, parouPor: "primeira_coleta_vazia" };
  throw erroDeLeitura(
    "layout do painel mudou: o painel renderizou e nenhum pedido foi lido " +
      "(o Mercos não devolve lista vazia depois da primeira importação)",
  );
}
