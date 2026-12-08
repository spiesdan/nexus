---
impacto: nada_mudou
secao: corrigido
titulo: Revisão do Mercos avisa quando o número não existe lá
---

A revisão manual de um número que só casa pedido local caía para a coleta
normal sem `--numeros` e a ficha dizia "terminou sem revisar". Agora o summary
grava `revisao_sem_mercos` e `revisao_caiu_para_coleta_normal`, e a ficha do
pedido mostra "Não há pedido do Mercos com esse número." — em vez do aviso
genérico. A coleta automática e o corte não mudam.
