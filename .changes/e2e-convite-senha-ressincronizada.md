---
impacto: nada_mudou
secao: corrigido
titulo: Teste do ciclo de convite entra com a senha atual do ambiente de testes
---

A verificação completa agendada podia ficar vermelha no teste do ciclo de convite porque outro teste, no meio da mesma execução, trocava a senha das contas de teste e o convidado continuava com a senha anterior. Agora o teste realinha a senha do convidado com a credencial atual sempre que começa, antes de tentar entrar. Nenhuma tela, regra ou comportamento do produto mudou.
