/**
 * COLETOR DE PEDIDOS DO MERCOS — fora do repositório, de propósito.
 *
 * Por que fora: este arquivo é operacional e one-off. Ele lê credencial do
 * ambiente e conversa com um ERP de terceiro. Nada disso pertence ao git do
 * produto — nem por acidente, nem num commit depressa.
 *
 * ─── O QUE ELE FAZ ───────────────────────────────────────────────────────
 *
 * 1. Entra no painel (credencial só de `MERCOS_EMAIL`/`MERCOS_SENHA`).
 * 2. Percorre a LISTA de pedidos por cursor (`ultimo_id`), do período pedido.
 * 3. Para cada pedido, lê a página de DETALHE e extrai cabeçalho + itens.
 * 4. Grava JSONL incremental — se parar no meio, não perde o que já leu.
 * 5. RECONCILA: soma dos itens tem que bater com o total do pedido.
 *    Quando não bate, marca `diverge: true` e NÃO esconde — é o alarme que
 *    impede 572 pedidos com item errado de entrarem como verdade.
 *
 * ─── POR QUE RECONCILIA E NÃO SÓ CONTA ───────────────────────────────────
 *
 * Parse de HTML de terceiro é frágil por natureza: uma classe nova no CSS
 * move uma coluna e o número sai errado sem erro nenhum. A soma dos itens é a
 * única verdade que o próprio sistema dá, e é independente do meu parser. Se
 * ela não fecha, o parser está errado — e um pedido sem item é melhor do que
 * um pedido com item errado, porque faturamento e comissão mentem em silêncio.
 *
 * Uso:
 *   MERCOS_EMAIL=... MERCOS_SENHA=... node coletar.mjs --de 01/09/2026 --ate 14/10/2026
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { buracosParaReprocessar } from "./buracos.mjs";
import {
  carregarCache,
  chaveCache,
  escolherFichaDaBusca,
  fichaPertenceAoDocumento,
  lerEnderecoDaFicha,
  lerEnderecoDoCache,
  montarEntradaCache,
  salvarCache,
} from "./endereco-cliente.mjs";

import { chromium } from "@playwright/test";

import { lerCartao, lerCliente } from "./cliente.mjs";
import { abrirPaginaDaLista, classificarPaginaDaLista } from "./leitura-da-lista.mjs";
import { lerListaDoCenso } from "./lista-censo.mjs";

const arg = (nome, padrao) => {
  const i = process.argv.indexOf(`--${nome}`);
  return i > -1 ? process.argv[i + 1] : padrao;
};

const EMPRESA = process.env.MERCOS_EMPRESA || "338282";
const BASE = `https://app.mercos.com/${EMPRESA}`;
const SAIDA = arg("saida", new URL("./pedidos.jsonl", import.meta.url).pathname);
const ANDAMENTO = arg("andamento", new URL("./andamento.json", import.meta.url).pathname);
/** Censo da reconciliação: a LISTA, que leva minutos, não os detalhes (12 h). */
const LISTA_SAIDA = arg("lista-saida", process.env.MERCOS_LISTA_JSONL || "");
/**
 * Reaproveita o censo já coletado numa busca dirigida por `--numeros`.
 * Sem isto, abrir o detalhe de UM pedido custaria outra varredura inteira.
 */
const LISTA_ENTRADA = arg("lista-entrada", process.env.MERCOS_LISTA_ENTRADA || "");
/** Só o censo: a reconciliação não abre detalhe de quem está presente. */
const SO_LISTA = process.argv.includes("--so-lista");
/**
 * Busca pontual por números antigos (ex.: --numeros 16387,16389,...).
 * A listagem NÃO filtra por data: percorremos a lista e abrimos o detalhe
 * SÓ destes números, com o mesmo parser de sempre.
 */
const NUMEROS = new Set(
  (arg("numeros", "") || "").split(",").map((n) => Number(n.trim()))
    .filter((n) => Number.isInteger(n) && n > 0),
);

const DE = arg("de", "01/09/2026");
const ATE = arg("ate", "31/12/2026");
/** Só o que ainda não foi importado: o banco tem até este número. */
const A_PARTIR_DE = Number(arg("a-partir-de", "18459"));
const CORTE_LISTA = NUMEROS.size > 0 ? Math.max(0, Math.min(...NUMEROS) - 1) : A_PARTIR_DE;
/**
 * Primeira coleta ever: o worker passa `--a-partir-de 0` quando
 * `maior_numero_mercos` é nulo (nenhum pedido importado ainda). Só nesse caso
 * uma página renderizada com 0 cartões pode ser "não há pedido ainda" e não
 * falha de leitura/layout — depois da primeira importação o servidor do Mercos
 * sempre devolve a página mais recente, então 0 cartões é erro.
 */
const PRIMEIRA_COLETA = A_PARTIR_DE <= 0;
const LIMITE = Number(arg("limite", "0")) || Infinity;
// 1,2s entre pedidos TOMOU 429 medido em 13/10/2026. O padrão aqui é
// 4s: mais lento, e a recoleta é retomável, então demorar não custa nada.
const ESPERA_MS = Number(arg("espera", "4000"));
/** Recuo a partir de 429. O limite do servidor é curto: 30s sobe a 10min. */
const RECUO_INICIAL = 30_000;
const RECUO_MAXIMO = 600_000;

/**
 * Quanto esperar a TELA DE LOGIN do Mercos.
 *
 * O padrão do Playwright é 30s. Medido em 17/11/2026: dois "Atualizar do
 * Mercos" seguidos morreram em `page.fill` com "Timeout 30000ms exceeded —
 * waiting for input[type=email]" e nenhum pedido foi lido. A página abre (200,
 * título "Login - Mercos"), mas às vezes o formulário demora a renderizar; o
 * retry minutos depois passou sem mudar nada. 90s cobre a lentidão sem comer o
 * orçamento do scrape (MERCOS_SCRAPE_TIMEOUT_MS padrão = 30 min).
 */
const LOGIN_TIMEOUT_MS = Number(process.env.MERCOS_LOGIN_TIMEOUT_MS || "90000");

// Pausa oficial: ausente = pausado; só `MERCOS_PAUSADO=false` (ou 0/no/off)
// reativa o coletor. Sem isso, um `compose up`/`update.sh` religaria o Mercos.
const PAUSA_MOTIVO = "pausado por decisão do dono";
const PAUSADO = (() => {
  const valor = String(process.env.MERCOS_PAUSADO ?? "").trim().toLowerCase();
  if (!valor) return true;
  return !["0", "false", "nao", "não", "no", "off"].includes(valor);
})();
if (PAUSADO) {
  console.log(`  ${PAUSA_MOTIVO}: coletor não abre o Mercos.`);
  process.exit(0);
}

const email = process.env.MERCOS_EMAIL;
const senha = process.env.MERCOS_SENHA;
if (!email || !senha) {
  console.error("Falta MERCOS_EMAIL ou MERCOS_SENHA no ambiente.");
  process.exit(1);
}

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const moeda = (s) => {
  const m = String(s ?? "").replace(/[^\d,.-]/g, "").replace(/\./g, "").replace(",", ".");
  const v = Math.round(parseFloat(m || "0") * 100);
  return Number.isFinite(v) ? v : 0;
};

/** O que já foi lido — é o que torna o rodízio retomável. */
function lidos() {
  if (!existsSync(SAIDA)) return new Set();
  return new Set(
    readFileSync(SAIDA, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => {
        try {
          return JSON.parse(l).numero;
        } catch {
          return null;
        }
      })
      .filter((n) => n != null),
  );
}


/** Números que o coletor JÁ viu mas que nunca chegaram ao banco. */
async function numerosPerdidosNoBanco(jaLidos) {
  const todos = [...jaLidos];
  if (todos.length === 0) return [];
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "";
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  const org = process.env.MERCOS_ORG_ID || "";
  if (!url || !key || !org) return [];
  const admin = createClient(url, key, { auth: { persistSession: false } });
  const vistos = [];
  for (let i = 0; i < todos.length; i += 500) {
    const pedaco = todos.slice(i, i + 500);
    const { data, error } = await admin
      .from("commercial_orders")
      .select("numero_mercos")
      .eq("organization_id", org)
      .in("numero_mercos", pedaco);
    if (error) return [];
    for (const linha of data ?? []) vistos.push(linha.numero_mercos);
  }
  return buracosParaReprocessar({
    vistosNoColetor: todos,
    numerosNoBanco: vistos,
    aPartirDe: A_PARTIR_DE,
    limite: MAX_BURACOS,
  });
}

const MAX_BURACOS = Number(process.env.MERCOS_MAX_BURACOS || "50");
const alvoReprocesso = [];

// ENDEREÇO DA FICHA DO CLIENTE — 2 requisições por cliente novo (busca pela
// lista + ficha), cache por documento com validade de 30 dias e teto por
// rodada. Nunca bloqueia o pedido: é enriquecimento, não pré-requisito.
const CACHE_ENDERECO = process.env.MERCOS_ENDERECO_CACHE || "/data/mercos/enderecos-clientes.json";
const MAX_ENDERECOS = Number(process.env.MERCOS_MAX_ENDERECOS_POR_RODADA || "20");
let cacheEndereco = carregarCache(CACHE_ENDERECO);
const tentadosEndereco = new Set();
let enderecosFeitos = 0;

function mascararDocumento(chave) {
  return chave ? `${chave.slice(0, 4)}…${chave.slice(-2)}` : "?";
}

async function enriquecerEndereco(documento) {
  const chave = chaveCache(documento);
  if (!chave) return null;
  const doCache = lerEnderecoDoCache(cacheEndereco, chave);
  if (doCache) return doCache;
  if (tentadosEndereco.has(chave) || enderecosFeitos >= MAX_ENDERECOS) return null;
  tentadosEndereco.add(chave);
  enderecosFeitos++;
  const aba = await contexto.newPage();
  try {
    // O texto do pedido NÃO traz rua/número/bairro/CEP (medido no 19732), e
    // o pedido só linka a LISTA de clientes. A busca é pelo documento.
    await aba.goto(`${BASE}/clientes/`, { waitUntil: "domcontentloaded" });
    const campo = aba.locator(process.env.MERCOS_SELETOR_BUSCA_CLIENTE || 'input[type="text"], input[placeholder]').first();
    await campo.fill(documento);
    await campo.press("Enter");
    await aba.waitForTimeout(1500);
    // Nunca pegar o primeiro link `/clientes/<id>` da página: ele é o mesmo
    // (a ficha da própria BILL, em Fraiburgo) para qualquer documento. Cada
    // candidato leva o texto da linha/cartão que o contém, e o link só vale
    // se essa linha mostrar o documento pesquisado.
    const candidatos = await aba.evaluate(() => {
      const vistos = new Set();
      return [...document.querySelectorAll('a[href*="/clientes/"]')]
        .map((a) => {
          const href = a.getAttribute("href") || "";
          if (!/\/clientes\/\d+/.test(href)) return null;
          let caixa = a.closest("tr, li, [role='row'], .card, .list-group-item");
          if (!caixa) {
            let pai = a.parentElement;
            for (let i = 0; i < 3 && pai; i++) {
              if ((pai.innerText || "").trim().length > 20) {
                caixa = pai;
                break;
              }
              pai = pai.parentElement;
            }
          }
          return { href, texto: (caixa?.innerText || a.innerText || "").trim() };
        })
        .filter(Boolean)
        .filter((c) => {
          if (vistos.has(c.href)) return false;
          vistos.add(c.href);
          return true;
        });
    });
    const href = escolherFichaDaBusca(candidatos, chave);
    if (!href) {
      console.log(`\n  endereço ${mascararDocumento(chave)}: documento não encontrado na busca`);
      return null;
    }
    await aba.goto(new URL(href, BASE).toString(), { waitUntil: "domcontentloaded" });
    const linhas = await aba.evaluate(() => document.body.innerText.split("\n"));
    if (!fichaPertenceAoDocumento(linhas, chave)) {
      // Ficha de outro cliente (a BILL, em Fraiburgo): não lê nem cacheia.
      console.log(`\n  endereço ${mascararDocumento(chave)}: ficha aberta não é do documento`);
      return null;
    }
    const entrada = montarEntradaCache(chave, lerEnderecoDaFicha(linhas));
    if (!entrada) return null;
    cacheEndereco[chave] = entrada;
    salvarCache(CACHE_ENDERECO, cacheEndereco);
    return { ...entrada.endereco, documento: chave };
  } catch (err) {
    // Não gravamos cache de falha: um 503 de hoje não pode virar "sem endereço"
    // por 30 dias. Na próxima rodada tenta de novo, dentro do teto.
    console.log(`\n  endereço ${mascararDocumento(chave)}: falha ${err instanceof Error ? err.message : String(err)}`);
    return null;
  } finally {
    await aba.close();
  }
}

const STORAGE = process.env.MERCOS_STORAGE_STATE || "";
const CODIGO_FILE = process.env.MERCOS_CODIGO_FILE || "";

/** O código de e-mail só existe quando o Mercos desconfia do dispositivo. */
function codigoDoEmail() {
  if (process.env.MERCOS_CODIGO) return process.env.MERCOS_CODIGO.trim();
  if (CODIGO_FILE && existsSync(CODIGO_FILE)) {
    const lido = readFileSync(CODIGO_FILE, "utf8").replace(/\D/g, "").slice(0, 6);
    if (lido.length === 6) return lido;
  }
  return "";
}

const navegador = await chromium.launch({
  headless: true,
  // O contêiner roda sem CAP_SYS_ADMIN; o sandbox do Chromium não sobe.
  args: ["--no-sandbox"],
});
const contexto = await navegador.newContext({
  locale: "pt-BR",
  viewport: { width: 1440, height: 900 },
  // A sessão persistida é o que evita um código de e-mail por dia. O Mercos
  // passou a pedir código depois da senha (medido em 21/10/2026), e sem
  // storage state o cron das 17h pararia num prompt que ninguém vê.
  ...(STORAGE && existsSync(STORAGE) ? { storageState: STORAGE } : {}),
});
const pagina = await contexto.newPage();

async function entrar() {
  await pagina.goto(`${BASE}/pedidos/`, {
    waitUntil: "domcontentloaded",
    timeout: LOGIN_TIMEOUT_MS,
  });
  if (!pagina.url().includes("/login")) return;

  await pagina.goto("https://app.mercos.com/login/", {
    waitUntil: "domcontentloaded",
    timeout: LOGIN_TIMEOUT_MS,
  });
  await pagina.fill('input[type="email"], input[name="email"]', email, {
    timeout: LOGIN_TIMEOUT_MS,
  });
  await pagina.fill('input[type="password"], input[name="password"]', senha, {
    timeout: LOGIN_TIMEOUT_MS,
  });
  await pagina.click('button:has-text("ENTRAR"), input[type="submit"]', {
    timeout: LOGIN_TIMEOUT_MS,
  });

  // Espera ou o painel, ou o prompt de código. O URL fica em /login nos dois
  // casos por alguns instantes; o texto é o discriminante.
  await pagina.waitForTimeout(5000);
  const texto = await pagina.locator("body").innerText();
  if (/Insira seu c[oó]digo/i.test(texto)) {
    let codigo = codigoDoEmail();
    if (!codigo) {
      // O primeiro login de um dispositivo novo é o ÚNICO que pede código.
      // Ficar esperando o arquivo (em vez de falhar na hora) permite que o
      // operador mande o código sem reiniciar o worker; a sessão é salva logo
      // depois, e o cron das 17h não vê este prompt de novo.
      console.log("  aguardando código do e-mail (MERCOS_CODIGO_FILE)…");
      const limite = Date.now() + Number(process.env.MERCOS_CODIGO_ESPERA_MS || "900000");
      while (!codigo && Date.now() < limite) {
        await dormir(3000);
        codigo = codigoDoEmail();
      }
    }
    if (!codigo) {
      throw new Error(
        "mercos_codigo_necessario: o Mercos pediu o código enviado por e-mail. " +
          "Grave os 6 dígitos em MERCOS_CODIGO_FILE (ou passe MERCOS_CODIGO) e rode de novo; " +
          "depois da primeira entrada a sessão fica salva e o código não é pedido de novo.",
      );
    }
    const campos = pagina.locator('input[type="text"]');
    const n = await campos.count();
    if (n < 6) throw new Error(`mercos_codigo_necessario: esperava 6 campos, achei ${n}`);
    for (let i = 0; i < 6; i++) await campos.nth(i).fill(codigo[i]);
    await pagina.click('button:has-text("continuar")');
  }

  await pagina.waitForFunction((empresa) => location.pathname.includes(empresa), EMPRESA, {
    timeout: 45_000,
  });
  if (STORAGE) {
    mkdirSync(new URL(".", `file://${STORAGE}`).pathname, { recursive: true });
    await contexto.storageState({ path: STORAGE });
  }
  console.log("  login ok:", await pagina.title());
}

try {
  await entrar();
  await pagina.goto(`${BASE}/pedidos/`, { waitUntil: "domcontentloaded" });

  // ─── LISTA: percorre por cursor ─────────────────────────────────────────
  // ═══ POR QUE A VARREDURA PARA PELO NÚMERO E NÃO POR DATA ═══════════════
  //
  // Medido em 13/10/2026 com quatro janelas (1 dia, 1 mês, 6 semanas, 6 anos):
  // as quatro devolveram a MESMA página 1, de #19012 a #19031. O servidor
  // ignora `data_emissao_inicio`/`data_emissao_fim` — e o próprio link
  // "Próxima »" que o Mercos gera descarta o `data_emissao_fim`.
  //
  // Consequência prática: filtrar por data aqui não filtra nada, e a varredura
  // caminha a história inteira. O corte certo é o NÚMERO do pedido, que é
  // monotônico e é o mesmo campo que deduplica a importação. Parar na página
  // em que o maior número já é <= o que o banco tem é o que transforma
  // "~300 páginas" em "~29".
  let lista = [];
  let paginas = 0;
  let parouPor = null;
  if (LISTA_ENTRADA) {
    lista = lerListaDoCenso(LISTA_ENTRADA);
    parouPor = "censo_reusado";
    console.log(`  lista lida do censo: ${lista.length} pedidos`);
  } else {
  let cursor = null;
  const vistos = new Set();

  while (paginas < 400) {
    const qs = new URLSearchParams({
      tipo_pesquisa: "0",
      status: "9",
      data_emissao_inicio: DE,
      data_emissao_fim: ATE,
    });
    if (cursor) qs.set("ultimo_id", cursor);
    const url = `${BASE}/pedidos/?${qs}`;
    // Painel que não renderizou é FALHA NOMEADA (com uma retentativa de
    // timeout maior), nunca DOM vazio virando "lista vazia" e success 0.
    await abrirPaginaDaLista(pagina, url, {
      log: (mensagem) => console.log(`  ${mensagem}`),
    });

    const paginaDados = await pagina.evaluate(() => {
      const STATUS = ["Concluído", "Em orçamento", "Cancelado", "Expedido", "Aprovado", "Faturado"];
      const pedidos = [];
      for (const a of document.querySelectorAll('a[href*="/detalhar/"]')) {
        const id = a.getAttribute("href").match(/pedidos\/(\d+)\/detalhar/)?.[1] ?? null;
        // Sobe até o CARTÃO: o textContent do link é só o número, e o cartão
        // é o ancestral mais próximo que tem número + status + valor juntos.
        let el = a;
        for (let i = 0; i < 8 && el?.parentElement; i++) {
          el = el.parentElement;
          const t = el.innerText || "";
          if (/R\$/.test(t) && STATUS.some((s) => t.includes(s))) break;
        }
        const linhas = (el?.innerText || "").split("\n").map((s) => s.trim()).filter(Boolean);
        if (!id || !linhas.some((l) => /^#\d{3,8}/.test(l))) continue;
        // O cartão é lido no Node (`lerCartao`), onde a regra é testável. Aqui
        // só se coleta o texto: o layout muda entre status, selo, cliente,
        // fantasia e forma de pagamento, e posição fixa já trocou pagamento
        // por nome ("event AVISTA - ...", "- Concluído").
        pedidos.push({ id, linhas });
      }
      const prox = [...document.querySelectorAll("a")]
        .find((a) => /^Próxima/.test(a.textContent.trim()))
        ?.getAttribute("href");
      const cursor = prox ? new URL(prox, location.origin).searchParams.get("ultimo_id") : null;
      return { pedidos, cursor };
    });

    // Painel renderizou: 0 cartões depois da primeira importação é mudança de
    // layout do ERP (erro nomeado), não lista vazia.
    const leitura = classificarPaginaDaLista({
      cartoes: paginaDados.pedidos.length,
      primeiraColeta: PRIMEIRA_COLETA,
    });
    if (leitura.vazia) {
      parouPor = leitura.parouPor;
      break;
    }

    const novos = paginaDados.pedidos
      .map((p) => ({ id: p.id, ...lerCartao(p.linhas) }))
      .filter((p) => p.id && p.numero && !vistos.has(p.id));
    if (novos.length === 0) {
      parouPor = "sem_novos";
      break;
    }
    novos.forEach((p) => vistos.add(p.id));
    lista.push(...novos);
    paginas++;
    process.stdout.write(`\r  lista: ${lista.length} pedidos em ${paginas} pagina(s)`);

    // Para assim que a página inteira já for antiga. `Math.max` da página, e
    // não do acumulado: o que decide é se ESTA página trouxe algo novo.
    const maiorDaPagina = Math.max(...novos.map((p) => p.numero));
    if (maiorDaPagina <= CORTE_LISTA) {
      console.log(`\n  corte atingido na pagina ${paginas} (maior numero ${maiorDaPagina} <= ${CORTE_LISTA})`);
      parouPor = "corte";
      break;
    }

    if (!paginaDados.cursor) {
      parouPor = "sem_cursor";
      break;
    }
    cursor = paginaDados.cursor;
    await dormir(700);
  }
  console.log(`\n  lista fechada: ${lista.length} pedidos entre ${DE} e ${ATE}`);
  // O TOPO da lista, não o topo da página que acionou o corte. O health usa
  // este número contra o maior `numero_mercos` conhecido; a linha do corte traz
  // só a última página (sempre <= CORTE_LISTA) e por isso não serve.
  if (lista.length > 0) {
    console.log(`  topo da lista: ${Math.max(...lista.map((p) => p.numero))}`);
  }
  if (!parouPor) parouPor = paginas >= 400 ? "limite_paginas" : "fim";
  }

  // O censo vai para disco ANTES do detalhe: se o detalhe falhar no meio, a
  // lista já está disponível para a reconciliação comparar número+identidade.
  if (LISTA_SAIDA && !LISTA_ENTRADA) {
    writeFileSync(
      LISTA_SAIDA,
      lista
        .map((p) => JSON.stringify({
          numero: p.numero,
          id_mercos: p.id ?? null,
          cliente_nome: p.razao_lista || p.fantasia_lista || null,
          data_emissao: p.data_emissao_lista || null,
          status: p.status ?? null,
          vendedor: p.vendedor_lista ?? null,
        }))
        .join("\n") + "\n",
    );
    // A meta é o que permite à reconciliação saber se o censo está inteiro.
    // Sem ela, "zero ausentes" não pode ser dito — a rodada vira incompleta.
    writeFileSync(
      `${LISTA_SAIDA}.meta.json`,
      JSON.stringify({
        censo_esperado: lista.length,
        gerado_em: new Date().toISOString(),
        de: DE,
        ate: ATE,
        paginas,
        parou_por: parouPor,
      }) + "\n",
    );
    console.log(`  censo gravado: ${LISTA_SAIDA} (${lista.length} números) + meta`);
  }

  if (SO_LISTA) {
    console.log("  modo só-censo: detalhes não abertos");
    await navegador.close();
    process.exit(0);
  }

  // ─── DETALHE: cabeçalho + itens, com reconciliação ───────────────────────
  const jaLidos = lidos();

  // VARREDURA DE BURACOS (0344): o cursor por número deixa passados os pedidos
  // que o banco pulou por colisão. Comparamos o que o coletor viu com o que
  // chegou ao banco (`numero_mercos`) e recolhemos só a janela, com LIMITE.
  const buracos = await numerosPerdidosNoBanco(jaLidos);
  for (const numero of buracos) {
    const encontrado = lista.find((p) => p.numero === numero);
    if (encontrado) {
      alvoReprocesso.push(encontrado);
      process.stdout.write(`\n  buraco reprocessado: ${numero}`);
    }
  }

  const alvo = NUMEROS.size > 0
    ? lista.filter((p) => NUMEROS.has(p.numero)).sort((a, b) => b.numero - a.numero)
    : [...alvoReprocesso, ...lista
    .filter((p) => p.numero > CORTE_LISTA)
    .filter((p) => !jaLidos.has(p.numero))
    .sort((a, b) => b.numero - a.numero)]
    .filter((p, i, arr) => arr.findIndex((x) => x.numero === p.numero) === i)
    .slice(0, LIMITE);

  console.log(
    `  a importar: ${alvo.length} (ja lidos antes: ${jaLidos.size}; corte: numero > ${CORTE_LISTA}${NUMEROS.size ? "; numeros: " + [...NUMEROS].join(",") : ""})`,
  );
  if (alvo.length === 0) {
    console.log("  nada a fazer.");
  }

  const divergences = [];
  const falhas = [];
  let feitas = 0;
  let tentativas429 = 0;

  for (const pedido of alvo) {
    const dados = await pagina.evaluate(async (id) => {
      const resp = await fetch(`/338282/pedidos/${id}/detalhar/`, {
        headers: { "X-Requested-With": "XMLHttpRequest" },
      });
      const html = await resp.text();
      // ═══ O STATUS HTTP É O QUE SEPARA DADO DE ERRO ══════════════════════
      // Medido em 13/10/2026: ao passar de ~4 requisições seguidas, o servidor
      // respondeu 429 com 39 bytes. Parseado, esse corpo dá "0 itens" e
      // "R$ 0,00" — e a reconciliação aprova, porque 0 == 0. Foi assim que 371
      // pedidos entraram como "cancelado sem itens" quando eram recusa.
      //
      // A reconciliação sozinha NÃO protege: ela não distingue "não tem item"
      // de "não me mandou nada". Só o status HTTP distingue.
      if (!resp.ok) return { http_status: resp.status, erro: true };
      const doc = new DOMParser().parseFromString(html, "text/html");
      doc.querySelectorAll("script,style,noscript").forEach((e) => e.remove());
      const linhas = doc.body.innerText.split("\n").map((s) => s.trim()).filter(Boolean);

      // O card da LISTA nem sempre carrega o status (medido em 21/10/2026:
      // 24 pedidos chegaram com `status_lista` nulo). O detalhe sempre tem o
      // badge de faturamento; ele é a fonte de verdade quando a lista falha.
      const badgeFaturamento = doc.querySelector("#badge-status-faturamento");
      const statusFaturamento =
        badgeFaturamento && !/display\s*:\s*none/i.test(badgeFaturamento.getAttribute("style") || "")
          ? badgeFaturamento.textContent.trim()
          : null;

      // Rótulo -> valor é SEMPRE a linha seguinte. O bloco "Detalhes do pedido"
      // é uma lista de pares; não depende de classe nem de posição de pixel.
      const campo = (rotulo) => {
        // O rotigo vem como "* No do pedido" — o asterisco de "obrigatorio" na
        // frente. Sem tirar o "* " (e os espacos), `startsWith` nao casa e o
        // numero do pedido sai 0 — que e o pior defeito possivel aqui: 0 nao
        // deduplica, e o mesmo pedido entra duas vezes.
        const alvo = rotulo.toLowerCase();
        const i = linhas.findIndex((l) => l.replace(/^[*\s]+/, "").toLowerCase().startsWith(alvo));
        return i > -1 ? (linhas[i + 1] ?? "") : null;
      };

      const itens = [...doc.querySelectorAll("table tr")]
        .map((tr) => [...tr.querySelectorAll("td")].map((td) => td.innerText.trim().replace(/\s+/g, " ")).filter(Boolean))
        .filter((c) => c.length >= 6 && /R\$/.test(c[c.length - 1] ?? ""))
        .map((c) => {
          const codigo = /^\d+$/.test(c[0]) ? c[0] : null;
          const desc = codigo ? c[1] : c[0];
          const comCodigo = codigo ? c : null;
          const ult = comCodigo ? comCodigo[comCodigo.length - 1] : c[c.length - 1];
          const pen = comCodigo ? comCodigo[comCodigo.length - 2] : c[c.length - 2];
          // "1 UN", "3 GL", "12,5 L": o numero vai para `quantidade` e a
          // unidade para `unidade`. Sem esta divisao o item entra com 1 UN de
          // quantidade e o relatorio de quantidade mente.
          const qTexto = c[comCodigo ? 2 : 1] ?? "";
          const qm = qTexto.match(/^([\d.,]+)\s*(.*)$/);
          return {
            codigo,
            descricao: desc,
            quantidade: qm ? parseFloat(qm[1].replace(",", ".")) : null,
            unidade: qm && qm[2] ? qm[2].trim() : null,
            preco_liq: pen,
            subtotal: ult,
          };
        });

      // ═══ BLOCO DO CLIENTE — a parte mais fácil de errar ══════════════════
      //
      // A tela empilha, nesta ordem:
      //     <fantasia>
      //     "- <razão social>"
      //     "- <CNPJ/CPF>"
      //     <telefone>
      //     <cidade>, <uf>
      //
      // A tentação é ancorar no CNPJ e chamar a linha de "razão social". Não é:
      // a linha do CNPJ É o documento, e a razão é a ANTERIOR. Feito assim, o
      // `cliente_nome` de 572 pedidos vira um número de CNPJ — e o nome do
      // cliente é o que o vendedor lê na tela e o que casa o contato.
      // ─── ONDE TERMINA O CLIENTE E COMEÇA A REPRESENTADA ─────────────────
      //
      // Medido em 04/11/2026, no pedido 19438: a página tem DOIS blocos, nesta
      // ordem — "Cliente" (ADRIANA BISON, CPF 017.724.049-00) e "Representada"
      // (BILL COMERCIO DE ESTOPAS, o próprio emitente). O parser pegava o
      // primeiro CNPJ da PÁGINA; como o cliente era pessoa física, o único
      // CNPJ era o da representada — e 133 pedidos entraram com o nome e o
      // CNPJ da própria empresa no lugar do cliente.
      //
      // Duas correções, e as duas eram necessárias:
      //   1. o escopo termina na linha "Representada" (o cliente vem antes);
      //   2. o documento pode ser CPF, não só CNPJ.
      const iRepresentada = linhas.findIndex((l) => /^[^\w]*\s*Representada\s*$/i.test(l));
      const escopo = iRepresentada > -1 ? linhas.slice(0, iRepresentada) : linhas;
      // O documento da representada é usado por `lerCliente` para detectar o
      // pedido cadastrado no nome da própria empresa (loja virtual e venda
      // interna): nesse caso o cliente é CONSUMIDOR FINAL, nunca a empresa.
      const RE_DOC_PAGINA = /^-?\s*(\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}|\d{3}\.\d{3}\.\d{3}-\d{2})/;
      const documentoRepresentada = (() => {
        if (iRepresentada < 0) return null;
        const linha = linhas.slice(iRepresentada).find((l) => RE_DOC_PAGINA.test(l));
        return linha ? (linha.match(RE_DOC_PAGINA) || [])[1] ?? null : null;
      })();
      // O cliente em si é lido no Node (`lerCliente`), a partir do texto até
      // "Representada". É o que cobre o caso SEM documento — que é onde o nome
      // caía para a lista e virava "event AVISTA - ..." / "- Concluído".
      //
      // ═══ INFORMAÇÕES ADICIONAIS — onde o vendedor escreve "pago e entregue" ═
      //
      // O bloco "Detalhes do pedido" tem um par rotulo/valor próprio, fora da
      // lista de campos:
      //
      //     <div class="label-titulo">Informações Adicionais</div>
      //     <div class="label-valor">Pago e ja entregue</div>
      //
      // O `campo()` genérico não serve: ele pega a PRÓXIMA linha da página, e
      // quando o campo está vazio a próxima linha é o botão "Alterar detalhes
      // do pedido" — que viraria observação de todo pedido. Aqui o valor é o
      // irmão do rótulo, então vazio é vazio.
      const infoAdicionais = (() => {
        const titulo = [...doc.querySelectorAll(".label-titulo")].find(
          (el) => el.textContent.trim().replace(/\s+/g, " ").toLowerCase() === "informações adicionais",
        );
        const valor = titulo?.parentElement?.querySelector(".label-valor")?.innerText ?? "";
        const limpo = valor.replace(/\s+/g, " ").trim();
        return limpo === "" || limpo === "---" ? null : limpo;
      })();

      return {
        http_status: resp.status,
        // `numero` NULO é falha de leitura, nunca "pedido sem número". Sem
        // este `if`, o registro entra com 0 e o dedup por número não funciona.
        numero: (() => {
          const bruto = campo("Nº do pedido") || campo("N. do pedido") || "";
          return Number(bruto.replace(/\D/g, "")) || null;
        })(),
        data_emissao: campo("Data da emissão"),
        status_detalhe: statusFaturamento || null,
        vendedor: campo("Vendedor"),
        condicao_pagamento: campo("Cond. de pagamento"),
        valor_frete: campo("Valor do frete"),
        transportadora: campo("Transportadora"),
        contato_cliente: campo("Contato no cliente"),
        // O texto livre de "Informações Adicionais" do ERP. Quem decide o que
        // ele significa é a função do banco (`fn_mercos_pago_e_entregue`), não
        // o coletor: regra de negócio não mora no parser de HTML.
        informacoes_adicionais: infoAdicionais,
        // Texto do bloco do cliente (até "Representada"), lido por `lerCliente`
        // logo depois deste evaluate — o parser puro não roda no navegador.
        cliente_linhas: escopo,
        documento_representada: documentoRepresentada,
        itens,
        total_bruto: (() => {
          // `/^Valor total/` pega "Valor total DO PEDIDO" — que e o campo do
          // formulario de adicionar produto, e vem sozinho, sem valor. O
          // total real e a linha que e EXATAMENTE "Valor total", com o preco
          // na linha seguinte. Sem este `\s*$`, o total sai 0 e a
          // reconciliacao acusa 100% de divergencia.
          const i = linhas.findIndex((l) => /^Valor total\s*$/i.test(l));
          const a1 = i > -1 ? (linhas[i + 1] || "") : "";
          const achado = a1.match(/R\$\s*([\d.,]+)/)?.[1];
          if (achado) return achado;
          // Reserva: o bloco de resumo traz "Total   R$ 200,00" numa linha so.
          return linhas.find((l) => /^Total\s+R\$/i.test(l))?.match(/R\$\s*([\d.,]+)/)?.[1] ?? null;
        })(),
      };
    }, pedido.id);

    // 429: PARA, espera o limite passar e tenta o MESMO pedido depois. Sem
    // espera, o próximo pedido toma 429 também e a recoleta inteira vira lixo
    // silencioso — que é exatamente o que aconteceu na primeira passada.
    if (dados.erro) {
      if (dados.http_status === 429) {
        const espera = Math.min(RECUO_MAXIMO, RECUO_INICIAL * 2 ** (tentativas429++));
        console.log(`\n  429 no pedido ${pedido.numero}: recuando ${Math.round(espera / 1000)}s`);
        writeFileSync(ANDAMENTO, JSON.stringify({ feitas, de: alvo.length, ultima: pedido.numero, aguardando429: true }));
        await dormir(espera);
        continue;
      }
      falhas.push({ numero: pedido.numero, erro: `HTTP ${dados.http_status}` });
      console.log(`\n  pedido ${pedido.numero}: HTTP ${dados.http_status}`);
      continue;
    }
    if (!dados.numero) {
      falhas.push({ numero: pedido.numero, erro: "numero nao encontrado no HTML" });
      continue;
    }

    // O bloco do cliente vem como texto do navegador; a leitura é pura e
    // testável (`cliente.mjs`). Nunca gravar as linhas cruas no JSONL.
    dados.cliente = lerCliente(dados.cliente_linhas, {
      documentoRepresentada: dados.documento_representada,
    });

    // Enriquecimento em separado: se a ficha falhar, o pedido segue normal.
    if (dados.cliente?.documento) {
      dados.cliente.endereco = await enriquecerEndereco(dados.cliente.documento);
    }
    delete dados.cliente_linhas;
    delete dados.documento_representada;

    const somaItens = dados.itens.reduce((a, i) => a + moeda(i.subtotal), 0);
    // O total vem de "Valor total R$ X" — que na página aparece colado.
    const total = moeda(dados.total_bruto);

    const registro = {
      ...dados,
      id_mercos: pedido.id,
      status_lista: pedido.status ?? null,
      razao_lista: pedido.razao_lista ?? null,
      fantasia_lista: pedido.fantasia_lista ?? null,
      vendedor_lista: pedido.vendedor_lista ?? null,
      total_cents: total,
      soma_itens_cents: somaItens,
      bate: somaItens === total,
      coletado_em: new Date().toISOString(),
    };

    if (!registro.bate) divergences.push({ numero: registro.numero, soma: somaItens, total });
    appendFileSync(SAIDA, JSON.stringify(registro) + "\n");
    feitas++;
    if (feitas % 20 === 0) {
      writeFileSync(ANDAMENTO, JSON.stringify({ feitas, de: alvo.length, ultima: registro.numero }));
      process.stdout.write(`\r  detalhe: ${feitas}/${alvo.length} (${divergences.length} divergentes)`);
    }
    await dormir(ESPERA_MS);
  }

  console.log(`\n  detalhe: ${feitas}/${alvo.length} lidos`);
  console.log(`  divergentes (soma dos itens != total): ${divergences.length}`);
  console.log(`  falhas de leitura: ${falhas.length}`);
  if (falhas.length > 0) console.log("  amostra:", JSON.stringify(falhas.slice(0, 10)));
  if (divergences.length > 0) {
    console.log("  amostra:", JSON.stringify(divergences.slice(0, 10)));
    console.log("  >>> NÃO importar sem olhar isto: parse errado entra como verdade.");
  }
  writeFileSync(ANDAMENTO, JSON.stringify({ feitas, de: alvo.length, divergences: divergences.length, falhas: falhas.length, fim: true }));
  writeFileSync(
    SAIDA.replace(/\.jsonl$/, "-resultado.json"),
    JSON.stringify({ lidos: feitas, alvo: alvo.length, divergencias: divergences, falhas, fim: true }),
  );
} catch (err) {
  // Sai com código != 0 e motivo nomeado no stderr: o worker marca a run como
  // `error` e o health mostra a importação parada, em vez de success 0.
  const motivo = err instanceof Error ? err.message : String(err);
  console.error(`ERRO: ${motivo}`);
  process.exitCode = 1;
} finally {
  await navegador.close();
}
