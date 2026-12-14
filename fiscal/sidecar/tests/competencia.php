<?php
/**
 * Prova executável da competência no sidecar (roda dentro da imagem, TZ=UTC).
 *
 * O que este teste pega e o textual não pegava: se alguém trocar
 * `$competencia = self::competenciaDoPedido($c)` por `date('Y-m-d')` DEPOIS
 * de ler o payload, o primeiro caso reprova — chave válida tem de vencer o
 * relógio.
 *
 * Nenhuma chamada à SEFAZ, nenhum certificado: só a função pura.
 */

declare(strict_types=1);

require '/app/vendor/autoload.php';

use FiscalSidecar\ServicoNfe;

$falhou = false;

/** @param mixed $obtido */
function checar(string $rotulo, $obtido, string $esperado): void
{
    global $falhou;
    $ok = $obtido === $esperado;
    echo ($ok ? 'OK   ' : 'FALHA')." {$rotulo}: {$obtido} (esperado: {$esperado})".PHP_EOL;
    if (!$ok) {
        $falhou = true;
    }
}

$virada = new DateTimeImmutable('2027-01-01T03:30:00Z'); // 00h30 BRT, 23h30 AM

// 1) A chave válida VENCE o relógio. A data é diferente de "hoje" de propósito.
checar(
    'data_competencia válida vence o relógio',
    ServicoNfe::competenciaDoPedido([
        'data_competencia' => '2026-12-31',
        'uf' => 'SP',
    ]),
    '2026-12-31',
);

// 2) Chave ausente: o dia civil é o da UF (AM = UTC−4).
checar(
    'sem chave, UF AM em 03:30Z ainda é 2026-12-31',
    ServicoNfe::competenciaDoPedido(['uf' => 'AM'], $virada),
    '2026-12-31',
);

// 3) A mesma hora em SP já é 2027. Sem esta linha, um mapa fixo em Manaus
//    passaria no caso anterior e erraria a virada de Brasília.
checar(
    'sem chave, UF SP em 03:30Z já é 2027-01-01',
    ServicoNfe::competenciaDoPedido(['uf' => 'SP'], $virada),
    '2027-01-01',
);

// 4) Chave inválida cai no relógio da UF, não em vazio.
checar(
    'data_competencia inválida cai no relógio',
    ServicoNfe::competenciaDoPedido([
        'data_competencia' => '31/12/2026',
        'uf' => 'SP',
    ], $virada),
    '2027-01-01',
);

// 5) Sem UF, o padrão do produto (São Paulo) é a última palavra.
checar(
    'sem UF, padrão São Paulo',
    ServicoNfe::competenciaDoPedido([], $virada),
    '2027-01-01',
);

// 6) UF desconhecida não lança: também cai no padrão.
checar(
    'UF desconhecida cai no padrão',
    ServicoNfe::competenciaDoPedido(['uf' => 'XX'], $virada),
    '2027-01-01',
);

// 7) O CALL SITE: a guarda de 2027 tem de ser decidida pela competência do
//    payload, não pelo relógio. Estes dois XMLs usam `rtc_configurado=false`:
//    31/12/2026 inclui o grupo de teste; 01/01/2027 omite. Se alguém trocar a
//    chamada por `date('Y-m-d')`, os dois caem no dia de hoje e um dos casos
//    reprova — é a mutação que o teste textual não pegava.
/**
 * @param array<string,mixed> $config
 * @return array<string,mixed>
 */
function payloadDaCompetencia(string $data): array
{
    return [
        'config' => $config = [
            'data_competencia' => $data,
            'ibscbs_incluir' => true,
            'rtc_configurado' => false,
            'rtc' => null,
            'ambiente' => 'homologacao',
            'serie' => '1',
            'cnpj' => '11222333000181',
            'razao' => 'Empresa Teste',
            'ie' => '123456789',
            'crt' => '1',
            'natureza' => 'VENDA',
            'cfop' => '5102',
            'logradouro' => 'Rua A', 'numero_end' => '1', 'bairro' => 'Centro',
            'municipio' => 'Sao Paulo', 'codigo_municipio' => '3550308',
            'uf' => 'SP', 'cep' => '01310100',
        ],
        'certificado_arquivo' => '/certs/00000000-0000-4000-8000-000000000000/certificado.pfx',
        'certificado_senha' => 'x',
        'pedido' => [
            'numero_nota' => 1, 'nome' => 'Cliente Teste', 'documento' => '12345678901',
            'ie' => null, 'indicador_ie' => '9', 'frete_cents' => 0,
        ],
        'itens' => [[
            'codigo' => 'P1', 'descricao' => 'Sabao de toucador', 'ncm' => '34011190',
            'cfop' => '5102', 'unidade' => 'UN', 'quantidade' => 1,
            'preco_cents' => 1000, 'desconto_pct' => 0,
        ]],
        'extras' => null,
    ];
}

function xmlDaCompetencia(string $data): string
{
    $r = (new ServicoNfe(payloadDaCompetencia($data)))->previa();
    if (!($r['ok'] ?? false)) {
        fwrite(STDERR, 'FALHA previa: '.json_encode($r, JSON_UNESCAPED_UNICODE).PHP_EOL);
        exit(2);
    }
    return (string)$r['xml'];
}

$xml2026 = xmlDaCompetencia('2026-12-31');
checar(
    'competência 2026 inclui o grupo de teste',
    str_contains($xml2026, '<cClassTrib>000001</cClassTrib>') ? 'presente' : 'ausente',
    'presente',
);
$xml2027 = xmlDaCompetencia('2027-01-01');
checar(
    'competência 2027 sem RTC omite o grupo',
    str_contains($xml2027, '<cClassTrib>000001</cClassTrib>') ? 'presente' : 'ausente',
    'ausente',
);

exit($falhou ? 2 : 0);

