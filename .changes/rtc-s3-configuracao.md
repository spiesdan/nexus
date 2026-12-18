---
impacto: capacidade_nova
secao: adicionado
titulo: Configuração, prontidão e alíquota mensal do RTC/IBS-CBS (preparar sem ativar)
---

O sistema passa a ter o que falta para o contador preparar o RTC/IBS-CBS sem ligá-lo em produção: configuração por organização no Simples ou regime regular, com validação por campo e bloqueio de ativação enquanto houver pendência; classificação e redução por produto; checklist de prontidão mostrando organização, alíquota do mês e produtos ativos pendentes; e cadastro da alíquota efetiva mensal do Simples com memória de cálculo, incluindo o gancho opcional com a API da RFB e uma rotina mensal que só grava quando a Receita responder. Por padrão o RTC continua desligado (`rtc_modo` nulo): nenhuma nota muda e a omissão de 2027 segue com aviso até ativação deliberada.
