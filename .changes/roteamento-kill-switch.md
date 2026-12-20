---
impacto: nada_mudou
secao: corrigido
titulo: Roteamento automático ganha trava de papel, rate limit e kill switch
---

A configuração de atendimento continua desligada por padrão no modo manual e só pode ser alterada por gestor ou administrador, agora com limite de 30 alterações por minuto por usuário e organização. Uma nova variável de ambiente permite parar todo o roteamento automático sem perder os pedidos pendentes: com o kill switch acionado, o worker não atribui conversas nem consome eventos, e o cron registra aviso e auditoria enquanto houver pendências. Valor inválido na variável apenas gera aviso e mantém o comportamento padrão.
