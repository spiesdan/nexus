#!/usr/bin/env node
/* eslint-disable no-console -- CLI de linha de comando do runner G2: saída é o contrato com quem opera */
// Runner da suíte adversarial G2 (C-07) — catálogo QA v1.3.
// Uso:
//   node qa/expedicao-p1-g2/runner/cli.mjs \
//     --rodada <pasta-nova> \
//     --head-zona <sha40> --head-nexus <sha40> --head-base <sha40> \
//     --operador <quem-executa> [--repo-zona <dir>] [--repo-nexus <dir>] \
//     [--suite <dir-do-catalogo>] [--rotas <manifesto-real.json>] \
//     [--somente-superficie <s>] [--somente-caso <ADV-...>]
// Sem --rotas, usa <suite>/rotas-planejadas-g2.json (manifesto planejado v1.3).
// Com --rotas, resolve os probes pelo manifesto real de rotas do head medido.
// Saída: 0 = todos PASS (critérios objetivos; parecer ainda depende de QA+Segurança),
//         1 = algum FAIL, 2 = sem FAIL mas com NAO_MEDIDO/PENDENTE (gate não fecha),
//         3 = erro de uso/configuração (nada executado).
// Segredos só por referência G2_* no ambiente; nada de segredo/PII em log.
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ErroUso } from "./lib/erros.mjs";
import { executarRodada } from "./lib/rodada.mjs";

const AQUI = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
function arg(nome, padrao = null) {
  const i = argv.indexOf(nome);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : padrao;
}

async function main() {
  const suitePadrao = resolve(AQUI, "..", "catalogo");
  const suite = resolve(arg("--suite", suitePadrao));
  const catalogoDir = existsSync(join(suite, "casos-g2.json")) ? suite : null;
  if (!catalogoDir) throw new ErroUso(`catálogo não encontrado em ${suite}`);
  const rodadaDir = arg("--rodada");
  if (!rodadaDir) throw new ErroUso("--rodada <pasta-nova> é obrigatório");
  const heads = {
    zona: arg("--head-zona", ""),
    nexus: arg("--head-nexus", ""),
    base: arg("--head-base", ""),
  };
  const operador = arg("--operador", process.env.G2_OPERADOR || "");
  const somente = arg("--somente-caso")
    ? { caso: arg("--somente-caso") }
    : arg("--somente-superficie")
      ? { superficie: arg("--somente-superficie") }
      : null;

  const resultado = await executarRodada({
    catalogoDir,
    rodadaDir,
    heads,
    operador,
    env: process.env,
    repos: { zona: arg("--repo-zona") || undefined, nexus: arg("--repo-nexus") || undefined },
    somente,
    rotas: arg("--rotas") || null,
  });
  const r = resultado.resumo;
  console.log(`rodada=${resultado.dir}`);
  console.log(`total=${r.total} PASS=${r.PASS} FAIL=${r.FAIL} NAO_MEDIDO=${r.NAO_MEDIDO} PENDENTE=${r.PENDENTE}`);
  if (resultado.exitCode === 0) console.log("critérios objetivos completos (100% PASS); parecer formal exige validador --gate e assinatura QA+Segurança");
  else if (resultado.exitCode === 1) console.log("há FAIL nesta rodada: gate G2 não fecha");
  else console.log("há NAO_MEDIDO/PENDENTE nesta rodada: gate G2 não fecha");
  process.exit(resultado.exitCode);
}

main().catch((e) => {
  if (e instanceof ErroUso) {
    console.error(`ERRO DE USO: ${e.message}`);
    process.exit(3);
  }
  console.error(`ERRO: ${e?.name ?? "Error"}: ${String(e?.message ?? "").slice(0, 300)}`);
  process.exit(3);
});
