#!/usr/bin/env node
// Gerador reproduzível do SBOM (CycloneDX 1.5) e do THIRD_PARTY_NOTICES do Nexus (MIT).
//
// Adicionado pela Expedição Nexus em 2026-12-27 (LIC-02, PR-N1 — ver MODIFICATIONS.md).
//
// Uso:
//   node scripts/ci/gerar-sbom-notices.mjs                 # (re)gera SBOM.cdx.json e THIRD_PARTY_NOTICES.md
//   node scripts/ci/gerar-sbom-notices.mjs --check         # reprova se os arquivos versionados divergirem
//   node scripts/ci/gerar-sbom-notices.mjs --atualizar-licencas  # atualiza o mapa de licenças no npm registry
//   node scripts/ci/gerar-sbom-notices.mjs --self-test     # prova determinismo e reprovação de drift
//
// Entradas (todas versionadas):
//   - pnpm-lock.yaml            → fechamento de PRODUÇÃO (dependencies + optionalDependencies), versões,
//                                 integridade (SHA-512) e arestas; nada é lido de node_modules.
//   - package.json              → nome/versão do componente raiz e conferência dos diretos.
//   - scripts/ci/sbom-licencas.json → licença declarada por name@version (npm registry), congelada
//                                 para o script ser determinístico e offline em qualquer plataforma.
//
// Saídas (versionadas na árvore MIT; sem código de terceiros, sem PII, sem segredo):
//   - SBOM.cdx.json             → CycloneDX 1.5, componentes `library` com purl e hash SHA-512.
//   - THIRD_PARTY_NOTICES.md    → avisos de terceiros das dependências de produção.
//
// Reprodução: rode `--check` depois de `pnpm install --frozen-lockfile` (o script não usa
// node_modules, então o resultado é o mesmo em macOS, Linux e no runner do CI). Para mudar
// dependência: atualize o lockfile e rode `--atualizar-licencas` (rede) e depois o script.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const LOCK_PATH = path.join(ROOT, "pnpm-lock.yaml");
const PKG_PATH = path.join(ROOT, "package.json");
const MAP_PATH = path.join(ROOT, "scripts/ci/sbom-licencas.json");
const SBOM_PATH = path.join(ROOT, "SBOM.cdx.json");
const NOTICES_PATH = path.join(ROOT, "THIRD_PARTY_NOTICES.md");
const REGISTRY = process.env.NPM_REGISTRY || "https://registry.npmjs.org";
const SCHEMA_MAPA = "nexus-sbom-licencas-v1";
const SECOES_PROD = ["dependencies", "optionalDependencies"];

// Pacotes publicados SEM o campo `license` no package.json/registry: a licença vem do
// arquivo LICENSE dentro do tarball (conferido manualmente e fixado aqui, com evidência).
// Chave = name@version do lockfile. Entrada nova exige a mesma conferência antes do merge.
const LICENCAS_SUPLETIVAS = {
  "png-js@2.0.0": {
    license: "MIT",
    fonte: "LICENSE no tarball npm: 'MIT License — Copyright (c) 2017 Devon Govett' (pacote sem campo license no package.json)",
  },
};

function falhar(msg) {
  console.error(`ERRO: ${msg}`);
  process.exit(1);
}

function comparar(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sha256(texto) {
  return crypto.createHash("sha256").update(texto).digest("hex");
}

function uuidV5(namespaceUuid, nome) {
  const ns = Buffer.from(namespaceUuid.replace(/-/g, ""), "hex");
  const bytes = crypto.createHash("sha1").update(ns).update(Buffer.from(nome, "utf8")).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// Chave de snapshot do pnpm: `@scope/nome@1.2.3(peer@4.5.6)` → nome/versão base.
function separarNomeVersao(chave) {
  const base = String(chave).replace(/\(.*$/s, "");
  const at = base.lastIndexOf("@");
  if (at <= 0) throw new Error(`chave de snapshot inválida no lockfile: ${chave}`);
  return { nome: base.slice(0, at), versao: base.slice(at + 1), base };
}

function purlDe(nome, versao) {
  const enc = encodeURIComponent(nome).replace(/%2F/gi, "/");
  return `pkg:npm/${enc}@${versao}`;
}

function lerLockfile() {
  const texto = fs.readFileSync(LOCK_PATH, "utf8");
  const lock = yaml.load(texto);
  if (!lock || typeof lock !== "object") throw new Error("pnpm-lock.yaml inválido");
  if (lock.lockfileVersion !== "9.0") {
    throw new Error(`pnpm-lock.yaml lockfileVersion=${JSON.stringify(lock.lockfileVersion)}; este gerador cobre 9.0 — atualize-o com cuidado`);
  }
  return { texto, lock };
}

// Fechamento de PRODUÇÃO: parte de importers['.'].dependencies/optionalDependencies e
// percorre snapshots.dependencies/optionalDependencies (inclui binários opcionais de todas
// as plataformas, para o SBOM não depender do SO de quem gera).
function fechamentoDeProducao(lock) {
  const importadores = lock.importers || {};
  const chaves = Object.keys(importadores);
  if (chaves.length !== 1 || !importadores["."]) {
    throw new Error(`esperado apenas o importador "." no lockfile; achei: ${chaves.join(", ")}`);
  }
  const imp = importadores["."];
  const snapshots = lock.snapshots || {};
  const pilha = [];
  const diretos = [];
  const arestas = new Map();
  const vistos = new Set();

  for (const secao of SECOES_PROD) {
    for (const [nome, info] of Object.entries(imp[secao] || {})) {
      const chave = `${nome}@${info.version}`;
      pilha.push(chave);
      if (secao === "dependencies") diretos.push(chave);
    }
  }
  if (diretos.length === 0) throw new Error("nenhuma dependência de produção no lockfile");

  while (pilha.length > 0) {
    const chave = pilha.pop();
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    const snap = snapshots[chave];
    if (!snap) throw new Error(`snapshot ausente em pnpm-lock.yaml: ${chave}`);
    const deps = [];
    for (const secao of SECOES_PROD) {
      for (const [nome, versao] of Object.entries(snap[secao] || {})) {
        const dep = `${nome}@${versao}`;
        deps.push(dep);
        if (!vistos.has(dep)) pilha.push(dep);
      }
    }
    arestas.set(chave, deps);
  }

  return { diretos, arestas, vistos };
}

// Reduz as chaves de snapshot a name@version base (sem sufixo de peer), únicos e ordenados.
function paresBase(vistos) {
  const pares = new Map();
  for (const chave of vistos) {
    const { nome, versao, base } = separarNomeVersao(chave);
    pares.set(base, { nome, versao, base });
  }
  return pares;
}

function conferirDependenciasDeclaradas(pkg, lock) {
  const imp = (lock.importers || {})["."] || {};
  const declaradas = pkg.dependencies || {};
  const opcionais = pkg.optionalDependencies || {};
  for (const [nome, faixa] of Object.entries({ ...declaradas, ...opcionais })) {
    const noLock = { ...(imp.dependencies || {}), ...(imp.optionalDependencies || {}) }[nome];
    if (!noLock) throw new Error(`dependência de produção de package.json ausente no lockfile: ${nome}`);
    if (noLock.specifier !== faixa) {
      throw new Error(`specifier divergente em ${nome}: package.json=${faixa} lockfile=${noLock.specifier}`);
    }
  }
  for (const nome of Object.keys({ ...(imp.dependencies || {}), ...(imp.optionalDependencies || {}) })) {
    if (!(nome in declaradas) && !(nome in opcionais)) {
      throw new Error(`dependência de produção no lockfile ausente em package.json: ${nome}`);
    }
  }
}

function lerMapaLicencas() {
  if (!fs.existsSync(MAP_PATH)) throw new Error("scripts/ci/sbom-licencas.json ausente; rode --atualizar-licencas");
  const doc = JSON.parse(fs.readFileSync(MAP_PATH, "utf8"));
  if (doc.schema !== SCHEMA_MAPA || !doc.pacotes || typeof doc.pacotes !== "object") {
    throw new Error(`scripts/ci/sbom-licencas.json inválido (esperado schema ${SCHEMA_MAPA})`);
  }
  return doc;
}

function hashDoIntegrity(integrity) {
  const m = /^([a-z0-9]+)-([A-Za-z0-9+/=]+)$/.exec(String(integrity || ""));
  if (!m) throw new Error(`integrity ausente ou inválida: ${integrity}`);
  const alg = { sha512: "SHA-512", sha384: "SHA-384", sha256: "SHA-256", sha1: "SHA-1" }[m[1]];
  if (!alg) throw new Error(`algoritmo de integrity não suportado: ${m[1]}`);
  return { alg, content: Buffer.from(m[2], "base64").toString("hex") };
}

function gerarSbom({ pkg, lock, pares, arestas, mapa }) {
  const componentes = [...pares.values()].sort((a, b) => comparar(a.nome, b.nome) || comparar(a.versao, b.versao));
  const faltando = componentes.filter((c) => typeof mapa.pacotes[c.base] !== "string" || mapa.pacotes[c.base].trim() === "");
  if (faltando.length > 0) {
    throw new Error(
      `mapa de licenças não cobre ${faltando.length} pacote(s) do fechamento de produção (rode --atualizar-licencas): ` +
        faltando.slice(0, 8).map((c) => c.base).join(", "),
    );
  }

  const raizRef = purlDe(pkg.name, pkg.version);
  const comps = componentes.map((c) => {
    const purl = purlDe(c.nome, c.versao);
    const info = lock.packages[c.base];
    if (!info || !info.resolution || !info.resolution.integrity) {
      throw new Error(`pacote sem resolution.integrity no lockfile: ${c.base}`);
    }
    return {
      type: "library",
      "bom-ref": purl,
      name: c.nome,
      version: c.versao,
      purl,
      licenses: [{ license: { name: mapa.pacotes[c.base] } }],
      hashes: [hashDoIntegrity(info.resolution.integrity)],
    };
  });

  // Arestas por componente base: une os snapshots que caem no mesmo name@version.
  const refDeChave = (chave) => {
    const { nome, versao } = separarNomeVersao(chave);
    return purlDe(nome, versao);
  };
  const depsPorRef = new Map();
  for (const [chave, deps] of arestas.entries()) {
    const ref = refDeChave(chave);
    if (!depsPorRef.has(ref)) depsPorRef.set(ref, new Set());
    for (const d of deps) depsPorRef.get(ref).add(refDeChave(d));
  }
  const diretos = Object.entries(lock.importers["."])
    .filter(([secao]) => SECOES_PROD.includes(secao))
    .flatMap(([, deps]) => Object.entries(deps).map(([nome, info]) => refDeChave(`${nome}@${info.version}`)));
  const dependencias = [{ ref: raizRef, dependsOn: [...new Set(diretos)].sort(comparar) }];
  for (const ref of [...depsPorRef.keys()].sort(comparar)) {
    dependencias.push({ ref, dependsOn: [...depsPorRef.get(ref)].sort(comparar) });
  }

  return {
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    serialNumber: `urn:uuid:${uuidV5("6ba7b810-9dad-11d1-80b4-00c04fd430c8", `nexus-sbom:${sha256(lock._texto)}`)}`,
    version: 1,
    metadata: {
      lifecycles: [{ phase: "build" }],
      tools: {
        components: [
          {
            type: "application",
            name: "nexus-gerar-sbom-notices",
            version: "1.0.0",
          },
        ],
      },
      component: {
        type: "application",
        "bom-ref": raizRef,
        name: pkg.name,
        version: pkg.version,
        purl: raizRef,
        licenses: [{ license: { id: "MIT" } }],
      },
    },
    components: comps,
    dependencies: dependencias,
  };
}

function gerarNotices({ pkg, pares, mapa }) {
  const componentes = [...pares.values()].sort((a, b) => comparar(a.nome, b.nome) || comparar(a.versao, b.versao));
  const linhas = [];
  linhas.push("# THIRD_PARTY_NOTICES — avisos de terceiros");
  linhas.push("");
  linhas.push("> Arquivo **gerado** por `node scripts/ci/gerar-sbom-notices.mjs` a partir de `pnpm-lock.yaml` e");
  linhas.push("> `scripts/ci/sbom-licencas.json`. Não edite à mão: para atualizar, rode o script.");
  linhas.push("> O código deste repositório é licenciado sob MIT (veja `LICENSE`); este arquivo lista as");
  linhas.push("> dependências de **produção** resolvidas no lockfile e a licença que cada pacote declara.");
  linhas.push("> Nenhum código de terceiros é copiado aqui. Componentes com aviso próprio (ex.:");
  linhas.push("> `maps-scraper/NOTICE`) permanecem cobertos pelo arquivo do componente.");
  linhas.push("");
  linhas.push(`Pacote raiz: \`${pkg.name}@${pkg.version}\` (MIT).`);
  linhas.push("");
  linhas.push(`Dependências de produção: **${componentes.length}** pacotes resolvidos \`nome@versão\` (inclui opcionais de todas as plataformas).`);
  linhas.push("");
  linhas.push("## Dependências de produção");
  linhas.push("");
  linhas.push("| Pacote | Versão | Licença declarada |");
  linhas.push("| --- | --- | --- |");
  for (const c of componentes) {
    const lic = String(mapa.pacotes[c.base]).replace(/\|/g, "\\|");
    linhas.push(`| \`${c.nome}\` | ${c.versao} | ${lic} |`);
  }
  linhas.push("");
  return linhas.join("\n");
}

function gerarTudo() {
  const { texto: textoLock, lock } = lerLockfile();
  lock._texto = textoLock;
  const pkg = JSON.parse(fs.readFileSync(PKG_PATH, "utf8"));
  conferirDependenciasDeclaradas(pkg, lock);
  const fechamento = fechamentoDeProducao(lock);
  const pares = paresBase(fechamento.vistos);
  const mapa = lerMapaLicencas();
  const sbom = gerarSbom({ pkg, lock, pares, arestas: fechamento.arestas, mapa });
  const notices = gerarNotices({ pkg, pares, mapa });
  return {
    sbomTexto: JSON.stringify(sbom, null, 2) + "\n",
    noticesTexto: notices,
    totalPacotes: pares.size,
  };
}

function escrever() {
  const { sbomTexto, noticesTexto, totalPacotes } = gerarTudo();
  fs.writeFileSync(SBOM_PATH, sbomTexto);
  fs.writeFileSync(NOTICES_PATH, noticesTexto);
  console.info(`OK: SBOM.cdx.json (${sha256(sbomTexto).slice(0, 16)}…) e THIRD_PARTY_NOTICES.md (${sha256(noticesTexto).slice(0, 16)}…) com ${totalPacotes} pacotes de produção.`);
}

function conferir() {
  const { sbomTexto, noticesTexto, totalPacotes } = gerarTudo();
  const problemas = [];
  for (const [caminho, esperado] of [[SBOM_PATH, sbomTexto], [NOTICES_PATH, noticesTexto]]) {
    const atual = fs.existsSync(caminho) ? fs.readFileSync(caminho, "utf8") : null;
    if (atual !== esperado) problemas.push(path.relative(ROOT, caminho));
  }
  if (problemas.length > 0) {
    falhar(
      `SBOM/THIRD_PARTY_NOTICES versionados divergem do lockfile: ${problemas.join(", ")}. ` +
        "Rode `node scripts/ci/gerar-sbom-notices.mjs` e commite.",
    );
  }
  console.info(`OK: SBOM.cdx.json e THIRD_PARTY_NOTICES.md conferem com o lockfile (${totalPacotes} pacotes de produção).`);
}

function normalizarLicenca(licenca) {
  if (typeof licenca === "string" && licenca.trim() !== "") return licenca.trim();
  if (licenca && typeof licenca === "object" && typeof licenca.type === "string" && licenca.type.trim() !== "") {
    return licenca.type.trim();
  }
  return null;
}

async function buscarLicenca(nome, versao) {
  const url = `${REGISTRY}/${encodeURIComponent(nome)}/${encodeURIComponent(versao)}`;
  for (let tentativa = 1; tentativa <= 4; tentativa++) {
    try {
      const resp = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(20000) });
      if (resp.status === 404) throw new Error(`404 em ${url}`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status} em ${url}`);
      const json = await resp.json();
      const lic = normalizarLicenca(json.license);
      if (!lic) throw new Error(`campo license ausente em ${nome}@${versao}`);
      return lic;
    } catch (erro) {
      if (tentativa === 4) throw erro;
      await new Promise((r) => setTimeout(r, 400 * tentativa));
    }
  }
}

async function atualizarMapaLicencas() {
  const { texto: textoLock, lock } = lerLockfile();
  lock._texto = textoLock;
  const pkg = JSON.parse(fs.readFileSync(PKG_PATH, "utf8"));
  conferirDependenciasDeclaradas(pkg, lock);
  const fechamento = fechamentoDeProducao(lock);
  const pares = [...paresBase(fechamento.vistos).values()].sort(
    (a, b) => comparar(a.nome, b.nome) || comparar(a.versao, b.versao),
  );
  const pacotes = {};
  let indice = 0;
  let falhas = 0;
  const concorrencia = 12;
  async function trabalhador() {
    while (indice < pares.length) {
      const atual = pares[indice++];
      try {
        pacotes[atual.base] = await buscarLicenca(atual.nome, atual.versao);
      } catch (erro) {
        const supletiva = LICENCAS_SUPLETIVAS[atual.base];
        if (supletiva) {
          pacotes[atual.base] = supletiva.license;
          console.warn(`AVISO ${atual.base}: ${erro.message}; usando licença supletiva ${supletiva.license} (${supletiva.fonte})`);
        } else {
          falhas += 1;
          console.error(`FALHA ${atual.base}: ${erro.message}`);
        }
      }
    }
  }
  await Promise.all(Array.from({ length: concorrencia }, trabalhador));
  if (falhas > 0) falhar(`${falhas} pacote(s) sem licença no registry; mapa NÃO foi escrito`);
  const ordenado = {};
  for (const chave of Object.keys(pacotes).sort(comparar)) ordenado[chave] = pacotes[chave];
  const supletivasUsadas = Object.fromEntries(
    Object.entries(LICENCAS_SUPLETIVAS)
      .filter(([chave]) => chave in ordenado)
      .map(([chave, v]) => [chave, v.fonte]),
  );
  const doc = {
    schema: SCHEMA_MAPA,
    fonte:
      "npm registry (campo license) para cada name@version do fechamento de produção do pnpm-lock.yaml; " +
      "congelado para o gerador ser determinístico e offline. Atualize com --atualizar-licencas.",
    gerado_por: "scripts/ci/gerar-sbom-notices.mjs --atualizar-licencas",
    ...(Object.keys(supletivasUsadas).length > 0 ? { licencas_supletivas: supletivasUsadas } : {}),
    pacotes: ordenado,
  };
  fs.writeFileSync(MAP_PATH, JSON.stringify(doc, null, 2) + "\n");
  console.info(`OK: scripts/ci/sbom-licencas.json com ${pares.length} pacotes de produção.`);
}

function autoteste() {
  const erros = [];
  // 1) determinismo: gera duas vezes e compara byte a byte.
  const a = gerarTudo();
  const b = gerarTudo();
  if (a.sbomTexto !== b.sbomTexto) erros.push("SBOM não é determinístico entre duas gerações");
  if (a.noticesTexto !== b.noticesTexto) erros.push("THIRD_PARTY_NOTICES não é determinístico entre duas gerações");
  if (a.totalPacotes < 1) erros.push("nenhum pacote de produção no fechamento");
  // 2) sanidade do SBOM: schema, componentes, hashes e purl.
  const sbom = JSON.parse(a.sbomTexto);
  if (sbom.bomFormat !== "CycloneDX" || sbom.specVersion !== "1.5") erros.push("cabeçalho CycloneDX inesperado");
  if (!Array.isArray(sbom.components) || sbom.components.length !== a.totalPacotes) erros.push("contagem de componentes diverge");
  for (const c of sbom.components || []) {
    if (!/^pkg:npm\/(?:%40[a-z0-9._-]+\/)?[a-z0-9._-]+@[^?#]+$/i.test(c.purl || "")) {
      erros.push(`purl inválido: ${c.purl}`);
      break;
    }
    if (!Array.isArray(c.hashes) || c.hashes.length !== 1 || c.hashes[0].alg !== "SHA-512" || !/^[0-9a-f]{128}$/.test(c.hashes[0].content)) {
      erros.push(`hash inválido em ${c.name}@${c.version}`);
      break;
    }
    if (!c.licenses || !c.licenses[0] || !c.licenses[0].license || !c.licenses[0].license.name) {
      erros.push(`licença ausente em ${c.name}@${c.version}`);
      break;
    }
  }
  // 3) nenhum pacote de produção com AGPL/SSPL (o repo é MIT).
  const proibidas = Object.entries(lerMapaLicencas().pacotes).filter(([, lic]) => /\b(AGPL|SSPL)\b/i.test(lic));
  if (proibidas.length > 0) erros.push(`licença proibida no fechamento: ${proibidas.map(([k]) => k).slice(0, 5).join(", ")}`);
  if (erros.length > 0) {
    console.error("AUTOTESTE DO GERADOR SBOM/NOTICES FALHOU:\n - " + erros.join("\n - "));
    process.exit(1);
  }
  console.info(`AUTOTESTE SBOM/NOTICES OK: determinístico, ${a.totalPacotes} pacotes de produção, 0 AGPL/SSPL.`);
}

const argv = process.argv.slice(2);
try {
  if (argv.includes("--self-test")) {
    autoteste();
  } else if (argv.includes("--atualizar-licencas")) {
    await atualizarMapaLicencas();
  } else if (argv.includes("--check")) {
    conferir();
  } else {
    escrever();
  }
} catch (erro) {
  falhar(erro && erro.message ? erro.message : String(erro));
}
