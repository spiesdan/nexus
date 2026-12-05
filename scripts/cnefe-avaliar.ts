/**
 * AVALIAÇÃO DO MATCHER CNEFE — contagens, sem dado de cliente.
 *
 * Serve para reproduzir o aceite da frente sem abrir endereço nenhum: lê a
 * amostra (CSV com rua/numero/cidade/uf/cep) e o índice por UF, roda o mesmo
 * matcher do backfill e imprime só totais por decisão, motivo e faixa de score.
 * Com `--casos`, compara o par esperado (logradouro+número) e imprime apenas
 * quantos casaram — nunca a linha do pedido.
 *
 *   pnpm exec tsx scripts/cnefe-avaliar.ts \
 *     --indice /dados/cnefe \
 *     --amostra /dados/teste-carga-maior.csv \
 *     --casos /dados/cnefe-resolve.csv
 */
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { createGunzip } from "node:zlib";

import {
  avaliarCnefe,
  canonizarMunicipio,
  numeroDePorta,
  type LinhaCnefe,
} from "@/lib/rotas/cnefe";

interface Consulta {
  logradouro: string;
  numero: string;
  cidade: string;
  uf: string;
  cep: string;
}

function argumento(nome: string): string | undefined {
  const i = process.argv.indexOf(nome);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/** CSV mínimo (aspas, vírgula e quebra de linha), suficiente para os exports. */
function lerCsv(texto: string): string[][] {
  const linhas: string[][] = [];
  let campo = "";
  let linha: string[] = [];
  let aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i]!;
    if (aspas) {
      if (c === '"' && texto[i + 1] === '"') {
        campo += '"';
        i++;
      } else if (c === '"') {
        aspas = false;
      } else {
        campo += c;
      }
      continue;
    }
    if (c === '"') {
      aspas = true;
    } else if (c === ",") {
      linha.push(campo);
      campo = "";
    } else if (c === "\n") {
      linha.push(campo.replace(/\r$/, ""));
      linhas.push(linha);
      linha = [];
      campo = "";
    } else {
      campo += c;
    }
  }
  if (campo || linha.length > 0) {
    linha.push(campo);
    linhas.push(linha);
  }
  return linhas;
}

function objetos(csv: string[][], obrigatorios: string[]): Record<string, string>[] {
  const cabecalho = (csv[0] ?? []).map((c) => c.trim().toLowerCase());
  for (const coluna of obrigatorios) {
    if (!cabecalho.includes(coluna)) throw new Error(`coluna ausente no CSV: ${coluna}`);
  }
  return csv.slice(1).flatMap((linha) => {
    if (linha.every((c) => !c.trim())) return [];
    const obj: Record<string, string> = {};
    cabecalho.forEach((nome, i) => {
      obj[nome] = (linha[i] ?? "").trim();
    });
    return [obj];
  });
}

async function carregarIndice(
  diretorio: string,
  ufs: string[],
  necessarios: Map<string, Set<number>>,
): Promise<Map<string, LinhaCnefe[]>> {
  const candidatos = new Map<string, LinhaCnefe[]>();
  for (const uf of ufs) {
    const leitor = createInterface({
      input: createReadStream(join(diretorio, `cnefe-${uf.toLowerCase()}.jsonl.gz`)).pipe(createGunzip()),
      crlfDelay: Infinity,
    });
    for await (const linha of leitor) {
      if (!linha.trim()) continue;
      const r = JSON.parse(linha) as {
        m: string;
        s: string;
        n: number;
        c: string | null;
        y: number;
        x: number;
      };
      const municipio = canonizarMunicipio(r.m);
      if (!necessarios.get(municipio)?.has(r.n)) continue;
      const chave = `${municipio}|${r.n}`;
      const item: LinhaCnefe = {
        municipio: r.m,
        logradouro: r.s,
        numero: r.n,
        cep: r.c,
        latitude: r.y,
        longitude: r.x,
      };
      const lista = candidatos.get(chave);
      if (lista) lista.push(item);
      else candidatos.set(chave, [item]);
    }
  }
  return candidatos;
}

function consultaDeObjeto(o: Record<string, string>): Consulta {
  return {
    logradouro: o.rua ?? o.logradouro ?? "",
    numero: o.numero ?? "",
    cidade: o.cidade ?? "",
    uf: o.uf ?? "",
    cep: o.cep ?? "",
  };
}

async function main(): Promise<void> {
  const indice = argumento("--indice");
  const arquivoAmostra = argumento("--amostra");
  const arquivoCasos = argumento("--casos");
  const ufs = (argumento("--uf") ?? "SC,PR")
    .split(",")
    .map((u) => u.trim().toUpperCase())
    .filter(Boolean);
  if (!indice || (!arquivoAmostra && !arquivoCasos)) {
    console.error("use --indice <dir> e --amostra <csv> (e/ou --casos <csv>).");
    process.exitCode = 2;
    return;
  }

  const consultas: Consulta[] = [];
  const amostra = arquivoAmostra
    ? objetos(lerCsv(await readFile(arquivoAmostra, "utf8")), [
        "rua",
        "numero",
        "cidade",
      ])
    : [];
  for (const o of amostra) consultas.push(consultaDeObjeto(o));

  const casos = arquivoCasos
    ? objetos(
        lerCsv(await readFile(arquivoCasos, "utf8")),
        ["endereco_pedido", "cnefe_logradouro", "cnefe_numero"],
      )
    : [];
  const consultasCasos: Consulta[] = casos.map((c) => {
    const [esquerda, direita] = c.endereco_pedido!.split("—");
    const [cidade, uf] = (direita ?? "").trim().split("/");
    const corte = (esquerda ?? "").lastIndexOf(",");
    return {
      logradouro: (esquerda ?? "").slice(0, corte).trim(),
      numero: (esquerda ?? "").slice(corte + 1).trim(),
      cidade: (cidade ?? "").trim(),
      uf: (uf ?? "").trim(),
      cep: "",
    };
  });
  for (const q of consultasCasos) consultas.push(q);

  const necessarios = new Map<string, Set<number>>();
  for (const q of consultas) {
    const municipio = canonizarMunicipio(q.cidade);
    const numero = numeroDePorta(q.numero);
    if (!municipio || numero == null) continue;
    const set = necessarios.get(municipio) ?? new Set<number>();
    set.add(numero);
    necessarios.set(municipio, set);
  }
  const candidatos = await carregarIndice(indice, ufs, necessarios);

  const validas = amostra
    .map(consultaDeObjeto)
    .filter((q) => q.logradouro && q.cidade && numeroDePorta(q.numero) != null);
  const decisoes = new Map<string, number>();
  const motivos = new Map<string, number>();
  const faixas = new Map<string, number>();
  for (const q of validas) {
    const r = avaliarCnefe(
      q,
      candidatos.get(`${canonizarMunicipio(q.cidade)}|${numeroDePorta(q.numero)}`) ?? [],
    );
    decisoes.set(r.decisao, (decisoes.get(r.decisao) ?? 0) + 1);
    motivos.set(r.motivo, (motivos.get(r.motivo) ?? 0) + 1);
    const faixa = r.score >= 0.8 ? ">=0.80" : r.score >= 0.55 ? "0.55-0.80" : "<0.55";
    faixas.set(faixa, (faixas.get(faixa) ?? 0) + 1);
  }
  if (amostra.length > 0) {
    console.log(`amostra: ${validas.length} endereços com rua+cidade+número de porta`);
    for (const [k, n] of [...decisoes.entries()].sort()) console.log(`  ${k}: ${n}`);
    console.log(`  motivos: ${[...motivos.entries()].map(([k, n]) => `${k}=${n}`).join(", ")}`);
    console.log(`  faixas: ${[...faixas.entries()].map(([k, n]) => `${k}=${n}`).join(", ")}`);
  }

  if (casos.length > 0) {
    let casados = 0;
    for (let i = 0; i < casos.length; i++) {
      const esperado = casos[i]!;
      const q = consultasCasos[i]!;
      const r = avaliarCnefe(
        q,
        candidatos.get(`${canonizarMunicipio(q.cidade)}|${numeroDePorta(q.numero)}`) ?? [],
      );
      if (
        r.candidato &&
        r.candidato.logradouro === esperado.cnefe_logradouro &&
        r.candidato.numero === Number(esperado.cnefe_numero)
      ) {
        casados++;
      }
    }
    console.log(`casos: ${casados}/${casos.length} com o par esperado idêntico`);
  }
}

main().catch((erro) => {
  console.error(erro instanceof Error ? erro.message : String(erro));
  process.exitCode = 1;
});
