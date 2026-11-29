---
impacto: capacidade_nova
secao: adicionado
titulo: Fila da nova carga com total real, paginação e busca em toda a fila
---

A tela de nova carga mostrava só os primeiros 200 pedidos elegíveis e dizia
que esse recorte era a fila. Agora o cabeçalho traz a **contagem real**, a
lista carrega em páginas de 50 com **Anterior/Próxima**, e a busca (Enter ou
"Buscar na fila inteira") consulta o servidor em toda a fila — o pedido 250
aparece quando procurado, inclusive fora da primeira página.

A seleção é explícita e **sobrevive à troca de página**: os pedidos marcados
continuam na revisão com cliente e valor, e "Selecionar os N filtrados" diz se
o alcance é a página ou a fila inteira. "Desfazer seleção" volta ao estado
anterior.
