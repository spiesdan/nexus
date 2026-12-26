import { readFileSync } from "node:fs";

export const SUPERFICIES = [
  "api_v1_int_v1",
  "auth_iam",
  "driver_customer",
  "webhooks",
  "arquivos_provas",
  "relatorios_exports",
  "jobs_fila_scheduler",
  "socket",
  "notificacoes",
  "publico",
  "gate_publicacao",
  "admin_console",
  "config_egress_auditoria",
  "licenca_marca_agpl",
];

export const ID_INEXISTENTE = "00000000-0000-4000-8000-0000000000ff";

export function lerJson(caminho) {
  return JSON.parse(readFileSync(caminho, "utf8"));
}

/** Expande ALL/curinga via cobre[] exatamente como o validador v1.1. */
export function chavesCobertura(rotasDoc) {
  const chaves = new Map();
  for (const r of rotasDoc?.rotas ?? []) {
    if (!r?.metodo || !r?.padrao) continue;
    if (r.metodo === "ALL" || r.padrao.includes("*")) {
      for (const k of r.cobre ?? []) {
        if (typeof k === "string") chaves.set(k, { superficie: r.superficie, origem: r.origem, pai: `${r.metodo} ${r.padrao}` });
      }
    } else {
      chaves.set(`${r.metodo} ${r.padrao}`, { superficie: r.superficie, origem: r.origem });
    }
  }
  return chaves;
}

export function agruparPorSuperficie(casos) {
  const mapa = new Map();
  for (const s of SUPERFICIES) mapa.set(s, []);
  for (const c of casos) {
    if (!mapa.has(c.superficie)) mapa.set(c.superficie, []);
    mapa.get(c.superficie).push(c);
  }
  return mapa;
}

/**
 * 1 spec por superfície, derivada do catálogo: cada registro do catálogo precisa
 * aparecer exatamente uma vez, na spec da própria superfície. ID desconhecido,
 * duplicado ou ausente derruba a rodada antes de qualquer requisição.
 */
export function validarCoberturaDasSpecs(casos, specs) {
  const erros = [];
  const porId = new Map(casos.map((c) => [c.id, c]));
  const vistas = new Set();
  const superficiesVistas = new Set();
  for (const spec of specs) {
    const nome = spec?.superficie;
    if (!SUPERFICIES.includes(nome)) {
      erros.push(`spec com superfície desconhecida: ${String(nome)}`);
      continue;
    }
    if (superficiesVistas.has(nome)) erros.push(`spec duplicada para a superfície ${nome}`);
    superficiesVistas.add(nome);
    if (!spec.casos || typeof spec.casos !== "object") {
      erros.push(`spec ${nome}: sem mapa casos{}`);
      continue;
    }
    for (const [id, def] of Object.entries(spec.casos)) {
      const caso = porId.get(id);
      if (!caso) {
        erros.push(`spec ${nome}: caso inexistente no catálogo: ${id}`);
        continue;
      }
      if (caso.superficie !== nome) erros.push(`spec ${nome}: caso ${id} pertence à superfície ${caso.superficie}`);
      if (vistas.has(id)) erros.push(`caso ${id} definido em mais de uma spec`);
      vistas.add(id);
      const executar = typeof def?.executar === "function";
      const naoMedido = typeof def?.naoMedido === "string" && def.naoMedido.length > 0;
      if (!executar && !naoMedido) erros.push(`spec ${nome}: caso ${id} precisa de executar(ctx) ou naoMedido("motivo")`);
    }
  }
  for (const s of SUPERFICIES) if (!superficiesVistas.has(s)) erros.push(`falta spec da superfície ${s}`);
  for (const c of casos) if (!vistas.has(c.id)) erros.push(`caso do catálogo sem definição na spec da superfície: ${c.id}`);
  return erros;
}
