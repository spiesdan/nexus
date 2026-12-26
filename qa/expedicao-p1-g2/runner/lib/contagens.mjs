import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

/**
 * Fonte de contagens/checksums do staging (manifesto por company).
 * Contrato mínimo do snapshot (JSON):
 *   { "companies": { "A": { ... }, "B": { ... }, "SUSPENSA": { ... } } }
 * Cada bucket pode conter tabelas, storage, auditoria, inbox, timestamps e checksums.
 * Formatos de origem (precedência): G2_CONTAGENS_URL > G2_CONTAGENS_CMD > G2_CONTAGENS_ARQUIVO.
 * Sem fonte configurada o runner NUNCA declara PASS (vira NAO_MEDIDO sem_fonte_de_contagens).
 */
export const EMPRESAS = ["A", "B", "SUSPENSA"];

export function canonicalizar(v) {
  if (Array.isArray(v)) return `[${v.map(canonicalizar).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalizar(v[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v);
}

export function hashSha256(texto) {
  return createHash("sha256").update(texto).digest("hex");
}

export function hashCurtoCompany(bucket) {
  return hashSha256(canonicalizar(bucket)).slice(0, 16);
}

function validarFormato(doc) {
  if (!doc || typeof doc !== "object" || !doc.companies || typeof doc.companies !== "object") return "snapshot_sem_companies";
  for (const e of EMPRESAS) {
    const b = doc.companies[e];
    if (!b || typeof b !== "object" || Array.isArray(b)) return `snapshot_sem_company_${e}`;
  }
  return null;
}

export async function lerSnapshot(env) {
  let doc = null;
  let origem = null;
  if (env.G2_CONTAGENS_URL) {
    origem = "G2_CONTAGENS_URL";
    try {
      const resp = await fetch(env.G2_CONTAGENS_URL, { redirect: "manual", signal: AbortSignal.timeout(15000) });
      if (!resp.ok) return { disponivel: false, motivo: `contagens_http_${resp.status}` };
      doc = await resp.json();
    } catch {
      return { disponivel: false, motivo: "contagens_falha_ao_ler_url" };
    }
  } else if (env.G2_CONTAGENS_CMD) {
    origem = "G2_CONTAGENS_CMD";
    try {
      const saida = execFileSync("/bin/sh", ["-c", env.G2_CONTAGENS_CMD], {
        timeout: 15000,
        maxBuffer: 32 * 1024 * 1024,
        stdio: ["ignore", "pipe", "ignore"],
      });
      doc = JSON.parse(saida.toString("utf8"));
    } catch {
      return { disponivel: false, motivo: "contagens_falha_no_comando" };
    }
  } else if (env.G2_CONTAGENS_ARQUIVO) {
    origem = "G2_CONTAGENS_ARQUIVO";
    try {
      doc = JSON.parse(readFileSync(env.G2_CONTAGENS_ARQUIVO, "utf8"));
    } catch {
      return { disponivel: false, motivo: "contagens_falha_ao_ler_arquivo" };
    }
  } else {
    return { disponivel: false, motivo: "sem_fonte_de_contagens" };
  }
  const erro = validarFormato(doc);
  if (erro) return { disponivel: false, motivo: erro };
  const hashes = {};
  for (const e of EMPRESAS) hashes[e] = hashCurtoCompany(doc.companies[e]);
  return { disponivel: true, origem, doc, hashes };
}

function achatar(obj, prefixo = "", saida = new Map()) {
  if (obj && typeof obj === "object" && !Array.isArray(obj)) {
    for (const [k, v] of Object.entries(obj)) achatar(v, prefixo ? `${prefixo}.${k}` : k, saida);
  } else {
    saida.set(prefixo, canonicalizar(obj));
  }
  return saida;
}

/**
 * Compara snapshots antes/depois. Reporta só caminhos alterados (sem valores) para
 * não vazar conteúdo e limitar tamanho.
 */
export function compararSnapshots(antes, depois, protegidas = EMPRESAS) {
  if (!antes?.disponivel || !depois?.disponivel) {
    return { medido: false, motivo: !antes?.disponivel ? antes?.motivo ?? "sem_snapshot_inicial" : depois?.motivo ?? "sem_snapshot_final", zero: null };
  }
  const alteradas = [];
  for (const empresa of protegidas) {
    if (antes.hashes[empresa] === depois.hashes[empresa]) continue;
    const a = achatar(antes.doc.companies[empresa]);
    const d = achatar(depois.doc.companies[empresa]);
    const caminhos = [];
    for (const k of new Set([...a.keys(), ...d.keys()])) {
      if (a.get(k) !== d.get(k)) caminhos.push(k);
      if (caminhos.length >= 12) break;
    }
    alteradas.push({
      empresa,
      antes: antes.hashes[empresa],
      depois: depois.hashes[empresa],
      caminhos: caminhos.length ? caminhos : ["(estrutura)"],
    });
  }
  return {
    medido: true,
    protegidas: [...protegidas],
    zero: alteradas.length === 0,
    alteradas,
    hashes: { antes: antes.hashes, depois: depois.hashes },
  };
}
