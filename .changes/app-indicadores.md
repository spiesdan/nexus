---
impacto: nada_mudou
secao: alterado
titulo: A entrada do sistema é o painel de Indicadores em /app
---

`/app` passa a montar o painel de Indicadores, sem redirect: o endereço
continua `/app` e a home antiga (saudação, quatro KPIs e atalhos) deixa de
ser rota. `/app/indicadores` continua abrindo o mesmo painel para links
salvos e para o ⌘K, mas a porta principal e o item do menu passam a ser
`/app` com o nome "Indicadores". O dock do celular acompanha e aponta para
`/app`; entregador continua indo para a Expedição e usuário sem organização
para o Inbox. Nada muda em banco, API ou dados.
