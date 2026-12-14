---
impacto: nada_mudou
secao: adicionado
titulo: A prova de deploy fica somente leitura, e o teste que escreve não aceita produção
---

O smoke pós-deploy passou a conferir também a raiz do domínio: ela precisa
responder com um salto para `/app`, porque um proxy mal configurado responde
200 ou 404 na raiz mesmo com o aplicativo certo atrás dele.

O teste de ponta a ponta que escreve no alvo deixou de poder apontar para
produção: o host da instalação de produção é recusado antes de qualquer
requisição, a pessoa precisa declarar que o alvo pode ser destruído, e as
actions usadas no workflow estão presas por SHA, porque qualquer action de
terceiro roda com as credenciais do alvo carregadas.

Nada muda para quem usa o sistema.
