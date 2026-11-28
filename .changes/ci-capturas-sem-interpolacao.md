---
impacto: nada_mudou
secao: corrigido
titulo: Os parâmetros da captura visual entram por ambiente, com allowlist
---

O workflow de captura interpolava os inputs do `workflow_dispatch` direto no
`run:`, e o Actions substitui isso no texto do shell antes de executar — um
valor com aspas e `;` rodaria comando no runner. Agora os três entram por
`env`, e rota, largura e perfil passam por allowlist antes de chamar o
instrumento.
