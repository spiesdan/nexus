---
impacto: nada_mudou
secao: corrigido
titulo: Credencial de teste deixa de existir no repositório e seed recusa instalação publicada
---

Os scripts de seed paravam de proteger o que importa: a senha das contas de
teste era fixa e estava escrita no repositório, e era possível rodar o seed que
promove administrador de plataforma contra uma instalação publicada. Agora a
senha é sorteada a cada execução e só existe no arquivo local de credenciais, e
os dois seeds que criam contas ou promovem administrador recusam alvo remoto.
