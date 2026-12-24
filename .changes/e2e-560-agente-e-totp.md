---
impacto: nada_mudou
secao: corrigido
titulo: Testes do full passam por B-7, login MFA comum e a nova UI de Produtos/Decisões
---

Na suíte completa, a spec do agente passa a criar a entrada automática de contatos pelo mesmo B-7 das demais ações críticas: o agente pede aprovação humana, a rota real de aprovação executa e a lista da organização entrega o `path_token` para o teste de egress barrado. As specs da parte 2 que ainda faziam login TOTP próprio do admin (incluindo `j14-lgpd-aprovar-pela-tela` pelo helper `entrar-como-admin`) passam a usar `loginComoAdmin`, que espera a janela quando o teto de verificações por usuário (`mfa_locked`) é atingido. `rtc-configuracao` escopa o selo de pendência na linha da tabela (a lista nova também renderiza cartões no DOM) e `jornada-ia` usa o botão do recorte "Já decididas" (SegmentedControl), não mais uma aba. Nenhuma regra, tela ou comportamento do produto mudou.
