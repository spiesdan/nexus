# Proveniência clean-room — Expedição v2 / F1 Live Ops (prévia #1374)

**Data:** 2026-12-26 · **Escopo:** `app/app/expedicao/preview/**`, `components/expedicao/live-ops/**`, `lib/expedicao/live-ops/**`, `lib/mapas/**`, tokens `--map-*`/`--map-state-*`, testes e evidências da prévia F1.
**Gate:** F1.QA9 / G1 / N1–N6 (plano de gates F0–F4).

## Declaração

Todo o código, estilos, tokens, ícones, textos e fixtures da prévia F1 foram escritos neste repositório em regime **clean-room**, a partir de:

1. **Referências de direção e contrato da própria casa (sem código de terceiros):**
   - `Shared/nexus-expedicao/expedicao-v2-f0/parecer-design-f0.md` (direção visual, D1–D12, papéis de mapa);
   - `Shared/nexus-expedicao/expedicao-v2-f0/05-inventario-codigo-fleetbase-e-licenca.md` (inventário/licença: usado somente como lista do que **não** reutilizar);
   - `Shared/nexus-expedicao/expedicao-v2-f0/arquitetura/contrato-b1-backend-f0.md` (contrato B1 lido como especificação; implementação real do #1371 é do Backend neste mesmo repo);
   - POC F0 do próprio Nexus no histórico (`cc7223a8e`, `tests/visual/expedicao-v2/` e `lib/mapas/estilo.ts`/`geometria.ts`), escrita por este time para o mesmo repo.
2. **Tokens e primitivos da casa:** `--map-*`/`--map-state-*` do #1373 e `--sidebar-*` do #1372; componentes `components/ui/*` (shadcn/ui já presente no repo, licença MIT); ícones **Phosphor** via `lib/ui/icons` (MIT), zero `lucide-react`; marca resolvida do banco (white-label).
3. **Bibliotecas de código aberto com licença compatível (dependências já declaradas no `package.json`):** React/Next (MIT), MapLibre GL JS (BSD-3-Clause), Leaflet legado intocado; tiles/estilo OpenFreeMap e raster OpenStreetMap com atribuição obrigatória (dados © OpenStreetMap contributors, ODbL); Google Maps JavaScript API apenas como SDK do provedor principal quando o operador configurar a chave de navegador restrita do próprio tenant/instalação.
4. **Fixtures 100% sintéticas:** clientes, motoristas, pedidos, endereços e eventos foram inventados (Ana Ferreira, Bruno Alves, Carla Mendes, Diego Lima, Rafaela Nogueira etc.; cidades/endereços genéricos de SC), sem PII/telefone/CPF/e-mail/documento. A geometria de exemplo em `lib/expedicao/live-ops/fixtures/rota-osrm.json` veio do OSRM público em 26/12/2026 (provedor/fonte/horário/distância/duração/geometria; sem PII), como na POC F0.

## O que NÃO foi usado

- Nenhum arquivo, trecho de código, CSS, HTML, ícone, logo, fonte, imagem ou asset do **Fleetbase** (nem do console Fleet-Ops, nem de qualquer fork/derivado).
- Nenhum arquivo sob licença **AGPL** no repositório `spiesdan/nexus`. O fork `spiesdan/nexus-motorista` (Navigator v3, AGPL) é repositório separado e não é importado/copiado por este PR; a chave/tile do mapa do fork não é reutilizada aqui.
- O único teste que cita "fleetbase" é uma guarda que **afirma a ausência** da marca (`tests/unit/live-ops-mapa-guardas.test.ts`).

## Verificação reproduzível

```bash
cd <worktree do PR #1374>
# nenhum código/asset Fleetbase nem lucide nos arquivos da prévia:
git grep -in 'fleetbase\|lucide-react' -- app/app/expedicao/preview components/expedicao/live-ops lib/expedicao/live-ops lib/mapas
# (esperado: só a guarda de ausência em tests/unit/live-ops-mapa-guardas.test.ts)

# nenhum hex de cor solto nos componentes/lib novos (tokens --map-*):
# coberto por tests/unit/live-ops-mapa-guardas.test.ts ("nenhum hex solto")
# e tests/unit/map-tokens-contraste.test.ts (18 papéis + 18 pontes).

# nenhuma escrita/supabase/service role na prévia:
git grep -n 'supabase\|createAdminClient\|service_role\|method: "POST"' -- app/app/expedicao/preview components/expedicao/live-ops lib/expedicao/live-ops lib/mapas
# (esperado: vazio; coberto também pela guarda unitária)
```

**Evidência complementar:** `Shared/nexus-expedicao/expedicao-v2-f1/PROVENIENCIA-CLEAN-ROOM.md` (cópia assinada), `RELATORIO-F1-PREVIEW.md`, `parecer-design-f0.md`, `05-inventario-codigo-fleetbase-e-licenca.md`, `poc/RELATORIO-POC-F0.md`. O parecer de Segurança do #1374 já registrou ausência de Fleetbase/AGPL/lucide no delta.

**Declaração:** Frontend (agente OpenBot), 2026-12-26 — nenhum código ou asset de terceiros fora das licenças acima foi incorporado à prévia F1.
