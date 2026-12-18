<?php
/**
 * Prova manual do RTC (ver README.md nesta pasta).
 * Roda dentro da imagem: o vendor vem de /app/vendor.
 */
require '/app/vendor/autoload.php';
use FiscalSidecar\ServicoNfe;

$modo = $argv[1] ?? 'simples0';
$base = [
  'data_competencia' => '2027-03-01',
  'ibscbs_incluir' => true,
  'rtc_configurado' => true,
  'ambiente' => 'homologacao',
  'serie' => '1',
  'cnpj' => '11222333000181',
  'razao' => 'Empresa Teste',
  'ie' => '123456789',
  'crt' => '1',
  'natureza' => 'VENDA',
  'cfop' => '5102',
  'logradouro' => 'Rua A', 'numero_end' => '1', 'bairro' => 'Centro',
  'municipio' => 'Sao Paulo', 'codigo_municipio' => '3550308', 'uf' => 'SP', 'cep' => '01310100',
];
$rtc = [
  'incluir' => true, 'modo' => 'simples', 'cativsn' => '01',
  'cst' => '200', 'cclass_trib' => '200035',
  'p_ibs_sn' => 0, 'p_cbs_sn' => 3.2149, 'competencia_aliquota' => '2027-03-01',
];
if ($modo === 'regular') {
  $base['crt'] = '3';
  $rtc = [
    'incluir' => true, 'modo' => 'regular', 'cativsn' => '01',
    'cst' => '200', 'cclass_trib' => '200035',
    'p_ibs_uf' => 0.1, 'p_ibs_mun' => 0, 'p_cbs' => 8.7,
  ];
}
if ($modo === 'guarda') {
  $base['data_competencia'] = '2027-03-01';
  $base['ibscbs_incluir'] = false;
  $base['rtc_configurado'] = false;
  $rtc = ['incluir' => false];
}
if ($modo === 'teste2026') {
  $base['data_competencia'] = '2026-12-31';
  $rtc = null;
}
$base['rtc'] = $rtc;

$itens = [[
  'codigo' => 'P1', 'descricao' => 'Sabao de toucador', 'ncm' => '34011190',
  'cfop' => '5102', 'unidade' => 'UN', 'quantidade' => 1, 'preco_cents' => 1000,
  'desconto_pct' => 0, 'cst_ibscbs' => '200', 'cclass_trib' => '200035',
  'p_red_ibs' => 60, 'p_red_cbs' => 60,
]];
// cAtivSN por item: mercadoria (01) e não tributável (90) na MESMA nota.
// O código do item vence o da configuração, que aqui é 01.
if ($modo === 'doisitens') {
  $itens[0]['cativsn'] = '01';
  $itens[] = [
    'codigo' => 'P2', 'descricao' => 'Item com codigo proprio', 'ncm' => '99999999',
    'cfop' => '5102', 'unidade' => 'UN', 'quantidade' => 1, 'preco_cents' => 500,
    'desconto_pct' => 0, 'cst_ibscbs' => '000', 'cclass_trib' => '000001',
    'p_red_ibs' => null, 'p_red_cbs' => null, 'cativsn' => '02',
  ];
}

$payload = [
  'config' => $base,
  'certificado_arquivo' => '/certs/00000000-0000-4000-8000-000000000000/certificado.pfx',
  'certificado_senha' => 'x',
  'pedido' => [
    'numero_nota' => 1, 'nome' => 'Cliente Teste', 'documento' => '12345678901',
    'ie' => null, 'indicador_ie' => '9', 'frete_cents' => 0,
  ],
  'itens' => $itens,
  'extras' => ['entrega' => [
    'logradouro' => 'Rua B', 'numero' => '2', 'bairro' => 'Centro',
    'municipio' => 'Sao Paulo', 'codigo_municipio' => '3550308', 'uf' => 'SP', 'cep' => '01310100',
  ]],
];
$svc = new ServicoNfe($payload);
$r = $svc->previa();
if (!($r['ok'] ?? false)) {
  fwrite(STDERR, json_encode($r, JSON_UNESCAPED_UNICODE).PHP_EOL);
  exit(1);
}
$xml = $r['xml'];
$dets = [];
if (preg_match_all('/<det\b.*?<\/det>/s', $xml, $m) > 0) {
  $dets = $m[0];
}
$tot = '';
if (str_contains($xml, '<IBSCBSTot>')) {
  $i = strpos($xml, '<IBSCBSTot>');
  $tot = substr($xml, $i, strpos($xml, '</IBSCBSTot>') - $i + 13);
}
$checks = match ($modo) {
  'guarda' => [
    ['ausente', 'tagIBSCBS no item', !str_contains($xml, '<IBSCBS>')],
    ['ausente', 'IBSCBSTot', !str_contains($xml, '<IBSCBSTot>')],
    ['ausente', 'gTribSN', !str_contains($xml, '<gTribSN>')],
  ],
  'teste2026' => [
    ['presente', 'grupo de teste 000001', str_contains($xml, '<cClassTrib>000001</cClassTrib>')],
    ['presente', 'IBS 0.10', str_contains($xml, '<pIBSUF>0.1000</pIBSUF>')],
  ],
  'doisitens' => [
    ['2 itens', 'dois <det> no XML', count($dets) === 2],
    [
      'presente',
      'gTribSN e cAtivSN 01 no item 1',
      isset($dets[0])
        && str_contains($dets[0], '<gTribSN>')
        && str_contains($dets[0], '<cAtivSN>01</cAtivSN>'),
    ],
    [
      'presente',
      'gTribSN e cAtivSN 02 no item 2',
      isset($dets[1])
        && str_contains($dets[1], '<gTribSN>')
        && str_contains($dets[1], '<cAtivSN>02</cAtivSN>'),
    ],
    [
      'presente',
      '01 e 02 distintos, um por item',
      substr_count($xml, '<cAtivSN>01</cAtivSN>') === 1
        && substr_count($xml, '<cAtivSN>02</cAtivSN>') === 1,
    ],
  ],
  'regular' => [
    ['presente', 'tpRegimeIBSCBS=1', str_contains($xml, '<tpRegimeIBSCBS>1</tpRegimeIBSCBS>')],
    ['presente', 'gRed CBS', str_contains($xml, '<pRedAliq>60.0000</pRedAliq>')],
    ['presente', 'pCBS 8.70', str_contains($xml, '<pCBS>8.7000</pCBS>')],
  ],
  default => [
    ['presente', 'gTribSN no item', str_contains($xml, '<gTribSN>')],
    ['presente', 'pIBSSN zero', str_contains($xml, '<pIBSSN>0.0000</pIBSSN>')],
    ['presente', 'gTribSN no TOTAL', str_contains($tot, '<gTribSN>')],
    ['presente', 'cAtivSN 01', str_contains($xml, '<cAtivSN>01</cAtivSN>')],
    ['presente', 'pCBSSN 3.2149', str_contains($xml, '<pCBSSN>3.2149</pCBSSN>')],
    // Simples puro: o item 200035 levava p_red 60 no payload de teste, mas o
    // gTribSN ignora redução — sem gRed/pRedAliq no XML.
    ['ausente', 'gRed no Simples', !str_contains($xml, '<gRed>') && !str_contains($xml, '<pRedAliq>')],
  ],
};
// ─── 05–14 SÃO DE SERVIÇO: O SIDECAR RECUSA COM A MESMA FRASE DO APP ───────
// A lista vive em `ServicoNfe::CATIVSN_DE_SERVICO`, espelho de
// `CATIVSN_DE_SERVICO` em lib/fiscal/rtc.ts; a paridade das duas é cobrada por
// tests/unit/fiscal-sidecar-cativsn.test.ts. Aqui a prova é de comportamento:
// `emitir()` valida ANTES de abrir o certificado, então a recusa é observável
// sem certificado e sem SEFAZ. Antes desta etapa o 05 atravessava a validação
// e só caía no XSD, com erro de schema em vez da frase.
if ($modo === 'doisitens') {
    $fraseDeServico = 'é de serviço e não se aplica a NF-e de mercadoria (use 01 a 04 ou 90)';
    foreach (['05', '06', '07', '08', '09', '10', '11', '12', '13', '14'] as $codigo) {
        $comItem = $payload;
        $comItem['itens'][0]['cativsn'] = $codigo;
        $r = (new ServicoNfe($comItem))->emitir();
        $msg = (string)($r['mensagem'] ?? '');
        $checks[] = [
            'recusado',
            'cAtivSN ' . $codigo . ' no item',
            ($r['ok'] ?? true) === false
                && ($r['codigo'] ?? '') === 'VALIDACAO'
                && str_contains($msg, 'Item 1')
                && str_contains($msg, 'cAtivSN ' . $codigo . ' ' . $fraseDeServico),
        ];

        $naConfig = $payload;
        $naConfig['config']['rtc']['cativsn'] = $codigo;
        $r = (new ServicoNfe($naConfig))->emitir();
        $msg = (string)($r['mensagem'] ?? '');
        $checks[] = [
            'recusado',
            'cAtivSN ' . $codigo . ' na configuração',
            ($r['ok'] ?? true) === false
                && ($r['codigo'] ?? '') === 'VALIDACAO'
                && str_contains($msg, 'config.rtc.cativsn')
                && str_contains($msg, 'cAtivSN ' . $codigo . ' ' . $fraseDeServico),
        ];
    }
    // 01–04 atravessam a validação: o que aparece depois é a falta do
    // certificado (CERT_NAO_LIDO), nunca VALIDACAO. Se algum dia um código de
    // mercadoria for recusado, cai aqui.
    foreach (['01', '02', '03', '04'] as $codigo) {
        $naConfig = $payload;
        $naConfig['config']['rtc']['cativsn'] = $codigo;
        $r = (new ServicoNfe($naConfig))->emitir();
        $checks[] = [
            'aceito',
            'cAtivSN ' . $codigo . ' na configuração',
            ($r['codigo'] ?? '') === 'CERT_NAO_LIDO',
        ];

        $noItem = $payload;
        $noItem['itens'][0]['cativsn'] = $codigo;
        $r = (new ServicoNfe($noItem))->emitir();
        $checks[] = [
            'aceito',
            'cAtivSN ' . $codigo . ' no item',
            ($r['codigo'] ?? '') === 'CERT_NAO_LIDO',
        ];
    }
    // 90 é fail-closed: não combina com 000001 e a lista de cClassTrib
    // compatíveis está vazia (pendente da contadora). Recusa na config e no item.
    $config90 = $payload;
    $config90['config']['rtc']['cativsn'] = '90';
    $r = (new ServicoNfe($config90))->emitir();
    $checks[] = [
        'recusado',
        'cAtivSN 90 na configuração',
        ($r['ok'] ?? true) === false
            && ($r['codigo'] ?? '') === 'VALIDACAO'
            && str_contains((string)($r['mensagem'] ?? ''), 'cAtivSN 90'),
    ];
    $item90 = $payload;
    $item90['itens'][1]['cativsn'] = '90';
    $r = (new ServicoNfe($item90))->emitir();
    $checks[] = [
        'recusado',
        'cAtivSN 90 no item com 000001',
        ($r['ok'] ?? true) === false
            && ($r['codigo'] ?? '') === 'VALIDACAO'
            && str_contains((string)($r['mensagem'] ?? ''), 'Item 2')
            && str_contains((string)($r['mensagem'] ?? ''), 'cAtivSN 90'),
    ];
}

$falhou = false;
foreach ($checks as [$esperado, $label, $ok]) {
  $txt = $ok ? 'OK   ' : 'FALHA';
  echo "$txt $label (esperado: $esperado)".PHP_EOL;
  $falhou = $falhou || !$ok;
}

// ─── A PROVA DE ESTRUTURA É O XSD DA IMAGEM, NÃO O NOME NO DOCUMENTO ──────
// O XSD que o `signNFe` usa é o da pasta `schemes` do vendor pinado. A prévia
// sai SEM assinatura (não há certificado no teste), então aqui entra o MESMO
// placeholder estrutural do spike: ele satisfaz o `nfe_v4.00.xsd` e NÃO é uma
// assinatura criptográfica. O caminho, o sha256 e o pacote saem no stdout: se
// o pin mudar de leiaute, a prova deixa de valer.
$xsd = '/app/vendor/nfephp-org/sped-nfe/schemes/PL_010h/nfe_v4.00.xsd';
echo 'XSD: '.$xsd.PHP_EOL;
if (!is_file($xsd)) {
  echo 'FALHA XSD ausente no vendor'.PHP_EOL;
  $falhou = true;
} else {
  $instalado = json_decode((string)file_get_contents('/app/vendor/composer/installed.json'), true);
  $pacotes = $instalado['packages'] ?? $instalado;
  foreach ($pacotes as $pacote) {
    if (($pacote['name'] ?? '') === 'nfephp-org/sped-nfe') {
      $ref = $pacote['source']['reference'] ?? ($pacote['dist']['reference'] ?? '?');
      echo 'sped-nfe: '.($pacote['version'] ?? ($pacote['pretty_version'] ?? '?')).' ref '.$ref.PHP_EOL;
    }
  }
  echo 'XSD sha256: '.hash_file('sha256', $xsd).PHP_EOL;

  // Placeholder de assinatura: estrutura válida no XSD, sem valor criptográfico.
  $assinatura = '<xd:Signature><xd:SignedInfo>'
    .'<xd:CanonicalizationMethod Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"/>'
    .'<xd:SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha1"/>'
    .'<xd:Reference URI="http://www.test.gov/ni/tempestatesque" Type="http://www.my.com/corde/aris">'
    .'<xd:Transforms>'
    .'<xd:Transform Algorithm="http://www.w3.org/TR/2001/REC-xml-c14n-20010315"/>'
    .'<xd:Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"/>'
    .'</xd:Transforms>'
    .'<xd:DigestMethod Algorithm="http://www.w3.org/2000/09/xmldsig#sha1"/>'
    .'<xd:DigestValue>dGVtcGVyYXQ=</xd:DigestValue>'
    .'</xd:Reference></xd:SignedInfo>'
    .'<xd:SignatureValue>cmFwaWR1bQ==</xd:SignatureValue>'
    .'<xd:KeyInfo><xd:X509Data><xd:X509Certificate>bWFnbm8=</xd:X509Certificate></xd:X509Data></xd:KeyInfo>'
    .'</xd:Signature>';
  $xmlXsd = preg_replace(
    '/<NFe\b/',
    '<NFe xmlns:xd="http://www.w3.org/2000/09/xmldsig#"',
    $xml,
    1,
  );
  $xmlXsd = str_replace('</NFe>', $assinatura.'</NFe>', (string)$xmlXsd);

  libxml_use_internal_errors(true);
  $dom = new DOMDocument();
  $dom->loadXML((string)$xmlXsd);
  $validou = $dom->schemaValidate($xsd);
  echo ($validou ? 'OK   ' : 'FALHA').' XML válido contra o XSD do PL_010h (nfe_v4.00.xsd; assinatura placeholder)'.PHP_EOL;
  if (!$validou) {
    foreach (libxml_get_errors() as $erro) {
      echo trim($erro->message).PHP_EOL;
    }
    $falhou = true;
  }
  libxml_clear_errors();
}

if ($modo === 'simples0') {
  echo 'TOTAL gTribSN: '.preg_replace('/\s+/', ' ', $tot).PHP_EOL;
}
exit($falhou ? 2 : 0);
