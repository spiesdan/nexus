---
impacto: nada_mudou
secao: adicionado
titulo: Backup com retenção configurável, update recusa deploy concorrente e rollback documentado
---

O `backup.sh` passou a aceitar `BACKUP_RETENTION` (padrão 14, o que já existia):
quem emite nota fiscal escolhe guardar 30 dias sem editar o script, e o teste
prova que `BACKUP_RETENTION=3` mantém 3 arquivos, não 14.

O `update.sh` ganhou o lock que a política citava e nenhum script aplicava:
`flock` em `.git/nexus-update.lock` (na raiz em instalação sem git), adquirido
antes de qualquer efeito. Dois deploys ao mesmo tempo agora terminam com o
segundo recusado em vez de recriar o parque em paralelo. O arquivo fica dentro de
`.git/` porque um `.update.lock` não rastreado na raiz faz o próprio
`git checkout` do update abortar.

O `docs/runbooks/deploy.md` ganhou a seção de rollback por tag de imagem, que não
existia: as sete tags no `.env`, os `-f` certos para cada tipo de instalação, a
prova e o limite (rollback de imagem não desfaz migration). Ele também deixou de
tratar o Traefik da hospedagem como padrão de toda VPS: os dois caminhos (Caddy
do compose × proxy do host) aparecem com o comando, a verificação e o significado
do 404 de cada um — passar os dois `-f` numa instalação com Caddy aborta o `up`,
e esquecer o override numa com Traefik derruba o domínio em 404.
