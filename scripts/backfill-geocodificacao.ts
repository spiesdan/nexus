/**
 * BACKFILL DA GEOCODIFICAÇÃO — contatos (logradouro+cidade) e destinos das
 * cargas abertas. Dry-run por padrão; 1 endereço/s; retomável.
 *
 * Uso (VPS, no diretório da instalação):
 *
 *   pnpm exec tsx --env-file=.env --env-file=.env.local \
 *     scripts/backfill-geocodificacao.ts --org <organization_id> --dry-run
 *
 *   pnpm exec tsx --env-file=.env --env-file=.env.local \
 *     scripts/backfill-geocodificacao.ts --org <organization_id> --executar
 *
 * Flags:
 *   --org <uuid>        organização alvo (obrigatória para executar)
 *   --todas             executa em todas as organizações (explícito)
 *   --executar          grava de verdade (sem isto é dry-run)
 *   --limite <n>        máximo de endereços nesta rodada
 *   --desde <uuid>      retoma a partir do id (keyset, ordem crescente)
 *   --intervalo-ms <n>  espera entre endereços (default 1100 = 1 req/s)
 *   --revisar           também refaz nao_encontrado/ambiguo (default: só
 *                       pendente/erro)
 *
 * Retomável de duas formas: rodar de novo pula o que já está `ok`; e `--desde`
 * continua a partir de um id impresso no fim da rodada anterior.
 */
import { createAdminClient } from "@/lib/supabase/admin";
import { logger } from "@/lib/logger";
import { geocodificarComFallback, type PartesEndereco } from "@/lib/rotas/geocodificacao";
import { patchDeGeocodificacao } from "@/lib/rotas/geocodificacao-patch";
import {
  classificarItem,
  estimativaMinutos,
  resumoDoBackfill,
  type ItemDoBackfill,
} from "@/lib/rotas/geocodificacao-backfill";

const PAGINA = 500;
const CHUNK = 200;

function argumento(nome: string): string | undefined {
  const i = process.argv.indexOf(nome);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function dormir(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function chunks<T>(lista: T[], tamanho: number): T[][] {
  const saida: T[][] = [];
  for (let i = 0; i < lista.length; i += tamanho) saida.push(lista.slice(i, i + tamanho));
  return saida;
}

async function main(): Promise<void> {
  const org = argumento("--org")?.trim() || null;
  const todas = process.argv.includes("--todas");
  const executar = process.argv.includes("--executar");
  const revisar = process.argv.includes("--revisar");
  const limite = Number(argumento("--limite") ?? "0") || 0;
  const desde = argumento("--desde")?.trim() || null;
  const intervaloMs = Number(argumento("--intervalo-ms") ?? "1100");
  const statuses = revisar ? ["pendente", "erro", "nao_encontrado", "ambiguo"] : ["pendente", "erro"];

  if (executar && !org && !todas) {
    console.error("Execução exige --org <uuid> (ou --todas, consciente). Dry-run não exige.");
    process.exitCode = 2;
    return;
  }
  if (executar && !Number.isFinite(intervaloMs)) {
    console.error("--intervalo-ms inválido.");
    process.exitCode = 2;
    return;
  }

  const admin = createAdminClient();
  const itens: ItemDoBackfill[] = [];

  // ── CONTATOS: logradouro + cidade, cache ainda não resolvido ───────────────
  let ultimo = desde;
  let contatosLidos = 0;
  for (;;) {
    let q = admin
      .from("contacts")
      .select(
        "id, organization_id, logradouro, numero_end, complemento, bairro, cidade, uf, cep, latitude, longitude, geo_status, geo_fonte",
      )
      .in("geo_status", statuses)
      .not("logradouro", "is", null)
      .not("cidade", "is", null)
      .order("id", { ascending: true })
      .limit(PAGINA);
    if (org) q = q.eq("organization_id", org);
    if (ultimo) q = q.gt("id", ultimo);
    const { data, error } = await q;
    if (error) throw new Error(`contatos: ${error.message}`);
    const linhas = (data ?? []) as unknown as Array<{
      id: string;
      organization_id: string;
      logradouro: string | null;
      numero_end: string | null;
      complemento: string | null;
      bairro: string | null;
      cidade: string | null;
      uf: string | null;
      cep: string | null;
      latitude: number | null;
      longitude: number | null;
      geo_status: string | null;
      geo_fonte: string | null;
    }>;
    for (const l of linhas) {
      itens.push({
        tipo: "contato",
        id: l.id,
        organization_id: l.organization_id,
        endereco: null,
        partes: {
          logradouro: l.logradouro,
          numero_end: l.numero_end,
          complemento: l.complemento,
          bairro: l.bairro,
          cidade: l.cidade,
          uf: l.uf,
          cep: l.cep,
        },
        latitude: l.latitude,
        longitude: l.longitude,
        geo_status: l.geo_status,
        geo_fonte: l.geo_fonte,
      });
    }
    contatosLidos += linhas.length;
    if (linhas.length < PAGINA) break;
    ultimo = linhas[linhas.length - 1]!.id;
  }

  // ── DESTINOS das cargas ABERTAS ────────────────────────────────────────────
  let qCargas = admin
    .from("shipments")
    .select("id, organization_id")
    .is("finished_at", null);
  if (org) qCargas = qCargas.eq("organization_id", org);
  const { data: cargas, error: erroCargas } = await qCargas;
  if (erroCargas) throw new Error(`cargas abertas: ${erroCargas.message}`);

  const idsDestinos = new Set<string>();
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
      if (o.destination_id) idsDestinos.add(o.destination_id);
    }
  }

  for (const grupo of chunks([...idsDestinos], CHUNK)) {
    let qd = admin
      .from("shipment_destinations")
      .select(
        "id, organization_id, endereco, numero, complemento, bairro, cidade, uf, cep, latitude, longitude, geo_status, geo_fonte, entrada_id",
      )
      .in("id", grupo)
      .in("geo_status", statuses);
    if (org) qd = qd.eq("organization_id", org);
    const { data, error } = await qd;
    if (error) throw new Error(`destinos: ${error.message}`);
    for (const d of (data ?? []) as unknown as Array<{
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
    }>) {
      itens.push({
        tipo: "destino",
        id: d.id,
        organization_id: d.organization_id,
        endereco: d.endereco,
        partes: {
          logradouro: null,
          numero_end: d.numero,
          complemento: d.complemento,
          bairro: d.bairro,
          cidade: d.cidade,
          uf: d.uf,
          cep: d.cep,
        },
        latitude: d.latitude,
        longitude: d.longitude,
        geo_status: d.geo_status,
        geo_fonte: d.geo_fonte,
        entrada_id: d.entrada_id,
      });
    }
  }

  const resumo = resumoDoBackfill(itens);
  const executaveis = itens
    .filter((i) => classificarItem(i).situacao === "geocodificar")
    .slice(0, limite > 0 ? limite : undefined);

  console.log("── backfill da geocodificação ─────────────────────────────");
  console.log(`modo: ${executar ? "EXECUTAR" : "dry-run"}`);
  console.log(`organização: ${org ?? (todas ? "todas (--todas)" : "todas (dry-run)")}`);
  console.log(`contatos lidos: ${contatosLidos}`);
  console.log(`total no plano: ${resumo.total} (${resumo.por_tipo.contato} contatos, ${resumo.por_tipo.destino} destinos)`);
  console.log(`a geocodificar: ${resumo.geocodificar}`);
  console.log(`incompletos:    ${resumo.incompletos}`);
  console.log(`travados:       ${resumo.travados} (pino manual/entrada — nunca sobrescritos)`);
  console.log(`já resolvidos:  ${resumo.resolvidos}`);
  console.log(`estimativa:     ~${estimativaMinutos(executaveis.length, intervaloMs)} min a ${intervaloMs} ms/endereço`);
  if (resumo.exemplos_incompletos.length > 0) {
    console.log("exemplos de endereço incompleto (campo que falta):");
    for (const e of resumo.exemplos_incompletos) console.log(`  - ${e.tipo} ${e.id}: ${e.motivo}`);
  }

  if (!executar) {
    console.log("\nNada foi escrito. Para executar:");
    console.log(
      `  pnpm exec tsx --env-file=.env --env-file=.env.local scripts/backfill-geocodificacao.ts --org ${org ?? "<organization_id>"} --executar`,
    );
    return;
  }

  let feitos = 0;
  let falhas = 0;
  let pulados = 0;
  let ultimoContato: string | null = null;

  for (const item of executaveis) {
    const classificacao = classificarItem(item);
    if (classificacao.situacao !== "geocodificar") {
      pulados += 1;
      continue;
    }
    await dormir(intervaloMs);
    const partes: PartesEndereco = item.partes;
    const resultado = await geocodificarComFallback(partes, item.endereco);
    const patch = patchDeGeocodificacao(resultado, new Date().toISOString());
    const { error } =
      item.tipo === "contato"
        ? await admin
            .from("contacts")
            .update(patch)
            .eq("id", item.id)
            .eq("organization_id", item.organization_id)
        : await admin
            .from("shipment_destinations")
            .update(patch)
            .eq("id", item.id)
            .eq("organization_id", item.organization_id);
    if (error) {
      falhas += 1;
      logger.error("[backfill.geocode] update falhou", {
        tipo: item.tipo,
        id: item.id,
        organization_id: item.organization_id,
        erro: error.message,
      });
    } else {
      feitos += 1;
    }
    if (item.tipo === "contato") ultimoContato = item.id;
    if ((feitos + falhas) % 50 === 0) {
      console.log(`  … ${feitos + falhas}/${executaveis.length} processados (${falhas} falhas)`);
    }
  }

  console.log("\n── resultado ──────────────────────────────────────────────");
  console.log(`processados: ${feitos + falhas} (${feitos} gravados, ${falhas} falhas, ${pulados} pulados)`);
  if (ultimoContato) {
    console.log(
      `retomar contatos a partir do próximo id: --desde ${ultimoContato} (destinos são relidos e pulam o que já está ok)`,
    );
  }
}

main().catch((err) => {
  logger.error("[backfill.geocode] abortou", { erro: err instanceof Error ? err.message : String(err) });
  process.exitCode = 1;
});
