---
impacto: capacidade_nova
secao: adicionado
titulo: Backend do app motorista (N1): credencial ndm_, papel motorista e rotas /api/v1/motorista-app
---

O backend ganha a superfície bearer do app motorista em `/api/v1/motorista-app/*` com envelope canônico do Nexus, login e-mail+senha sem cookie, credencial `ndm_` guardada só como SHA-256 (TTL web 12h, teto 24h, sem refresh), papel humano dedicado `motorista` (fora do console e de `fn_user_org_ids()`) e vínculo ativo `fleet_drivers.user_id`. Entram leitura de manifests derivados das cargas atribuídas ao motorista, chegada/entrega/devolução (foto opcional; 6 motivos de devolução do Nexus), foto única em bucket privado, posição com teto de 500 pontos/carga e confirmação de versão por CAS. Idempotência própria por motorista (7 dias) e revogação por logout, admin ou troca de senha/vínculo/membership. A migration 0397 adiciona `motorista_app_credentials`, `motorista_app_idempotency`, `em_atendimento_em/por` e índices, com expurgo LGPD de posição 90 dias após a conclusão da carga e IP após 90 dias. O `GET config` público entrega mapa/controlador e as páginas `/legal/privacy` e `/legal/terms` identificam o controlador da instalação e cobrem o app motorista. Nada é exposto no console existente; as rotas fora do N1 respondem 501 com `n2_nao_habilitado`.
