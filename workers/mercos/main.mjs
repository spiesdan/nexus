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
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { spawn } from "node:child_process";

import { createClient } from "@supabase/supabase-js";

import { CONSUMIDOR_FINAL } from "./cliente.mjs";
import { janelaDeColeta } from "./janela.mjs";
import { faltandoNoEnderecoDeEntrega } from "./endereco-cliente.mjs";
import { explicarEstouro, limiteDoColetor } from "./limite-do-coletor.mjs";
import { ultimoDocumentoJson } from "./saida-json.mjs";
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
  const { data: ultimo, error: erroUltimo } = await admin
    .from("commercial_orders")
    .select("numero, created_at")
    .eq("organization_id", org)
    .eq("origem", "mercos")
    .order("numero", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (erroUltimo) throw new Error(erroUltimo.message);

  // Backfill explícito: quando um lote anterior falhou em pedidos abaixo do
  // maior número já importado, a coleta normal nunca os revisita. O override
  // existe só para recuperação operacional e não fica ligado por padrão.
  const aPartirDeOverride = Number(process.env.MERCOS_A_PARTIR_DE || 0);
  const maiorNumero = aPartirDeOverride > 0 ? aPartirDeOverride : Number(ultimo?.numero ?? 0);

  // ─── Revisão: o pedido já importado também muda no ERP ────────────────────
  //
  // O corte por número é o que faz a coleta ser barata — e é também o que
  // impedia a correção feita no Mercos de chegar: pedido antigo nunca era
  // relido. Aqui a coleta começa alguns dias ANTES do maior número, para
  // revisitar quem ainda está em aberto. `revisar_numeros` (botão da ficha do
  // pedido) mira um número específico, inclusive antigo.
  const janelaDias = Math.max(1, Number(process.env.MERCOS_REVISAR_DIAS || "3"));
  const alvo = Array.isArray(run.revisar_numeros)
    ? [...new Set(run.revisar_numeros.map(Number).filter((n) => Number.isInteger(n) && n > 0))]
    : [];

  let revisarDe = null;
  let inicioDaRevisao = null;
  if (alvo.length > 0) {
    const { data: alvos } = await admin
      .from("commercial_orders")
      .select("numero, created_at")
      .eq("organization_id", org)
      .in("numero", alvo)
      .order("created_at", { ascending: true })
      .limit(1);
    revisarDe = Math.min(...alvo);
    inicioDaRevisao = alvos?.[0]?.created_at ? new Date(alvos[0].created_at) : null;
  } else {
    const { data: abertos } = await admin
      .from("commercial_orders")
      .select("numero")
      .eq("organization_id", org)
      .eq("origem", "mercos")
      .neq("status", "entregue")
      .neq("status", "cancelado")
      .gte("created_at", new Date(Date.now() - janelaDias * 86400000).toISOString())
      .order("numero", { ascending: true })
      .limit(1);
    revisarDe = abertos?.[0]?.numero ?? null;
  }

  const aPartirDaColeta = Math.max(
    0,
    Math.min(maiorNumero, revisarDe != null ? revisarDe - 1 : maiorNumero),
  );
  const aPartirDe = aPartirDeOverride > 0 ? aPartirDeOverride : aPartirDaColeta;

  let inicio =
    aPartirDeOverride > 0
      ? new Date(Date.now() - 30 * 86400000)
      : ultimo?.created_at
        ? new Date(ultimo.created_at)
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

  log("inicio", { run: run.id, org, maior_numero: maiorNumero, a_partir_de: aPartirDe, revisar_de: revisarDe, alvo: alvo.length ? alvo : undefined, de, ate });
  // O limite acompanha o TAMANHO do alvo. Número fixo de 30 min matou o
  // backfill de 311 pedidos depois de importar zero (25/11/2026): censo de
  // ~13 min + 311 × 4 s ≫ 1800 s. Quem configurou mais continua com mais.
  const limiteColetor = limiteDoColetor({
    alvo: alvo.length,
    esperaMs: Number(process.env.MERCOS_ESPERA_MS || 3000),
    baseMs: SCRAPE_TIMEOUT_MS,
  });
  if (limiteColetor > SCRAPE_TIMEOUT_MS) {
    log("limite_do_coletor_ampliado", {
      run: run.id,
      alvo: alvo.length,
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
    alvo: alvo.length,
    numeros: [...alvo],
  });

  let conteudo = "";
  try {
    conteudo = readFileSync(saida, "utf8");
  } catch {
    conteudo = "";
  }
  const linhas = conteudo.split("\n").filter(Boolean);
  const erros = [];
  let novos = 0;
  let pulados = 0;
  let itensNovos = 0;
  let clientesNovos = 0;
  let divergentes = 0;
  let atualizados = 0;
  let revisados = 0;
  let reconferir = 0;
  const bloqueados = [];
  const revisao = [];

  async function importar(pedido) {
    // Pedido NOVO sem logradouro + cidade/CEP não entra. Pedido existente não
    // passa por aqui (o ramo de sincronização é outro), então histórico não é
    // reescrito. O campo que falta volta para o relatório da execução.
    const enderecoDoPedido = {
      logradouro: pedido.endereco_cliente?.logradouro ?? pedido.cliente?.logradouro ?? null,
      cidade: pedido.endereco_cliente?.cidade ?? pedido.cliente?.cidade ?? null,
      cep: pedido.endereco_cliente?.cep ?? pedido.cliente?.cep ?? null,
    };
    const faltandoEndereco = faltandoNoEnderecoDeEntrega(enderecoDoPedido);
    if (faltandoEndereco.length > 0) {
      erros.push({
        numero: pedido.numero,
        motivo: `pedido sem endereço de entrega: falta ${faltandoEndereco.join(", ")}`,
      });
      return;
    }

    // Endereço da ficha do cliente é ENRIQUECIMENTO: falha aqui nunca impede
    // o pedido de entrar. A RPC só preenche campo vazio (0348).
    try {
      if (pedido.endereco_cliente && Object.values(pedido.endereco_cliente).some(Boolean)) {
        const { error: erroEndereco } = await admin.rpc("fn_mercos_enriquecer_endereco", {
          p_org: org,
          p_documento: pedido.cliente.documento ?? null,
          p_endereco: pedido.endereco_cliente,
        });
        if (erroEndereco) {
          log("endereco_falha", { run: run.id, numero: pedido.numero, erro: erroEndereco.message });
        }
      }
    } catch (err) {
      log("endereco_falha", { run: run.id, numero: pedido.numero, erro: err instanceof Error ? err.message : String(err) });
    }

    const { data, error } = await admin.rpc("fn_importar_pedido_mercos", {
      p_org: org,
      p_pedido: pedido,
    });
    if (error) {
      erros.push({ numero: pedido.numero, motivo: error.message });
      return;
    }
    const resultado = data ?? {};
    if (resultado.status === "inserted") {
      novos++;
      itensNovos += Number(resultado.items ?? 0);
      if (resultado.customer_created) clientesNovos++;
    } else if (resultado.status === "skipped") {
      pulados++;
    } else if (resultado.status === "divergent") {
      divergentes++;
      erros.push({ numero: pedido.numero, motivo: resultado.motivo ?? "divergente" });
    } else {
      erros.push({ numero: pedido.numero, motivo: "resultado inesperado" });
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
      if (normalizado.erro.startsWith("soma dos itens")) divergentes++;
      erros.push({ numero: normalizado.numero, motivo: normalizado.erro });
      continue;
    }

    const pedido = normalizado.pedido;
    const numero = pedido.numero;
    const existente = numero <= maiorNumero;
    const noAlvo = alvo.length === 0 || alvo.includes(numero);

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
        revisao.push({ numero, status: "atualizado", mudancas, carga: r.carga ?? null });
      } else if (r.status === "sem_mudanca") {
        revisados++;
        revisao.push({ numero, status: "sem_mudanca", mudancas: [] });
      } else if (r.status === "bloqueado") {
        bloqueados.push({ numero, motivo: r.motivo ?? "bloqueado" });
        revisao.push({ numero, status: "bloqueado", motivo: r.motivo ?? null, mudancas: [] });
      } else if (r.status === "divergente") {
        divergentes++;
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
  }

  const status = erros.length > 0 ? (novos > 0 || atualizados > 0 ? "partial" : "error") : "success";
  const resumo = {
    lidos: linhas.length,
    novos,
    pulados,
    atualizados,
    revisados,
    bloqueados: bloqueados.length,
    reconferir,
    divergentes,
    falhas: erros.length,
    revisao: revisao.slice(0, 60),
    bloqueados_detalhe: bloqueados.slice(0, 60),
    stdout: stdout.slice(-2000),
    de,
    ate,
    maior_numero_anterior: maiorNumero,
    revisar_de: revisarDe,
  };
  await admin
    .from("mercos_import_runs")
    .update({
      status,
      finished_at: new Date().toISOString(),
      orders_new: novos,
      orders_skipped: pulados,
      orders_updated: atualizados,
      items_new: itensNovos,
      customers_new: clientesNovos,
      errors: erros.slice(0, 200),
      summary: resumo,
    })
    .eq("id", run.id)
    .eq("organization_id", org);
  rmSync(pasta, { recursive: true, force: true });
  log("fim", { run: run.id, status, ...resumo });
  return { status, novos, pulados, atualizados, itensNovos, clientesNovos, erros: erros.length };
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
      if (code === 0) resolve(stdout);
      else reject(new Error(`processo saiu com ${code}: ${stderr.slice(-1500) || stdout.slice(-1500)}`));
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
  const andamento = join(pasta, "reconciliacao-andamento.json");
  const runId = `diaria-${new Date().toISOString().slice(0, 10)}`;
  const limite = Number(process.env.MERCOS_RECONCILIAR_LIMITE || "6000");

  log("reconciliacao_inicio", { run: run.id, org, run_id: runId, limite });

  // 1) censo: a LISTA, em minutos. `--so-lista` não abre os 5.930 detalhes.
  await executar(
    new URL("./coletar.mjs", import.meta.url).pathname,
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

  // 2) reconciliação somente leitura: detecta e grava o artefato; nunca importa.
  const stdout = await executar(
    new URL("../../scripts/mercos-reconciliar.mjs", import.meta.url).pathname,
    ["--lista", lista, "--org", org, "--run-id", runId, "--limite", String(limite)],
    Math.min(SCRAPE_TIMEOUT_MS, 600_000),
  );
  const resultado = ultimoDocumentoJson(stdout);

  await admin
    .from("mercos_import_runs")
    .update({
      status: resultado.status === "completa" && resultado.verificado ? "success" : "partial",
      finished_at: new Date().toISOString(),
      summary: { ...resultado, run_id: runId, aplicar: false },
    })
    .eq("id", run.id)
    .eq("organization_id", org);

  log("reconciliacao_fim", { run: run.id, run_id: runId, status: resultado.status, verificado: resultado.verificado, duracao_ms: resultado.duracao_ms });
  rmSync(pasta, { recursive: true, force: true });
  return resultado;
}

async function marcarErro(admin, run, err) {
  const detalhe = err instanceof Error ? err.message : String(err);
  await admin
    .from("mercos_import_runs")
    .update({
      status: "error",
      finished_at: new Date().toISOString(),
      errors: [{ motivo: "worker", detalhe }],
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
