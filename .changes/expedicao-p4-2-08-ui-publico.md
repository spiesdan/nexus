---
impacto: capacidade_nova
secao: adicionado
titulo: Página pública de rastreio P4.2-08 — marca, extras e PIN na 404 uniforme
---

Melhora a página pública de rastreio (`/public/tracking/:numero`) por trás da flag `p4_2_08_rastreio=false` default: status públicos em PT-BR pelo mapa fechado do D-9 (nunca o slug cru), instruções/eventos aprovados com fallback seguro, janela/expiração, marca white-label (logo same-origin/https, cor só como acento, rodapé legal literal) com fallback da instalação, comprovantes só quando houver lista preenchida, link "Atualizar" manual sem JS/meta refresh e 404 uniforme byte-idêntico com o bloco "Acompanhamento da carga"/PIN (form POST no próprio URL, sem oráculo de existência). 429/422/503 em HTML estático, sem scripts. Sem migration e sem ativar flag em produção.
