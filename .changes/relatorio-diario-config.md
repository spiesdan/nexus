---
impacto: capacidade_nova
secao: adicionado
titulo: Ligar o relatório das 18:00 em Configurações
---

O relatório diário do #1199 chegou com motor e cron, mas sem porta para ligar:
o cron só envia para organizações com `settings.relatorio_diario.ativo`, e
nenhuma tinha a chave. Agora o admin da organização configura em
`GET`/`PATCH /api/v1/settings/relatorio-diario`: liga ou desliga, informa o
telefone de quem recebe (aceito como se digita e gravado em E.164) e o nome.

O PATCH é parcial: a tela manda só o que mudou. Desligar ou renomear preserva o
telefone salvo, sem exigir redigitar o número; ligar sem telefone nem salvo nem
enviado responde 409 com mensagem própria, e corpo vazio é 400 sem tocar no
banco. O jsonb é atualizado por merge: branding, roteamento, fiscal e as demais
chaves de `settings` continuam intactas. A leitura falhar é erro 500 sem gravar,
em vez de sobrescrever o objeto com só esta chave.

O telefone nunca volta inteiro para a tela (só os quatro últimos dígitos) nem
entra na trilha de auditoria. Desligar mantém telefone e nome salvos para
religar sem redigitar, e não apaga o histórico de `daily_report_sends`: o que já
saiu continua registrado.
