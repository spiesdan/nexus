---
impacto: nada_mudou
secao: corrigido
titulo: Carga recusada por endereço não consome mais número
---

A criação da carga pedia o próximo número antes de validar o endereço. Cada
tentativa recusada queimava a sequência — em 07/12/2026 foram 64 a 74 números
perdidos. O gate de endereço agora roda antes da numeração: a sequência só é
consumida quando a carga é de fato criada. Nenhuma carga existente muda.
