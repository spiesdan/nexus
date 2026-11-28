/**
 * CATÁLOGO DAS IMAGENS QUE O CI CONSTRÓI.
 *
 * É a fonte única da matriz de `.github/workflows/publish-image.yml`. A matriz
 * virou dinâmica (ver `imagens-por-contexto.mjs`) para que um PR não reconstrua
 * imagem cujo contexto ele não tocou — medido em 2026-11-28: `maps-scraper`
 * sozinho levava 9,7–16,6 min e definia o relógio de todo PR.
 *
 * ─── A CLASSIFICAÇÃO É A PARTE QUE IMPORTA ──────────────────────────────────
 *
 * `sempre: true` = contexto `.` (a raiz do repositório). Qualquer arquivo pode
 * quebrar o build dela, então ela constrói em TODO PR. Worker, scheduler e
 * mercos estão aqui de propósito: o ganho medido de filtrá-las era 0–3 min, e
 * o risco era todo.
 *
 * `caminhos` = contexto próprio. A imagem só constrói quando um arquivo sob
 * esses prefixos mudou. A lista precisa incluir o Dockerfile quando ele mora
 * FORA do contexto — é o caso do maps-scraper, cujo `file:` é
 * `maps-scraper/Dockerfile` e cujo `context:` é `maps-scraper-src`.
 *
 * Imagem nova: acrescente aqui, classifique, e rode
 * `tests/unit/imagens-por-contexto.test.ts`. O teste cobra que todo nome
 * apareça uma única vez, que o workflow leia este catálogo e que a matriz
 * dinâmica não suma do YAML — sem isso, a imagem nova simplesmente não
 * constrói, e nada reprova.
 */

export const IMAGENS = [
  {
    name: "nexus",
    dockerfile: "Dockerfile",
    context: ".",
    grupo: "node",
    title: "Nexus",
    sempre: true,
  },
  {
    name: "nexus-worker",
    dockerfile: "Dockerfile.worker",
    context: ".",
    grupo: "node",
    title: "Nexus worker",
    sempre: true,
  },
  {
    name: "nexus-scheduler",
    dockerfile: "Dockerfile.scheduler",
    context: ".",
    grupo: "node",
    title: "Nexus scheduler",
    sempre: true,
  },
  {
    // O navegador que importa os pedidos do Mercos (Chromium/Playwright).
    name: "nexus-mercos",
    dockerfile: "Dockerfile.mercos",
    context: ".",
    grupo: "node",
    title: "Nexus mercos",
    sempre: true,
  },
  {
    // PHP + sped-nfe, o ÚNICO serviço que fala com a SEFAZ. Contexto próprio:
    // o `.dockerignore` do sidecar exclui `*.pfx`, `*.p12` e `.env`, e com a
    // raiz como contexto ele não valeria.
    name: "nexus-fiscal-sidecar",
    dockerfile: "Dockerfile",
    context: "fiscal/sidecar",
    grupo: "fiscal",
    title: "Nexus fiscal sidecar",
    caminhos: ["fiscal/sidecar"],
  },
  {
    // PaddleOCR em CPU. Python, sem package.json; contexto `ocr/` para o
    // daemon não receber o repositório inteiro.
    name: "nexus-ocr",
    dockerfile: "ocr/Dockerfile",
    context: "ocr",
    grupo: "ocr",
    title: "Nexus OCR",
    caminhos: ["ocr"],
  },
  {
    // Solver de rotas (F5) — FastAPI + OR-Tools, Python.
    name: "nexus-rota",
    dockerfile: "Dockerfile",
    context: "services/rota",
    grupo: "rota",
    title: "Nexus Rota (VRPTW)",
    caminhos: ["services/rota"],
  },
  {
    // `file:` mora FORA do contexto: por isso os dois caminhos.
    name: "nexus-maps-scraper",
    dockerfile: "maps-scraper/Dockerfile",
    context: "maps-scraper-src",
    grupo: "maps",
    title: "Nexus maps-scraper",
    caminhos: ["maps-scraper-src", "maps-scraper/Dockerfile"],
  },
];
