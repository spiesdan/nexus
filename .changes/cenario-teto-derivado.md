---
impacto: nada_mudou
secao: corrigido
titulo: Cenário do teto deriva o seed do catálogo
---

O e2e do painel de capacidades prendia o cenário em "seed de 8 + Atender de
24". Quando o pacote ganhou as tools fiscais e chegou a 27, a união foi para 35
e a tela recusou por 4 vagas — a recusa estava certa, o número do teste não.

O seed agora é derivado: `teto + 1 - tamanho do pacote`, escolhendo capacidades
do catálogo que ficam FORA do pacote. Se o pacote cresce, o seed encolhe; se o
pacote sozinho já estoura o teto, ou não há nomes suficientes fora dele, o gate
unitário reprova com mensagem explícita — problema de produto, não para afrouxar
o teste.

O e2e compara o número do aviso com a margem calculada (1 vaga), mantém o
pacote não-meio-ligado e o fluxo de liberar a vaga. Nenhum comportamento de
produto mudou.
