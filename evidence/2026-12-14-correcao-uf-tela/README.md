# Evidência — tela de correção de UF dos clientes (14/12/2026)

Capturas do app rodando com as rotas manager `/api/v1/contacts/uf/*` servidas
pelo contrato do PR de execução (parte 2/2), no fluxo do gerente: gerar ensaio,
revisar os grupos, confirmar a aplicação em lote e consultar o histórico com
reversões. O restante (login, shell, Clientes e banco local) é o app real.

| Arquivo | O que prova |
|---|---|
| `ensaio-1440.png` | Em 1440, o ensaio a seco gerado com o hash visível e o resumo antes de qualquer aplicação. |
| `ensaio-390.png` | Em 390, o mesmo ensaio com o resumo e o hash sem rolagem horizontal. |
| `grupos-1440.png` | Em 1440, os grupos do ensaio (corrigíveis, homônimos, sem prova, barrados por NF-e e fora) com suas contagens. |
| `grupos-390.png` | Em 390, os mesmos grupos empilhados no celular, sem overflow horizontal. |
| `confirmacao-aplicacao-1440.png` | Em 1440, o diálogo de confirmação da aplicação mostrando hash e contagem, com o envio desabilitado até marcar a confirmação humana. |
| `confirmacao-aplicacao-390.png` | Em 390, o mesmo diálogo de confirmação cabendo na tela sem rolagem horizontal. |
| `historico-1440.png` | Em 1440, o histórico com lotes, decisões, reversões e confirmações de homônimo. |
| `historico-390.png` | Em 390, o mesmo histórico no celular, sem overflow horizontal. |

O spec `tests/e2e/correcao-uf-tela.spec.ts` também prova, no mesmo fluxo:
ensaio a seco, tratamento de `409 plano_desatualizado` com novo ensaio,
aplicação por lote, confirmação e revogação de homônimo, reversão por contato,
por lote e do legado, em 1440 e 390.
