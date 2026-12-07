---
impacto: nada_mudou
secao: alterado
titulo: Teste fixa que espaço em branco é endereço vazio no cadastro legado
---

Só teste: fixa a regra do gate de endereço no fallback do Mercos. `logradouro`
ou `numero_end` com apenas espaços contam como vazios e são preenchidos pelo
metadata; metadata sem rua devolve cidade e `logradouro: null`, sem inventar
logradouro. Nenhum comportamento de produção muda.
