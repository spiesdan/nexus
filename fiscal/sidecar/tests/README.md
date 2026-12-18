# Provas manuais do sidecar

`prova-rtc.php` monta a prévia de uma NF-e de 2027 sem transmitir e confere o
XML do RTC nos cinco caminhos que importam:

| argumento | o que prova |
|---|---|
| `simples0` | Simples com IBS 0% (6ª faixa): `gTribSN` no item **e** no total, `pIBSSN` zero; item 200035 sem gRed/pRedAliq |
| `regular` | regime regular: `tpRegimeIBSCBS=1`, `pCBS` e `gRed/pRedAliq` do item 200035 |
| `guarda` | 2027 sem RTC: nenhum `IBSCBS`/`IBSCBSTot`/`gTribSN` no XML |
| `teste2026` | 2026 sem RTC: grupo de teste `000001` com IBS 0,10% |
| `doisitens` | cAtivSN por item: `01` e `02` em dois itens; recusa 05–14 e 90+000001 (fail-closed) |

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

## Prova de estrutura contra o XSD

Cada execução valida o XML da prévia contra o **XSD que o `signNFe` usa na
imagem**, e imprime caminho, pacote e sha256. Medido em 14/12/2026:

- caminho: `/app/vendor/nfephp-org/sped-nfe/schemes/PL_010h/nfe_v4.00.xsd`
- pacote: `nfephp-org/sped-nfe dev-master`, ref `65f45b2599c2`
- sha256 do `nfe_v4.00.xsd`: `920fd7c04a35b49d0b7f56792e650e63cef76cf1b23f10995b1bbec1f0202774`
- resultado: `OK XML válido` nos quatro modos (`simples0`, `regular`,
  `guarda`, `teste2026`)

A prévia não tem assinatura (não há certificado no teste), então a validação
usa o mesmo placeholder estrutural do spike: ele satisfaz o XSD e **não** é uma
assinatura criptográfica. O que a prova mede é o conteúdo do RTC no leiaute
real do pin, não a assinatura.

A tag `v5.2.11` (`4596b89`) **não serve** para essa prova: ela para no
`PL_010g` e não tem `schemes/PL_010h`. O pin por commit é o que traz o XSD e o
`gTribSN`.
