# Evidência visual — Carteira de Clientes F2b (16/12/2026)

Capturas reais do Chromium (Playwright) em 1440x900 e 390x844 da tela
`CarteiraClientes` renderizada pelo Next do worktree `feat/carteira-f2b-mobile`
(`components/contacts/CarteiraClientes.tsx`, CSS real do produto), com dados
fictícios de fixture (7 clientes: Irati/PR, Irati/SC, Curitiba/PR e Sem cidade/UF;
com telefone, sem telefone e anonimizado por LGPD).

## Como foi capturado e o que isso NÃO prova

- **Ambiente:** o Supabase local não estava disponível nesta máquina (Docker
  desligado), então não havia login nem banco real. A captura usou uma página
  temporária de preview em `/login/carteira-preview-tmp`, fora de `/app`, com o
  componente real e um `<style>` apenas para soltar o cartão `max-w-sm` do
  layout público. O arquivo temporário, o `.env.local` e o script de captura
  foram removidos antes do commit; o que fica versionado são os PNGs e este
  README.
- **Não prova:** integração com o backend real (`POST /carteira/bulk`,
  `POST /atividades`, `POST /atividades/bulk`, `PATCH /contacts/[id]`), RLS,
  auditoria persistida, hidratação no app autenticado de produção. Na captura
  as ações usam as funções neutras (`ACOES_DA_CARTEIRA_NEUTRAS`): o diálogo
  confirma e mostra a mensagem de sucesso, sem chamar rede. A prova do contrato
  HTTP está em `tests/unit/carteira-acoes-hooks.test.tsx` e nos testes das
  rotas.
- O selo circular colorido no canto inferior direito é o indicador de
  desenvolvimento do Next (`next dev`), não faz parte da tela.
- O input de data aparece como `mm/dd/yyyy` porque o Chromium headless estava
  em locale en-US para o controle nativo; o texto da tela está em pt-BR.

## Capturas

| Arquivo | Viewport | O que mostra |
|---|---|---|
| `carteira-1440-acoes.png` | 1440x900 | Tabela desktop com seleção, status (badge + Alterar), última tentativa, próxima ação atrasada e ações por linha (WhatsApp, tentativa, próxima ação, abrir ficha). |
| `carteira-1440-status-dialog.png` | 1440x900 | Diálogo de status single: status atual marcado ("Contatado", com selo "Atual"), "Pedir retorno" selecionado, texto de auditoria e botões Cancelar / Confirmar status. |
| `carteira-1440-status-lote.png` | 1440x900 | Lote: 2 selecionados, diálogo "Alterar status de 2 clientes" sem status pré-marcado. |
| `carteira-1440-tentativa.png` | 1440x900 | Diálogo "Registrar tentativa para Mercado Bom Preço": meio de contato, data, resultado, observação, status opcional ("Manter o status atual") e próxima ação opcional recolhida. |
| `carteira-1440-tentativa-lote.png` | 1440x900 | Diálogo de tentativa em lote ("Registrar tentativa para 2 clientes"). |
| `carteira-1440-whatsapp-dialog.png` | 1440x900 | Depois do clique no link WhatsApp de Casa das Tintas: pergunta "Abrir o WhatsApp não altera o status. Quer marcar este cliente como contatado agora?" com Agora não / Marcar como contatado. |
| `carteira-390-acoes.png` | 390x844 | Cards mobile: seleção, dados, última tentativa, próxima ação e grade de ações (WhatsApp, Tentativa, Próxima ação, Alterar status, Abrir ficha). |
| `carteira-390-status-dialog.png` | 390x844 | Diálogo de status no celular. |
| `carteira-390-tentativa.png` | 390x844 | Diálogo de tentativa no celular com a ação principal e Cancelar visíveis sem rolar; "Próxima ação (opcional)" recolhida. |
| `carteira-390-lote.png` | 390x844 | Dois cards selecionados (borda + caixa marcada) e barra de lote acima da lista. |
| `carteira-390-lote-status.png` | 390x844 | Diálogo de status em lote no celular. |
| `carteira-390-whatsapp.png` | 390x844 | Pergunta pós-clique do WhatsApp no celular. |

## Medições (`medidas.json`)

Sem overflow horizontal em nenhum estado (html/body `scrollWidth == clientWidth`):

| Estado | Viewport | html sw/cw | body sw/cw | documento `scrollHeight` |
|---|---|---:|---:|---:|
| inicial | 1440x900 | 1440/1440 | 1440/1440 | 1505 |
| status single | 1440x900 | 1440/1440 | 1440/1440 | 1505 |
| status em lote | 1440x900 | 1440/1440 | 1440/1440 | 1505 |
| WhatsApp | 1440x900 | 1440/1440 | 1440/1440 | 1505 |
| inicial | 390x844 | 390/390 | 390/390 | 3874 |
| status single | 390x844 | 390/390 | 390/390 | 3874 |
| lote | 390x844 | 390/390 | 390/390 | 3954 |
| status em lote | 390x844 | 390/390 | 390/390 | 3954 |
| WhatsApp | 390x844 | 390/390 | 390/390 | 3874 |

Links de WhatsApp visíveis na página inicial: 4 válidos com
`href="https://wa.me/5541999990004..."`, `target="_blank"`,
`rel="noopener noreferrer"`, nenhum com `text=`; 3 botões desabilitados com
motivo (2 sem telefone + 1 anonimizado).

O clique em `wa.me/5542999990002` abriu uma nova aba que o próprio WhatsApp
redirecionou para
`https://api.whatsapp.com/send/?phone=5542999990002&text&type=phone_number&app_absent=0`
(`whatsapp_popup` em `medidas.json`). O `text=` vazio é acrescentado pelo
redirecionamento do wa.me, não pelo nosso `href`. Nenhuma gravação acontece
antes de a pessoa clicar em "Marcar como contatado".

## Testes (focados)

- `tests/unit/carteira-acoes.test.ts`: domínio do link wa.me, LGPD/anonimizado, teto de 50.
- `tests/unit/carteira-acoes-hooks.test.tsx`: contrato HTTP (single x lote) e erro sem lançar.
- `tests/unit/carteira-acoes-tela.test.tsx`: confirmação manual, lote, tentativa sem efeito colateral, próxima ação, erro.
- `tests/unit/carteira-do-contato.test.tsx`: bloco da Carteira na ficha 360°.
- F2a preservado: `carteira-tela`, `carteira-hooks`, `carteira-dominio`, `carteira-cliente-url`.
- Rotas (backend F2a/F1b): `app/api/v1/contacts/carteira/bulk/route.test.ts`, `resumo/route.test.ts`, `app/api/v1/atividades/route.test.ts`.
