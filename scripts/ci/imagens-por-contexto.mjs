/**
 * QUAIS IMAGENS ESTE PR PRECISA CONSTRUIR — o filtro por contexto do
 * `publish-image.yml`.
 *
 * Regra, e o motivo de cada parte:
 *
 *   - contexto `.` (app, worker, scheduler, mercos) constrói SEMPRE: qualquer
 *     arquivo do repo entra no build dela. Filtrar por `app/**` deixaria passar
 *     um bump de `package.json` que quebra a imagem — foi exatamente assim que
 *     um bump de `next` atravessou verify/e2e/build-and-size e morreu no build
 *     do Dockerfile.
 *   - contexto próprio (fiscal-sidecar, ocr, rota, maps-scraper) constrói só
 *     quando um arquivo sob os prefixos dela mudou.
 *   - mudança no PRÓPRIO workflow ou neste catálogo constrói TUDO: é a única
 *     forma de o PR que mexe no filtro provar que o filtro não quebrou build.
 *   - fora de `pull_request` (tag, dispatch), constrói tudo: é o artefato que o
 *     cliente instala.
 *
 * Uso:
 *   node scripts/ci/imagens-por-contexto.mjs --todos
 *   node scripts/ci/imagens-por-contexto.mjs --mudou /tmp/mudou.txt
 *
 * Saída (linhas para `$GITHUB_OUTPUT`):
 *   matriz=[{...}]      → `strategy.matrix.include`
 *   esperado=["..."]    → nomes que DEVEM construir nesta execução
 *
 * O filtro não pode "errar para menos" em silêncio: `esperado` é o contrato
 * para saber o que exigir. Erro do script (arquivo ilegível, catálogo inválido)
 * sai com código != 0 e derruba o job — que derruba o `build-and-push` por
 * `needs`, e o `imagens-ok` por consequência.
 */
import { readFileSync } from "node:fs";

import { IMAGENS } from "./imagens-publicaveis.mjs";

export { IMAGENS };

/** Caminhos que, se mudarem, obrigam o build de TODAS as imagens. */
export const MUDANCA_DO_FILTRO = [
  ".github/workflows/publish-image.yml",
  "scripts/ci/imagens-por-contexto.mjs",
  "scripts/ci/imagens-publicaveis.mjs",
];

/** `p` está sob `prefixo`? Compara por segmento, para `ocr` não casar `ocrx`. */
export function sob(p, prefixo) {
  return p === prefixo || p.startsWith(prefixo.endsWith("/") ? prefixo : `${prefixo}/`);
}

/**
 * @param {readonly string[]} mudou arquivos alterados no PR (caminhos relativos à raiz)
 * @returns {{ matriz: object[], esperado: string[] }}
 */
export function filtrar(mudou) {
  const nomes = new Set(mudou);
  const constroiTudo = MUDANCA_DO_FILTRO.some((c) => nomes.has(c));

  const escolhidas = IMAGENS.filter((img) => {
    if (img.sempre === true || constroiTudo) return true;
    return (img.caminhos ?? []).some((c) => mudou.some((p) => sob(p, c)));
  });

  if (escolhidas.length === 0) {
    // Não pode acontecer (as `sempre` existem), mas falhar alto é melhor que
    // devolver matriz vazia — matriz vazia não roda, e job que não roda é
    // `skipped`, que a branch protection lê como check satisfeito.
    throw new Error("nenhuma imagem selecionada: o catálogo perdeu as imagens de contexto `.`");
  }

  return { matriz: escolhidas, esperado: escolhidas.map((i) => i.name) };
}

/** Todas as imagens — tag, dispatch e o fallback do filtro. */
export function todas() {
  return { matriz: [...IMAGENS], esperado: IMAGENS.map((i) => i.name) };
}

function main(argv) {
  const iTodos = argv.indexOf("--todos");
  const iMudou = argv.indexOf("--mudou");

  let resultado;
  if (iTodos !== -1) {
    resultado = todas();
  } else if (iMudou !== -1 && argv[iMudou + 1]) {
    const bruto = readFileSync(argv[iMudou + 1], "utf8");
    const mudou = bruto
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    resultado = filtrar(mudou);
  } else {
    console.error("uso: --todos | --mudou <arquivo-com-um-caminho-por-linha>");
    process.exit(2);
  }

  // Uma linha por chave: `$GITHUB_OUTPUT` não aceita JSON multi-linha.
  process.stdout.write(`matriz=${JSON.stringify(resultado.matriz)}\n`);
  process.stdout.write(`esperado=${JSON.stringify(resultado.esperado)}\n`);
}

if (process.argv[1]?.endsWith("imagens-por-contexto.mjs")) {
  try {
    main(process.argv.slice(2));
  } catch (erro) {
    console.error(erro instanceof Error ? erro.message : erro);
    process.exit(1);
  }
}
