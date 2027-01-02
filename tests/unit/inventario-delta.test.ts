/**
 * O DELTA DO INVENTÁRIO TEM QUE FECHAR COM O CÓDIGO.
 *
 * "440 route.ts hoje vs 419 em 18/11" só é afirmação se os dois números vierem
 * de comando e as rotas novas estiverem nomeadas. Aqui o baseline é a lista
 * versionada de caminhos, o fim é contado do checkout, e o doc gerado precisa
 * casar com os dois — sem isso a tabela vira prosa envelhecida.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

function arquivos(dir: string, fim: string): string[] {
  const saida: string[] = [];
  for (const entrada of readdirSync(dir, { withFileTypes: true })) {
    const caminho = join(dir, entrada.name);
    if (entrada.isDirectory()) saida.push(...arquivos(caminho, fim));
    else if (entrada.name.endsWith(fim)) saida.push(relative(process.cwd(), caminho));
  }
  return saida;
}

const baseline = readFileSync("scripts/auditoria/inventario-baseline-1711.txt", "utf8")
  .split("\n")
  .map((s) => s.trim())
  .filter(Boolean);
const agora = arquivos("app/api", "route.ts").sort();
const doc = readFileSync("docs/auditoria/inventario-rotas.md", "utf8");
const secao = doc.slice(doc.indexOf("## Delta de handlers"), doc.indexOf("## Layouts"));

describe("recontagem de rotas da API", () => {
  it("o baseline é a lista medido de 17/11, não um número decorado", () => {
    expect(baseline).toHaveLength(419);
  });

  it("a contagem viva bate com o fim do delta no doc gerado", () => {
    expect(secao).toContain(`(${baseline.length} → ${agora.length})`);
    // 419 → 495: aceite do motorista, checkout, orcamentos-parados, relatorio
    // de gastos, a tela de colisoes do Mercos (0344), o cron da reconciliação,
    // o resumo da Carteira de Clientes (F1b-read), o status em lote (F1b-write),
    // a tentativa em lote (F1b-write-2), a checagem Google Maps da carga (0388),
    // o rascunho de nota avulsa (0390), as 4 rotas do RTC/IBS-CBS (alíquota,
    // consultar-rfb, prontidão e cron) e as 3 rotas da fila de aprovação por
    // passo do B-7/T4-8 (approvals, approve e reject) e as 3 rotas do Plano 05/G-IA1
    // (resumo-historico, indicadores/perguntar e settings/ia-fase1).

    // 52 até a 4.9.0 + 8 (9 rotas de /contacts/uf menos o cron antigo de correção de UF) + 3 (carteira/resumo + carteira/bulk + atividades/bulk) + 1 (google-checks) + 2 (fiscal-invoice-drafts) + 4 (RTC S3-A) + 3 (Plano 05/G-IA1) + 3 (B-7 approvals) + 2 (mapa + timeline F1) + 1 (ingress de webhook da ponte MIT P1) + 1 (troca SSO interna da ponte MIT P1) + 7 (BFF de domínio da ponte MIT P1) + 5 do BFF P2+ driver/notificações (0401, #1400) + 1 (complemento interno do gate de publicação) + 1 (login HTTP do console ADV-AUTH-11) + 14 (BFF do motorista D-24/P5: 13 espelhos N1 + avisos/ciencia) + 2 (contexto do motorista-app, P5 nativo) + 10 (BFF de frota e cadastros P4.2-01: 5 recursos com lista e :id) + 2 (P4.1 F1: seleção e separação da carga no BFF do console) + 12 (P4.1 F2: complementos e publicação da carga no BFF do console) + 8 (BFF P4.2-09: settings/auditoria/:categoria, flags/:flag e 3 relatórios sob demanda) + 6 (BFF P4.2-08: live, posições, links de pedido, links, revogação de link e auditoria do rastreio) + 18 (BFF P4.2-04: 24 operações em 18 route.ts de turnos/horas) + 2 (BFF pedidos do console Fase 1: lista e detalhe) + 3 (BFF de cargas do console, Recorte 1 leitura: lista, detalhe e rota).
    expect(agora.length - baseline.length).toBe(206);
  });

  it("toda rota nova está nomeada no doc, com área e motivo", () => {
    const novas = agora.filter((caminho) => !baseline.includes(caminho));
    // 57 até a 4.9.0 + 9 rotas de /contacts/uf − o cron antigo sentinel-correcoes-uf + carteira/resumo + carteira/bulk + atividades/bulk + google-checks + 2 de fiscal-invoice-drafts + 4 de RTC S3-A + 3 de Plano 05/G-IA1 + 3 de B-7 approvals + mapa + timeline + ingress de webhook da ponte MIT P1 + troca SSO interna da ponte MIT P1 + 7 do BFF de domínio da ponte MIT P1 + 5 do BFF P2+ driver/notificações (0401, #1400) + 1 do complemento interno do gate de publicação + 1 do login HTTP do console (ADV-AUTH-11) + 14 do BFF do motorista D-24/P5 + 2 do contexto do motorista-app (P5 nativo) + 10 do BFF de frota e cadastros (P4.2-01) + 2 do BFF P4.1 F1 (seleção/separacao da carga) + 12 do BFF P4.1 F2 (complementos/publicação da carga) + 8 do BFF P4.2-09 (settings/flags/relatórios sob demanda) + 6 do BFF P4.2-08 (rastreio/portal: 6 rotas de console) + 18 do BFF P4.2-04 (turnos/horas: 24 operações em 18 route.ts) + 2 do BFF de pedidos do console (Fase 1: lista e detalhe) + 3 do BFF de cargas do console (Recorte 1 leitura: lista, detalhe e rota).
    expect(novas).toHaveLength(211);
    for (const caminho of novas) {
      // O doc mostra a rota HTTP, não o caminho do arquivo; o sufixo é o que
      // distingue [id]/revoke, correcao/conversa/simular etc.
      const sufixo = caminho
        .replace(/^app\/api/, "")
        .replace(/\/route\.ts$/, "")
        .replace(/\[\[\.\.\.([^\]]+)\]\]/g, ":$1*")
        .replace(/\[\.\.\.([^\]]+)\]/g, ":$1*")
        .replace(/\[([^\]]+)\]/g, ":$1");
      expect(secao, `rota nova sem linha no doc: ${caminho}`).toContain(sufixo);
    }
    expect(secao).toContain("Sentinel — conversa");
    expect(secao).toContain("Offline — credencial");
    expect(secao).toContain("Observabilidade — painel");
    expect(secao).toContain("Expedição — aceite do motorista");
    expect(secao).toContain("Expedição — mapa e timeline (F1)");
    expect(secao).toContain("Expedição — ponte MIT (P1)");
    expect(secao).toContain("/api/v1/expedicao/webhooks/fleetbase/:rota");
    expect(secao).toContain("/api/internal/expedicao/sso/exchange");
    expect(secao).toContain("/api/internal/expedicao/gate/publicacao");
    expect(secao).toContain("Expedição — gate de publicação (P1)");
    expect(secao).toContain("Expedição — BFF de domínio (P1)");
    expect(secao).toContain("/api/v1/auth/login");
    expect(secao).toContain("Expedição — BFF do console (P2+)");
    expect(secao).toContain("Expedição — console BFF P3.1a");
    expect(secao).toContain("/api/v1/expedicao/console/bootstrap");
    expect(secao).toContain("/api/v1/expedicao/console/context");
    expect(secao).toContain("/api/v1/expedicao/console/logout");
    expect(secao).toContain("Expedição — complementos P4.1 F1");
    expect(secao).toContain("/api/v1/expedicao-bff/cargas/:id/selecao");
    expect(secao).toContain("/api/v1/expedicao-bff/cargas/:id/separacao");
    expect(secao).toContain("Expedição — complementos P4.1 F2");
    expect(secao).toContain("/api/v1/expedicao-bff/cargas/:id/aviso-whatsapp");
    expect(secao).toContain("/api/v1/expedicao-bff/cargas/:id/publicacao");
    expect(secao).toContain("/api/v1/expedicao-bff/cargas/:id/publicar");
    expect(secao).toContain("/api/v1/expedicao-bff/cargas/:id/enderecos");
    expect(secao).toContain("/api/v1/expedicao-bff/cargas/:id/mapa");
    expect(secao).toContain("/api/v1/expedicao-bff/cargas/:id/fechamento");
    expect(secao).toContain("/api/v1/expedicao-bff/cargas/:id/conciliar");
    expect(secao).toContain("/api/v1/expedicao-bff/cargas/:id/romaneio");
    expect(secao).toContain("/api/v1/expedicao-bff/cargas/:id/fechamento/pdf");
    expect(secao).toContain("/api/v1/expedicao-bff/cargas/:id/timeline");
    expect(secao).toContain("/api/v1/expedicao-bff/orders/:id/comercial-fiscal");
    expect(secao).toContain("/api/v1/expedicao-bff/orders/:id/documento-fiscal");
    expect(secao).toContain("Expedição — BFF P4.2-08 (rastreio/portal)");
    expect(secao).toContain("/api/v1/expedicao/rastreio/live");
    expect(secao).toContain("/api/v1/expedicao/rastreio/live/:pedido/posicoes");
    expect(secao).toContain("/api/v1/expedicao/rastreio/pedidos/:pedido/links");
    expect(secao).toContain("/api/v1/expedicao/rastreio/links");
    expect(secao).toContain("/api/v1/expedicao/rastreio/links/:id");
    expect(secao).toContain("/api/v1/expedicao/rastreio/auditoria");
    expect(secao).toContain("Expedição — BFF P4.2-04 (turnos/horas)");
    expect(secao).toContain("/api/v1/expedicao/turnos/auditoria");
    expect(secao).toContain("/api/v1/expedicao/turnos/horas");
    expect(secao).toContain("/api/v1/expedicao/turnos/intervalos/:id");
    expect(secao).toContain("/api/v1/expedicao/turnos/disponibilidade/:motorista/aprovar");
    expect(secao).toContain("/api/v1/expedicao/turnos/ausencias/:id/recusar");
    expect(secao).toContain("/api/v1/expedicao/turnos/:id/publicar");
    expect(secao).toContain("Expedição — BFF P4.2-09 (settings/flags/relatórios)");
    expect(secao).toContain("/api/v1/expedicao-bff/settings");
    expect(secao).toContain("/api/v1/expedicao-bff/settings/auditoria");
    expect(secao).toContain("/api/v1/expedicao-bff/settings/:categoria");
    expect(secao).toContain("/api/v1/expedicao-bff/flags");
    expect(secao).toContain("/api/v1/expedicao-bff/flags/:flag");
    expect(secao).toContain("/api/v1/expedicao-bff/relatorios/resumo");
    expect(secao).toContain("/api/v1/expedicao-bff/relatorios/tentativas-entrega");
    expect(secao).toContain("/api/v1/expedicao-bff/relatorios/widgets-home");
    expect(secao).toContain("Expedição — BFF do motorista (D-24/P5)");
    expect(secao).toContain("/api/v1/expedicao/motorista-app/context");
    expect(secao).toContain("/api/v1/motorista-app/context");
    expect(secao).toContain("Expedição — BFF de frota e cadastros (P4.2-01)");
    expect(secao).toContain("/api/v1/expedicao/drivers");
    expect(secao).toContain("/api/v1/expedicao/drivers/:id");
    expect(secao).toContain("/api/v1/expedicao/vehicles");
    expect(secao).toContain("/api/v1/expedicao/vehicles/:id");
    expect(secao).toContain("/api/v1/expedicao/fleets");
    expect(secao).toContain("/api/v1/expedicao/fleets/:id");
    expect(secao).toContain("/api/v1/expedicao/places");
    expect(secao).toContain("/api/v1/expedicao/places/:id");
    expect(secao).toContain("/api/v1/expedicao/contacts");
    expect(secao).toContain("/api/v1/expedicao/contacts/:id");
    expect(secao).toContain("/api/v1/shipments/mapa");
    expect(secao).toContain("/api/v1/shipments/:id/timeline");
    expect(secao).toContain("Expedição — checagem Google Maps");
    expect(secao).toContain("Fiscal — rascunho de nota avulsa");
    expect(secao).toContain("Fiscal — RTC/IBS-CBS alíquota mensal");
    expect(secao).toContain("Fiscal — RTC/IBS-CBS prontidão");
    expect(secao).toContain("Fiscal — RTC/IBS-CBS rotina RFB");
    expect(secao).toContain("Agentes — aprovações");
    expect(secao).toContain("Gerência — dono da organização (Fase 1)");
    expect(secao).toContain("/api/v1/gerencia/acesso");
    expect(secao).toContain("Prospecção — relatório");
    expect(secao).toContain("Mercos — colisões");
    expect(secao).toContain("Mercos — reconciliação");
    expect(secao).toContain("Cobrança SaaS — tela e webhook");
    expect(secao).toContain("Sentinel — correção de UF");
    expect(secao).toContain("Prospecção — gastos da campanha");
    expect(secao).toContain("Configuração — formas de pagamento");
    expect(secao).toContain("/api/v1/payment-methods");
    expect(secao).toContain("/api/v1/busca");
    expect(secao).toContain("/api/v1/contacts/:id/resumo-historico");
    expect(secao).toContain("/api/v1/settings/ia-fase1");
    expect(secao).toContain("Nenhuma rota removida");
  });
});
