---
impacto: capacidade_nova
secao: adicionado
titulo: Links de Ajuda e Código-fonte (AGPL) no rodapé do menu
---

Adiciona ao rodapé do menu (desktop expandido, gaveta mobile e rail recolhido com ícones, aria-label e tooltip) os itens “Código-fonte (AGPL)” e “Sobre e licenças”, abaixo de Configurações e acima da versão. “Sobre e licenças” leva à rota pública `/ajuda/sobre`; “Código-fonte (AGPL)” resolve o href do contrato C-06 em runtime (`lerFontePublica`, mesma fonte do `/ajuda/sobre`) e, sem configuração válida, mostra “Não configurado” sem link falso. Alvos ≥44 px no toque e foco/teclado preservados; sem bifurcar a sidebar.
