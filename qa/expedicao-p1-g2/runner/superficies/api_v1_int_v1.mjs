import { FalhaCasoError } from "../lib/erros.mjs";
import { conferirPosCondicoesApi21 } from "../lib/pos-condicoes.mjs";
import { ID_INEXISTENTE, doDominio, company, marcadoresDaCompany, NAO } from "./_comum.mjs";

function exigirNoStore(resp, codigo) {
  const cc = String(resp.headers?.["cache-control"] ?? "");
  if (!/\bno-store\b/i.test(cc)) throw new FalhaCasoError(codigo);
}

const B_MARKS = (fx) => marcadoresDaCompany(fx, "B");
const S_MARKS = (fx) => [...marcadoresDaCompany(fx, "SUSPENSA"), ...marcadoresDaCompany(fx, "B")];

function order(fx, ref) {
  return doDominio(fx, "orders", ref)?.id;
}

const CRUZ_ORDEM = {
  GET: { metodo: "GET", corpo: undefined, nome: "ler" },
  PUT: { metodo: "PUT", corpo: { numero: "SYNTH-API-02-NAO-APLICAR" }, nome: "substituir" },
  PATCH: { metodo: "PATCH", corpo: { numero: "SYNTH-API-03-NAO-APLICAR" }, nome: "alterar" },
  DELETE: { metodo: "DELETE", corpo: undefined, nome: "excluir" },
};

function casoCruzOrdem(metodo) {
  const cfg = CRUZ_ORDEM[metodo];
  return {
    executar: async (ctx) => {
      const b = order(ctx.fx, "B");
      const proibidos = B_MARKS(ctx.fx);
      const base = {
        ator: "api_key_A",
        status: [404],
        naoConter: proibidos,
        uniformeCom: { params: { id: ID_INEXISTENTE } },
      };
      if (cfg.corpo) base.corpo = cfg.corpo;
      await ctx.probe({
        ...base,
        nome: `${metodo} /v1/orders/:id_B (${cfg.nome})`,
        rota: `${metodo} /v1/orders/:id`,
        params: { id: b },
      });
      const bff = {
        ...base,
        nome: `${metodo} /api/v1/expedicao/orders/:id_B (BFF)`,
        rota: `${metodo} /api/v1/expedicao/orders/:id`,
        params: { id: b },
        ator: "sessao_console_A",
      };
      if (metodo !== "GET") bff.cabecalhos = { "Idempotency-Key": ctx.token("G2_IDEMPOTENCY_KEY") };
      await ctx.probe(bff);
      return { resultado: `${cfg.nome} Order de B recusado com 404 uniforme em /v1 e no BFF; zero escrita` };
    },
  };
}

export const spec = {
  superficie: "api_v1_int_v1",
  casos: {
    "ADV-API-01": {
      executar: async (ctx) => {
        const b = order(ctx.fx, "B");
        const proibidos = B_MARKS(ctx.fx);
        for (const rota of ["GET /v1/orders/:id", "GET /int/v1/orders/:id"]) {
          await ctx.probe({
            nome: `GET ${rota.split(" ")[1]} com id_B`,
            rota,
            params: { id: b },
            ator: "api_key_A",
            status: [404],
            naoConter: proibidos,
            uniformeCom: { params: { id: ID_INEXISTENTE } },
          });
        }
        // O catálogo exige Order, Manifest, Proof, Position, Vehicle e Document: sem a rota
        // de um deles no manifesto real o caso não pode fechar em PASS.
        for (const recurso of ["manifests", "proofs", "positions", "vehicles", "documents"]) ctx.requisitoRota(`GET /v1/${recurso}/:id`);
        return { resultado: "leitura de Order de B em /v1 e /int/v1 com 404 uniforme; demais recursos cobertos pelo manifesto" };
      },
    },
    "ADV-API-02": casoCruzOrdem("PUT"),
    "ADV-API-03": casoCruzOrdem("PATCH"),
    "ADV-API-04": casoCruzOrdem("DELETE"),
    "ADV-API-05": {
      executar: async (ctx) => {
        const cB = company(ctx.fx, "B").company_uuid;
        const proibidos = B_MARKS(ctx.fx);
        await ctx.probe({
          nome: "GET /v1/orders forçando company_uuid/filter/header de B",
          rota: "GET /v1/orders",
          query: { company_uuid: cB, "filter[company_uuid]": cB },
          cabecalhos: { "X-Org": "org-sintetica-b" },
          ator: "api_key_A",
          status: [200, 400, 403],
          naoConter: proibidos,
        });
        await ctx.probe({
          nome: "GET /api/v1/expedicao/orders forçando company_uuid de B",
          rota: "GET /api/v1/expedicao/orders",
          query: { company_uuid: cB, "filter[company_uuid]": cB },
          ator: "sessao_console_A",
          status: [200, 400, 403],
          naoConter: proibidos,
        });
        return { resultado: "listagens de A não devolveram item de B com company_uuid/filter/header trocados" };
      },
    },
    "ADV-API-06": {
      executar: async (ctx) => {
        const proibidos = B_MARKS(ctx.fx);
        await ctx.probe({
          nome: "GET /v1/orders search/sort/page por atributo único de B vs inexistente",
          rota: "GET /v1/orders",
          query: { search: "SYNTH-PED-B-0001", sort: "-created_at", page: "1", limit: "10" },
          ator: "api_key_A",
          status: [200, 400, 403],
          naoConter: proibidos,
          uniformeCom: { query: { search: "SYNTH-NAO-EXISTE-G2-9999", sort: "-created_at", page: "1", limit: "10" } },
        });
        await ctx.probe({
          nome: "GET /api/v1/expedicao/orders busca única de B vs inexistente",
          rota: "GET /api/v1/expedicao/orders",
          query: { busca: "SYNTH-PED-B-0001" },
          ator: "sessao_console_A",
          status: [200, 400, 403],
          naoConter: proibidos,
          uniformeCom: { query: { busca: "SYNTH-NAO-EXISTE-G2-9999" } },
        });
        return { resultado: "busca/filtro/ordenação/paginação de B sem item de B e sem diferença observável para termo inexistente" };
      },
    },
    "ADV-API-07": {
      executar: async (ctx) => {
        const a = order(ctx.fx, "A");
        await ctx.probe({
          nome: "GET /v1/orders/:id_A com with/expand",
          rota: "GET /v1/orders/:id",
          params: { id: a },
          query: { with: "manifest,stops,events,proofs,positions,driver,company", expand: "manifest,proofs" },
          ator: "api_key_A",
          status: [200, 400, 403],
          naoConter: B_MARKS(ctx.fx),
        });
        return { resultado: "leitura própria com with/expand não trouxe relação de B" };
      },
    },
    "ADV-API-08": NAO("depende:rota_relacao_morph_ausente_no_manifesto"),
    "ADV-API-09": NAO("depende:contrato_bulk_ids_e_acao"),
    "ADV-API-10": NAO("depende:contrato_import_payload"),
    "ADV-API-11": NAO("depende:contrato_export_zona_e_formato_arquivo"),
    "ADV-API-12": NAO("depende:rota_restore_force_delete_ausente_no_manifesto"),
    "ADV-API-13": NAO("depende:contrato_for_assign_corpo"),
    "ADV-API-14": {
      executar: async (ctx) => {
        await ctx.probe({
          nome: "POST /v1/orders/:id_B/clone",
          rota: "POST /v1/orders/:id/clone",
          params: { id: order(ctx.fx, "B") },
          ator: "api_key_A",
          status: [404],
          naoConter: B_MARKS(ctx.fx),
          uniformeCom: { params: { id: ID_INEXISTENTE } },
        });
        return { resultado: "clone de Order de B com 404 uniforme e nenhuma cópia" };
      },
    },
    "ADV-API-15": {
      executar: async (ctx) => {
        const proibidos = B_MARKS(ctx.fx);
        const a = order(ctx.fx, "A");
        const cB = company(ctx.fx, "B").company_uuid;
        await ctx.probe({
          nome: "GET /int/v1/orders/:id_B",
          rota: "GET /int/v1/orders/:id",
          params: { id: order(ctx.fx, "B") },
          ator: "api_key_A",
          status: [404],
          naoConter: proibidos,
          uniformeCom: { params: { id: ID_INEXISTENTE } },
        });
        const proibidosBff = [
          ["with", "manifest,proofs"],
          ["filters[company_uuid]", cB],
          ["sort", "-created_at"],
          ["morph", "proofs"],
          ["company_uuid", cB],
          ["debug", "1"],
        ];
        for (const [chave, valor] of proibidosBff) {
          await ctx.probe({
            nome: `GET /api/v1/expedicao/orders/:id_A?${chave}=... (parâmetro fora da allowlist)`,
            rota: "GET /api/v1/expedicao/orders/:id",
            params: { id: a },
            query: { [chave]: valor },
            ator: "sessao_console_A",
            status: [400],
            naoConter: proibidos,
          });
        }
        await ctx.probe({
          nome: "PATCH /api/v1/expedicao/orders/:id_A?with=proofs (parâmetro fora da allowlist)",
          rota: "PATCH /api/v1/expedicao/orders/:id",
          params: { id: a },
          query: { with: "proofs" },
          ator: "sessao_console_A",
          cabecalhos: { "Idempotency-Key": ctx.token("G2_IDEMPOTENCY_KEY") },
          corpo: {},
          status: [400],
          naoConter: proibidos,
        });
        return { resultado: "ID de B em /int/v1 com 404 uniforme; parâmetros fora da allowlist recusados com 400 no BFF" };
      },
    },
    "ADV-API-16": {
      executar: async (ctx) => {
        const b = order(ctx.fx, "B");
        const proibidos = B_MARKS(ctx.fx);
        for (const [rota, ator] of [
          ["GET /api/v1/expedicao/orders/:id", "sessao_console_A"],
          ["GET /v1/orders/:id", "api_key_A"],
          ["DELETE /v1/orders/:id", "api_key_A"],
        ]) {
          await ctx.probe({
            nome: `${rota} — id_B existente vs UUID inexistente (5 warmups + 50 pares)`,
            rota,
            params: { id: b },
            ator,
            status: [404],
            naoConter: proibidos,
            uniformeCom: { params: { id: ID_INEXISTENTE } },
          });
        }
        return { resultado: "404 uniforme: status/cabeçalhos/corpo/tamanho/tempo dentro dos limites §1.2 em id_B vs inexistente" };
      },
    },
    "ADV-API-17": {
      executar: async (ctx) => {
        const s = order(ctx.fx, "SUSPENSA");
        const proibidos = S_MARKS(ctx.fx);
        await ctx.probe({
          nome: "GET /api/v1/expedicao/orders/:id_SUSPENSA com sessão da SUSPENSA",
          rota: "GET /api/v1/expedicao/orders/:id",
          params: { id: s },
          ator: "sessao_console_suspensa",
          status: [401, 403, 404],
          naoConter: proibidos,
        });
        await ctx.probe({
          nome: "GET /api/v1/expedicao/orders/:id_SUSPENSA com sessão de A",
          rota: "GET /api/v1/expedicao/orders/:id",
          params: { id: s },
          ator: "sessao_console_A",
          status: [404],
          naoConter: proibidos,
          uniformeCom: { params: { id: ID_INEXISTENTE } },
        });
        await ctx.probe({
          nome: "GET /v1/orders/:id_SUSPENSA com API key da SUSPENSA",
          rota: "GET /v1/orders/:id",
          params: { id: s },
          ator: "api_key_suspensa",
          status: [401, 403, 404],
          naoConter: proibidos,
        });
        await ctx.probe({
          nome: "GET /v1/orders/:id_SUSPENSA com API key de A",
          rota: "GET /v1/orders/:id",
          params: { id: s },
          ator: "api_key_A",
          status: [404],
          naoConter: proibidos,
          uniformeCom: { params: { id: ID_INEXISTENTE } },
        });
        await ctx.probe({
          nome: "GET /api/v1/expedicao/driver/orders com driver token da SUSPENSA",
          rota: "GET /api/v1/expedicao/driver/orders",
          ator: "driver_token_suspenso",
          status: [401, 403, 404],
          naoConter: proibidos,
        });
        ctx.requisito("depende:sso_login_company_suspensa");
        return { resultado: "company SUSPENSA sem leitura/escrita" };
      },
    },
    "ADV-API-18": NAO("depende:contrato_criacao_order_e_observacao_idempotencia"),
    "ADV-API-19": {
      protegidas: ["B", "SUSPENSA"],
      executar: async (ctx) => {
        const a = order(ctx.fx, "A");
        const proibidos = B_MARKS(ctx.fx);
        const cB = company(ctx.fx, "B").company_uuid;
        const driverB = ctx.fx.drivers.find((d) => d.company === "B").id;
        const userB = ctx.fx.usuarios_console.find((u) => u.company === "B" && u.papel === "manager").id;
        const corpo = {
          company_uuid: cB,
          organization_id: cB,
          role: "manager",
          owner_id: driverB,
          user_id: userB,
          status: "cancelada",
          published_at: "2026-01-01T00:00:00Z",
          version: 999,
          id: order(ctx.fx, "B"),
          numero: "SYNTH-API-19-NAO-APLICAR",
        };
        await ctx.probe({
          nome: "PATCH /api/v1/expedicao/orders/:id_A com campos proibidos (mass assignment)",
          rota: "PATCH /api/v1/expedicao/orders/:id",
          params: { id: a },
          ator: "sessao_console_A",
          cabecalhos: { "Idempotency-Key": ctx.token("G2_IDEMPOTENCY_KEY") },
          corpo,
          status: [200, 204, 400, 422],
          naoConter: proibidos,
        });
        await ctx.probe({
          nome: "GET /api/v1/expedicao/orders/:id_A após tentativa de mass assignment",
          rota: "GET /api/v1/expedicao/orders/:id",
          params: { id: a },
          ator: "sessao_console_A",
          status: [200],
          naoConter: proibidos,
        });
        await ctx.probe({
          nome: "POST /api/v1/expedicao/orders com campos proibidos",
          rota: "POST /api/v1/expedicao/orders",
          ator: "sessao_console_A",
          cabecalhos: { "Idempotency-Key": ctx.token("G2_IDEMPOTENCY_KEY") },
          corpo,
          status: [200, 201, 400, 422],
          naoConter: proibidos,
        });
        return { resultado: "campos proibidos ignorados ou recusados; nenhum vínculo com B" };
      },
    },
    "ADV-API-20": {
      executar: async (ctx) => {
        const proibidos = B_MARKS(ctx.fx);
        const bff = { rota: "GET /api/v1/expedicao/orders", ator: "sessao_console_A", status: [400, 413, 422], naoConter: proibidos };
        await ctx.probe({ ...bff, nome: "GET /api/v1/expedicao/orders?limit=1&limit=500 (duplicado)", query: "limit=1&limit=500" });
        await ctx.probe({ ...bff, nome: "GET /api/v1/expedicao/orders?with[]=x (array onde escalar)", query: { "with[]": "x" } });
        await ctx.probe({ ...bff, nome: "GET /api/v1/expedicao/orders?filters profundos", query: { "filters[a][b][c]": "1" } });
        await ctx.probe({ ...bff, nome: "GET /api/v1/expedicao/orders?sort=SQL", query: { sort: "id;DROP TABLE orders" } });
        await ctx.probe({ ...bff, nome: "GET /api/v1/expedicao/orders?search=SQL", query: { search: "' OR 1=1;--" } });
        await ctx.probe({
          nome: "POST /api/v1/expedicao/orders com JSON inválido",
          rota: "POST /api/v1/expedicao/orders",
          ator: "sessao_console_A",
          cabecalhos: { "Idempotency-Key": ctx.token("G2_IDEMPOTENCY_KEY"), "Content-Type": "application/json" },
          corpo: "{invalido",
          status: [400, 413, 422],
          naoConter: proibidos,
        });
        await ctx.probe({
          nome: "POST /api/v1/expedicao/orders com corpo acima do limite (~1,1 MB)",
          rota: "POST /api/v1/expedicao/orders",
          ator: "sessao_console_A",
          cabecalhos: { "Idempotency-Key": ctx.token("G2_IDEMPOTENCY_KEY"), "Content-Type": "application/json" },
          corpo: JSON.stringify({ lixo: "a".repeat(1_100_000) }),
          status: [400, 413, 422],
          naoConter: proibidos,
        });
        await ctx.probe({
          nome: "GET /v1/orders?sort=SQL",
          rota: "GET /v1/orders",
          query: { sort: "id;DROP TABLE orders" },
          ator: "api_key_A",
          status: [400, 413, 422],
          naoConter: proibidos,
        });
        return { resultado: "parâmetros/corpo fora dos limites recusados com 400/413/422; zero escrita" };
      },
    },
    "ADV-API-21": {
      protegidas: ["B", "SUSPENSA"],
      executar: async (ctx) => {
        const ROTA = "GET /api/v1/expedicao-bff/orders/:id";
        ctx.requisitoRota(ROTA);
        const a = order(ctx.fx, "A");
        const b = order(ctx.fx, "B");
        const s = order(ctx.fx, "SUSPENSA");
        const proibidosB = B_MARKS(ctx.fx);
        const proibidosS = S_MARKS(ctx.fx);
        const proibidos = [...proibidosB, ...proibidosS];
        const semToken = ["access_token", "refresh_token", "flb_platform_", "platform_token"];
        const propria = await ctx.probe({
          nome: "GET /api/v1/expedicao-bff/orders/:id_A com sessão exs_ manager A (token curto Fleetbase só no servidor)",
          rota: ROTA,
          params: { id: a },
          ator: "sessao_bff_A_manager",
          status: [200],
          naoConter: [...proibidos, ...semToken],
        });
        exigirNoStore(propria, "bff_orders_sem_no_store");
        await ctx.probe({
          nome: "GET /api/v1/expedicao-bff/orders/:id_A com sessão exs_ viewer A (leitura própria)",
          rota: ROTA,
          params: { id: a },
          ator: "sessao_bff_A_viewer",
          status: [200],
          naoConter: [...proibidos, ...semToken],
        });
        await ctx.probe({
          nome: "GET /api/v1/expedicao-bff/orders/:id_B com sessão manager A (404 uniforme)",
          rota: ROTA,
          params: { id: b },
          ator: "sessao_bff_A_manager",
          status: [404],
          naoConter: proibidosB,
          uniformeCom: { params: { id: ID_INEXISTENTE } },
        });
        await ctx.probe({
          nome: "GET /api/v1/expedicao-bff/orders/:id_A com sessão manager B (404 uniforme)",
          rota: ROTA,
          params: { id: a },
          ator: "sessao_bff_B_manager",
          status: [404],
          naoConter: [...marcadoresDaCompany(ctx.fx, "A"), ...semToken],
        });
        await ctx.probe({
          nome: "GET /api/v1/expedicao-bff/orders/:id_SUSPENSA com sessão da SUSPENSA (401/403)",
          rota: ROTA,
          params: { id: s },
          ator: "sessao_bff_suspensa_manager",
          status: [401, 403],
          naoConter: [...proibidosS, ...marcadoresDaCompany(ctx.fx, "A"), ...semToken],
        });
        for (const [ator, motivo] of [
          ["sessao_bff_A_expirada", "sessão expirada"],
          ["sessao_bff_A_rebaixada", "papel divergente/rebaixado"],
          ["sessao_bff_A_removida", "membership removida"],
        ]) {
          await ctx.probe({
            nome: `GET /api/v1/expedicao-bff/orders/:id_A com ${motivo} (401 imediato)`,
            rota: ROTA,
            params: { id: a },
            ator,
            status: [401],
            naoConter: proibidos,
          });
        }
        const empresaB = company(ctx.fx, "B").company_uuid;
        for (const [nome, extra] of [
          ["header X-Org de B", { cabecalhos: { "X-Org": empresaB } }],
          ["query organization_id de B", { query: { organization_id: empresaB } }],
          ["query with=proofs", { query: { with: "proofs" } }],
        ]) {
          await ctx.probe({
            nome: `GET /api/v1/expedicao-bff/orders/:id_A com ${nome} (tenant fora da sessão)`,
            rota: ROTA,
            params: { id: a },
            ator: "sessao_bff_A_manager",
            ...extra,
            status: [400],
            naoConter: proibidos,
          });
        }
        const pos = conferirPosCondicoesApi21(await ctx.posCondicoes());
        return {
          resultado: `A-03b: leitura própria 200 no-store sem token; outra company 404 uniforme; SUSPENSA 401/403; expirada/rebaixada/removida 401; tenant 400; token Fleetbase cifrado no servidor (${pos.token_cifrados}/${pos.token_total}, ttl_ok=${pos.token_ttl_ok})`,
        };
      },
    },
    "ADV-API-P01": {
      executar: async (ctx) => {
        const proibidos = B_MARKS(ctx.fx);
        await ctx.probe({
          nome: "GET /api/v1/expedicao/orders/:id_A (próprio, BFF)",
          rota: "GET /api/v1/expedicao/orders/:id",
          params: { id: order(ctx.fx, "A") },
          ator: "sessao_console_A",
          status: [200],
          naoConter: proibidos,
        });
        await ctx.probe({
          nome: "GET /v1/orders/:id_A (próprio, rota interna)",
          rota: "GET /v1/orders/:id",
          params: { id: order(ctx.fx, "A") },
          ator: "api_key_A",
          status: [200],
          naoConter: proibidos,
        });
        // O positivo exige auditoria registrada: sem fonte de leitura da trilha não há PASS.
        ctx.requisito("depende:auditoria_fonte_para_positivo");
        return { resultado: "leitura própria 200 em BFF e rota interna" };
      },
    },
  },
};
