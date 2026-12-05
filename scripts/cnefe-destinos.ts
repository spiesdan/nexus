/**
 * CNEFE NOS DESTINOS — o backfill offline do pino de porta.
 *
 * Lê o índice por UF montado por `scripts/cnefe-indexar.py`, casa os destinos
 * das cargas abertas por município + número exato + rua normalizada e:
 *
 *   - score >= 0,80 → grava latitude/longitude, `geo_status = ok` e
 *     `geo_fonte = "cnefe"` (o pino É a porta);
 *   - 0,55–0,80 → escreve só na fila de revisão (arquivo), NUNCA no banco;
 *   - abaixo disso → fica sem pino, como estava.
 *
 * Nada aqui chama provedor: é varredura de janela, não request. O pino manual e
 * a entrada marcada são intocáveis (`entrada_id`/`geo_fonte`); o aproximado do
 * Nominatim pode ser melhorado para porta pelo CNEFE, mas só quando o par
 * município+número existe no índice.
 *
 * Uso (VPS, no diretório da instalação):
 *
 *   # 1) ensaio: não escreve nada, imprime só contagens
 *   pnpm exec tsx --env-file=.env --env-file=.env.local \
 *     scripts/cnefe-destinos.ts --org <organization_id> --indice /dados/cnefe --dry-run
 *
 *   # 2) execução na janela (grava só score >= 0,80)
 *   pnpm exec tsx --env-file=.env --env-file=.env.local \
 *     scripts/cnefe-destinos.ts --org <organization_id> --indice /dados/cnefe --executar
 *
 *   # 3) prova de um destino (prefixo do id; imprime só estado, sem endereço)
 *   pnpm exec tsx --env-file=.env --env-file=.env.local \
 *     scripts/cnefe-destinos.ts --org <organization_id> --indice /dados/cnefe --provar 9ee370a7
 *
 * Flags: --org, --todas, --uf SC,PR, --indice <dir>, --dry-run, --executar,
 * --limite <n>, --desde <uuid>, --provar <id>, --revisar-saida <arquivo>.
 *
 * Retomável: quem já está `geo_fonte = cnefe` não é reprocessado; `--desde`
 * continua pelo id. A fila de revisão é um JSONL por execução — não é tabela,
 * não é escrita no banco e pode ser revisada antes de qualquer importação.
 */
import { createReadStream } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { createGunzip } from "node:zlib";

import { createAdminClient } from "@/lib/supabase/admin";
import {
  avaliarCnefe,
  canonizarMunicipio,
  cnefePodeMelhorar,
  consultaDeDestino,
  FONTE_CNEFE,
  numeroDePorta,
  type ConsultaCnefe,
  type LinhaCnefe,
  type ResultadoCnefe,
} from "@/lib/rotas/cnefe";

interface LinhaDestino {
  id: string;
  organization_id: string;
  endereco: string | null;
  numero: string | null;
  complemento: string | null;
  bairro: string | null;
  cidade: string | null;
  uf: string | null;
  cep: string | null;
  latitude: number | null;
  longitude: number | null;
  geo_status: string | null;
  geo_fonte: string | null;
  entrada_id: string | null;
}

const COLUNAS =
  "id, organization_id, endereco, numero, complemento, bairro, cidade, uf, cep, latitude, longitude, geo_status, geo_fonte, entrada_id";
const PAGINA = 500;
const CHUNK = 200;

/** O pino que não pode ser reescrito por varredura nenhuma. */
function travado(d: LinhaDestino): boolean {
  return (
    d.entrada_id != null ||
    d.geo_fonte === "entrada" ||
    d.geo_fonte === "manual"
  );
}

/** Já é porta (manual/entrada/Nominatim-número/CNEFE): não há o que melhorar. */
function jaEhPorta(d: LinhaDestino): boolean {
  return (
    d.geo_fonte === FONTE_CNEFE ||
    d.geo_fonte === "nominatim:numero" ||
    d.geo_fonte === "entrada" ||
    d.geo_fonte === "manual"
  );
}

function argumento(nome: string): string | undefined {
  const i = process.argv.indexOf(nome);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function chunks<T>(lista: T[], tamanho: number): T[][] {
  const saida: T[][] = [];
  for (let i = 0; i < lista.length; i += tamanho) saida.push(lista.slice(i, i + tamanho));
  return saida;
}

async function carregarDestinosAbertos(
  admin: ReturnType<typeof createAdminClient>,
  org: string | null,
): Promise<LinhaDestino[]> {
  let qCargas = admin.from("shipments").select("id").is("finished_at", null);
  if (org) qCargas = qCargas.eq("organization_id", org);
  const { data: cargas, error: erroCargas } = await qCargas;
  if (erroCargas) throw new Error(`cargas abertas: ${erroCargas.message}`);

  const ids = new Set<string>();
  for (const grupo of chunks((cargas ?? []) as unknown as { id: string }[], CHUNK)) {
    const { data: ordens, error } = await admin
      .from("shipment_orders")
      .select("destination_id")
      .in(
        "shipment_id",
        grupo.map((c) => c.id),
      )
      .not("destination_id", "is", null);
    if (error) throw new Error(`shipment_orders: ${error.message}`);
    for (const o of (ordens ?? []) as unknown as { destination_id: string | null }[]) {
      if (o.destination_id) ids.add(o.destination_id);
    }
  }

  const linhas: LinhaDestino[] = [];
  for (const grupo of chunks([...ids], CHUNK)) {
    let q = admin.from("shipment_destinations").select(COLUNAS).in("id", grupo);
    if (org) q = q.eq("organization_id", org);
    const { data, error } = await q;
    if (error) throw new Error(`destinos: ${error.message}`);
    linhas.push(...((data ?? []) as unknown as LinhaDestino[]));
  }
  return linhas.sort((a, b) => a.id.localeCompare(b.id));
}

function consultaDe(d: LinhaDestino): ConsultaCnefe {
  return consultaDeDestino(d);
}

function contagem<T extends string>(chaves: T[]): Map<string, number> {
  const mapa = new Map<string, number>();
  for (const k of chaves) mapa.set(k, (mapa.get(k) ?? 0) + 1);
  return mapa;
}

function imprimirMapa(titulo: string, mapa: Map<string, number>): void {
  console.log(`  ${titulo}:`);
  for (const [k, n] of [...mapa.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`    ${k}: ${n}`);
  }
}

async function lerIndice(
  diretorio: string,
  ufs: string[],
  necessarios: Map<string, Set<number>>,
): Promise<{ candidatos: Map<string, LinhaCnefe[]>; municipiosComIndice: Set<string> }> {
  const candidatos = new Map<string, LinhaCnefe[]>();
  const municipiosComIndice = new Set<string>();
  const chave = (municipio: string, numero: number) => `${municipio}|${numero}`;

  for (const uf of ufs) {
    const arquivo = join(diretorio, `cnefe-${uf.toLowerCase()}.jsonl.gz`);
    let linhas = 0;
    let guardadas = 0;
    const leitor = createInterface({
      input: createReadStream(arquivo).pipe(createGunzip()),
      crlfDelay: Infinity,
    });
    for await (const linha of leitor) {
      if (!linha.trim()) continue;
      linhas++;
      const bruto = JSON.parse(linha) as { r?: unknown };
      const r = (bruto.r ?? bruto) as {
        m: string;
        s: string;
        n: number;
        c: string | null;
        y: number;
        x: number;
        q: number | null;
        d: number | null;
      };
      const municipio = canonizarMunicipio(r.m);
      if (!necessarios.has(municipio)) continue;
      municipiosComIndice.add(municipio);
      const numeros = necessarios.get(municipio);
      if (!numeros?.has(r.n)) continue;
      const item: LinhaCnefe = {
        municipio: r.m,
        logradouro: r.s,
        numero: r.n,
        cep: r.c,
        latitude: r.y,
        longitude: r.x,
        nCasos: r.q,
        desvioM: r.d,
      };
      const k = chave(municipio, r.n);
      const lista = candidatos.get(k);
      if (lista) lista.push(item);
      else candidatos.set(k, [item]);
      guardadas++;
    }
    console.log(`${uf}: ${linhas} linhas no índice, ${guardadas} candidatas guardadas`);
  }
  return { candidatos, municipiosComIndice };
}

async function main(): Promise<void> {
  const org = argumento("--org")?.trim() || null;
  const todas = process.argv.includes("--todas");
  const executar = process.argv.includes("--executar");
  const dryRun = !executar || process.argv.includes("--dry-run");
  const indice = argumento("--indice")?.trim();
  const ufs = (argumento("--uf") ?? "SC,PR")
    .split(",")
    .map((u) => u.trim().toUpperCase())
    .filter(Boolean);
  const limite = Number(argumento("--limite") ?? "0") || 0;
  const desde = argumento("--desde")?.trim() || null;
  const provar = argumento("--provar")?.trim() || null;

  if (!indice) {
    console.error("--indice <diretório> é obrigatório (saída do cnefe-indexar.py).");
    process.exitCode = 2;
    return;
  }
  if (executar && !org && !todas) {
    console.error("Execução exige --org <uuid> (ou --todas, consciente). Dry-run não exige.");
    process.exitCode = 2;
    return;
  }

  const admin = createAdminClient();
  const linhas = await carregarDestinosAbertos(admin, org);
  const elegiveis = linhas.filter((d) => {
    if (desde && d.id <= desde) return false;
    return cnefePodeMelhorar(d);
  });
  const limitados = limite > 0 ? elegiveis.slice(0, limite) : elegiveis;

  // Só carrega do índice os municípios e números que os destinos realmente
  // precisam: SC inteiro em memória seria caro e desnecessário.
  const consultas = new Map<string, ConsultaCnefe>();
  const necessarios = new Map<string, Set<number>>();
  for (const d of limitados) {
    const consulta = consultaDe(d);
    consultas.set(d.id, consulta);
    const m = canonizarMunicipio(consulta.cidade);
    const n = numeroDePorta(consulta.numero);
    if (!m || n == null) continue;
    const set = necessarios.get(m);
    if (set) set.add(n);
    else necessarios.set(m, new Set([n]));
  }

  const { candidatos, municipiosComIndice } = await lerIndice(indice, ufs, necessarios);

  const resultados: Array<{ destino: LinhaDestino; resultado: ResultadoCnefe }> = [];
  for (const d of limitados) {
    const consulta = consultas.get(d.id)!;
    const resultado = avaliarCnefe(
      consulta,
      candidatos.get(
        `${canonizarMunicipio(consulta.cidade)}|${numeroDePorta(consulta.numero) ?? -1}`,
      ) ?? [],
    );
    resultados.push({
      destino: d,
      resultado:
        resultado.motivo === "sem_par_no_cnefe" &&
        !municipiosComIndice.has(canonizarMunicipio(consulta.cidade))
          ? { ...resultado, motivo: "municipio_fora_do_indice" }
          : resultado,
    });
  }

  const porDecisao = contagem(resultados.map((r) => r.resultado.decisao));
  const porMotivo = contagem(resultados.map((r) => r.resultado.motivo));
  const faixas = contagem(
    resultados.map((r) => {
      if (r.resultado.score >= 0.8) return ">=0.80";
      if (r.resultado.score >= 0.55) return "0.55-0.80";
      return "<0.55";
    }),
  );

  console.log("\n── CNEFE — destinos de cargas abertas ───────────────────");
  console.log(`destinos lidos: ${linhas.length}`);
  console.log(`  travados (manual/entrada): ${linhas.filter(travado).length}`);
  console.log(`  já são porta: ${linhas.filter((d) => !travado(d) && jaEhPorta(d)).length}`);
  console.log(`  elegíveis nesta rodada: ${limitados.length}`);
  imprimirMapa("decisão", porDecisao);
  imprimirMapa("motivo", porMotivo);
  imprimirMapa("faixa de score", faixas);
  if (necessarios.size > 0) {
    const fora = [...necessarios.keys()].filter((m) => !municipiosComIndice.has(m)).length;
    console.log(`  municípios com endereço: ${necessarios.size} | fora do índice: ${fora}`);
  }
  console.log(dryRun ? "\nDRY-RUN: nada foi gravado." : "\nEXECUÇÃO: gravando só decisão = porta.");

  if (provar) {
    const achado = resultados.find(
      (r) => r.destino.id === provar || r.destino.id.startsWith(provar),
    );
    if (!achado) {
      console.log(`prova: destino ${provar} não está entre os elegíveis desta rodada.`);
    } else {
      console.log(
        `prova: ${achado.destino.id} | decisão ${achado.resultado.decisao} | ` +
          `score ${achado.resultado.score.toFixed(3)} | motivo ${achado.resultado.motivo}` +
          (achado.resultado.candidato
            ? ` | candidato ${achado.resultado.candidato.logradouro} ${achado.resultado.candidato.numero}`
            : ""),
      );
    }
  }

  if (dryRun) return;

  const revisar = resultados.filter((r) => r.resultado.decisao === "revisar");
  if (revisar.length > 0) {
    const arquivo = argumento("--revisar-saida") ?? `cnefe-revisar-${Date.now()}.jsonl`;
    await writeFile(
      arquivo,
      revisar
        .map((r) =>
          JSON.stringify({
            destino_id: r.destino.id,
            organization_id: r.destino.organization_id,
            score: Number(r.resultado.score.toFixed(4)),
            motivo: r.resultado.motivo,
            candidato: r.resultado.candidato
              ? {
                  municipio: r.resultado.candidato.municipio,
                  logradouro: r.resultado.candidato.logradouro,
                  numero: r.resultado.candidato.numero,
                  cep: r.resultado.candidato.cep,
                  latitude: r.resultado.candidato.latitude,
                  longitude: r.resultado.candidato.longitude,
                }
              : null,
          }),
        )
        .join("\n") + "\n",
      "utf8",
    );
    console.log(`fila de revisão (${revisar.length}) → ${arquivo}`);
  }

  const agora = new Date().toISOString();
  let gravados = 0;
  let falhas = 0;
  for (const { destino, resultado } of resultados) {
    if (resultado.decisao !== "porta" || !resultado.candidato) continue;
    const { error } = await admin
      .from("shipment_destinations")
      .update({
        latitude: resultado.candidato.latitude,
        longitude: resultado.candidato.longitude,
        geo_status: "ok",
        geo_fonte: FONTE_CNEFE,
        geo_em: agora,
      })
      .eq("id", destino.id)
      .eq("organization_id", destino.organization_id)
      .is("entrada_id", null)
      .or("geo_fonte.is.null,geo_fonte.not.in.(manual,entrada)");
    if (error) {
      falhas++;
      console.error(`falha ao gravar ${destino.id}: ${error.message}`);
    } else {
      gravados++;
    }
  }
  console.log(`gravados: ${gravados} | falhas: ${falhas}`);

  if (provar) {
    const { data } = await admin
      .from("shipment_destinations")
      .select("id, latitude, longitude, geo_status, geo_fonte, geo_em")
      .or(`id.eq.${provar},id.like.${provar}%`)
      .limit(1);
    console.log(`prova pós-execução: ${JSON.stringify(data?.[0] ?? null)}`);
  }
}

main().catch((erro) => {
  console.error(erro instanceof Error ? erro.message : String(erro));
  process.exitCode = 1;
});
