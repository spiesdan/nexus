import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { SUPERFICIES, agruparPorSuperficie, lerJson, validarCoberturaDasSpecs } from "./catalogo.mjs";
import { ErroUso } from "./erros.mjs";
import { criarMotor, marcarDataUtc } from "./motor.mjs";
import { criarRedator, registrarSegredosDoAmbiente } from "./redacao.mjs";
import { SPECS } from "../superficies/index.mjs";

const RE_HEAD = /^[0-9a-f]{40}$/;

export function validarHeads(heads) {
  const erros = [];
  for (const campo of ["zona", "nexus", "base"]) {
    if (!RE_HEAD.test(heads?.[campo] ?? "")) erros.push(`head_${campo} precisa ser SHA de 40 hex minúsculos`);
  }
  return erros;
}

export function verificarRepoLimpoNoHead(caminho, head, nome) {
  let real;
  let status;
  try {
    real = execFileSync("git", ["-C", caminho, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    status = execFileSync("git", ["-C", caminho, "status", "--porcelain"], { encoding: "utf8" }).trim();
  } catch {
    throw new ErroUso(`não consegui ler o repositório ${nome} em ${caminho}`);
  }
  if (real !== head) throw new ErroUso(`${nome}: HEAD medido (${real}) difere do head informado (${head})`);
  if (status.length > 0) throw new ErroUso(`${nome}: worktree sujo em ${caminho}`);
}

function sha256De(bufferOuTexto) {
  return createHash("sha256").update(bufferOuTexto).digest("hex");
}

function agoraUtc() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

function resumirStatus(records) {
  const resumo = { total: records.length, PASS: 0, FAIL: 0, NAO_MEDIDO: 0, PENDENTE: 0 };
  for (const r of records) resumo[r.status] += 1;
  return resumo;
}

function agruparMotivos(records) {
  const mapa = new Map();
  for (const r of records) {
    if (r.status === "PASS") continue;
    const chave = `${r.status} ${r.ressalva ?? "sem_motivo"}`;
    mapa.set(chave, (mapa.get(chave) ?? 0) + 1);
  }
  return [...mapa.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

export function gerarRelatorio({ records, heads, operador, resumo, catalogoInfo, agora }) {
  const linhas = [];
  linhas.push("# Relatório de rodada G2 (C-07) — runner v1.3");
  linhas.push("");
  linhas.push(`**Gerado em:** ${agora} · **Operador:** ${operador} · **Verificador da execução:** Testes`);
  linhas.push("");
  linhas.push("## Identidade do head");
  linhas.push("");
  linhas.push("```");
  linhas.push(`head_zona=${heads.zona}`);
  linhas.push(`head_nexus=${heads.nexus}`);
  linhas.push(`head_base=${heads.base}`);
  linhas.push("```");
  linhas.push("");
  linhas.push("## Insumos (sha256)");
  linhas.push("");
  for (const [nome, hash] of Object.entries(catalogoInfo)) linhas.push(`- \`${nome}\`: \`${hash}\``);
  linhas.push("");
  linhas.push("## Resumo objetivo");
  linhas.push("");
  linhas.push("| total | PASS | FAIL | NAO_MEDIDO | PENDENTE |");
  linhas.push("|---:|---:|---:|---:|---:|");
  linhas.push(`| ${resumo.total} | ${resumo.PASS} | ${resumo.FAIL} | ${resumo.NAO_MEDIDO} | ${resumo.PENDENTE} |`);
  linhas.push("");
  const porSuperficie = new Map();
  for (const r of records) {
    if (!porSuperficie.has(r.superficie)) porSuperficie.set(r.superficie, { PASS: 0, FAIL: 0, NAO_MEDIDO: 0, PENDENTE: 0, total: 0 });
    const g = porSuperficie.get(r.superficie);
    g[r.status] += 1;
    g.total += 1;
  }
  linhas.push("| superfície | total | PASS | FAIL | NAO_MEDIDO | PENDENTE |");
  linhas.push("|---|---:|---:|---:|---:|---:|");
  for (const s of SUPERFICIES) {
    const g = porSuperficie.get(s);
    if (!g) continue;
    linhas.push(`| ${s} | ${g.total} | ${g.PASS} | ${g.FAIL} | ${g.NAO_MEDIDO} | ${g.PENDENTE} |`);
  }
  linhas.push("");
  const completo = resumo.FAIL === 0 && resumo.NAO_MEDIDO === 0 && resumo.PENDENTE === 0;
  if (resumo.FAIL > 0) linhas.push("**Veredito objetivo:** FAIL nesta rodada — o gate G2 não fecha.");
  else if (!completo) linhas.push("**Veredito objetivo:** NAO_MEDIDO/PENDENTE nesta rodada — o gate G2 não fecha.");
  else linhas.push("**Critérios objetivos desta rodada:** 100% PASS no mesmo head. O parecer formal PASS G2 ainda exige a validação `--gate --rodada <dir>` e a assinatura de QA + Segurança.");
  linhas.push("");
  linhas.push("## Registro por item");
  linhas.push("");
  linhas.push("| item | status | head (zona / nexus / base) | resultado | evidência | delta_B | data_utc |");
  linhas.push("|---|---|---|---|---|---|---|");
  for (const r of records) {
    const delta =
      r.delta_B?.medido === true
        ? r.delta_B.zero
          ? "zero nas protegidas"
          : `ALTERADO: ${(r.delta_B.alteradas ?? []).map((a) => a.empresa).join(",")}`
        : `não medido (${r.delta_B?.motivo ?? "sem fonte"})`;
    const resultado = String(r.resultado ?? "").replace(/\|/g, "\\|");
    linhas.push(
      `| ${r.id} | ${r.status} | \`${r.head_zona.slice(0, 12)}\` / \`${r.head_nexus.slice(0, 12)}\` / \`${r.head_base.slice(0, 12)}\` | ${resultado} | \`${r.evidencia}\` | ${delta} | ${r.data_utc} |`,
    );
  }
  linhas.push("");
  linhas.push("## Motivos de FAIL / NAO_MEDIDO / PENDENTE");
  linhas.push("");
  const motivos = agruparMotivos(records);
  if (motivos.length === 0) linhas.push("Nenhum: todos os registros ficaram PASS.");
  else for (const [chave, n] of motivos) linhas.push(`- ${n}× \`${chave}\``);
  linhas.push("");
  linhas.push("## Riscos, não medido e próximo passo");
  linhas.push("");
  linhas.push("- Nenhum caso `PASS` é emitido sem cabeçalho de head, evidência, saída e delta de contagens medido nas companies protegidas.");
  linhas.push("- `NAO_MEDIDO` e `PENDENTE` não contam como PASS e bloqueiam o gate.");
  linhas.push("- Assinaturas pendentes: QA e Segurança (o runner não assina parecer).");
  linhas.push("");
  linhas.push(`**Assinaturas:** QA=pendente · Segurança=pendente · Testes (execução)=${operador}`);
  linhas.push("");
  return linhas.join("\n");
}

function listarLogs(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => n.endsWith(".log"))
    .sort()
    .map((n) => join("logs", n));
}

export async function executarRodada(opcoes) {
  const {
    catalogoDir,
    rodadaDir,
    heads,
    operador,
    env = process.env,
    repos = {},
    somente = null,
    rotas: rotasPath = null,
    specs = SPECS,
  } = opcoes;
  if (!catalogoDir) throw new ErroUso("catalogoDir é obrigatório");
  if (!rodadaDir) throw new ErroUso("rodadaDir é obrigatório (pasta nova e imutável)");
  if (typeof operador !== "string" || operador.trim().length === 0) throw new ErroUso("operador é obrigatório");
  const errosHead = validarHeads(heads);
  if (errosHead.length) throw new ErroUso(errosHead.join("; "));
  if (repos.zona) verificarRepoLimpoNoHead(repos.zona, heads.zona, "zona");
  if (repos.nexus) verificarRepoLimpoNoHead(repos.nexus, heads.nexus, "nexus");
  const dirRodada = resolve(rodadaDir);
  if (existsSync(dirRodada)) throw new ErroUso(`rodada já existe e não é sobrescrita: ${dirRodada}`);

  const caminhos = {
    casos: join(catalogoDir, "casos-g2.json"),
    fixtures: join(catalogoDir, "fixtures-g2.json"),
    rotas: rotasPath ? resolve(rotasPath) : join(catalogoDir, "rotas-planejadas-g2.json"),
  };
  if (!existsSync(caminhos.rotas)) throw new ErroUso(`manifesto de rotas não encontrado: ${caminhos.rotas}`);
  const casos = lerJson(caminhos.casos);
  const fixtures = lerJson(caminhos.fixtures);
  const rotasDoc = lerJson(caminhos.rotas);
  const errosSpec = validarCoberturaDasSpecs(casos, specs);
  if (errosSpec.length) throw new ErroUso(`specs não cobrem o catálogo: ${errosSpec.join("; ")}`);

  const redator = criarRedator();
  registrarSegredosDoAmbiente(redator, env, fixtures);
  const motor = criarMotor({ env, fx: fixtures, rotasDoc, heads, operador, redator, fixtures });

  const porSuperficie = agruparPorSuperficie(casos);
  const resultados = new Map();
  const selecionado = (caso) => {
    if (somente?.caso) return caso.id === somente.caso;
    if (somente?.superficie) return caso.superficie === somente.superficie;
    return true;
  };

  for (const superficie of SUPERFICIES) {
    const casosDaSuperficie = porSuperficie.get(superficie) ?? [];
    const spec = specs.find((s) => s.superficie === superficie);
    const daSuperficie = new Map();
    const ordem = [...casosDaSuperficie.filter((c) => c.tipo === "positivo"), ...casosDaSuperficie.filter((c) => c.tipo !== "positivo")];
    for (const caso of ordem) {
      let item;
      if (!selecionado(caso)) item = motor.resultadoPendente(caso);
      else item = await motor.executarCaso(caso, spec?.casos?.[caso.id]);
      daSuperficie.set(caso.id, item);
      resultados.set(caso.id, item);
    }
    motor.aplicarGatingDaSuperficie(daSuperficie, casosDaSuperficie);
  }

  mkdirSync(join(dirRodada, "logs"), { recursive: true });
  const registros = [];
  for (const caso of casos) {
    const item = resultados.get(caso.id);
    const record = marcarDataUtc({ ...item.record, evidencia: `logs/${caso.id}.log` });
    registros.push(record);
    writeFileSync(join(dirRodada, "logs", `${caso.id}.log`), redator.texto(item.log));
  }

  const resumo = resumirStatus(registros);
  const agora = agoraUtc();
  const catalogoInfo = {
    "casos-g2.json": sha256De(readFileSync(caminhos.casos)),
    "fixtures-g2.json": sha256De(readFileSync(caminhos.fixtures)),
    "rotas-planejadas-g2.json": sha256De(readFileSync(caminhos.rotas)), // nome lógico no relatório; pode ser o manifesto real via --rotas
  };
  const relatorio = gerarRelatorio({ records: registros, heads, operador, resumo, catalogoInfo, agora });
  writeFileSync(join(dirRodada, "RELATORIO.md"), redator.texto(relatorio));

  const casosAtualizados = casos.map((c) => {
    const r = registros.find((x) => x.id === c.id);
    const atualizado = { ...c, status: r.status };
    if (r.status === "PASS" || r.status === "FAIL") {
      atualizado.head_zona = r.head_zona;
      atualizado.head_nexus = r.head_nexus;
      atualizado.head_base = r.head_base;
      atualizado.evidencia = r.evidencia;
      atualizado.data_utc = r.data_utc;
      atualizado.resultado = r.resultado;
      atualizado.verificador = r.verificador;
    }
    return atualizado;
  });

  const resultadosDoc = {
    versao: "1.2",
    gerado_em: agora,
    operador,
    verificador: "Testes",
    head_zona: heads.zona,
    head_nexus: heads.nexus,
    head_base: heads.base,
    catalogo_sha256: catalogoInfo["casos-g2.json"],
    fixtures_sha256: catalogoInfo["fixtures-g2.json"],
    rotas_sha256: catalogoInfo["rotas-planejadas-g2.json"],
    resumo,
    resultados: redator.valor(registros),
  };
  writeFileSync(join(dirRodada, "RESULTADOS.json"), `${JSON.stringify(resultadosDoc, null, 2)}\n`);
  writeFileSync(join(dirRodada, "casos-atualizados-g2.json"), `${JSON.stringify(casosAtualizados, null, 2)}\n`);

  const arquivosSha = ["RELATORIO.md", "RESULTADOS.json", "casos-atualizados-g2.json", ...listarLogs(join(dirRodada, "logs"))];
  const linhasSha = arquivosSha.map((rel) => `${sha256De(readFileSync(join(dirRodada, rel)))}  ${rel}`);
  writeFileSync(join(dirRodada, "SHA256SUMS"), `${linhasSha.join("\n")}\n`);

  const exitCode = resumo.FAIL > 0 ? 1 : resumo.PASS === resumo.total ? 0 : 2;
  return { dir: dirRodada, resumo, exitCode, registros };
}
