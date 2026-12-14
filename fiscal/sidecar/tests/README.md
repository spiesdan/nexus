# Provas manuais do sidecar

`prova-rtc.php` monta a prévia de uma NF-e de 2027 sem transmitir e confere o
XML do RTC nos quatro caminhos que importam:

| argumento | o que prova |
|---|---|
| `simples0` | Simples com IBS 0% (6ª faixa): `gTribSN` no item **e** no total, `pIBSSN` zero |
| `regular` | regime regular: `tpRegimeIBSCBS=1`, `pCBS` e `gRed/pRedAliq` do item 200035 |
| `guarda` | 2027 sem RTC: nenhum `IBSCBS`/`IBSCBSTot`/`gTribSN` no XML |
| `teste2026` | 2026 sem RTC: grupo de teste `000001` com IBS 0,10% |

Não é suíte de CI (o sidecar é PHP e a imagem é construída fora do vitest). É a
prova reproduzível usada no PR da #1248:

```bash
docker build -t nexus-fiscal-sidecar:test fiscal/sidecar
docker run --rm \
  -e FISCAL_RESP_TEC_CNPJ=22345678000190 \
  -e FISCAL_RESP_TEC_CONTATO=Suporte \
  -e FISCAL_RESP_TEC_EMAIL=suporte@example.test \
  -e FISCAL_RESP_TEC_FONE=48999999999 \
  -v "$PWD/fiscal/sidecar/tests/prova-rtc.php:/tmp/prova.php:ro" \
  nexus-fiscal-sidecar:test php /tmp/prova.php simples0
```

Nenhuma chamada à SEFAZ e nenhum certificado real: `previa()` só monta o XML.
A transmissão em homologação do item 200035 sob o Simples continua sendo o
passo que depende de um ambiente com certificado.
