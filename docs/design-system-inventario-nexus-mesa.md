# Inventário do design system — “Nexus Mesa” (Plano 02, F0/F1)

**Gerado por:** `node scripts/design/inventario-design-system.mjs --escrever` (reproduzível; mesma regex da D1 v2).
**Base de comparação:** `nexus/main` @ `8d74c2dc553ce9513092c77f83e5bd5981ed252a` (v5.4.0).
**Estado:** linha de base do F7; este arquivo não substitui `DESIGN.md` nem `app/globals.css`.

## 1. Contagens (mesmo regex da D1 v2)

| Medição | Baseline 8d74c2dc | Estado atual (pós-F1) |
|---|---|---|
| Telas em `app/app` (`page.tsx`) | 119 | 119 |
| Primitivos em `components/ui` (sem teste) | 19 | 27 |
| Padrões em `components/patterns` | 0 | 1 |
| Arquivos em `components/nexus-ui` (todos: 10 grupos + `index.ts` + testes) | 32 | 32 |
| Controles crus fora de `components/ui` e sem testes | 572 em 186 arquivos (341 button / 124 input / 90 select / 17 textarea) | 558 em 185 arquivos (335 button / 121 input / 85 select / 17 textarea) |
| Texto `text-[10px]`/`text-[11px]` em `app/` + `components/` | 373 ocorrências em 116 arquivos | 0 ocorrências em 0 arquivos |

**Nota sobre o piso de 12 px:** o script também conta `7/8/9 px`; todos foram elevados a 12 px (391 ocorrências no total em 116 arquivos) e estão sob teste bloqueante (`tests/unit/design-system-guardas.test.ts`) e aviso de ESLint.

## 2. Primitivos (`components/ui/`)

- `components/ui/alert-dialog.tsx`
- `components/ui/avatar.tsx`
- `components/ui/badge.tsx`
- `components/ui/button.tsx`
- `components/ui/card.tsx`
- `components/ui/chart-card.tsx`
- `components/ui/checkbox.tsx`
- `components/ui/dialog.tsx`
- `components/ui/dropdown-menu.tsx`
- `components/ui/empty-state.tsx`
- `components/ui/error-state.tsx`
- `components/ui/field.tsx`
- `components/ui/input.tsx`
- `components/ui/label.tsx`
- `components/ui/native-select.tsx`
- `components/ui/popover.tsx`
- `components/ui/segmented-control.tsx`
- `components/ui/select.tsx`
- `components/ui/separator.tsx`
- `components/ui/sheet.tsx`
- `components/ui/skeleton.tsx`
- `components/ui/status-pill.tsx`
- `components/ui/switch.tsx`
- `components/ui/table.tsx`
- `components/ui/tabs.tsx`
- `components/ui/textarea.tsx`
- `components/ui/tooltip.tsx`

Padrões de produto: `components/patterns/page-header.tsx`

## 3. `components/nexus-ui/` — grupos

- **ai** (4): `NexusAi.tsx`, `NexusAiApproval.tsx`, `NexusAiContextMeter.tsx`, `NexusAiSources.tsx`
- **charts** (1): `nexus-chart.tsx`
- **crm** (1): `crm-sales-chart.tsx`
- **data** (1): `NexusDataTable.tsx`
- **feedback** (7): `AvisoSemConexao.tsx`, `BotaoSair.tsx`, `NexusEmptyState.tsx`, `NexusErrorState.tsx`, `NexusLoading.tsx`, `NexusSkeleton.tsx`, `StatusPage.tsx`
- **forms** (8): `ConfirmacaoProvider.tsx`, `NexusConfirmDialog.tsx`, `NexusFormDialog.tsx`, `NexusQuantityStepper.tsx`, `NexusSteps.tsx`, `campo-de-arquivo.tsx`, `form-field.tsx`, `rodape-de-salvamento.tsx`
- **intelligence** (3): `BrainRecomendacoes.tsx`, `NexusGraphCanvas.tsx`, `NexusIntelligence.tsx`
- **kpi** (1): `nexus-kpi.tsx`
- **layout** (2): `NexusPageHeader.tsx`, `PaginaDeConfiguracao.tsx`
- **navigation** (1): `RecorteDaLista.tsx`

> `components/nexus-ui/` segue como camada de domínio durante a migração; não criar segundo visual de primitivo. Poda de componentes sem uso fica em F7.

## 4. Telas por módulo (`app/app`)

| Módulo | Nº de telas | Telas |
|---|---|---|
| (raiz) | 1 | `/app` |
| agenda | 1 | `/app/agenda` |
| ai | 22 | `/app/ai/agents/[id]`<br>`/app/ai/agents/new`<br>`/app/ai/agents`<br>`/app/ai/cases`<br>`/app/ai/controle`<br>`/app/ai/credentials`<br>`/app/ai/decisoes`<br>`/app/ai/evolution`<br>`/app/ai/followups/[id]`<br>`/app/ai/followups/enrollments/[id]`<br>`/app/ai/followups`<br>`/app/ai/inbox`<br>`/app/ai/knowledge/sources`<br>`/app/ai/memory`<br>`/app/ai`<br>`/app/ai/proposals`<br>`/app/ai/providers`<br>`/app/ai/routers/[id]`<br>`/app/ai/routers`<br>`/app/ai/runs`<br>`/app/ai/skills`<br>`/app/ai/usage` |
| audit | 1 | `/app/audit` |
| busca | 1 | `/app/busca` |
| campanhas | 1 | `/app/campanhas` |
| carteira | 1 | `/app/carteira` |
| clientes | 2 | `/app/clientes/corrigir-uf`<br>`/app/clientes/duplicados` |
| comissoes | 1 | `/app/comissoes` |
| compras | 2 | `/app/compras/[id]`<br>`/app/compras` |
| connections | 1 | `/app/connections` |
| contacts | 3 | `/app/contacts/[id]`<br>`/app/contacts/carteira`<br>`/app/contacts` |
| estoque | 1 | `/app/estoque` |
| expedicao | 7 | `/app/expedicao/[id]/fechamento`<br>`/app/expedicao/[id]/motorista`<br>`/app/expedicao/[id]`<br>`/app/expedicao/[id]/resumo`<br>`/app/expedicao/[id]/rota`<br>`/app/expedicao/nova`<br>`/app/expedicao` |
| faturamento | 1 | `/app/faturamento` |
| financeiro | 1 | `/app/financeiro` |
| fiscal | 13 | `/app/fiscal/configuracoes`<br>`/app/fiscal/eventos`<br>`/app/fiscal/fornecedores`<br>`/app/fiscal/manifestacoes`<br>`/app/fiscal/notas/[id]`<br>`/app/fiscal/notas`<br>`/app/fiscal`<br>`/app/fiscal/pendentes`<br>`/app/fiscal/produtos`<br>`/app/fiscal/relatorios`<br>`/app/fiscal/resumos`<br>`/app/fiscal/sincronizacoes`<br>`/app/fiscal/xml` |
| frota | 1 | `/app/frota` |
| inbox | 2 | `/app/inbox/[id]`<br>`/app/inbox` |
| indicadores | 1 | `/app/indicadores` |
| integrations | 1 | `/app/integrations/nuvemshop` |
| inteligencia | 1 | `/app/inteligencia` |
| kanban | 1 | `/app/kanban` |
| laboratorio | 1 | `/app/laboratorio` |
| leads | 1 | `/app/leads/[id]` |
| lgpd | 2 | `/app/lgpd/requests/[id]`<br>`/app/lgpd/requests` |
| metrics | 1 | `/app/metrics` |
| meu-dia | 1 | `/app/meu-dia` |
| notas | 1 | `/app/notas` |
| pedidos | 4 | `/app/pedidos/[id]`<br>`/app/pedidos/imprimir`<br>`/app/pedidos/novo`<br>`/app/pedidos` |
| pipelines | 1 | `/app/pipelines/[id]` |
| products | 2 | `/app/products/catalogo-pdf`<br>`/app/products` |
| prospeccao | 3 | `/app/prospeccao/campanhas/[id]`<br>`/app/prospeccao/nova`<br>`/app/prospeccao` |
| radar | 6 | `/app/radar/categorias`<br>`/app/radar/oportunidades`<br>`/app/radar`<br>`/app/radar/prospeccao`<br>`/app/radar/recuperacao`<br>`/app/radar/risco` |
| recuperacao | 1 | `/app/recuperacao` |
| relatorios | 2 | `/app/relatorios/catalogo`<br>`/app/relatorios` |
| sentinel | 1 | `/app/sentinel` |
| settings | 18 | `/app/settings/api-tokens`<br>`/app/settings/atendimento`<br>`/app/settings/atualizacao`<br>`/app/settings/billing`<br>`/app/settings/canal-oficial`<br>`/app/settings/devices`<br>`/app/settings/marca`<br>`/app/settings/notifications`<br>`/app/settings`<br>`/app/settings/profile`<br>`/app/settings/relatorios`<br>`/app/settings/security`<br>`/app/settings/templates`<br>`/app/settings/tenant/agenda`<br>`/app/settings/tenant/formas-pagamento`<br>`/app/settings/tenant`<br>`/app/settings/tenant/pipelines`<br>`/app/settings/tenant/whatsapp` |
| tarefas | 1 | `/app/tarefas` |
| team | 2 | `/app/team/invite`<br>`/app/team` |
| templates | 1 | `/app/templates` |
| titulos | 1 | `/app/titulos` |
| venda-automatica | 1 | `/app/venda-automatica` |
| webhooks | 1 | `/app/webhooks` |

## 5. Controles crus — arquivos com mais ocorrências (pós-F1)

| Arquivo | Ocorrências |
|---|---|
| `app/app/expedicao/[id]/_motorista.tsx` | 75 |
| `app/design/sections/SectionComponents.tsx` | 21 |
| `components/connections/TemplatesParceiroClient.tsx` | 15 |
| `app/app/products/_client.tsx` | 13 |
| `app/app/prospeccao/_campanha-wizard.tsx` | 13 |
| `app/app/indicadores/_dashboard.tsx` | 12 |
| `app/app/products/_ficha.tsx` | 9 |
| `app/app/settings/tenant/agenda/_client.tsx` | 9 |
| `app/app/expedicao/_client.tsx` | 8 |
| `app/app/pedidos/_client.tsx` | 8 |
| `app/app/expedicao/[id]/_roteirizador.tsx` | 7 |
| `app/app/prospeccao/_empresas.tsx` | 7 |
| `app/app/prospeccao/_mapa.tsx` | 7 |
| `app/app/prospeccao/campanhas/[id]/_controle.tsx` | 7 |
| `app/design/sections/SectionMotion.tsx` | 7 |
| `app/design/sections/SectionPatterns.tsx` | 7 |
| `app/app/expedicao/[id]/_client.tsx` | 6 |
| `app/app/notas/_components/ConfigFiscal.tsx` | 6 |
| `app/app/notas/_components/GradeNotas.tsx` | 6 |
| `app/design/sections/SectionPalettes.tsx` | 6 |
| `components/assistente/AssistenteChat.tsx` | 6 |
| `app/app/contacts/[id]/_visao-comercial.tsx` | 5 |
| `app/app/expedicao/[id]/_painel-pedidos.tsx` | 5 |
| `app/app/fiscal/configuracoes/_components/ConfiguracoesDaEntrada.tsx` | 5 |
| `app/app/notas/_components/RtcFiscal.tsx` | 5 |
| `components/inbox/composer/AttachMenu.tsx` | 5 |
| `components/nexus-ui/crm/crm-sales-chart.tsx` | 5 |
| `app/app/expedicao/nova/_client.tsx` | 4 |
| `app/app/fiscal/relatorios/page.tsx` | 4 |
| `app/app/indicadores/_indicadores.tsx` | 4 |
| `app/app/notas/_components/EntradasFiscais.tsx` | 4 |
| `app/app/pedidos/[id]/_detalhe.tsx` | 4 |
| `app/app/pedidos/_periodo.tsx` | 4 |
| `app/app/products/_fotos.tsx` | 4 |
| `app/app/prospeccao/_disparo.tsx` | 4 |
| `app/app/radar/_components/secoes/VisaoGeral.tsx` | 4 |
| `app/app/webhooks/_components/SourceDetail.tsx` | 4 |
| `app/design/components/Switcher.tsx` | 4 |
| `components/agenda/GradeDaAgenda.tsx` | 4 |
| `components/inbox/CRMSidePanel.tsx` | 4 |
| _… mais 145 arquivos_ | |

**Fluxos P1 migrados no F1 (0 controle cru):** `components/auth/LoginForm.tsx`, `app/app/notas/_components/EmitirNota.tsx`, `components/filters/FilterBar.tsx`, `components/contacts/ContactsTable.tsx`. O restante fica mapeado para F2–F7 (sem big-bang).

## 6. Regras automatizadas

- `tests/unit/design-system-guardas.test.ts` — piso de 12 px = 0; ratchet de controles crus (≤ 558 em 185 arquivos); fluxos P1 com 0 cru; aliases adiados ausentes; primitivos novos sem hex.
- `tests/unit/design-tokens-papeis.test.ts` — aliases F0 fiéis ao token canônico, contraste calculado e hex preservado.
- ESLint (`eslint.config.mjs`) — aviso para `text-[<12>px]` e controle cru fora de `components/ui`; bloqueante em F7.
