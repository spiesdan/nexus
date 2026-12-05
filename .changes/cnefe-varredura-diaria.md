---
impacto: nada_mudou
secao: corrigido
titulo: CNEFE ganha varredura diária como rede de segurança
---

O CNEFE passa a ter uma varredura diária agendável (`scripts/cnefe-varredura-diaria.sh`): roda
o runner empacotado dentro do container do app, com o índice em `/dados/cnefe`, grava só o
pino de porta (score >= 0,80) e manda 0,55–0,80 para a fila de revisão sem escrever. Sem
índice ela não faz nada; manual, entrada e `nominatim:numero` ficam intocados. Nenhuma
mudança de comportamento para quem não instalar o índice.
