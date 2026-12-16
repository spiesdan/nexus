/**
 * BACKFILL DA GEOCODIFICAÇÃO — DESTINOS primeiro, contatos depois.
 *
 * O aceite do dono é o pino da ENTREGA: 279 destinos de cargas abertas, 183 sem
 * coordenada (medição do BOSS). É esse universo que fecha o aceite — os 3.938
 * contatos são cache/prefill e vêm depois. Por isso o alvo padrão é `destinos`.
 *
 * Uso (VPS, no diretório da instalação):
 *
 *   # 1) ensaio dos destinos — não escreve e não chama o Nominatim
 *   pnpm exec tsx --env-file=.env --env-file=.env.local \
 *     scripts/backfill-geocodificacao.ts --org <organization_id> --dry-run
 *
 *   # 2) geocodifica os destinos (1 endereço/s)
 *   pnpm exec tsx --env-file=.env --env-file=.env.local \
 *     scripts/backfill-geocodificacao.ts --org <organization_id> --executar
 *
 *   # 3) prova de um destino (aceita prefixo do id)
 *   pnpm exec tsx --env-file=.env --env-file=.env.local \
 *     scripts/backfill-geocodificacao.ts --org <organization_id> --provar 9ee370a7
 *
 *   # 4) contatos, só depois, como cache
 *   pnpm exec tsx --env-file=.env --env-file=.env.local \
 *     scripts/backfill-geocodificacao.ts --org <organization_id> --alvo contatos --executar
 *
 * Flags:
 *   --org <uuid>        organização alvo (obrigatória para executar)
 *   --todas             executa em todas as organizações (explícito)
 *   --alvo <x>          destinos (default) | contatos | todos
 *   --incluir-contatos  atalho para --alvo todos
 *   --executar          grava de verdade (sem isto é dry-run)
 *   --limite <n>        máximo de endereços nesta rodada
 *   --desde <uuid>      retoma a partir do id (keyset; vale para o alvo)
 *   --intervalo-ms <n>  espera entre endereços (default 1100 = 1 req/s)
 *   --revisar           contatos: refaz também nao_encontrado/ambiguo
 *   --provar <id>       imprime o estado do destino antes/depois (prefixo ok)
 *   --regeocodificar <ids>
 *                       força um destino (prefixo, lista por vírgula) mesmo se
 *                       já tem pino; só aceita VIA, cidade/bairro vira manual
 *   --sem-fonte         força os destinos com geo_fonte 'nominatim' sem sufixo
 *   --exigir-via        no forçado, cidade/bairro não fecha (default no -regeocodificar)
 *   --permitir-aproximado  no forçado, aceita cidade/bairro (não use no aceite)
 *
 * Retomável de duas formas: rodar de novo pula o que já está `ok`; e `--desde`
 * continua a partir do último id impresso. O destino prova o aceite; o contato
 * é só cache e nunca escreve em `shipment_destinations`.
 */
import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { logger } from "@/lib/logger";
import { geocodificarComFallback, type PartesEndereco } from "@/lib/rotas/geocodificacao";
import {
  propagarPinDoDestinoParaContato,
  type PatchDePino,
} from "@/lib/rotas/geocodificacao-contato";
import { patchDeGeocodificacao } from "@/lib/rotas/geocodificacao-patch";
import {
  classificarItem,
  contarDestinos,
  estimativaMinutos,
  resumoDoBackfill,
  type ItemDoBackfill,
} from "@/lib/rotas/geocodificacao-backfill";

const PAGINA = 500;
const CHUNK = 200;

type Alvo = "destinos" | "contatos" | "todos";

interface LinhaDestino {
  id: string;
  organization_id: string;
  contact_id: string | null;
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
  geo_em: string | null;
  entrada_id: string | null;
}

const COLUNAS_DESTINO =
  "id, organization_id, contact_id, endereco, numero, complemento, bairro, cidade, uf, cep, latitude, longitude, geo_status, geo_fonte, geo_em, entrada_id";

function argumento(nome: string): string | undefined {
  const i = process.argv.indexOf(nome);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function argumentoOpcional(nome: string): string | null {
  const i = process.argv.indexOf(nome);
  if (i < 0) return null;
  const proximo = process.argv[i + 1];
  return proximo && !proximo.startsWith("--") ? proximo : "todos";
}

function dormir(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function chunks<T>(lista: T[], tamanho: number): T[][] {
  const saida: T[][] = [];
  for (let i = 0; i < lista.length; i += tamanho) saida.push(lista.slice(i, i + tamanho));
  return saida;
}

function alvoDosArgumentos(): Alvo {
  const bruto = argumento("--alvo");
  if (bruto) {
    if (bruto === "destinos" || bruto === "contatos" || bruto === "todos") return bruto;
    throw new Error(`--alvo inválido: ${bruto} (use destinos|contatos|todos)`);
  }
  return process.argv.includes("--incluir-contatos") ? "todos" : "destinos";
}

function itemDeDestino(d: LinhaDestino): ItemDoBackfill {
  return {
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
  };
}

/**
 * Todos os destinos de cargas ABERTAS — o universo do aceite.
 *
 * Não filtra por `geo_status`: os 183 sem coordenada podem ter estado `erro` ou
 * `nao_encontrado`, e filtrar por status deixaria parte deles fora da conta.
 * `classificarItem` decide quem geocodifica e quem é travado/incompleto.
 */
async function carregarDestinosAbertos(
  admin: ReturnType<typeof createAdminClient>,
  org: string | null,
  carga: string | null = null,
  excluirCargas: string[] = [],
): Promise<LinhaDestino[]> {
  const idsDestinos = new Set<string>();
  if (carga) {
    if (excluirCargas.includes(carga)) return [];
    let qOrdens = admin
      .from("shipment_orders")
      .select("destination_id")
      .eq("shipment_id", carga)
      .not("destination_id", "is", null);
    if (org) qOrdens = qOrdens.eq("organization_id", org);
    const { data: ordens, error } = await qOrdens;
    if (error) throw new Error(`shipment_orders da carga: ${error.message}`);
    for (const o of (ordens ?? []) as unknown as { destination_id: string | null }[]) {
      if (o.destination_id) idsDestinos.add(o.destination_id);
    }
  } else {
    let qCargas = admin.from("shipments").select("id").is("finished_at", null);
    if (org) qCargas = qCargas.eq("organization_id", org);
    const { data: cargas, error: erroCargas } = await qCargas;
    if (erroCargas) throw new Error(`cargas abertas: ${erroCargas.message}`);

    const cargasPermitidas = ((cargas ?? []) as unknown as { id: string }[]).filter(
      (c) => !excluirCargas.includes(c.id),
    );
    for (const grupo of chunks(cargasPermitidas, CHUNK)) {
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
  }

  const linhas: LinhaDestino[] = [];
  for (const grupo of chunks([...idsDestinos], CHUNK)) {
    let qd = admin.from("shipment_destinations").select(COLUNAS_DESTINO).in("id", grupo);
    if (org) qd = qd.eq("organization_id", org);
    const { data, error } = await qd;
    if (error) throw new Error(`destinos: ${error.message}`);
    linhas.push(...((data ?? []) as unknown as LinhaDestino[]));
  }
  return linhas.sort((a, b) => a.id.localeCompare(b.id));
}

function imprimirContagem(titulo: string, linhas: LinhaDestino[]): void {
  const c = contarDestinos(linhas.map(itemDeDestino));
  console.log(`\n── ${titulo} ─────────────────────────────────`);
  console.log(`destinos em cargas abertas: ${c.total}`);
  console.log(`  sem coordenada: ${c.sem_coordenada}`);
  console.log(`  com endereço preenchido: ${c.com_endereco}`);
  console.log(`  com endereço completo (logradouro + cidade/CEP): ${c.completos}`);
  console.log(`  incompletos: ${c.incompletos}`);
  console.log(`  geo_status pendente: ${c.pendentes}`);
  console.log(`  travados (pino manual/entrada): ${c.travados}`);
  console.log(`  geocodificáveis: ${c.geocodificaveis}`);
  console.log(
    `  dos ${c.sem_coordenada} sem coordenada: ${c.sem_coordenada_completos} completos, ` +
      `${c.sem_coordenada_incompletos} incompletos, ${c.sem_coordenada_travados} travados, ` +
      `${c.sem_coordenada_geocodificaveis} geocodificáveis agora`,
  );
}

function imprimirProva(linhas: LinhaDestino[], prefixo: string, rotulo: string): boolean {
  const alvos =
    prefixo === "todos"
      ? linhas
      : linhas.filter((l) => l.id === prefixo || l.id.startsWith(prefixo));
  if (alvos.length === 0) {
    console.log(`${rotulo}: destino ${prefixo} NÃO encontrado nas cargas abertas.`);
    return false;
  }
  let todosOk = true;
  for (const achado of alvos) {
    const ok =
      achado.latitude != null &&
      achado.longitude != null &&
      (achado.geo_status === "ok" || achado.geo_status === "aproximado");
    todosOk = todosOk && ok;
    console.log(
      `${rotulo}: ${achado.id} | ${achado.endereco ?? "(sem endereço)"}\n` +
        `  lat/lng: ${achado.latitude ?? "null"}/${achado.longitude ?? "null"} | ` +
        `geo_status: ${achado.geo_status} | fonte: ${achado.geo_fonte ?? "null"} | em: ${achado.geo_em ?? "null"} | ` +
        `${ok ? "PASS" : "FAIL (ainda sem coordenada ou status inválido)"}`,
    );
  }
  return todosOk;
}

function fonteAproximadaLegada(fonte: string | null | undefined): boolean {
  if (!fonte) return false;
  return (
    fonte === "nominatim" ||
    (fonte.startsWith("nominatim:") && fonte !== "nominatim:numero") ||
    fonte.startsWith("aproximado:")
  );
}

interface PatchDestino {
  latitude?: number | null;
  longitude?: number | null;
  geo_status?: string;
  geo_fonte?: string | null;
  geo_em?: string;
}

async function atualizarDestinoComCas(
  admin: ReturnType<typeof createAdminClient>,
  linha: LinhaDestino,
  patch: PatchDestino,
): Promise<{ ok: boolean; erro?: string }> {
  let q = admin
    .from("shipment_destinations")
    .update(patch)
    .eq("id", linha.id)
    .eq("organization_id", linha.organization_id)
    .eq("geo_status", linha.geo_status ?? "pendente");
  q = linha.geo_fonte == null ? q.is("geo_fonte", null) : q.eq("geo_fonte", linha.geo_fonte);
  q = linha.geo_em == null ? q.is("geo_em", null) : q.eq("geo_em", linha.geo_em);
  const { data, error } = await q.select("id");
  if (error) return { ok: false, erro: error.message };
  if (!Array.isArray(data) || data.length === 0) return { ok: false, erro: "cas_conflito" };
  return { ok: true };
}

async function auditarDestino(
  linha: LinhaDestino,
  patch: PatchDestino,
  origem: string,
  carga: string | null,
  extra: Record<string, unknown> = {},
): Promise<void> {
  await audit({
    action: "shipment.rota.geocodificada",
    organizationId: linha.organization_id,
    resourceType: "shipment_destinations",
    resourceId: linha.id,
    bypassedRls: true,
    metadata: {
      origem,
      carga_id: carga,
      destination_id: linha.id,
      contact_id: linha.contact_id,
      ...extra,
      antes: {
        geo_status: linha.geo_status,
        geo_fonte: linha.geo_fonte,
        latitude: linha.latitude,
        longitude: linha.longitude,
        geo_em: linha.geo_em,
      },
      depois: {
        geo_status: patch.geo_status ?? linha.geo_status,
        geo_fonte: patch.geo_fonte === undefined ? linha.geo_fonte : patch.geo_fonte,
        latitude: patch.latitude === undefined ? linha.latitude : patch.latitude,
        longitude: patch.longitude === undefined ? linha.longitude : patch.longitude,
        geo_em: patch.geo_em ?? linha.geo_em,
      },
      cas: true,
    },
  });
}

async function propagarContatoDoDestino(
  admin: ReturnType<typeof createAdminClient>,
  linha: LinhaDestino,
  patch: PatchDePino,
  origem: string,
  carga: string | null,
): Promise<boolean> {
  const prop = await propagarPinDoDestinoParaContato(
    admin,
    {
      id: linha.id,
      organization_id: linha.organization_id,
      contact_id: linha.contact_id,
      endereco: linha.endereco,
      numero: linha.numero,
      cidade: linha.cidade,
      uf: linha.uf,
    },
    patch,
  );
  if (!prop.atualizado) return false;
  await audit({
    action: "contact.updated",
    organizationId: linha.organization_id,
    resourceType: "contact",
    resourceId: prop.contato_id ?? undefined,
    bypassedRls: true,
    metadata: {
      origem,
      carga_id: carga,
      destination_id: linha.id,
      fields: ["latitude", "longitude", "geo_status", "geo_fonte", "geo_em"],
      antes: prop.antes ?? null,
      depois: {
        latitude: patch.latitude,
        longitude: patch.longitude,
        geo_status: patch.geo_status,
        geo_fonte: patch.geo_fonte,
        geo_em: patch.geo_em,
      },
      cas: true,
    },
  });
  return true;
}

async function main(): Promise<void> {
  const org = argumento("--org")?.trim() || null;
  const carga = argumento("--carga")?.trim() || null;
  const excluirCargas = (argumento("--excluir-carga") ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
  const todas = process.argv.includes("--todas");
  const executar = process.argv.includes("--executar");
  const revisar = process.argv.includes("--revisar");
  const limite = Number(argumento("--limite") ?? "0") || 0;
  const desde = argumento("--desde")?.trim() || null;
  const provar = argumentoOpcional("--provar");
  const propagarExistentes =
    Boolean(carga) || process.argv.includes("--propagar-contatos");
  const prefixesForcados = (argumento("--regeocodificar") ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
  const semFonte = process.argv.includes("--sem-fonte");
  const exigirVia =
    process.argv.includes("--exigir-via") ||
    (prefixesForcados.length > 0 && !process.argv.includes("--permitir-aproximado"));
  const intervaloMs = Number(argumento("--intervalo-ms") ?? "1100");
  const alvo = carga ? "destinos" : alvoDosArgumentos();
  const statusesContato = revisar
    ? ["pendente", "erro", "nao_encontrado", "ambiguo"]
    : ["pendente", "erro"];

  if (executar && !org && !todas && !carga) {
    console.error("Execução exige --org <uuid> (ou --carga <uuid>, ou --todas consciente). Dry-run não exige.");
    process.exitCode = 2;
    return;
  }
  if (!Number.isFinite(intervaloMs) || intervaloMs < 0) {
    console.error("--intervalo-ms inválido.");
    process.exitCode = 2;
    return;
  }

  const admin = createAdminClient();
  let orgEfetivo = org;
  if (!orgEfetivo && carga) {
    const { data: navio, error } = await admin
      .from("shipments")
      .select("organization_id")
      .eq("id", carga)
      .maybeSingle();
    if (error || !navio) throw new Error(`carga não encontrada: ${carga}`);
    orgEfetivo = (navio as unknown as { organization_id: string }).organization_id;
  }
  const itens: ItemDoBackfill[] = [];
  let destinosAbertos: LinhaDestino[] = [];
  let contatosLidos = 0;

  // ── 1. DESTINOS (o aceite) ────────────────────────────────────────────────
  if (alvo !== "contatos") {
    destinosAbertos = await carregarDestinosAbertos(admin, orgEfetivo, carga, excluirCargas);
    for (const linha of destinosAbertos) {
      if (desde && linha.id <= desde) continue;
      itens.push(itemDeDestino(linha));
    }
    imprimirContagem(
      carga ? `ANTES — destinos da carga ${carga}` : "ANTES — destinos de cargas abertas",
      destinosAbertos,
    );
  }

  // ── 2. CONTATOS (cache, só depois) ────────────────────────────────────────
  if (alvo !== "destinos" && !carga) {
    let ultimo = desde;
    for (;;) {
      let q = admin
        .from("contacts")
        .select(
          "id, organization_id, logradouro, numero_end, complemento, bairro, cidade, uf, cep, latitude, longitude, geo_status, geo_fonte",
        )
        .in("geo_status", statusesContato)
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
    console.log(`\ncontatos lidos para cache: ${contatosLidos}`);
  }

  const resumo = resumoDoBackfill(itens);
  const forcado = (i: ItemDoBackfill): boolean => {
    if (i.tipo !== "destino") return false;
    if (semFonte && i.geo_fonte === "nominatim") return true;
    return prefixesForcados.some((prefixo) => i.id === prefixo || i.id.startsWith(prefixo));
  };
  const forcados = itens.filter(forcado);
  if (prefixesForcados.length > 0 && forcados.length === 0) {
    console.error(
      `--regeocodificar não encontrou destino de carga aberta com os prefixos: ${prefixesForcados.join(", ")}`,
    );
    process.exitCode = 2;
    return;
  }
  if (forcados.length > 0) {
    console.log(`\nforçados para regeocodificar: ${forcados.length} (exigir via: ${exigirVia ? "sim" : "não"})`);
  }
  const executaveis = (
    forcados.length > 0
      ? forcados
      : itens.filter((i) => classificarItem(i).situacao === "geocodificar")
  ).slice(0, limite > 0 ? limite : undefined);
  const destinosExecutaveis = executaveis.filter((i) => i.tipo === "destino").length;
  const destinosComPinExistente = propagarExistentes
    ? destinosAbertos.filter(
        (d) =>
          d.latitude != null &&
          d.longitude != null &&
          (d.geo_status === "ok" || d.geo_status === "aproximado") &&
          d.entrada_id == null &&
          d.geo_fonte !== "manual" &&
          d.geo_fonte !== "entrada",
      )
    : [];

  console.log("\n── plano da rodada ───────────────────────────────────────");
  console.log(`alvo: ${alvo}${carga ? ` (carga ${carga})` : ""}`);
  console.log(`organização: ${orgEfetivo ?? (todas ? "todas (--todas)" : "todas (dry-run)")}`);
  console.log(`itens no plano: ${resumo.total} (${resumo.por_tipo.contato} contatos, ${resumo.por_tipo.destino} destinos)`);
  console.log(`a geocodificar: ${executaveis.length} (${destinosExecutaveis} destinos, ${executaveis.length - destinosExecutaveis} contatos)`);
  console.log(`incompletos:    ${resumo.incompletos}`);
  console.log(`travados:       ${resumo.travados} (pino manual/entrada — nunca sobrescritos)`);
  console.log(`já resolvidos:  ${resumo.resolvidos}`);
  console.log(`pinos existentes a propagar/sinalizar: ${destinosComPinExistente.length}`);
  console.log(`estimativa:     ~${estimativaMinutos(executaveis.length, intervaloMs)} min a ${intervaloMs} ms/endereço`);
  if (resumo.exemplos_incompletos.length > 0) {
    console.log("exemplos de endereço incompleto (campo que falta):");
    for (const e of resumo.exemplos_incompletos) console.log(`  - ${e.tipo} ${e.id}: ${e.motivo}`);
  }
  if (provar) {
    console.log("");
    imprimirProva(destinosAbertos, provar, "PROVA (antes)");
  }

  if (!executar) {
    if (alvo !== "contatos") {
      const c = contarDestinos(destinosAbertos.map(itemDeDestino));
      const restantes = Math.max(0, c.sem_coordenada - c.sem_coordenada_geocodificaveis);
      console.log(
        `\nprojeção: sem coordenada deve cair de ${c.sem_coordenada} para ${restantes} ` +
          `(sobram os incompletos/travados, se o provedor resolver os ${c.sem_coordenada_geocodificaveis}).`,
      );
    }
    console.log("\nNada foi escrito. Para executar:");
    console.log(
      `  pnpm exec tsx --env-file=.env --env-file=.env.local scripts/backfill-geocodificacao.ts ${orgEfetivo ? `--org ${orgEfetivo}` : "<organization_id>"}${carga ? ` --carga ${carga}` : ""} --executar`,
    );
    if (alvo === "destinos" || alvo === "todos") {
      console.log("\nDepois dos destinos, os contatos como cache:");
      console.log(
        `  pnpm exec tsx --env-file=.env --env-file=.env.local scripts/backfill-geocodificacao.ts ${orgEfetivo ? `--org ${orgEfetivo}` : "<organization_id>"} --alvo contatos --executar`,
      );
    }
    return;
  }

  let feitos = 0;
  let falhas = 0;
  let pulados = 0;
  let contatosPropagados = 0;
  let normalizados = 0;
  let ultimoDestino: string | null = null;
  let ultimoContato: string | null = null;
  let resolvidosNominatim = 0;
  let aproximados = 0;
  let manuais = 0;
  const porId = new Map(destinosAbertos.map((d) => [d.id, d]));
  const agoraIso = () => new Date().toISOString();

  for (const item of executaveis) {
    const forcadoItem = forcado(item);
    const classificacao = classificarItem(item);
    if (!forcadoItem && classificacao.situacao !== "geocodificar") {
      pulados += 1;
      continue;
    }
    await dormir(intervaloMs);
    const partes: PartesEndereco = item.partes;
    const resultado = await geocodificarComFallback(partes, item.endereco, {
      exigirVia: forcadoItem && exigirVia,
    });
    let patch = patchDeGeocodificacao(resultado, agoraIso());
    if (
      forcadoItem &&
      exigirVia &&
      (resultado.estado !== "ok" || resultado.precisao === "bairro" || resultado.precisao === "cidade")
    ) {
      patch = {
        latitude: null,
        longitude: null,
        geo_status: "nao_encontrado",
        geo_em: agoraIso(),
        geo_fonte: resultado.provedor ?? "nominatim",
      };
      manuais += 1;
    } else if (resultado.estado === "ok") {
      resolvidosNominatim += 1;
      if (resultado.precisao !== "numero") aproximados += 1;
    }

    if (item.tipo === "contato") {
      const { error } = await admin
        .from("contacts")
        .update(patch)
        .eq("id", item.id)
        .eq("organization_id", item.organization_id);
      if (error) {
        falhas += 1;
        logger.error("[backfill.geocode] update de contato falhou", {
          tipo: item.tipo,
          id: item.id,
          organization_id: item.organization_id,
          erro: error.message,
        });
      } else {
        feitos += 1;
      }
      ultimoContato = item.id;
      continue;
    }

    const linha = porId.get(item.id);
    if (!linha) {
      falhas += 1;
      continue;
    }
    const upd = await atualizarDestinoComCas(admin, linha, patch);
    if (!upd.ok) {
      falhas += 1;
      logger.error("[backfill.geocode] CAS falhou", {
        tipo: item.tipo,
        id: item.id,
        organization_id: item.organization_id,
        erro: upd.erro,
      });
    } else {
      feitos += 1;
      await auditarDestino(linha, patch, "backfill_geocodificacao", carga, {
        resultado: {
          estado: resultado.estado,
          precisao: resultado.precisao ?? null,
          fonte: patch.geo_fonte ?? null,
        },
      });
      if (
        patch.latitude != null &&
        patch.longitude != null &&
        (patch.geo_status === "ok" || patch.geo_status === "aproximado")
      ) {
        const propagado = await propagarContatoDoDestino(
          admin,
          linha,
          {
            latitude: patch.latitude,
            longitude: patch.longitude,
            geo_status: patch.geo_status,
            geo_fonte: patch.geo_fonte ?? null,
            geo_em: patch.geo_em,
          },
          "backfill_geocodificacao",
          carga,
        );
        if (propagado) contatosPropagados += 1;
      }
    }
    ultimoDestino = item.id;
    if ((feitos + falhas) % 50 === 0) {
      console.log(`  … ${feitos + falhas}/${executaveis.length} processados (${falhas} falhas)`);
    }
  }

  // 2) Pinos já existentes: sinalizar legado aproximado como `aproximado` e
  // propagar para o contato de mesmo endereço (o pino mora no destino).
  for (const linha of destinosComPinExistente) {
    let base: PatchDePino = {
      latitude: linha.latitude,
      longitude: linha.longitude,
      geo_status: linha.geo_status as string,
      geo_fonte: linha.geo_fonte,
      geo_em: linha.geo_em ?? agoraIso(),
    };
    if (linha.geo_status === "ok" && fonteAproximadaLegada(linha.geo_fonte)) {
      const patchNorm: PatchDestino = { geo_status: "aproximado", geo_em: agoraIso() };
      const upd = await atualizarDestinoComCas(admin, linha, patchNorm);
      if (!upd.ok) {
        falhas += 1;
        logger.error("[backfill.geocode] normalização CAS falhou", {
          id: linha.id,
          organization_id: linha.organization_id,
          erro: upd.erro,
        });
        continue;
      }
      normalizados += 1;
      await auditarDestino(linha, patchNorm, "backfill_normalizar_aproximado", carga, {});
      base = { ...base, geo_status: "aproximado", geo_em: patchNorm.geo_em! };
    }
    const propagado = await propagarContatoDoDestino(
      admin,
      linha,
      base,
      "backfill_propagacao",
      carga,
    );
    if (propagado) contatosPropagados += 1;
  }

  console.log("\n── resultado ──────────────────────────────────────────────");
  console.log(`processados: ${feitos + falhas} (${feitos} gravados, ${falhas} falhas, ${pulados} pulados)`);
  console.log(
    `resolvidos: ${resolvidosNominatim} (fonte Nominatim/fallback); ` +
      `aproximados: ${aproximados}; pino manual: ${manuais}`,
  );
  console.log(
    `contatos propagados: ${contatosPropagados} | pinos legados normalizados para aproximado: ${normalizados}`,
  );
  if (ultimoDestino) {
    console.log(`retomar destinos a partir do próximo id: --desde ${ultimoDestino}`);
  }
  if (ultimoContato) {
    console.log(`retomar contatos a partir do próximo id: --desde ${ultimoContato}`);
  }

  if (alvo !== "contatos") {
    const depois = await carregarDestinosAbertos(admin, orgEfetivo, carga, excluirCargas);
    imprimirContagem(
      carga ? `DEPOIS — destinos da carga ${carga}` : "DEPOIS — destinos de cargas abertas",
      depois,
    );
    if (provar) {
      console.log("");
      const ok = imprimirProva(depois, provar, "PROVA (depois)");
      if (!ok) process.exitCode = 1;
    }
  }
}
main().catch((err) => {
  logger.error("[backfill.geocode] abortou", { erro: err instanceof Error ? err.message : String(err) });
  process.exitCode = 1;
});
