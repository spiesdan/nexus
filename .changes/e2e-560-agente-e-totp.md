---
impacto: nada_mudou
secao: corrigido
titulo: Testes do agente e do follow-up usam aprovação humana e o login MFA comum
---

Na suíte completa, a spec do agente passa a criar a entrada automática de contatos pelo mesmo B-7 das demais ações críticas: o agente pede aprovação humana, a rota real de aprovação executa e a lista da organização entrega o `path_token` para o teste de egress barrado. As specs da parte 2 que ainda faziam login TOTP próprio do admin passam a usar o helper comum, que espera a janela quando o teto de verificações por usuário (`mfa_locked`) é atingido. Nenhuma regra, tela ou comportamento do produto mudou.
