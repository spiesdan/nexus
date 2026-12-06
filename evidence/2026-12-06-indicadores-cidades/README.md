# Indicadores — Pedidos por cidade (Fase 2 / UI)

Worktree: `/Users/bill/OpenBot/Shared/nexus-rotas/indicadores-cidades`
Branch: `feat/indicadores-pedidos-por-cidade`
Base: `feat/indicadores-por-cidade` @ `feae0fe6b` (bloco `dia` entregue pela Fase 1)

## O que esta entrega faz

- Restaura o seletor **Hoje / Mês** no widget, como `tablist` (`role="tab"`,
  `aria-selected`, visível também no 390), e aplica o período a Pedidos, Valor,
  Faturado, Recebido, Participação, ticket e clientes.
- **Não recalcula nada no cliente**: participação, totais de rodapé e resumo vêm
  de `dados.cidades[].participacaoPct` / `dados.cidades[].dia` e
  `dados.cidadesTotais[.dia]`.
- Colunas: Cidade, UF, Pedidos, Valor (`totalPedidosCents`), Faturado, Recebido,
  Participação, Clientes; ordenação por cabeçalho com `aria-sort`; padrão
  Faturado ↓; linha-link com nome acessível; top 10 + “Ver todas”.
- Rodapé “Total” dentro do `tbody`, para fechar em qualquer largura.
- Drill-down: cidade/UF → `/app/pedidos?cidade=…&uf=…`; “Sem cidade” →
  `/app/pedidos?sem_cidade=1` (pedido sem contato ou contato sem cidade);
  “sem UF” e “UF divergente” → `/app/contacts?cidade=…&uf=…` para corrigir.
- Estados: vazio (sem resumo enganoso), erro com “Tentar de novo”, corte de
  20.000, “Sem cidade”, “sem UF” e “UF divergente” com texto + ícone.
- 390: cidade + UF na primeira linha, Pedidos/Valor/Faturado e Recebido/% nas
  linhas seguintes; sem overflow horizontal; toggle sempre visível.

## Evidência visual

Gerada pela bancada (`tests/visual/indicadores-cidades/`) com dados sintéticos:

- `cidades-1440.png` — tabela completa, marcas, total e definições.
- `cidades-390.png` — layout empilhado sem overflow.
- `cidades-vazio-1440.png` — mês sem pedido (sem resumo/Total).

Reproduzir:

```bash
cd tests/visual/indicadores-cidades
node build.mjs /tmp/cidades-bench
# abrir /tmp/cidades-bench/bancada.html (1440 e 390; ?vazio=1 para o vazio)
```

## Contrato de testes (spec do Testes, `test/indicadores-pedidos-por-cidade`)

Spec/helper foram copiados para `tests/e2e/` **apenas para validação local** e
não entram neste commit (a frente é do Testes). Resultado local: **10/10 verdes**
(com rotas aquecidas; ver item 3 abaixo).

Três ajustes locais, que precisam voltar para a spec do Testes:

1. **Valor em centavos × reais.** A spec compara `cidade.pedidos[].totalCents`
   (ex.: `10000`) com o texto da coluna Valor (`R$ 100,00` → `100`). Falta
   dividir por 100 nas asserções de valor/faturado/recebido (teste “3 cidades”,
   “Hoje × Mês” e “UF corrigida”); somas de reais também precisam de
   arredondamento para não comparar `399.79999999999995` com `399.8`.
2. **Rodapé do dia fixo em 1/100/100/100.** A organização do e2e acumula pedidos
   de outras specs no mesmo dia; o rodapé fecha com as linhas visíveis, não com
   um número fixo. O teste deve somar as linhas (como faz o teste de 3 cidades).
3. **`toHaveURL` com 5 s no drill.** No `next dev` a primeira navegação para
   `/app/pedidos` compila e passa de 5 s; em build de CI não. Aquecer a rota
   antes (ou aumentar o timeout) evita falso vermelho local.

## Observações de contrato

- A spec espera o nome do pedido semeado sem contato (“Sem cidade drill …”) na
  tela aberta pelo “Sem cidade”; por isso o drill aponta para
  `/app/pedidos?sem_cidade=1` e não para clientes — o pedido sem contato não
  existe na tabela `contacts`.
- O filtro `sem_cidade` foi implementado na API/página de pedidos; o filtro
  equivalente em contatos foi removido (sem superfície que o use).

## Verificação no head f7e2a1a7c (pós-correção de tipos)

- `pnpm typecheck` (`tsconfig.typecheck.json`, cobre `tests/`): verde.
- `pnpm lint`: 0 erros.
- Unit dos fluxos tocados (participação + 4 specs de PedidosClient): 20/20.
- E2E do widget (spec do Testes, #1142): 10/10.
- axe no widget e na página de Indicadores: 0 violações critical/serious
  (as 3 barras da Curva ABC ganharam nome acessível; eram as únicas sérias).
