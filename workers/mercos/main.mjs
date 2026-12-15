/**
 * WORKER DO MERCOS — o navegador dedicado.
 *
 * Por que existe separado do app: o Next atende browser de gente; abrir um
 * Chromium no mesmo processo é caro, aumenta a imagem e coloca a credencial do
 * ERP no processo que renderiza a tela. Aqui o worker só consome a fila
 * `mercos_import_runs`, loga alto e devolve o resumo para a tela.
 *
 * Não é um agente LLM. O caminho é determinístico de propósito: o HTML do
 * Mercos já é frágil; um modelo no meio acrescentaria custo e imprevisibilidade
 * sem resolver o único problema real — parsear a página e reconciliar total.
 */
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";

import { createClient } from "@supabase/supabase-js";

import { CONSUMIDOR_FINAL } from "./cliente.mjs";
import { janelaDeColeta } from "./janela.mjs";
import {
  corteDaColeta,
  corteDaImportacao,
  resolverAlvosDeRevisao,
} from "./corte-da-importacao.mjs";
import { statusDaReconciliacao, ultimoDocumentoJson } from "./saida-json.mjs";
import { lerResumoDoColetor } from "./resumo-do-coletor.mjs";
import { explicarEstouro, limiteDoColetor } from "./limite-do-coletor.mjs";
import { aplicarResultadoDaImportacao, importarPedidoNovo } from "./importar-pedido.mjs";
import { STATUS } from "./status.mjs";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "";
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
const EMAIL = process.env.MERCOS_EMAIL || "";
const SENHA = process.env.MERCOS_SENHA || "";
const EMPRESA = process.env.MERCOS_EMPRESA || "338282";
const POLL_MS = Number(process.env.MERCOS_POLL_MS || "5000");
const SCRAPE_TIMEOUT_MS = Number(process.env.MERCOS_SCRAPE_TIMEOUT_MS || "1800000");
const TMP_ROOT = process.env.MERCOS_TMP_DIR || "/tmp/mercos";

function log(evento, dados = {}) {
  process.stdout.write(
    JSON.stringify({ ts: new Date().toISOString(), worker: "mercos", evento, ...dados }) + "\n",
  );
}

function moedaParaCents(valor) {
  const limpo = String(valor ?? "")
    .replace(/[^\d,.-]/g, "")
    .replace(/\./g, "")
    .replace(",", ".");
  const n = Math.round(Number.parseFloat(limpo || "0") * 100);
  return Number.isFinite(n) ? n : 0;
}

function dataIso(valor) {
  const m = String(valor ?? "").match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return new Date().toISOString();
  // Meio-dia em Brasília: o pedido é uma DATA, e gravar 00:00 UTC faria a
  // lista dele cair no dia anterior em qualquer tela que leia BRT.
  return `${m[3]}-${m[2]}-${m[1]}T15:00:00.000Z`;
}

function dataBr(d) {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(d);
}

function normalizar(linha) {
  const bruto = JSON.parse(linha);
  const statusOrigem = bruto.status_lista ?? bruto.status_detalhe ?? null;
  const status = statusOrigem ? STATUS[statusOrigem] : null;
  if (!status) {
    return { erro: `status não lido na lista (${statusOrigem ?? "ausente"})`, numero: bruto.numero ?? null };
  }
  if (!bruto.numero) {
    return { erro: "número do pedido não encontrado", numero: null };
  }
  if (!bruto.bate) {
    return {
      erro: `soma dos itens ${bruto.soma_itens_cents} != total ${bruto.total_cents}`,
      numero: bruto.numero,
    };
  }

  const cli = bruto.cliente ?? {};
  // Razão social é o nome do cadastro. A fantasia pode ser o nome do
  // vendedor/evento ("event PRAZO - ..."), e era ela que virava o nome do
  // contato: pedido da TRANSGIRES nascia como "event PRAZO - TRANSGIRES".
  // O detalhe é a fonte limpa; a lista fica só como reserva.
  const nomeLista = [bruto.fantasia_lista, bruto.razao_lista]
    .map((x) => (x ?? "").trim())
    .filter(Boolean)
    .join(" - ");
  const clienteNome =
    (cli.razao || cli.fantasia || nomeLista || "").replace(/^[-\u2013]\s*/, "").trim() ||
    // Último recurso: o ERP não tem cliente nenhum no pedido e o cartão da
    // lista também não traz nome. O pedido não pode desaparecer — entra sob o
    // contato canônico CONSUMIDOR FINAL, a mesma regra usada na correção dos
    // pedidos históricos. Se o bloco do cliente voltar numa releitura, a
    // sincronização corrige o nome.
    CONSUMIDOR_FINAL;

  const itens = (bruto.itens ?? []).map((i) => ({
    codigo: i.codigo ?? null,
    descricao: i.descricao ?? "",
    quantidade: Number(i.quantidade ?? 1),
    preco_unit_cents: moedaParaCents(i.preco_liq),
    subtotal_cents: moedaParaCents(i.subtotal),
  }));

  return {
    pedido: {
      numero: bruto.numero,
      status,
      status_origem: statusOrigem,
      cliente_nome: clienteNome.slice(0, 300),
      cliente_documento: cli.documento ?? null,
      // "Informações Adicionais" do pedido no ERP, como vieram. O banco decide
      // se isso significa "pago e entregue" — aqui é texto bruto.
      mercos_observacoes: bruto.informacoes_adicionais ?? null,
      // Quem emitiu o pedido no Mercos. O detalhe traz "Vendedor"; a lista
      // traz "emitido por". Guardamos os dois porque o detalhe pode falhar e a
      // lista já veio na varredura.
      vendedor: (bruto.vendedor || bruto.vendedor_lista || "").trim() || null,
      cliente: {
        razao: cli.razao ?? null,
        fantasia: cli.fantasia ?? null,
        documento: cli.documento ?? null,
        telefone: cli.telefone ?? null,
        cidade: cli.cidade ?? null,
        logradouro: cli.endereco?.logradouro ?? null,
        numero_end: cli.endereco?.numero_end ?? null,
        complemento: cli.endereco?.complemento ?? null,
        bairro: cli.endereco?.bairro ?? null,
        cep: cli.endereco?.cep ?? null,
        uf: cli.endereco?.uf ?? null,
      },
      // Endereço da ficha do cliente vai em RPC separada (0348): se falhar,
      // o pedido entra de qualquer jeito.
      endereco_cliente: cli.endereco ?? null,
      subtotal_cents: itens.reduce((soma, i) => soma + i.subtotal_cents, 0),
      desconto_cents: 0,
      frete_cents: moedaParaCents(bruto.valor_frete),
      total_cents: bruto.total_cents,
      condicao_pagamento: bruto.condicao_pagamento ?? null,
      created_at: dataIso(bruto.data_emissao),
      itens,
    },
  };
}

function executarColetor({
  saida,
  andamento,
  aPartirDe,
  de,
  ate,
  limiteMs = SCRAPE_TIMEOUT_MS,
  alvo = 0,
  numeros = [],
}) {
  return new Promise((resolve, reject) => {
    const script = new URL("./coletar.mjs", import.meta.url).pathname;
    const filho = spawn(
      process.execPath,
      [
        script,
        "--saida",
        saida,
        "--andamento",
        andamento,
        "--a-partir-de",
        String(aPartirDe),
        "--de",
        de,
        "--ate",
        ate,
        "--espera",
        process.env.MERCOS_ESPERA_MS || "3000",
        // RECUPERAÇÃO POR NÚMERO: sem este repasse, `revisar_numeros` filtrava
        // só a IMPORTAÇÃO e o coletor lia o período inteiro.
        //
        // Medido em 26/11/2026: um lote de 40 números leu **1.970 detalhes** em
        // 2 h e morreu no teto — porque o coletor percorre a lista de
        // jan–fev/2026 (≈5.900 pedidos) e abre cada um. O filtro de número
        // existia no coletor (`--numeros`), mas o worker nunca o passava.
        ...(numeros.length > 0 ? ["--numeros", numeros.join(",")] : []),
      ],
      {
        env: { ...process.env, MERCOS_EMAIL: EMAIL, MERCOS_SENHA: SENHA, MERCOS_EMPRESA: EMPRESA },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stdout = "";
    let stderr = "";
    const limite = setTimeout(() => {
      filho.kill("SIGKILL");
      reject(
        new Error(
          explicarEstouro({
            alvo,
            esperaMs: Number(process.env.MERCOS_ESPERA_MS || 3000),
            limiteMs,
          }),
        ),
      );
    }, limiteMs);
    filho.stdout.on("data", (b) => {
      stdout += b.toString();
      if (stdout.length > 200_000) stdout = stdout.slice(-100_000);
    });
    filho.stderr.on("data", (b) => {
      stderr += b.toString();
      if (stderr.length > 20_000) stderr = stderr.slice(-10_000);
    });
    filho.on("error", (err) => {
      clearTimeout(limite);
      reject(err);
    });
    filho.on("close", (code) => {
      clearTimeout(limite);
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`coletor saiu com ${code}: ${stderr.slice(-1500) || stdout.slice(-1500)}`));
    });
  });
}

async function processar(admin, run) {
  const org = run.organization_id;
  // O CORTE É O MAIOR numero_mercos, não o maior numero: numero local em
  // série 70000 (colisão da 0344/0350) travava a coleta desde 24/11.
  const corte = await corteDaImportacao(admin, org);

  // Backfill explícito: quando um lote anterior falhou em pedidos abaixo do
  // maior número já importado, a coleta normal nunca os revisita. O override
  // existe só para recuperação operacional e não fica ligado por padrão.
  const aPartirDeOverride = Number(process.env.MERCOS_A_PARTIR_DE || 0);
  const maiorNumero = aPartirDeOverride > 0 ? aPartirDeOverride : corte.maiorNumeroMercos;

  // ─── Revisão: o pedido já importado também muda no ERP ────────────────────
  //
  // O corte por número é o que faz a coleta ser barata — e é também o que
  // impedia a correção feita no Mercos de chegar: pedido antigo nunca era
  // relido. Aqui a coleta começa alguns dias ANTES do maior número, para
  // revisitar quem ainda está em aberto. `revisar_numeros` (botão da ficha do
  // pedido) mira um número específico, inclusive antigo.
  const janelaDias = Math.max(1, Number(process.env.MERCOS_REVISAR_DIAS || "3"));
  const alvosVisiveis = Array.isArray(run.revisar_numeros)
    ? [...new Set(run.revisar_numeros.map(Number).filter((n) => Number.isInteger(n) && n > 0))]
    : [];

  let alvoMercos = new Set();
  let alvosIgnorados = [];
  let revisarDe = null;
  let inicioDaRevisao = null;
  if (alvosVisiveis.length > 0) {
    // A tela mostra `numero` (70006); o coletor fala Mercos (19722). Resolve
    // cada alvo pela linha e aceita as duas identidades.
    const resolvidos = await resolverAlvosDeRevisao(admin, org, alvosVisiveis);
    alvoMercos = resolvidos.alvoMercos;
    alvosIgnorados = resolvidos.ignorados;
    revisarDe = resolvidos.revisarDe;
    inicioDaRevisao = resolvidos.criadoEm ? new Date(resolvidos.criadoEm) : null;
  } else {
    // Enquanto existe pedido ABERTO na janela, `revisarDe - 1` baixa o corte e
    // o defeito do max(numero) fica escondido. Quando o último aberto fecha,
    // o corte voltaria a 70006 e a coleta zera — foi o gatilho de 05/12.
    const { data: abertos } = await admin
      .from("commercial_orders")
      .select("numero_mercos")
      .eq("organization_id", org)
      .eq("origem", "mercos")
      .neq("status", "entregue")
      .neq("status", "cancelado")
      .gte("created_at", new Date(Date.now() - janelaDias * 86400000).toISOString())
      .not("numero_mercos", "is", null)
      .order("numero_mercos", { ascending: true })
      .limit(1);
    revisarDe = abertos?.[0]?.numero_mercos ?? null;
  }

  const aPartirDe =
    aPartirDeOverride > 0
      ? aPartirDeOverride
      : corteDaColeta({ maiorNumeroMercos: corte.maiorNumeroMercos, revisarDe });

  let inicio =
    aPartirDeOverride > 0
      ? new Date(Date.now() - 30 * 86400000)
      : corte.criadoEm
        ? new Date(corte.criadoEm)
        : new Date(Date.now() - 30 * 86400000);
  if (inicioDaRevisao && inicioDaRevisao < inicio) inicio = inicioDaRevisao;
  // Recuperação operacional: MERCOS_DE + MERCOS_ATE (DD/MM/AAAA) substituem
  // a janela derivada. Vazio no fluxo normal — não fica ligado no .env.
  const janela = janelaDeColeta({
    agoraMs: Date.now(),
    ultimoCreatedAt: inicio.toISOString(),
    overrideDe: process.env.MERCOS_DE || null,
    overrideAte: process.env.MERCOS_ATE || null,
  });
  const de = janela.de;
  const ate = janela.ate;
  if (janela.recuperacao) {
    log("recuperacao_periodo", { run: run.id, org, de, ate });
  }
  const pasta = join(TMP_ROOT, run.id);
  mkdirSync(pasta, { recursive: true });
  const saida = join(pasta, "pedidos.jsonl");
  const andamento = join(pasta, "andamento.json");

  log("inicio", { run: run.id, org, maior_numero_mercos: maiorNumero, a_partir_de: aPartirDe, revisar_de: revisarDe, alvo: alvoMercos.size ? [...alvoMercos] : undefined, de, ate });
  // O limite acompanha o TAMANHO do alvo. Número fixo de 30 min matou o
  // backfill de 311 pedidos depois de importar zero (25/11/2026): censo de
  // ~13 min + 311 × 4 s ≫ 1800 s. Quem configurou mais continua com mais.
  const limiteColetor = limiteDoColetor({
    alvo: alvoMercos.size,
    esperaMs: Number(process.env.MERCOS_ESPERA_MS || 3000),
    baseMs: SCRAPE_TIMEOUT_MS,
  });
  if (limiteColetor > SCRAPE_TIMEOUT_MS) {
    log("limite_do_coletor_ampliado", {
      run: run.id,
      alvo: alvoMercos.size,
      base_s: Math.round(SCRAPE_TIMEOUT_MS / 1000),
      efetivo_s: Math.round(limiteColetor / 1000),
    });
  }

  const { stdout } = await executarColetor({
    saida,
    andamento,
    aPartirDe,
    de,
    ate,
    limiteMs: limiteColetor,
    alvo: alvoMercos.size,
    numeros: [...alvoMercos],
  });

  // O topo da lista e o "a importar" alimentam o sinal de importação parada
  // (health): sem eles, o resumo só diria "0 novos", que é o silêncio de 05/12.
  // O coletor imprime `topo da lista: N` com o máximo de TODA a lista; a linha
  // do corte traz só a página que parou (sempre <= corte) e não serve de topo.
  // O parser é puro e testado com e sem as frases (`resumo-do-coletor.mjs`).
  const { maiorNumeroLista, aImportar } = lerResumoDoColetor(stdout);

  let conteudo = "";
  try {
    conteudo = readFileSync(saida, "utf8");
  } catch {
    conteudo = "";
  }
  const linhas = conteudo.split("\n").filter(Boolean);
  const erros = [];
  // Contadores num objeto único: a tradução "resultado → orders_new" mora em
  // `importar-pedido.mjs` (pura e testada), e ela precisa de um alvo estável.
  const contagem = { novos: 0, pulados: 0, itensNovos: 0, clientesNovos: 0, divergentes: 0 };
  let atualizados = 0;
  let revisados = 0;
  let reconferir = 0;
  const bloqueados = [];
  const revisao = [];
  const semEndereco = [];

  async function importar(pedido) {
    const resultado = await importarPedidoNovo({ admin, org, pedido, runId: run.id, log });
    aplicarResultadoDaImportacao(resultado, contagem, erros);
    if (resultado.status === "novo" && Array.isArray(resultado.semEndereco) && resultado.semEndereco.length > 0) {
      semEndereco.push({ numero: resultado.numero, faltando: resultado.semEndereco });
    }
  }

  for (const linha of linhas) {
    let normalizado;
    try {
      normalizado = normalizar(linha);
    } catch (err) {
      erros.push({ motivo: "json_invalido", detalhe: err instanceof Error ? err.message : String(err) });
      continue;
    }
    if (normalizado.erro) {
      if (normalizado.erro.startsWith("soma dos itens")) contagem.divergentes++;
      erros.push({ numero: normalizado.numero, motivo: normalizado.erro });
      continue;
    }

    const pedido = normalizado.pedido;
    const numero = pedido.numero;
    // ─── ISOLAMENTO POR PEDIDO ─────────────────────────────────────────
    // Um erro inesperado neste pedido (função não importada, RPC que lança,
    // payload estranho) vira UMA linha do relatório com número e motivo — e o
    // laço segue para o próximo. Antes, um ReferenceError matava o run inteiro
    // e os pedidos seguintes do lote nem eram tentados.
    try {
      const existente = numero <= maiorNumero;
      const noAlvo = alvoMercos.size === 0 || alvoMercos.has(numero);

      // Pedido que já existe e está no escopo desta execução: sincroniza em vez
      // de pular. `p_aplicar` é sempre true aqui — a conferência sem escrita é
      // para a tela, não para o cron.
      if (existente && noAlvo) {
        const { data, error } = await admin.rpc("fn_sincronizar_pedido_mercos", {
          p_org: org,
          p_pedido: pedido,
          p_aplicar: true,
        });
        if (error) {
          erros.push({ numero, motivo: error.message });
          continue;
        }
        const r = data ?? {};

        // ─── O status é a segunda porta ──────────────────────────────────────
        //
        // `fn_sincronizar_pedido_mercos` não mexe no ciclo (0297): status é
        // decisão nossa. Mas a tradução antiga gravou `faturado` em quem não
        // tinha nota — e pedido que já existe não passa pelo importador. Esta
        // função corrige só o status ABERTO de venda (aprovado/faturado/
        // concluido) e recusa nota emitida, pedido em carga e regressão.
        //
        // Divergente é recusa do coletor (soma dos itens != total): o payload
        // inteiro é suspeito, o status inclusive.
        let statusDoErp = null;
        if (r.status !== "divergente" && r.status !== "nao_encontrado") {
          const { data: s, error: erroStatus } = await admin.rpc("fn_aplicar_status_mercos", {
            p_org: org,
            p_pedido: pedido,
          });
          if (erroStatus) {
            erros.push({ numero, motivo: erroStatus.message });
          } else if (s?.status === "atualizado") {
            statusDoErp = s;
          }
        }

        const mudancas = [...(r.mudancas ?? []), ...(statusDoErp?.mudancas ?? [])];

        if (r.status === "atualizado" || (r.status === "sem_mudanca" && statusDoErp)) {
          atualizados++;
          if (r.carga?.reconferir) reconferir++;
          revisao.push({ numero, numero_mercos: numero, status: "atualizado", mudancas, carga: r.carga ?? null });
        } else if (r.status === "sem_mudanca") {
          revisados++;
          revisao.push({ numero, numero_mercos: numero, status: "sem_mudanca", mudancas: [] });
        } else if (r.status === "bloqueado") {
          bloqueados.push({ numero, motivo: r.motivo ?? "bloqueado" });
          revisao.push({ numero, numero_mercos: numero, status: "bloqueado", motivo: r.motivo ?? null, mudancas: [] });
        } else if (r.status === "divergente") {
          contagem.divergentes++;
          erros.push({ numero, motivo: r.motivo ?? "divergente" });
        } else if (r.status === "nao_encontrado") {
          // Número de pedido nosso (demonstração) com a mesma identidade: o
          // import pula, como sempre pulou. Nunca sobrescreve pedido local.
          await importar(pedido);
        } else {
          erros.push({ numero, motivo: "resultado inesperado na sincronização" });
        }
        continue;
      }

      if (numero > maiorNumero) {
        await importar(pedido);
      }
    } catch (err) {
      erros.push({ numero, motivo: err instanceof Error ? err.message : String(err) });
    }
  }

  const status = erros.length > 0 ? (contagem.novos > 0 || atualizados > 0 ? "partial" : "error") : "success";
  const resumo = {
    lidos: linhas.length,
    novos: contagem.novos,
    pulados: contagem.pulados,
    atualizados,
    revisados,
    bloqueados: bloqueados.length,
    sem_endereco: semEndereco.length,
    pedidos_sem_endereco: semEndereco.slice(0, 60),
    reconferir,
    divergentes: contagem.divergentes,
    falhas: erros.length,
    revisao: revisao.slice(0, 60),
    revisao_sem_mercos: alvosIgnorados,
    bloqueados_detalhe: bloqueados.slice(0, 60),
    stdout: stdout.slice(-2000),
    de,
    ate,
    maior_numero_mercos: maiorNumero,
    maior_numero_lista: maiorNumeroLista,
    a_importar: Number.isFinite(aImportar) ? aImportar : null,
    revisar_de: revisarDe,
  };
  await admin
    .from("mercos_import_runs")
    .update({
      status,
      finished_at: new Date().toISOString(),
      orders_new: contagem.novos,
      orders_skipped: contagem.pulados,
      orders_updated: atualizados,
      items_new: contagem.itensNovos,
      customers_new: contagem.clientesNovos,
      errors: erros.slice(0, 200),
      summary: resumo,
    })
    .eq("id", run.id)
    .eq("organization_id", org);
  rmSync(pasta, { recursive: true, force: true });
  log("fim", { run: run.id, status, ...resumo });
  return { status, novos: contagem.novos, pulados: contagem.pulados, atualizados, itensNovos: contagem.itensNovos, clientesNovos: contagem.clientesNovos, erros: erros.length };
}


/** Roda um processo externo com limite de tempo e devolve o stdout. */
function executar(script, argumentos, limiteMs) {
  return new Promise((resolve, reject) => {
    const filho = spawn(process.execPath, [script, ...argumentos], {
      env: { ...process.env, MERCOS_EMAIL: EMAIL, MERCOS_SENHA: SENHA, MERCOS_EMPRESA: EMPRESA },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const limite = setTimeout(() => {
      filho.kill("SIGKILL");
      reject(new Error(`processo excedeu ${Math.round(limiteMs / 1000)}s`));
    }, limiteMs);
    filho.stdout.on("data", (b) => { stdout += b.toString(); });
    filho.stderr.on("data", (b) => { stderr += b.toString(); });
    filho.on("error", (err) => { clearTimeout(limite); reject(err); });
    filho.on("close", (code) => {
      clearTimeout(limite);
      if (code === 0) {
        resolve(stdout);
        return;
      }
      const erro = new Error(`processo saiu com ${code}: ${stderr.slice(-1500) || stdout.slice(-1500)}`);
      // O reconciliador imprime o resumo ANTES de sair 1. Sem o stdout aqui,
      // o run perde o motivo e mostra só "processo saiu com 1".
      erro.stdout = stdout;
      erro.stderr = stderr;
      erro.exitCode = code;
      reject(erro);
    });
  });
}

/**
 * RECONCILIAÇÃO DIÁRIA — censo primeiro, comparação depois, SEM `--aplicar`.
 * `run_id` é o dia UTC: rodar de novo no mesmo dia atualiza o mesmo artefato
 * e não reabre nada (idempotente por construção).
 */
async function processarReconciliacao(admin, run) {
  const org = run.organization_id;
  const pasta = join(TMP_ROOT, run.id);
  mkdirSync(pasta, { recursive: true });
  const lista = join(pasta, "lista.jsonl");
  const detalhes = join(pasta, "detalhes.jsonl");
  const andamento = join(pasta, "reconciliacao-andamento.json");
  const runId = `diaria-${new Date().toISOString().slice(0, 10)}`;
  const limite = Number(process.env.MERCOS_RECONCILIAR_LIMITE || "6000");
  const limiteDetalhes = Number(process.env.MERCOS_RECONCILIAR_DETALHES_LIMITE || "50");
  const scriptColetar = new URL("./coletar.mjs", import.meta.url).pathname;
  const scriptReconciliar = new URL("../../scripts/mercos-reconciliar.mjs", import.meta.url).pathname;

  log("reconciliacao_inicio", { run: run.id, org, run_id: runId, limite });

  // 1) censo: a LISTA, em minutos. `--so-lista` não abre os 5.930 detalhes.
  await executar(
    scriptColetar,
    [
      "--saida", join(pasta, "pedidos.jsonl"),
      "--andamento", andamento,
      "--lista-saida", lista,
      "--a-partir-de", "0",
      "--de", dataBr(new Date(Date.now() - 30 * 86400000)),
      "--ate", dataBr(new Date(Date.now() + 86400000)),
      "--so-lista",
    ],
    Math.min(SCRAPE_TIMEOUT_MS, 1_200_000),
  );

  // 2) quem precisa de detalhe? A passada é só leitura e não grava artefato.
  const stdoutPendencias = await executar(
    scriptReconciliar,
    ["--lista", lista, "--org", org, "--run-id", runId, "--limite", String(limite), "--somente-pendencias"],
    Math.min(SCRAPE_TIMEOUT_MS, 600_000),
  );
  const pendencias = ultimoDocumentoJson(stdoutPendencias);
  const precisaDetalhe = Array.isArray(pendencias?.precisa_detalhe) ? pendencias.precisa_detalhe : [];
  const alvosDetalhe = precisaDetalhe.slice(0, limiteDetalhes);
  let falhasDetalhe = null;

  // 3) detalhe SÓ dos ausentes/colisões. Reaproveita o censo em vez de varrer
  // a lista de novo; a coleta dirigida cabe em minutos, não em 12 h.
  if (alvosDetalhe.length > 0) {
    try {
      await executar(
        scriptColetar,
        [
          "--saida", detalhes,
          "--andamento", andamento,
          "--lista-entrada", lista,
          "--numeros", alvosDetalhe.join(","),
        ],
        Math.min(SCRAPE_TIMEOUT_MS, 600_000),
      );
    } catch (erro) {
      log("reconciliacao_detalhe_falhou", {
        run: run.id,
        detalhe: erro instanceof Error ? erro.message.slice(0, 300) : String(erro),
      });
    }
  }

  const resultadoDetalhe = detalhes.replace(/\.jsonl$/, "-resultado.json");
  if (existsSync(resultadoDetalhe)) {
    try {
      falhasDetalhe = JSON.parse(readFileSync(resultadoDetalhe, "utf8"));
    } catch {
      // mantém a falha genérica, se houver
    }
  }
  if (alvosDetalhe.length > 0 && !falhasDetalhe) {
    falhasDetalhe = { falhas: [{ numero: null, erro: "coletor de detalhe falhou" }] };
  }
  let caminhoFalhas = "";
  if (falhasDetalhe) {
    caminhoFalhas = join(pasta, "detalhes-falhas.json");
    writeFileSync(caminhoFalhas, JSON.stringify(falhasDetalhe));
  }

  // 4) reconciliação somente leitura: detecta e grava o artefato; nunca importa.
  const argumentos = [
    "--lista", lista,
    "--org", org,
    "--run-id", runId,
    "--limite", String(limite),
    ...(alvosDetalhe.length > 0 && existsSync(detalhes) ? ["--detalhes", detalhes] : []),
    ...(caminhoFalhas ? ["--falhas", caminhoFalhas] : []),
  ];
  let resultado;
  try {
    const stdout = await executar(scriptReconciliar, argumentos, Math.min(SCRAPE_TIMEOUT_MS, 600_000));
    resultado = ultimoDocumentoJson(stdout);
  } catch (erro) {
    // Saída 1 com resumo no stdout é resultado, não crash: preserva o motivo.
    if (!erro?.stdout) throw erro;
    resultado = ultimoDocumentoJson(erro.stdout);
  }

  resultado.detalhes_pedidos = alvosDetalhe.length;
  resultado.detalhes_limite = limiteDetalhes;
  resultado.detalhes_restantes = Math.max(0, precisaDetalhe.length - alvosDetalhe.length);

  const status = statusDaReconciliacao(resultado);
  const erros = resultado.verificado
    ? []
    : [{ motivo: "reconciliacao", detalhe: resultado.declaracao ?? resultado.status }];

  await admin
    .from("mercos_import_runs")
    .update({
      status,
      finished_at: new Date().toISOString(),
      summary: { ...resultado, run_id: runId, aplicar: false },
      errors: erros,
    })
    .eq("id", run.id)
    .eq("organization_id", org);

  log("reconciliacao_fim", {
    run: run.id,
    run_id: runId,
    status: resultado.status,
    verificado: resultado.verificado,
    detalhes: alvosDetalhe.length,
    duracao_ms: resultado.duracao_ms,
  });
  rmSync(pasta, { recursive: true, force: true });
  return resultado;
}

async function marcarErro(admin, run, err) {
  const detalhe = err instanceof Error ? err.message : String(err);
  // Erro de leitura do coletor (painel não renderizou / layout mudou) e conta
  // bloqueada por pagamento têm motivo próprio no run; o health já trata
  // qualquer `error` como parada e detalha o bloqueio.
  const motivo = detalhe.includes("mercos_conta_bloqueada")
    ? "mercos_conta_bloqueada"
    : detalhe.includes("mercos_leitura_falhou")
      ? "mercos_leitura_falhou"
      : "worker";
  await admin
    .from("mercos_import_runs")
    .update({
      status: "error",
      finished_at: new Date().toISOString(),
      errors: [{ motivo, detalhe }],
    })
    .eq("id", run.id)
    .eq("organization_id", run.organization_id);
  log("erro", { run: run.id, detalhe });
}

async function laco(admin) {
  if (!SUPABASE_URL || !SERVICE_KEY) {
    log("sem_supabase", { detalhe: "NEXT_PUBLIC_SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY ausentes" });
    return;
  }
  const { data, error } = await admin.rpc("fn_claim_mercos_import_run");
  if (error) {
    log("claim_erro", { detalhe: error.message });
    return;
  }
  const run = Array.isArray(data) ? data[0] : data;
  if (!run) return;
  try {
    if (!EMAIL || !SENHA) {
      throw new Error("MERCOS_EMAIL/MERCOS_SENHA ausentes no worker");
    }
    if (run.tipo === "reconciliacao") await processarReconciliacao(admin, run);
    else await processar(admin, run);
  } catch (err) {
    await marcarErro(admin, run, err);
  }
}

if (!SUPABASE_URL || !SERVICE_KEY) {
  log("boot_sem_supabase");
} else {
  const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  const servidor = createServer((req, res) => {
    if (req.url === "/healthz") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, worker: "mercos" }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  servidor.listen(Number(process.env.MERCOS_HEALTH_PORT || "8791"), "0.0.0.0", () => {
    log("health", { porta: process.env.MERCOS_HEALTH_PORT || "8791" });
  });
  log("boot", { empresa: EMPRESA, poll_ms: POLL_MS });
  for (;;) {
    await laco(admin);
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}
