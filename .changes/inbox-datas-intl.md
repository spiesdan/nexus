---
impacto: nada_mudou
secao: alterado
titulo: Datas do Inbox passam a usar Intl e o date-fns sai do bundle dessas telas
---

As datas e distâncias de tempo dos seis componentes do Inbox (painel lateral do contato, thread, item da lista, bolha de mensagem, cartão de nota e aviso de retenção) deixam de importar date-fns e passam a usar a API nativa Intl pelo mesmo hook de idioma da interface. As saídas em pt-BR continuam iguais: horário, dia/mês, dia/mês/ano, Hoje/Ontem e textos como "há 5 minutos" ou "2 dias". O date-fns permanece nas demais áreas do produto.
