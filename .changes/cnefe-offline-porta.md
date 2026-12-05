---
impacto: capacidade_nova
secao: adicionado
titulo: CNEFE offline dá o pino de porta aos destinos sem pino
---

O CNEFE do IBGE passa a ser a varredura offline do pino de porta: com município e número
exatos e rua compatível (score >= 0,80), o destino recebe `geo_fonte = cnefe` e a
coordenada do par logradouro+número. A faixa 0,55–0,80 vai para uma fila de revisão e não
grava; abaixo disso o destino continua sem pino. Pino manual e entrada marcada são
intocáveis, e nada é chamado por request — o índice por UF é montado numa janela e o
backfill roda com dry-run antes de qualquer escrita.
