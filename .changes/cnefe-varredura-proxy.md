---
impacto: nada_mudou
secao: corrigido
titulo: Varredura diária do CNEFE usa o mesmo compose do kit
---

A varredura passa a ler `REVERSE_PROXY` do `.env` (padrão caddy) e só inclui
`docker-compose.traefik.yml` quando a instalação usa Traefik. Num self-host com Caddy — o
proxy padrão — a rodada real falhava com `network traefik declared as external, but could
not be found` antes de o app subir. Nenhuma outra mudança de comportamento.
