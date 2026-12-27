---
impacto: capacidade_nova
secao: adicionado
titulo: Links legais e Código-fonte (AGPL) no login
---

O rodapé do `/login` passa a exibir os links públicos de **Política de Privacidade** (`/legal/privacy`) e **Termos de Uso** (`/legal/terms`) ao lado de **Sobre e licenças** (`/ajuda/sobre`). O item **Código-fonte (AGPL)** usa a URL absoluta https da fonte C-06 (`EXPEDICAO_CODIGO_FONTE_URL` via `resolverFontePublica`) com `target="_blank"` e `rel="noopener noreferrer"`; sem configuração válida, mostra o estado honesto “Código-fonte (AGPL): Não configurado”, sem link falso. O HTML inicial funciona sem JS e mantém alvos de toque de 44 px.
