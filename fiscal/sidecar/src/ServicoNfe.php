<?php
/**
 * ServicoNfe — a ponte fina entre o contrato JSON do app e o sped-nfe.
 *
 * Magro de propósito: TODO dado fiscal (emitente, itens, impostos) chega
 * pronto no payload; aqui só se monta, assina e transmite. Imposto NÃO é
 * deduzido nem presumido — item sem configuração tributária volta 422 com o
 * nome do campo, porque alíquota errada é crime fiscal e alíquota ausente é
 * só um 422.
 *
 * CRT 1 (Simples): CSOSN 102 por item, sem destaque (o padrão honesto de quem
 * não informou tributação). CRT 2/3: exige por item {cst, aliquota_pct} —
 * sem isso, recusa em vez de chutar 18%.
 */

declare(strict_types=1);

namespace FiscalSidecar;

use NFePHP\Common\Certificate;
use NFePHP\NFe\Complements;
use NFePHP\NFe\Make;
use NFePHP\NFe\Tools;

class ServicoNfe
{
    /**
     * tPag aceitos — espelho de `FORMAS_DE_PAGAMENTO` em lib/schemas/fiscal.ts.
     * Mudou lá, muda aqui: é o mesmo leiaute.
     */
    private const FORMAS_DE_PAGAMENTO = [
        '01', '02', '03', '04', '05', '10', '11', '12', '13', '15', '16', '17',
        '18', '19', '20', '21', '22', '90', '99',
    ];

    /** modFrete — espelho de `MODALIDADES_DE_FRETE`. */
    private const MODALIDADES_DE_FRETE = ['0', '1', '2', '3', '4', '9'];

    /** `dup` no XSD do leiaute 4.00 — espelho de `MAX_DUPLICATAS`. */
    private const MAX_DUPLICATAS = 120;

    /**
     * cAtivSN 05–14 (API da RFB) são de SERVIÇO; NF-e de mercadoria não os
     * usa. Espelho de `CATIVSN_DE_SERVICO` em lib/fiscal/rtc.ts — mudou lá,
     * muda aqui. `tests/unit/fiscal-sidecar-cativsn.test.ts` reprova se as
     * duas listas divergirem.
     */
    private const CATIVSN_DE_SERVICO = ['05', '06', '07', '08', '09', '10', '11', '12', '13', '14'];

    /** Únicos cAtivSN aceitos em NF-e/NFC-e de mercadoria (NT 2026.005). */
    private const CATIVSN_PERMITIDOS = ['01', '02', '03', '04', '90'];

    /**
     * cClassTrib compatíveis com cAtivSN 90. Pendente da contadora; vazio =
     * fail-closed (90 recusado em qualquer combinação), espelho de
     * `CATIVSN_90_CCLASSTRIB_COMPATIVEIS` em lib/fiscal/rtc.ts.
     */
    private const CCLASS_TRIB_90_COMPATIVEIS = [];

    /** @var array<string,mixed> */
    private array $config;
    /** @var array<string,mixed> */
    private array $pedido;    /** @var array<int,array<string,mixed>> */
    private array $itens;
    /**
     * Grupos da emissão que não vêm do pedido (transporte, cobrança,
     * adicionais, entrega). Vazio quando a nota sai com o que o pedido traz.
     *
     * @var array<string,mixed>
     */
    private array $extras;
    private string $certPath;
    private string $certSenha;

    /**
     * A COMPETÊNCIA DA NOTA: o payload manda; o relógio só entra se ele faltar.
     *
     * `data_competencia` chega pronta do app, já no fuso do ESTABELECIMENTO
     * (UF). Payload antigo, sem a chave, cai no dia civil da UF do emitente —
     * a MESMA base do `dhEmi` (`TimeZoneByUF`), e não o fuso da organização.
     *
     * Pura e estática de propósito: o teste roda dentro da imagem em `TZ=UTC`
     * e prova que uma chave válida VENCE o relógio. `$agora` é injetável para
     * o teste cobrir a virada da UF sem depender da hora do runner.
     *
     * @param array<string,mixed> $config
     */
    public static function competenciaDoPedido(
        array $config,
        ?\DateTimeImmutable $agora = null,
    ): string {
        $informada = is_string($config['data_competencia'] ?? null)
            ? trim((string)$config['data_competencia'])
            : '';
        if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $informada) === 1) {
            return $informada;
        }

        $fuso = 'America/Sao_Paulo';
        $uf = strtoupper(trim((string)($config['uf'] ?? '')));
        if ($uf !== '') {
            try {
                $fuso = \NFePHP\Common\TimeZoneByUF::get($uf);
            } catch (\Throwable $e) {
                // UF desconhecida: o padrão do produto é a última palavra.
            }
        }
        $instante = $agora ?? new \DateTimeImmutable('now');
        return $instante->setTimezone(new \DateTimeZone($fuso))->format('Y-m-d');
    }

    /**
     * @param array<string,mixed> $payload Contrato documentado no README (seção Contrato).
     */
    public function __construct(array $payload)
    {
        $this->config = $payload['config'] ?? [];
        $this->pedido = $payload['pedido'] ?? [];
        $this->itens = $payload['itens'] ?? [];
        $extras = $payload['extras'] ?? null;
        $this->extras = is_array($extras) ? $extras : [];
        $certificado = (string)($payload['certificado_arquivo'] ?? '');
        // B2 — o caminho vem do app, mas o sidecar roda com o segredo: sem esta
        // guarda, `certificado_arquivo` vira leitura de QUALQUER arquivo do
        // servidor (o construtor aceitava caminho cru e `consultar` fazia
        // file_get_contents nele). Só o volume /certs, e sem `..` no meio.
        if ($certificado !== '' && (
            strpos($certificado, '/certs/') !== 0
            || preg_match('#(^|/)\.\.(/|$)#', $certificado) === 1
        )) {
            throw new \InvalidArgumentException('certificado_arquivo precisa estar sob /certs/ (sem .. no caminho).');
        }
        $this->certPath = $certificado;
        $this->certSenha = (string)($payload['certificado_senha'] ?? '');
    }

    /** @return array<string,mixed> */
    public function emitir(): array
    {
        $erro = $this->validar();
        if ($erro !== null) {
            return ['ok' => false, 'codigo' => 'VALIDACAO', 'mensagem' => $erro];
        }
        try {
            $pfx = @file_get_contents($this->certPath);
            if ($pfx === false) {
                return ['ok' => false, 'codigo' => 'CERT_NAO_LIDO', 'mensagem' => 'Arquivo de certificado não legível no volume /certs.'];
            }
            $cert = Certificate::readPfx($pfx, $this->certSenha);

            $tools = new Tools($this->montarConfigTools(), $cert);
            $tools->model(55);

            $make = new Make('PL_010h');
            $this->montarNFe($make);
            $xml = $make->montaNFe();
            // O render() do sped-nfe engole a exceção em getErrors(): preenchimento
            // faltando chega aqui como erro, não como XML pela metade.
            $erros = $make->getErrors();
            if (!empty($erros)) {
                return ['ok' => false, 'codigo' => 'VALIDACAO', 'mensagem' => $this->resumir($erros)];
            }
            if ($xml === '') {
                return ['ok' => false, 'codigo' => 'VALIDACAO', 'mensagem' => 'Montagem do XML não produziu nada (Make::render sem saída).'];
            }
            try {
                // signNFe assina E valida contra schemes/PL_010h/nfe_v4.00.xsd
                // (o PL_010h é o que tem IBS/CBS e cAtivSN): XML fora do leiaute volta como
                // exceção nomeando o campo.
                $xmlAssinado = $tools->signNFe($xml);
            } catch (\Throwable $e) {
                return ['ok' => false, 'codigo' => 'XML_INVALIDO', 'mensagem' => $this->resumir([$e->getMessage()])];
            }

            // Uma nota por lote → envio SÍNCRONO (indSinc = 1): o protocolo volta
            // na mesma resposta (cStat 104 + protNFe), que é o que o app grava.
            // Os dois primeiros argumentos são idLote (dígitos, ≤15) e indSinc (int).
            $lote = (string)(time() % 1000000000);
            $resp = $tools->sefazEnviaLote([$xmlAssinado], $lote, 1);

            $ret = $this->lerRetornoEmissao($resp);
            if ($ret === null) {
                return ['ok' => false, 'codigo' => 'RESPOSTA_ILEGIVEL', 'mensagem' => 'A SEFAZ respondeu fora do leiaute esperado.'];
            }
            $cstat = $ret['cstat'];
            // 104 = lote processado (no síncrono, o protocolo vem junto).
            if ($cstat === '104' && $ret['cstat_prot'] !== '') {
                // 100/120/150 = uso autorizado — a mesma lista que o Complements
                // aceita para protocolar. Denegadas (110, 205, 301…) caem no erro.
                if (in_array($ret['cstat_prot'], ['100', '120', '150'], true)) {
                    try {
                        $xmlAutorizado = Complements::toAuthorize($xmlAssinado, $resp);
                    } catch (\Throwable $e) {
                        return ['ok' => false, 'codigo' => 'EXCECAO', 'mensagem' => $this->resumir([$e->getMessage()])];
                    }
                    return [
                        'ok' => true,
                        'chave' => $ret['chave'],
                        'protocolo' => $ret['protocolo'],
                        'numero' => (int)($this->pedido['numero_nota'] ?? 0) ?: null,
                        'serie' => (string)($this->config['serie'] ?? '1'),
                        'xml' => $xmlAutorizado,
                        'cstat' => $ret['cstat_prot'],
                        'xmotivo' => $ret['xmotivo_prot'],
                    ];
                }
                return ['ok' => false, 'codigo' => 'SEFAZ_' . $ret['cstat_prot'], 'mensagem' => $ret['xmotivo_prot']];
            }
            if ($cstat === '103') {
                return ['ok' => false, 'codigo' => 'LOTE_RECEBIDO', 'mensagem' => 'Lote recebido, recibo pendente de consulta.', 'recibo' => $ret['recibo']];
            }
            return ['ok' => false, 'codigo' => 'SEFAZ_' . $cstat, 'mensagem' => $ret['xmotivo']];
        } catch (\Throwable $e) {
            return $this->falhaInterna($e);
        }
    }

    /**
     * Lê o retorno da autorização (<retEnviNFe>): cStat do lote + protNFe quando
     * o envio é síncrono. A resposta da SEFAZ é XML (SOAP), nunca JSON.
     *
     * @return array{cstat:string,xmotivo:string,cstat_prot:string,xmotivo_prot:string,chave:string,protocolo:string,recibo:string}|null
     */
    private function lerRetornoEmissao(string $resp): ?array
    {
        $dom = new \DOMDocument();
        if (@$dom->loadXML($resp) === false) {
            return null;
        }
        $ret = $dom->getElementsByTagName('retEnviNFe')->item(0);
        if ($ret === null) {
            return null;
        }
        $infProt = $ret->getElementsByTagName('infProt')->item(0);
        return [
            'cstat' => $this->texto($ret, 'cStat'),
            'xmotivo' => $this->texto($ret, 'xMotivo'),
            'cstat_prot' => $this->texto($infProt, 'cStat'),
            'xmotivo_prot' => $this->texto($infProt, 'xMotivo'),
            'chave' => $this->texto($infProt, 'chNFe'),
            'protocolo' => $this->texto($infProt, 'nProt'),
            'recibo' => $this->texto($ret->getElementsByTagName('infRec')->item(0), 'nRec'),
        ];
    }

    /** Texto da primeira tag dentro do nó (documento inteiro, se o nó for nulo). */
    private function texto(\DOMDocument|\DOMElement|null $no, string $tag): string
    {
        if ($no === null) {
            return '';
        }
        $n = $no->getElementsByTagName($tag)->item(0);
        return $n === null ? '' : trim($n->nodeValue ?? '');
    }

    /**
     * Corta um texto no limite do XSD do leiaute 4.00.
     *
     * ─── Por que existe ────────────────────────────────────────────────────
     *
     * Em 04/11/2026 a nota 4578 (pedido 19415) foi recusada inteira:
     *
     *   XML_INVALIDO: Element '{...}xNome': [facet 'maxLength']
     *   The value has a length of '62'; this exceeds the allowed maximum of '60'.
     *
     * O nome do destinatário no cadastro tinha 62 caracteres
     * ("ADGON MADEIRAS - ADGON INDUSTRIA E COMERCIO DE MADEIRAS EIRELI") e o
     * leiaute aceita no máximo 60. A SEFAZ recusa o XML INTEIRO por causa de um
     * campo, e o recado que chega na tela é sobre XML — não sobre o cadastro
     * que precisa ser revisto.
     *
     * O corte é o comportamento esperado em documento fiscal: o campo tem
     * tamanho fixo e a razão social completa continua no cadastro. Recusar
     * seria pior — obrigaria quem emite a encurtar o nome do cliente.
     */
    private function limitar(string $valor, int $limite): string
    {
        return mb_substr(trim($valor), 0, $limite);
    }

    /** Mensagens de erro do Make: as 5 primeiras, curtas o bastante para a UI. */
    private function resumir(array $erros): string    {
        $limpo = array_values(array_filter(array_map(static fn($e) => trim((string)$e), $erros)));
        return mb_substr(implode(' | ', array_slice($limpo, 0, 5)), 0, 500);
    }

    /**
     * cStat/xMotivo/nProt de um retorno de evento (cancelamento, CC-e,
     * inutilização). O resultado do evento vive DENTRO de `infEvento` (ou
     * `infInut`): ler o primeiro cStat do documento pegaria o do envelope SOAP e
     * mentiria sobre o resultado. Quando a SEFAZ recusa no nível do lote,
     * o nó interno não existe e o cStat vem do próprio envelope.
     *
     * @return array{cstat:string,xmotivo:string,protocolo:string}|null null = XML ilegível
     */
    private function lerRetornoEvento(string $resp, string $interno): ?array
    {
        $dom = new \DOMDocument();
        if (@$dom->loadXML($resp) === false) {
            return null;
        }
        $no = $dom->getElementsByTagName($interno)->item(0);
        return [
            'cstat' => $this->texto($no, 'cStat') ?: $this->texto($dom, 'cStat'),
            'xmotivo' => $this->texto($no, 'xMotivo') ?: $this->texto($dom, 'xMotivo'),
            'protocolo' => $this->texto($no, 'nProt'),
        ];
    }

    /**
     * Monta o XML SEM transmitir — prévia para conferir o leiaute antes de
     * consumir um número. Não valida certificado nem ambiente: só o XML.
     *
     * @return array<string,mixed>
     */
    public function previa(): array
    {
        try {
            $make = new Make('PL_010h');
            $this->montarNFe($make);
            $xml = $make->montaNFe();
            $erros = $make->getErrors();
            if (!empty($erros)) {
                return ['ok' => false, 'codigo' => 'VALIDACAO', 'mensagem' => $this->resumir($erros)];
            }
            if ($xml === '') {
                return ['ok' => false, 'codigo' => 'VALIDACAO', 'mensagem' => 'Montagem não produziu XML.'];
            }
            return ['ok' => true, 'xml' => $xml];
        } catch (\Throwable $e) {
            return $this->falhaInterna($e);
        }
    }

    /**
     * Relê a SITUAÇÃO da nota na SEFAZ pela chave (NfeConsultaProtocolo).
     *
     * Existe para a escrita fiscal não agir sobre estado velho: antes de
     * corrigir, cancelar ou mandar CC-e, o app relê a nota aqui e compara com
     * o estado que a proposta guardou. Consulta negativa (217 "não consta",
     * 101 "cancelada") é um RESULTADO — volta com `cstat` —, não uma falha;
     * `ok:false` é só para quando não houve resposta legível.
     *
     * O XML completo da nota NÃO sai daqui: só cStat, xMotivo e nProt.
     *
     * @param array<string,mixed> $payload
     * @return array<string,mixed>
     */
    public function consultar(array $payload): array
    {
        $chave = preg_replace('/\D/', '', (string)($payload['chave'] ?? '')) ?? '';
        if (strlen($chave) !== 44) {
            return ['ok' => false, 'codigo' => 'VALIDACAO', 'mensagem' => 'Chave de acesso de 44 dígitos é obrigatória.'];
        }
        try {
            $pfx = @file_get_contents($this->certPath);
            if ($pfx === false) {
                return ['ok' => false, 'codigo' => 'CERT_NAO_LIDO', 'mensagem' => 'Arquivo de certificado não legível no volume /certs.'];
            }
            $cert = Certificate::readPfx($pfx, $this->certSenha);
            $tools = new Tools($this->montarConfigTools($payload['config'] ?? null), $cert);
            $tools->model(55);
            $resp = $tools->sefazConsultaChave($chave);
            $ret = $this->lerRetornoEvento($resp, 'infProt');
            if ($ret === null || $ret['cstat'] === '') {
                return ['ok' => false, 'codigo' => 'RESPOSTA_ILEGIVEL', 'mensagem' => 'A SEFAZ respondeu fora do leiaute esperado.'];
            }
            return [
                'ok' => true,
                'chave' => $chave,
                'cstat' => $ret['cstat'],
                'xmotivo' => $ret['xmotivo'],
                'protocolo' => $ret['protocolo'],
            ];
        } catch (\Throwable $e) {
            return $this->falhaInterna($e);
        }
    }

    /** @return array<string,mixed> */
    public function cancelar(array $payload): array
    {
        $chave = (string)($payload['chave'] ?? '');
        $protocolo = (string)($payload['protocolo'] ?? '');
        $justificativa = (string)($payload['justificativa'] ?? '');
        if ($chave === '' || $protocolo === '' || mb_strlen($justificativa) < 15) {
            return ['ok' => false, 'codigo' => 'VALIDACAO', 'mensagem' => 'Chave, protocolo e justificativa (15+ letras) são obrigatórios.'];
        }
        try {
            $pfx = @file_get_contents($this->certPath);
            if ($pfx === false) {
                return ['ok' => false, 'codigo' => 'CERT_NAO_LIDO', 'mensagem' => 'Arquivo de certificado não legível no volume /certs.'];
            }
            $cert = Certificate::readPfx($pfx, $this->certSenha);
            $tools = new Tools($this->montarConfigTools($payload['config'] ?? null), $cert);
            $tools->model(55);
            $resp = $tools->sefazCancela($chave, $justificativa, $protocolo);
            $ret = $this->lerRetornoEvento($resp, 'infEvento');
            if ($ret === null) {
                return ['ok' => false, 'codigo' => 'RESPOSTA_ILEGIVEL', 'mensagem' => 'A SEFAZ respondeu fora do leiaute esperado.'];
            }
            if ($ret['cstat'] === '135') {
                return ['ok' => true, 'protocolo_cancelamento' => $ret['protocolo']];
            }
            return ['ok' => false, 'codigo' => 'SEFAZ_' . $ret['cstat'], 'mensagem' => $ret['xmotivo']];
        } catch (\Throwable $e) {
            return $this->falhaInterna($e);
        }
    }

    /**
     * Carta de Correção (evento 110110). Sequência 1..20 por nota — a ordem de
     * chegada é quem conta, e a SEFAZ recusa a 21ª.
     *
     * @param array<string,mixed> $payload
     * @return array<string,mixed>
     */
    public function cartaCorrecao(array $payload): array
    {
        $chave = (string)($payload['chave'] ?? '');
        $correcao = trim((string)($payload['correcao'] ?? ''));
        $sequencia = (int)($payload['sequencia'] ?? 0);
        if ($chave === '' || $correcao === '') {
            return ['ok' => false, 'codigo' => 'VALIDACAO', 'mensagem' => 'Chave e texto da correção são obrigatórios.'];
        }
        if ($sequencia < 1 || $sequencia > 20) {
            return ['ok' => false, 'codigo' => 'VALIDACAO', 'mensagem' => 'Sequência da carta deve estar entre 1 e 20.'];
        }
        if (mb_strlen($correcao) < 15) {
            return ['ok' => false, 'codigo' => 'VALIDACAO', 'mensagem' => 'Texto da correção: mínimo de 15 caracteres.'];
        }
        try {
            $pfx = @file_get_contents($this->certPath);
            if ($pfx === false) {
                return ['ok' => false, 'codigo' => 'CERT_NAO_LIDO', 'mensagem' => 'Arquivo de certificado não legível no volume /certs.'];
            }
            $cert = Certificate::readPfx($pfx, $this->certSenha);
            $tools = new Tools($this->montarConfigTools($payload['config'] ?? null), $cert);
            $tools->model(55);
            $resp = $tools->sefazCCe($chave, $correcao, $sequencia);
            $ret = $this->lerRetornoEvento($resp, 'infEvento');
            if ($ret === null) {
                return ['ok' => false, 'codigo' => 'RESPOSTA_ILEGIVEL', 'mensagem' => 'A SEFAZ respondeu fora do leiaute esperado.'];
            }
            if ($ret['cstat'] === '135') {
                return [
                    'ok' => true,
                    'cstat' => $ret['cstat'],
                    'xmotivo' => $ret['xmotivo'],
                    'protocolo' => $ret['protocolo'],
                    'sequencia' => $sequencia,
                ];
            }
            return ['ok' => false, 'codigo' => 'SEFAZ_' . $ret['cstat'], 'mensagem' => $ret['xmotivo'] !== '' ? $ret['xmotivo'] : 'Sem retorno da SEFAZ.'];
        } catch (\Throwable $e) {
            return $this->falhaInterna($e);
        }
    }

    /**
     * Inutilização de numeração (evento 110111): número que nunca virou nota.
     * xJust de 15 a 255 caracteres, faixa fechada, série do emissor.
     *
     * @param array<string,mixed> $payload
     * @return array<string,mixed>
     */
    public function inutilizar(array $payload): array
    {
        $serie = (int)($payload['serie'] ?? -1);
        $numeroInicial = (int)($payload['numero_inicial'] ?? 0);
        $numeroFinal = (int)($payload['numero_final'] ?? 0);
        $justificativa = trim((string)($payload['justificativa'] ?? ''));
        $ano = ($payload['ano'] ?? null) !== null && $payload['ano'] !== '' ? (string)$payload['ano'] : null;
        $modelo = (string)($payload['modelo'] ?? '55');
        if ($serie < 0 || $numeroInicial < 1 || $numeroFinal < $numeroInicial) {
            return ['ok' => false, 'codigo' => 'VALIDACAO', 'mensagem' => 'Série e faixa (inicial ≤ final, ≥ 1) são obrigatórias.'];
        }
        if (mb_strlen($justificativa) < 15 || mb_strlen($justificativa) > 255) {
            return ['ok' => false, 'codigo' => 'VALIDACAO', 'mensagem' => 'Justificativa deve ter de 15 a 255 caracteres.'];
        }
        if (!in_array($modelo, ['55', '65'], true)) {
            return ['ok' => false, 'codigo' => 'VALIDACAO', 'mensagem' => 'Modelo deve ser 55 (NF-e) ou 65 (NFC-e).'];
        }
        if ($ano !== null && !preg_match('/^\d{2}$/', $ano)) {
            return ['ok' => false, 'codigo' => 'VALIDACAO', 'mensagem' => 'Ano deve ter 2 dígitos (ex.: 26).'];
        }
        try {
            $pfx = @file_get_contents($this->certPath);
            if ($pfx === false) {
                return ['ok' => false, 'codigo' => 'CERT_NAO_LIDO', 'mensagem' => 'Arquivo de certificado não legível no volume /certs.'];
            }
            $cert = Certificate::readPfx($pfx, $this->certSenha);
            $tools = new Tools($this->montarConfigTools($payload['config'] ?? null), $cert);
            $tools->model((int)$modelo);
            $resp = $tools->sefazInutiliza($serie, $numeroInicial, $numeroFinal, $justificativa, null, $ano);
            $ret = $this->lerRetornoEvento($resp, 'infInut');
            if ($ret === null) {
                return ['ok' => false, 'codigo' => 'RESPOSTA_ILEGIVEL', 'mensagem' => 'A SEFAZ respondeu fora do leiaute esperado.'];
            }
            // 102 = "Inutilização de número homologado". É O código de
            // sucesso deste serviço (não existe 1002 em inutilização). Medido
            // em 05/11/2026, nas três primeiras inutilizações reais desta
            // instalação: a SEFAZ homologou (102) e o sidecar devolveu erro —
            // a tela mostrava "Erro" para um número que estava inutilizado de
            // verdade, e "Retransmitir" reenviava o que já estava feito.
            if ($ret['cstat'] === '102') {
                return [
                    'ok' => true,
                    'cstat' => $ret['cstat'],
                    'xmotivo' => $ret['xmotivo'],
                    'protocolo' => $ret['protocolo'],
                ];
            }
            return ['ok' => false, 'codigo' => 'SEFAZ_' . $ret['cstat'], 'mensagem' => $ret['xmotivo'] !== '' ? $ret['xmotivo'] : 'Sem retorno da SEFAZ.'];
        } catch (\Throwable $e) {
            return $this->falhaInterna($e);
        }
    }

    /**
     * A LOGO SEM CANAL ALFA, COMPOSTA SOBRE BRANCO.
     *
     * O `sped-da` renderiza o DANFE com FPDF, que não lê transparência: a área
     * transparente de um PNG sai **preta**. Não é o logo que está errado — é o
     * formato de destino que não tem alfa.
     *
     * Sem GD (ou imagem que ele não lê), devolve os bytes como vieram: logo é
     * enfeite, e o chamador já sabe sair sem ela.
     *
     * @param string|false $binario
     */
    private static function logoOpaco($binario): string
    {
        if (!is_string($binario) || $binario === '' || !function_exists('imagecreatefromstring')) {
            return is_string($binario) ? $binario : '';
        }
        $img = @imagecreatefromstring($binario);
        if ($img === false) {
            return $binario;
        }
        $largura = imagesx($img);
        $altura = imagesy($img);
        $tela = imagecreatetruecolor($largura, $altura);
        $branco = imagecolorallocate($tela, 255, 255, 255);
        imagefill($tela, 0, 0, $branco);
        imagealphablending($tela, true);
        imagesavealpha($img, true);
        imagecopy($tela, $img, 0, 0, 0, 0, $largura, $altura);
        ob_start();
        imagepng($tela);
        $saida = (string) ob_get_clean();
        imagedestroy($img);
        imagedestroy($tela);
        return $saida !== '' ? $saida : $binario;
    }

    /**
     * @param string $logoBase64 PNG/JPEG do emitente já em base64 (sem prefixo).
     *   O `sped-da` aceita `data://text/plain;base64,...`; vazio = sem logo.
     * @return array<string,mixed>
     */
    public static function danfe(string $xml, string $logoBase64 = ''): array
    {
        if (!class_exists('NFePHP\\DA\\NFe\\Danfe')) {
            return ['ok' => false, 'codigo' => 'DANFE_INDISPONIVEL', 'mensagem' => 'Pacote sped-da não instalado. Rode composer require nfephp-org/sped-da.'];
        }
        try {
            $danfe = new \NFePHP\DA\NFe\Danfe($xml);
            $danfe->debugMode(false);
            // Rodapé do DANFE: o `sped-da` imprime "Powered by NFePHP" por padrão.
            // Aqui o crédito é CONFIGURAÇÃO, nunca um nome embutido no código:
            // vazio = sem crédito. Quem revende configura a própria marca em
            // FISCAL_DANFE_CREDITO (o PDF chega ao cliente final, então o nome
            // do produto não mora no repositório — doutrina de marca própria).
            $danfe->creditsIntegratorFooter(trim((string) getenv('FISCAL_DANFE_CREDITO')));
            // Sem logo o DANFE sai igual (o layout reserva o espaço e centraliza
            // os dados do emitente). Com logo, é o do EMITENTE — o arquivo que a
            // própria organização subiu, nunca a marca de quem revende o produto.
            // PNG com transparência virava FUNDO PRETO no PDF: o FPDF não tem
            // canal alfa, e a área transparente é desenhada como preto. Medido
            // no DANFE da nota 4677 ("tire o fundo preto da logo"). Achatar
            // sobre branco aqui é o único ponto que conhece o papel.
            $logoTratado = $logoBase64 !== '' ? self::logoOpaco(base64_decode($logoBase64)) : '';
            $logo = $logoTratado !== '' ? 'data://text/plain;base64,' . base64_encode($logoTratado) : '';
            try {
                $pdf = $danfe->render($logo);
            } catch (\Throwable $e) {
                // O DANFE é o documento; o logo é enfeite. Se a imagem não puder
                // ser processada (formato exótico, GD sem suporte), sai sem logo
                // em vez de não sair. Medido: `imagejpeg` ausente na imagem sem
                // `--with-jpeg` derrubava a geração inteira.
                if ($logo === '') {
                    throw $e;
                }
                $pdf = $danfe->render('');
            }
            return ['ok' => true, 'pdf_base64' => base64_encode($pdf)];
        } catch (\Throwable $e) {
            return $this->falhaInterna($e);
        }
    }

    /**
     * O cAtivSN pode sair numa NF-e de mercadoria? `null` = sim; a frase = não.
     *
     * Mesmas palavras de `motivoCativsnRecusado` em lib/fiscal/rtc.ts. Dois
     * dígitos NÃO bastam: sem esta recusa o 05 atravessava a prévia e só caía
     * no `schemaValidate` do XSD, com erro de schema em vez da frase.
     */
    private function motivoCativsnRecusado(string $codigo): ?string
    {
        if (in_array($codigo, self::CATIVSN_DE_SERVICO, true)) {
            return 'cAtivSN ' . $codigo
                . ' é de serviço e não se aplica a NF-e de mercadoria (use 01 a 04 ou 90)';
        }
        if (preg_match('/^[0-9]{2}$/', $codigo) !== 1) {
            return 'cAtivSN (2 dígitos)';
        }
        if (!in_array($codigo, self::CATIVSN_PERMITIDOS, true)) {
            return 'cAtivSN deve ser 01, 02, 03, 04 ou 90 (código de mercadoria da NT 2026.005)';
        }
        return null;
    }

    /**
     * cAtivSN 90 só vale com cClassTrib de operação não tributável compatível.
     * Fail-closed: 000001 é explicitamente recusado (VSN-023) e a lista
     * compatível está pendente da contadora (vazia hoje).
     */
    private function motivoCativsn90Incompativel(string $cativsn, string $cclassTrib): ?string
    {
        if ($cativsn !== '90') {
            return null;
        }
        if ($cclassTrib === '000001') {
            return 'cAtivSN 90 não combina com cClassTrib 000001 (operação tributada integralmente); use um cClassTrib de operação não tributável compatível definido pela contadora';
        }
        if ($cclassTrib === '' || !in_array($cclassTrib, self::CCLASS_TRIB_90_COMPATIVEIS, true)) {
            return 'cAtivSN 90 só vale com cClassTrib de operação não tributável compatível (lista pendente de definição da contadora); hoje não há combinação liberada';
        }
        return null;
    }

    private function validar(): ?string
    {
        // Responsável técnico: obrigatório (rejeição 972) e com CNPJ diferente
        // do emitente (776). Lido do ambiente do sidecar, porque é dado do
        // fornecedor do software — não do cadastro fiscal da empresa.
        $respCnpj = preg_replace('/\D/', '', (string)getenv('FISCAL_RESP_TEC_CNPJ'));
        if (strlen($respCnpj) !== 14) {
            return 'FISCAL_RESP_TEC_CNPJ ausente ou inválido: a SEFAZ exige o responsável técnico (rejeição 972).';
        }
        if ($respCnpj === preg_replace('/\D/', '', (string)($this->config['cnpj'] ?? ''))) {
            return 'FISCAL_RESP_TEC_CNPJ não pode ser o mesmo CNPJ do emitente (rejeição 776).';
        }
        if (trim((string)getenv('FISCAL_RESP_TEC_CONTATO')) === '' || trim((string)getenv('FISCAL_RESP_TEC_EMAIL')) === '') {
            return 'FISCAL_RESP_TEC_CONTATO e FISCAL_RESP_TEC_EMAIL são obrigatórios junto do responsável técnico.';
        }
        foreach (['cnpj', 'razao', 'ie', 'crt', 'serie'] as $campo) {
            if (empty($this->config[$campo])) {
                return 'config.' . $campo . ' é obrigatório.';
            }
        }
        $uf = strtoupper(trim((string)($this->config['uf'] ?? '')));
        if (preg_match('/^[A-Z]{2}$/', $uf) !== 1 || $this->codigoUf($uf) === '') {
            return 'config.uf é obrigatória (sigla de 2 letras, ex.: SP).';
        }
        if ($this->certPath === '' || $this->certSenha === '') {
            return 'certificado_arquivo e certificado_senha são obrigatórios.';
        }
        if (strpos($this->certPath, '/certs/') !== 0) {
            return 'certificado_arquivo deve estar dentro de /certs/.';
        }
        if (empty($this->itens)) {
            return 'Ao menos 1 item é obrigatório.';
        }
        $crt = (string)$this->config['crt'];
        $rtcCfg = is_array($this->config['rtc'] ?? null) ? $this->config['rtc'] : null;
        $rtcLigadoNoPayload = $rtcCfg !== null && ($rtcCfg['incluir'] ?? true) !== false;
        if ($rtcLigadoNoPayload) {
            $rtcModo = (string)($rtcCfg['modo'] ?? '');
            if (!in_array($rtcModo, ['simples', 'regular'], true)) {
                return 'config.rtc.modo deve ser simples ou regular quando o RTC está ligado.';
            }
            $motivoCativsnCfg = $this->motivoCativsnRecusado((string)($rtcCfg['cativsn'] ?? ''));
            if ($motivoCativsnCfg !== null) {
                return 'config.rtc.cativsn: ' . $motivoCativsnCfg
                    . '. É obrigatório quando o RTC está ligado.';
            }
            if (preg_match('/^[0-9]{3}$/', (string)($rtcCfg['cst'] ?? '')) !== 1
                || preg_match('/^[0-9]{6}$/', (string)($rtcCfg['cclass_trib'] ?? '')) !== 1) {
                return 'config.rtc.cst (3 dígitos) e cclass_trib (6 dígitos) são obrigatórios quando o RTC está ligado.';
            }
            $motivoCfg90 = $this->motivoCativsn90Incompativel(
                (string)($rtcCfg['cativsn'] ?? ''),
                (string)($rtcCfg['cclass_trib'] ?? '')
            );
            if ($motivoCfg90 !== null) {
                return 'config.rtc.cativsn: ' . $motivoCfg90;
            }
        }
        foreach ($this->itens as $i => $item) {
            if (empty($item['codigo']) || empty($item['descricao']) || empty($item['quantidade'])) {
                return 'Item ' . ($i + 1) . ': codigo, descricao e quantidade são obrigatórios.';
            }
            if (($crt === '2' || $crt === '3') && (empty($item['cst']) || !isset($item['aliquota_pct']))) {
                return 'Item ' . ($i + 1) . ': CRT 2/3 exige cst e aliquota_pct — sem isso, recuso em vez de chutar alíquota.';
            }
            if (!empty($item['cst_ibscbs']) && preg_match('/^[0-9]{3}$/', (string)$item['cst_ibscbs']) !== 1) {
                return 'Item ' . ($i + 1) . ': cst_ibscbs tem 3 dígitos.';
            }
            if (!empty($item['cclass_trib']) && preg_match('/^[0-9]{6}$/', (string)$item['cclass_trib']) !== 1) {
                return 'Item ' . ($i + 1) . ': cclass_trib tem 6 dígitos.';
            }
            // cAtivSN do item (NT 2026.005): o valor vence o da configuração, e
            // a regra é a mesma dos dois lados — formato E faixa (05–14 é
            // serviço). Quem nomeia o item na tela é o app; aqui a frase é a
            // mesma para a prévia não divergir do que a API recusa.
            $cativsnItem = $item['cativsn'] ?? null;
            if ($cativsnItem !== null && $cativsnItem !== '') {
                $motivoCativsnItem = $this->motivoCativsnRecusado((string)$cativsnItem);
                if ($motivoCativsnItem !== null) {
                    return 'Item ' . ($i + 1) . ': ' . $motivoCativsnItem . '.';
                }
            }
            if ($rtcLigadoNoPayload) {
                $cativsnEfetivo = ($cativsnItem !== null && $cativsnItem !== '')
                    ? (string)$cativsnItem
                    : (string)($rtcCfg['cativsn'] ?? '');
                $cclassEfetivo = !empty($item['cclass_trib'])
                    ? (string)$item['cclass_trib']
                    : (string)($rtcCfg['cclass_trib'] ?? '');
                $motivoItem90 = $this->motivoCativsn90Incompativel($cativsnEfetivo, $cclassEfetivo);
                if ($motivoItem90 !== null) {
                    return 'Item ' . ($i + 1) . ': ' . $motivoItem90 . '.';
                }
            }
            if (
                !empty($item['cst_ibscbs']) && !empty($item['cclass_trib'])
                && substr((string)$item['cclass_trib'], 0, 3) !== (string)$item['cst_ibscbs']
            ) {
                return 'Item ' . ($i + 1) . ': cClassTrib e CST do IBS/CBS não combinam (os 3 primeiros dígitos do cClassTrib são o CST).';
            }
            if ($rtcLigadoNoPayload && (string)($rtcCfg['modo'] ?? '') === 'regular') {
                $cstDoItem = (string)($item['cst_ibscbs'] ?? $rtcCfg['cst'] ?? '');
                if (str_starts_with($cstDoItem, '200')
                    && (empty($item['p_red_ibs']) || empty($item['p_red_cbs']))) {
                    return 'Item ' . ($i + 1) . ': CST ' . $cstDoItem
                        . ' é de alíquota reduzida e p_red_ibs/p_red_cbs (percentual de redução) não foi informado.';
                }
            }
        }
        if ((int)($this->pedido['numero_nota'] ?? 0) < 1) {
            return 'pedido.numero_nota é obrigatório (a API grava antes de chamar o sidecar).';
        }
        if (mb_strlen(trim((string)($this->pedido['nome'] ?? ''))) < 2) {
            return 'pedido.nome é obrigatório (mínimo de 2 caracteres) para o destinatário.';
        }
        // <dest> é um xs:choice no XSD: sem CNPJ, CPF ou idEstrangeiro o
        // signNFe() devolve "XML inválido" lá na frente, com o certificado já
        // aberto. Recusamos aqui, com o nome do campo.
        $docPedido = preg_replace('/\D/', '', (string)($this->pedido['documento'] ?? ''));
        if (!in_array(strlen($docPedido), [11, 14], true)) {
            return 'pedido.documento (CPF com 11 ou CNPJ com 14 dígitos) é obrigatório: sem ele o XSD recusa o destinatário.';
        }
        // indIEDest 1 (contribuinte ICMS) sem IE é XML inválido: recusar aqui
        // nomeia o campo, em vez de deixar o XSD quebrar com o certificado aberto.
        if ((string)($this->pedido['indicador_ie'] ?? '9') === '1'
            && preg_replace('/[^0-9A-Za-z]/', '', (string)($this->pedido['ie'] ?? '')) === '') {
            return 'pedido.ie é obrigatório quando indicador_ie = 1 (contribuinte ICMS).';
        }
        $erroExtras = $this->validarExtras();
        if ($erroExtras !== null) {
            return $erroExtras;
        }
        // `finalidade` é o único campo de extras que muda o DOCUMENTO (tpNF,
        // finNFe, CFOP e pagamento), não só um bloco. O schema TS só aceita
        // 1/4; repetir aqui impede que um payload fora do app (ou uma versão
        // antiga do lado Node) vire uma nota com semântica de venda/devolução
        // ambígua.
        $finalidade = $this->extras['finalidade'] ?? null;
        if ($finalidade !== null && (string)$finalidade !== '1' && (string)$finalidade !== '4') {
            return 'extras.finalidade deve ser 1 (venda) ou 4 (devolução).';
        }
        if ($this->isDevolucao()) {
            $ref = preg_replace('/\D/', '', (string)($this->extras['ref_nfe'] ?? ''));
            if (strlen((string)$ref) !== 44) {
                return 'extras.ref_nfe é obrigatório na devolução (chave da NF-e original, 44 dígitos).';
            }
        }
        // A NF-e modelo 55 exige o endereço do destinatário (rejeição 726).
        // O bloco `entrega` é o único do contrato que traz os campos do TLocal
        // (inclusive cMun/IBGE); exigir aqui evita criar a nota e só descobrir
        // na SEFAZ. A tela já coleta esses campos.
        $entrega = $this->extras['entrega'] ?? null;
        if (!is_array($entrega) || $entrega === []) {
            return 'extras.entrega (endereço do destinatário) é obrigatório para a NF-e.';
        }
        return null;
    }

    /**
     * Valida `extras` (transporte/cobrança/adicionais/entrega) — o lado direito do
     * contrato lido do `extrasFiscaisSchema` em lib/schemas/fiscal.ts. Recusar aqui
     * antes do Tools evita um erro XSD com o certificado já aberto.
     */
    private function validarExtras(): ?string
    {
        $e = $this->extras;
        $transporte = $e['transporte'] ?? null;
        $cobranca = $e['cobranca'] ?? null;
        $adicionais = $e['adicionais'] ?? null;
        $entrega = $e['entrega'] ?? null;
        if ($transporte !== null && !is_array($transporte)) {
            return 'extras.transporte precisa ser um objeto.';
        }
        if ($cobranca !== null && !is_array($cobranca)) {
            return 'extras.cobranca precisa ser um objeto.';
        }
        if ($adicionais !== null && !is_array($adicionais)) {
            return 'extras.adicionais precisa ser um objeto.';
        }
        if ($entrega !== null && !is_array($entrega)) {
            return 'extras.entrega precisa ser um objeto.';
        }

        $transporte = is_array($transporte) ? $transporte : [];
        $cobranca = is_array($cobranca) ? $cobranca : [];
        $adicionais = is_array($adicionais) ? $adicionais : [];
        $entrega = is_array($entrega) ? $entrega : [];

        // --- transporte ---
        if (isset($transporte['modalidade_frete'])
            && !in_array((string)$transporte['modalidade_frete'], self::MODALIDADES_DE_FRETE, true)) {
            return 'extras.transporte.modalidade_frete deve ser ' . implode('/', self::MODALIDADES_DE_FRETE) . '.';
        }
        $doc = preg_replace('/\D/', '', (string)($transporte['transportador']['documento'] ?? ''));
        if ($doc !== '' && !in_array(strlen($doc), [11, 14], true)) {
            return 'extras.transporte.transportador.documento deve ter 11 (CPF) ou 14 dígitos (CNPJ).';
        }
        $nomeTransportador = trim((string)($transporte['transportador']['nome'] ?? ''));
        if ($nomeTransportador !== '' && (mb_strlen($nomeTransportador) < 2 || mb_strlen($nomeTransportador) > 60)) {
            return 'extras.transporte.transportador.nome deve ter de 2 a 60 caracteres.';
        }
        $qVol = $transporte['volumes']['quantidade'] ?? null;
        if ($qVol !== null && (int)$qVol < 1) {
            return 'extras.transporte.volumes.quantidade deve ser ao menos 1.';
        }

        // --- cobrança ---
        $forma = (string)($cobranca['forma_pagamento'] ?? '');
        if ($forma !== '' && !in_array($forma, self::FORMAS_DE_PAGAMENTO, true)) {
            return 'extras.cobranca.forma_pagamento "' . $forma . '" fora do leiaute da NF-e.';
        }
        $descricao = trim((string)($cobranca['descricao'] ?? ''));
        if ($descricao !== '' && (mb_strlen($descricao) < 2 || mb_strlen($descricao) > 60)) {
            return 'extras.cobranca.descricao deve ter de 2 a 60 caracteres.';
        }
        if ($forma === '99' && $descricao === '') {
            return 'extras.cobranca.descricao é obrigatória quando forma_pagamento = 99.';
        }
        $parcelas = (int)($cobranca['parcelas'] ?? 1);
        if ($parcelas < 1 || $parcelas > self::MAX_DUPLICATAS) {
            return 'extras.cobranca.parcelas deve ficar entre 1 e ' . self::MAX_DUPLICATAS . '.';
        }
        if ($parcelas > 1) {
            if (empty($cobranca['primeiro_vencimento'])) {
                return 'extras.cobranca.primeiro_vencimento é obrigatório com parcelas > 1.';
            }
            if (!$this->dataValida((string)$cobranca['primeiro_vencimento'])) {
                return 'extras.cobranca.primeiro_vencimento precisa ser AAAA-MM-DD.';
            }
            if (!array_key_exists('dias_entre', $cobranca)) {
                return 'extras.cobranca.dias_entre é obrigatório com parcelas > 1.';
            }
            if ((int)$cobranca['dias_entre'] < 0 || (int)$cobranca['dias_entre'] > 365) {
                return 'extras.cobranca.dias_entre deve ficar entre 0 e 365.';
            }
        }

        // --- adicionais ---
        if (mb_strlen((string)($adicionais['informacoes_complementares'] ?? '')) > 5000) {
            return 'extras.adicionais.informacoes_complementares passa de 5000 caracteres (limite da SEFAZ).';
        }
        if (mb_strlen((string)($adicionais['informacoes_fisco'] ?? '')) > 2000) {
            return 'extras.adicionais.informacoes_fisco passa de 2000 caracteres (limite da SEFAZ).';
        }

        // --- entrega (TLocal: xLgr, nro, xBairro, cMun, xMun e UF obrigatórios) ---
        if ($entrega !== []) {
            foreach (['logradouro', 'numero', 'bairro', 'municipio', 'uf'] as $campo) {
                if (trim((string)($entrega[$campo] ?? '')) === '') {
                    return 'extras.entrega.' . $campo . ' é obrigatório quando há endereço de entrega.';
                }
            }
            if (preg_match('/^[A-Z]{2}$/', (string)($entrega['uf'] ?? '')) !== 1) {
                return 'extras.entrega.uf deve ser a sigla de 2 letras.';
            }
            if (preg_match('/^\d{7}$/', (string)($entrega['codigo_municipio'] ?? '')) !== 1) {
                return 'extras.entrega.codigo_municipio (7 dígitos, IBGE) é obrigatório.';
            }
            $cep = preg_replace('/\D/', '', (string)($entrega['cep'] ?? ''));
            if ($cep !== '' && strlen($cep) !== 8) {
                return 'extras.entrega.cep deve ter 8 dígitos.';
            }
        }
        return null;
    }

    /** AAAA-MM-DD que sobrevive a DateTimeImmutable (01/02/2026 não vira 03/02). */
    private function dataValida(string $data): bool
    {
        if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $data, $m)) {
            return false;
        }
        $d = \DateTimeImmutable::createFromFormat('!Y-m-d', $data);
        return $d !== false && $d->format('Y-m-d') === $data;
    }

    /** @return string */
    private function montarConfigTools(?array $config = null): string
    {
        $c = $config ?? $this->config;
        $tpAmb = (($c['ambiente'] ?? 'homologacao') === 'producao') ? 1 : 2;
        return json_encode([
            'atualizacao' => date('Y-m-d H:i:s'),
            // tpAmb é integer no config.schema do sped-nfe: string derruba o
            // JSON-schema antes de qualquer webservice ser chamado.
            'tpAmb' => $tpAmb,
            // siglaUF é obrigatório no Config do sped-nfe: é ele que roteia os
            // webservices (NfeInutilizacao inclusa) — sem ele, inutilizar quebra.
            'siglaUF' => strtoupper(trim((string)($c['uf'] ?? ''))),
            'razaosocial' => (string)($c['razao'] ?? ''),
            'cnpj' => preg_replace('/\D/', '', (string)($c['cnpj'] ?? '')),
            'ie' => preg_replace('/\D/', '', (string)($c['ie'] ?? '')),
            'crt' => (string)($c['crt'] ?? ''),
            // O campo é `schemes` (plural) no config.schema e define qual pasta
            // de XSD o signNFe() usa. PL_009_V4 é a que acompanha a v5.x.
            'schemes' => 'PL_010h',
            'versao' => '4.00',
        ]);
    }

    /**
     * Monta o XML. Tudo aqui é `stdClass`: com declare(strict_types=1) o
     * sped-nfe recusa array onde pede stdClass — e o equilizeParameters() dele
     * não converte.
     *
     * Ordem dos grupos = a que o render() espera montar (ide, emit, dest,
     * entrega, det, total, transp, cobr, pag, infAdic).
     */
    private function montarNFe(Make $make): void
    {
        $c = $this->config;
        $p = $this->pedido;
        $serie = (int)($c['serie'] ?? 1);
        $tpAmb = (($c['ambiente'] ?? 'homologacao') === 'producao') ? 1 : 2;
        $frete = ((float)($p['frete_cents'] ?? 0)) / 100;
        $vProd = $this->somaDosProdutos();
        $vNF = round($vProd + $frete, 2);
        $devolucao = $this->isDevolucao();

        // GUARDA DE 2027 — o grupo de transição de 2026 (cClassTrib 000001,
        // IBS-UF 0,10% e CBS 0,90%) NÃO atravessa a virada. A partir de
        // 2027-01-01, sem RTC/cAtivSN configurado, a nota sai SEM o grupo
        // IBSCBS: o cliente fica sem crédito, mas não há tributo errado.
        // O app manda `ibscbs_incluir`/`rtc_configurado`; a data é a última
        // palavra para uma nota emitida com app antigo. Ela vem do payload
        // (`data_competencia`), já calculada em America/Sao_Paulo — o
        // `date()` do contêiner é UTC e virava o dia às 21h de Brasília.
        $competencia = is_string($c['data_competencia'] ?? null)
            ? trim((string)$c['data_competencia'])
            : '';
        if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $competencia) !== 1) {
            // Payload antigo, sem a chave: o relógio local é a última palavra.
            // Com `TZ=America/Sao_Paulo` no compose, é o mesmo dia civil.
            $competencia = date('Y-m-d');
        }
        $incluirIbsCbs = ($c['ibscbs_incluir'] ?? true)
            && ($competencia < '2027-01-01' || !empty($c['rtc_configurado']));
        if (!$incluirIbsCbs) {
            error_log(json_encode([
                'worker' => 'fiscal-sidecar',
                'evento' => 'ibscbs_omitido',
                'competencia' => $competencia,
                'motivo' => 'competencia >= 2027-01-01 sem RTC configurado',
            ]));
        }
        // ── RTC (reforma): configuração vinda do app ────────────────────────
        // `rtc` ausente = payload antigo (comportamento de 2026 mantido).
        // `incluir: false` = ordem explícita de NÃO escrever o grupo. O
        // `incluirIbsCbs` acima continua valendo: a data é a última palavra
        // mesmo quando o app (ou um payload manual) manda incluir.
        $rtc = is_array($c['rtc'] ?? null) ? $c['rtc'] : null;
        $rtcIncluir = $incluirIbsCbs && ($rtc === null || ($rtc['incluir'] ?? true) !== false);
        $rtcModo = $rtcIncluir ? (string)($rtc['modo'] ?? '') : '';

        $make->taginfNFe((object)['versao' => '4.00']);
        // idDest é FUNÇÃO do destino, não escolha de quem chama: 1 = operação
        // interna, 2 = interestadual, 3 = exterior. Fixo em '1' (como era até
        // 03/11/2026), toda venda SC→PR saía declarada como interna e a SEFAZ
        // rejeita (a chave e o CFOP contam a mesma história, e aqui contavam
        // histórias diferentes).
        $idDest = $this->idDestino();
        $make->tagide((object)[
            'cUF' => $this->codigoUf((string)($c['uf'] ?? '')),
            // Nulos de propósito: o Make gera um cNF válido (Keys::random —
            // rejeita repetido e sequencial) e o checkNFeKey() monta a chave e
            // corrige o cDV. time() truncado em 8 dígitos podia ser um deles.
            'cNF' => null,
            'natOp' => $devolucao
                ? (string)($this->extras['natureza'] ?? 'DEVOLUÇÃO DE VENDA')
                : (string)($c['natureza'] ?? 'VENDA'),
            'mod' => '55',
            'serie' => (string)$serie,
            'nNF' => (string)($p['numero_nota'] ?? 1),
            // Nulo: o Make datat no fuso da UF, não no do servidor.
            'dhEmi' => null,
            // tpNF 0 = entrada. Devolução de venda é entrada de mercadoria:
            // o emitente recebe de volta o que vendeu (finNFe 4, abaixo).
            'tpNF' => $devolucao ? '0' : '1',
            'idDest' => $idDest,
            'cMunFG' => (string)($c['codigo_municipio'] ?? ''),
            'tpImp' => '1',
            'tpEmis' => '1',
            'cDV' => null,
            'tpAmb' => (string)$tpAmb,
            // finNFe 4 = devolução. A nota devolvida não existe sozinha: ela
            // referencia a chave da venda original em <NFref> (logo abaixo).
            'finNFe' => $devolucao ? '4' : '1',
            // indFinal 0 = não consumidor final; 1 = consumidor final.
            //
            // A regra anterior olhava só o tamanho do documento (CPF = 1,
            // CNPJ = 0) e reproduzia o emissor antigo. Medido em 05/11/2026:
            // duas notas para CNPJ SEM IE cadastrada (indIEDest = 9) foram
            // rejeitadas pela SEFAZ com **696 — "Operação com não contribuinte
            // deve indicar operação com consumidor final"**. O leiaute exige
            // indFinal = 1 sempre que o destinatário é não contribuinte, e é
            // o MESMO indicador que vai em <dest><indIEDest>. CPF cai em 9 do
            // mesmo jeito, então a regra por documento continua coberta.
            'indFinal' => $this->indicadorIe() === '9' ? '1' : '0',
            // indPres 0 = presencial (operação do próprio emitente). O XML
            // autorizado do Odivix usa 0 e NÃO manda `indIntermed`; com 9 a NT
            // 2020.006 exigia o indicador e a SEFAZ recusava sem ele (434).
            'indPres' => '0',
            'procEmi' => '0',
            // verProc tem maxLength 20 no XSD do leiaute 4.00. A string
            // anterior — 'nexus-fiscal-sidecar/1.0', 27 caracteres — fazia
            // a SEFAZ recusar TODO XML com `XML_INVALIDO`, e nenhuma nota
            // emitia em lugar nenhum. Ela carregava, ainda, o nome do
            // fornecedor num documento fiscal do cliente, que é exatamente o
            // que a doutrina de marca própria proíbe (`docs/white-label.md`).
            // Neutra, descritiva do software e com folga: 18.
            'verProc' => 'fiscal-sidecar/1.0',
        ]);
        if ($devolucao) {
            // NF-e de devolução referencia a venda original (grupo BA01).
            // Sem o <NFref> a SEFAZ recusa a finalidade 4 — devolução sem
            // nota referenciada é uma entrada solta, não uma devolução.
            $make->tagrefNFe((object)[
                'refNFe' => preg_replace('/\D/', '', (string)$this->extras['ref_nfe']),
            ]);
        }
        $make->tagemit((object)[
            'xNome' => $this->limitar((string)$c['razao'], 60),
            'CNPJ' => preg_replace('/\D/', '', (string)$c['cnpj']),
            'IE' => preg_replace('/\D/', '', (string)$c['ie']),
            'CRT' => (string)$c['crt'],
            // Só o Simples com regime regular informa este grupo (NT 2026.005):
            // "1". Simples no DAS não informa a tag.
            'tpRegimeIBSCBS' => ($rtcModo === 'regular') ? '1' : null,
        ]);
        $make->tagenderEmit((object)[
            'xLgr' => $this->limitar((string)($c['logradouro'] ?? ''), 60),
            'nro' => (string)($c['numero_end'] ?? 'S/N'),
            'xBairro' => $this->limitar((string)($c['bairro'] ?? ''), 60),
            'cMun' => (string)($c['codigo_municipio'] ?? ''),
            'xMun' => $this->limitar((string)($c['municipio'] ?? ''), 60),
            'UF' => strtoupper(trim((string)($c['uf'] ?? ''))),
            'CEP' => preg_replace('/\D/', '', (string)($c['cep'] ?? '')),
        ]);
        $this->montarDest($make);

        $crt = (string)($c['crt'] ?? '');
        // GUARDA DE 2027 — o grupo de transição de 2026 (cClassTrib 000001,
        // IBS-UF 0,10% e CBS 0,90%) NÃO atravessa a virada. A partir de
        // 2027-01-01, sem RTC/cAtivSN configurado, a nota sai SEM o grupo
        // IBSCBS: o cliente fica sem crédito, mas não há tributo errado.
        // O app manda `ibscbs_incluir`/`rtc_configurado`; a data é a última
        // palavra para uma nota emitida com app antigo. Ela vem do payload
        // (`data_competencia`), já calculada no fuso da UF do emitente. Só
        // quando a chave falta/é inválida o relógio local entra — e aí também
        // pela UF, a mesma base do `dhEmi`.
        $competencia = self::competenciaDoPedido($c);
        $incluirIbsCbs = ($c['ibscbs_incluir'] ?? true)
            && ($competencia < '2027-01-01' || !empty($c['rtc_configurado']));
        if (!$incluirIbsCbs) {
            error_log(json_encode([
                'worker' => 'fiscal-sidecar',
                'evento' => 'ibscbs_omitido',
                'competencia' => $competencia,
                'motivo' => 'competencia >= 2027-01-01 sem RTC configurado',
            ]));
        }
        $cativsn = ($rtcIncluir && ($crt === '1' || $crt === '2') && !empty($rtc['cativsn']))
            ? (string)$rtc['cativsn']
            : null;
        $n = 0;
        foreach ($this->itens as $item) {
            $n++;
            // cAtivSN é do item: mercadoria (01) e não tributável (90) podem
            // conviver na mesma nota. O código do item vence; o da
            // configuração é o padrão de quem não tem código próprio. Sem RTC
            // no payload não há gTribSN, então também não há cAtivSN.
            $cativsnDoItem = $cativsn;
            if ($cativsn !== null && isset($item['cativsn'])
                && preg_match('/^[0-9]{2}$/', (string)$item['cativsn']) === 1) {
                $cativsnDoItem = (string)$item['cativsn'];
            }
            $qtd = (float)$item['quantidade'];
            $unit = ((float)($item['preco_cents'] ?? 0)) / 100;
            $descPct = (float)($item['desconto_pct'] ?? 0);
            $unitLiquido = round($unit * (1 - $descPct / 100), 2);
            $vItem = round($qtd * $unitLiquido, 2);
            $make->tagprod((object)[
                // A chave do item é `item` (int). `nItem` não está em possible:
                // passar ele deixa item nulo e o render() colapsa todos os
                // produtos num único <det>.
                'item' => $n,
                'cProd' => (string)$item['codigo'],
                'cEAN' => 'SEM GTIN',
                'xProd' => $this->limitar((string)$item['descricao'], 120),
                'NCM' => preg_replace('/\D/', '', (string)($item['ncm'] ?? '00000000')),
                'CFOP' => $this->cfopDaOperacao((string)($item['cfop'] ?? $c['cfop'] ?? '5102')),
                'uCom' => (string)($item['unidade'] ?? 'UN'),
                'qCom' => $this->moeda($qtd, 4),
                'vUnCom' => $this->moeda($unitLiquido),
                'vProd' => $this->moeda($vItem),
                'cEANTrib' => 'SEM GTIN',
                'uTrib' => (string)($item['unidade'] ?? 'UN'),
                'qTrib' => $this->moeda($qtd, 4),
                'vUnTrib' => $this->moeda($unitLiquido),
                'indTot' => '1',
                // cAtivSN (NT 2026.005) só existe para CRT 1/2 com RTC; fora
                // disso a chave não é nem enviada — nulo no leiaute é campo
                // presente.
                'cAtivSN' => $cativsnDoItem,
            ]);
            if ($crt === '1') {
                // Simples Nacional: CSOSN do item, sem destaque de ICMS.
                $make->tagICMSSN((object)[
                    'item' => $n,
                    'CSOSN' => (string)($item['csosn'] ?? '102'),
                    'orig' => '0',
                ]);
            } else {
                $aliq = (float)($item['aliquota_pct'] ?? 0);
                $make->tagICMS((object)[
                    'item' => $n,
                    'CST' => (string)($item['cst'] ?? '00'),
                    'modBC' => '3',
                    'vBC' => $this->moeda($vItem),
                    'pICMS' => $this->moeda($aliq),
                    'vICMS' => $this->moeda(round($vItem * $aliq / 100, 2)),
                    'orig' => '0',
                ]);
            }
            $make->tagPIS((object)['item' => $n, 'CST' => '07']);
            $make->tagCOFINS((object)['item' => $n, 'CST' => '07']);
            // IPI não tributado (CST 53), como no XML autorizado do emissor
            // anterior — o Simples não destaca IPI, mas o grupo vai no leiaute.
            $make->tagIPI((object)['item' => $n, 'cEnq' => '999', 'CST' => '53']);
            // ── IBS/CBS do item ────────────────────────────────────────────
            // O item vence o padrão da empresa: higiene (200035) e venda
            // comum (000001) convivem na mesma nota. Sem RTC (`rtcModo`
            // vazio) e competência de 2026, sai o grupo de teste, como antes.
            if (!$rtcIncluir) {
                // 2027 sem RTC: sem grupo. Melhor sem crédito do que com
                // alíquota errada — a decisão é da data, e o app já avisou.
                continue;
            }
            $cstItem = !empty($item['cst_ibscbs'])
                ? (string)$item['cst_ibscbs']
                : (string)($rtc['cst'] ?? '');
            $cclassItem = !empty($item['cclass_trib'])
                ? (string)$item['cclass_trib']
                : (string)($rtc['cclass_trib'] ?? '');
            if ($rtcModo === 'simples') {
                // Simples no DAS: CST/cClassTrib do contador + gTribSN com a
                // alíquota efetiva (pIBSSN/pCBSSN). Não vai gIBSCBS: o IBS/CBS
                // do Simples é o do DAS, não o do regime regular.
                $pIbsSn = (float)($rtc['p_ibs_sn'] ?? 0);
                $pCbsSn = (float)($rtc['p_cbs_sn'] ?? 0);
                $make->tagIBSCBS((object)[
                    'item' => $n,
                    'CST' => $cstItem,
                    'cClassTrib' => $cclassItem,
                ]);
                // pIBSSN 0 é valor legítimo (6ª faixa do Anexo I): o grupo vai
                // SEMPRE, inclusive com valor zero. O `taggTribSN` do pin
                // acumula os totais sem condicionar a zero (rejeição 1275).
                $make->taggTribSN((object)[
                    'item' => $n,
                    'pIBSSN' => $this->moeda($pIbsSn, 4),
                    'vIBSSN' => $this->moeda(round($vItem * $pIbsSn / 100, 2)),
                    'pCBSSN' => $this->moeda($pCbsSn, 4),
                    'vCBSSN' => $this->moeda(round($vItem * $pCbsSn / 100, 2)),
                ]);
                continue;
            }
            if ($rtcModo === 'regular') {
                // Simples que optou pelo regime regular: gIBSCBS completo, com
                // as alíquotas configuradas (nada de 0,10/0,90 de teste).
                $pUf = (float)($rtc['p_ibs_uf'] ?? 0);
                $pMun = (float)($rtc['p_ibs_mun'] ?? 0);
                $pCbs = (float)($rtc['p_cbs'] ?? 0);

                // Redução de alíquota do item (0382). O CST 200 significa
                // "alíquota reduzida": sem o percentual, o `gRed` não vai e o
                // destinatário calcula crédito cheio sobre uma operação
                // reduzida — por isso aqui é 422, e não silêncio.
                $pRedIbs = $this->reducao($item['p_red_ibs'] ?? null);
                $pRedCbs = $this->reducao($item['p_red_cbs'] ?? null);
                if (str_starts_with($cstItem, '200') && ($pRedIbs === null || $pRedCbs === null)) {
                    // `validar()` já recusa isto antes do certificado; aqui é a
                    // última barreira para um payload montado fora do app.
                    throw new \RuntimeException(
                        "Item $n: CST $cstItem é de alíquota reduzida e o percentual "
                        . "de redução (p_red_ibs/p_red_cbs) não foi informado."
                    );
                }

                $stdIbs = (object)[
                    'item' => $n,
                    'CST' => $cstItem,
                    'cClassTrib' => $cclassItem,
                    'vBC' => $this->moeda($vItem),
                    'gIBSUF_pIBSUF' => $this->moeda($pUf, 4),
                    'gIBSUF_vIBSUF' => $this->moeda(round($vItem * $pUf / 100, 2)),
                    'gIBSMun_pIBSMun' => $this->moeda($pMun, 4),
                    'gIBSMun_vIBSMun' => $this->moeda(round($vItem * $pMun / 100, 2)),
                    'gCBS_pCBS' => $this->moeda($pCbs, 4),
                    'gCBS_vCBS' => $this->moeda(round($vItem * $pCbs / 100, 2)),
                ];
                // `pAliqEfet` é a alíquota que SOBRA depois da redução — não é
                // a alíquota cheia. 60% de redução sobre 10% = 4% efetivo.
                if ($pRedIbs !== null) {
                    $stdIbs->{'gIBSUF_pRedAliq'} = $this->moeda($pRedIbs, 4);
                    $stdIbs->{'gIBSUF_pAliqEfet'} = $this->moeda($pUf * (100 - $pRedIbs) / 100, 4);
                    $stdIbs->{'gIBSMun_pRedAliq'} = $this->moeda($pRedIbs, 4);
                    $stdIbs->{'gIBSMun_pAliqEfet'} = $this->moeda($pMun * (100 - $pRedIbs) / 100, 4);
                }
                if ($pRedCbs !== null) {
                    $stdIbs->{'gCBS_pRedAliq'} = $this->moeda($pRedCbs, 4);
                    $stdIbs->{'gCBS_pAliqEfet'} = $this->moeda($pCbs * (100 - $pRedCbs) / 100, 4);
                }
                $make->tagIBSCBS($stdIbs);
                continue;
            }
            // Payload sem RTC e competência de 2026: grupo de teste, igual ao
            // XML autorizado do emissor anterior (CST 000, 000001, 0,10%/0,90%).
            $vIbsUf = round($vItem * 0.001, 2);
            $vCbs = round($vItem * 0.009, 2);
            $make->tagIBSCBS((object)[
                'item' => $n,
                'CST' => '000',
                'cClassTrib' => '000001',
                'vBC' => $this->moeda($vItem),
                'gIBSUF_pIBSUF' => '0.10',
                'gIBSUF_vIBSUF' => $this->moeda($vIbsUf),
                'gIBSMun_pIBSMun' => '0.00',
                'gIBSMun_vIBSMun' => '0.00',
                'gCBS_pCBS' => '0.90',
                'gCBS_vCBS' => $this->moeda($vCbs),
            ]);
        }

        // Totais: o Make já soma vProd/vBC/vICMS a partir das tags de item e
        // recalcula vNF (buildTotalICMS). Só vFrete não tem de onde vir — o
        // acumulador dele enche pelo tagprod, que não recebe frete —, então é o
        // único valor que entra explícito. Assim total e det batem por
        // construção, e não por dois arredondamentos paralelos.
        $make->tagICMSTot((object)['vFrete' => $this->moeda($frete)]);
        // Total do IBS/CBS: o Make somou cada item em `stdIBSCBSTot`; aqui o
        // grupo é escrito no `<total>`. Com gTribSN a 0% (6ª faixa), o
        // acumulador do pin soma zero sem descartar o grupo — que é o caso da
        // rejeição 1275 que o commit 65f45b2 corrige.
        if ($rtcIncluir) {
            $make->tagIBSCBSTot((object)[]);
        }

        $this->montarTransporte($make);
        $this->montarPagamento($make, $vNF);
        $this->montarAdicionais($make);
        // O grupo <entrega> (G01) NÃO é emitido: ele existe para local de
        // entrega DIFERENTE do destinatário, e este contrato tem um endereço
        // só — `extras.entrega` alimenta <dest>/<enderDest>. Emiti-lo repetia
        // o mesmo endereço e quebrava cliente sem IE cadastrada: a SEFAZ cobra
        // a IE do local de entrega (**176**) e não há o que informar (nota
        // 4640, RP AUTO MECANICA, medido em 16/11/2026).
        $this->montarRespTecnico($make);
    }

    /**
     * Destinatário. O XSD exige UM de CNPJ/CPF/idEstrangeiro dentro de <dest>
     * (é um xs:choice): sem documento o signNFe() derruba o XML — por isso
     * validar() recusa antes de abrir o certificado. Em homologação o próprio
     * Make troca o xNome pela frase obrigatória da SEFAZ.
     */
    /**
     * `indIEDest` normalizado — 1 contribuinte, 2 isento, 9 não contribuinte.
     *
     * Vive em um lugar só porque DUAS tags dependem dele: `<dest><indIEDest>`
     * e `<ide><indFinal>`. Quando as duas regras moravam separadas, a primeira
     * lia o cadastro e a segunda olhava só o tamanho do documento — e a SEFAZ
     * rejeitava (696) toda venda para CNPJ sem IE.
     */
    private function indicadorIe(): string
    {
        $indicador = (string)($this->pedido['indicador_ie'] ?? '9');
        return in_array($indicador, ['1', '2', '9'], true) ? $indicador : '9';
    }

    private function montarDest(Make $make): void
    {
        $p = $this->pedido;
        $doc = preg_replace('/\D/', '', (string)($p['documento'] ?? ''));
        // indIEDest vem do cadastro do cliente, não é fixo: 1 = contribuinte
        // ICMS (IE vai no XML), 2 = isento, 9 = não contribuinte. Antes era '9'
        // para todo mundo, então cliente com IE cadastrada saía classificado
        // como não contribuinte.
        $indicador = $this->indicadorIe();
        $ie = preg_replace('/[^0-9A-Za-z]/', '', (string)($p['ie'] ?? ''));
        $dest = (object)[
            'xNome' => $this->limitar((string)($p['nome'] ?? ''), 60),
            'indIEDest' => $indicador,
        ];
        if ($indicador === '1' && $ie !== '') {
            $dest->IE = $ie;
        }
        if (strlen($doc) === 14) {
            $dest->CNPJ = $doc;
        } elseif (strlen($doc) === 11) {
            $dest->CPF = $doc;
        }
        $make->tagdest($dest);

        // A SEFAZ recusa a NF-e sem <enderDest> (rejeição 726). O endereço do
        // destinatário vem do mesmo bloco que a tela chama de "entrega": é o
        // único lugar do contrato que já carrega os campos do TLocal, inclusive
        // o cMun (IBGE) que o cadastro de contatos não guarda. Sem ele a
        // validação recusa antes de abrir o certificado; com ele, o endereço
        // alimenta <dest>/<enderDest> — e só ele (não há grupo <entrega>).
        $e = $this->extras['entrega'] ?? null;
        if (is_array($e) && $e !== []) {
            $cep = preg_replace('/\D/', '', (string)($e['cep'] ?? ''));
            $make->tagenderDest((object)[
                'xLgr' => $this->limitar((string)($e['logradouro'] ?? ''), 60),
                'nro' => (string)($e['numero'] ?? ''),
                'xCpl' => ($x = $this->limitar((string)($e['complemento'] ?? ''), 60)) !== '' ? $x : null,
                'xBairro' => $this->limitar((string)($e['bairro'] ?? ''), 60),
                'cMun' => (string)($e['codigo_municipio'] ?? ''),
                'xMun' => $this->limitar((string)($e['municipio'] ?? ''), 60),
                'UF' => strtoupper((string)($e['uf'] ?? '')),
                'CEP' => strlen($cep) === 8 ? $cep : null,
            ]);
        }
    }

    /** Soma de vProd — a MESMA fórmula do tagprod, para o total fechar. */
    private function somaDosProdutos(): float
    {
        $total = 0.0;
        foreach ($this->itens as $item) {
            $qtd = (float)$item['quantidade'];
            $unit = ((float)($item['preco_cents'] ?? 0)) / 100;
            $descPct = (float)($item['desconto_pct'] ?? 0);
            $total += round($qtd * round($unit * (1 - $descPct / 100), 2), 2);
        }
        return round($total, 2);
    }

    /** transp → transporta → vol, na ordem em que o leiaute os aceita. */
    private function montarTransporte(Make $make): void
    {
        $t = $this->extras['transporte'] ?? [];
        $t = is_array($t) ? $t : [];
        // 0 = por conta do emitente, que é como o emissor anterior desta
        // instalação declara toda venda (XML autorizado nNF 4575). 9 ("sem
        // frete") só quando a operação realmente não tem transporte.
        $modFrete = (string)($t['modalidade_frete'] ?? '0');
        if (!in_array($modFrete, self::MODALIDADES_DE_FRETE, true)) {
            $modFrete = '0';
        }
        $make->tagtransp((object)['modFrete' => $modFrete]);

        $tr = $t['transportador'] ?? null;
        if (is_array($tr)) {
            $doc = preg_replace('/\D/', '', (string)($tr['documento'] ?? ''));
            $nome = trim((string)($tr['nome'] ?? ''));
            if ($nome !== '' || $doc !== '') {
                $ie = trim((string)($tr['ie'] ?? ''));
                $uf = strtoupper(trim((string)($tr['uf'] ?? '')));
                $make->tagtransporta((object)[
                    'xNome' => $nome !== '' ? $nome : null,
                    'CNPJ' => strlen($doc) === 14 ? $doc : null,
                    'CPF' => strlen($doc) === 11 ? $doc : null,
                    'IE' => $ie !== '' ? preg_replace('/\D/', '', $ie) : null,
                    'xEnder' => ($e = trim((string)($tr['endereco'] ?? ''))) !== '' ? $e : null,
                    'xMun' => ($m = trim((string)($tr['municipio'] ?? ''))) !== '' ? $m : null,
                    'UF' => preg_match('/^[A-Z]{2}$/', $uf) === 1 ? $uf : null,
                ]);
            }
        }

        $v = $t['volumes'] ?? null;
        if (!is_array($v) || $v === []) {
            return;
        }
        $vol = ['item' => 1];
        if (isset($v['quantidade'])) {
            $vol['qVol'] = (string)(int)$v['quantidade'];
        }
        foreach (['especie' => 'esp', 'marca' => 'marca', 'numeracao' => 'nVol'] as $origem => $destino) {
            $valor = trim((string)($v[$origem] ?? ''));
            if ($valor !== '') {
                $vol[$destino] = $valor;
            }
        }
        foreach (['peso_liquido_kg' => 'pesoL', 'peso_bruto_kg' => 'pesoB'] as $origem => $destino) {
            if (isset($v[$origem]) && is_numeric($v[$origem])) {
                $vol[$destino] = (float)$v[$origem];
            }
        }
        if (count($vol) > 1) {
            $make->tagvol((object)$vol);
        }
    }

    /**
     * pag → detPag (obrigatório) → cobr/dup.
     *
     * Sem `extras.cobranca` nenhuma forma de pagamento veio do pedido — a nota
     * sai com tPag 99 (outros) e xPag "Não informada", em vez de ser recusada.
     * É o padrão que mantém o fluxo de venda de pé enquanto o app não tiver
     * forma de pagamento por pedido. INFERIDO — documentado no README.
     */
    private function montarPagamento(Make $make, float $vNF): void
    {
        $cob = $this->extras['cobranca'] ?? [];
        $cob = is_array($cob) ? $cob : [];
        $parcelas = max(1, (int)($cob['parcelas'] ?? 1));
        $forma = (string)($cob['forma_pagamento'] ?? '');
        if (!in_array($forma, self::FORMAS_DE_PAGAMENTO, true)) {
            $forma = '99';
        }
        // Devolução não tem pagamento: o dinheiro volta, não entra. tPag 90 é
        // o código do leiaute para "sem pagamento", e a SEFAZ recusa a
        // finalidade 4 com forma de pagamento de venda.
        if ($this->isDevolucao()) {
            $forma = '90';
            $parcelas = 1;
        }
        $descricao = trim((string)($cob['descricao'] ?? ''));
        // indPag 0 = à vista (1 parcela), 1 = a prazo. Só existe em detPag.
        $indPag = $parcelas > 1 ? '1' : '0';

        $make->tagpag((object)['vTroco' => null]);
        $make->tagdetPag((object)[
            'indPag' => $indPag,
            'tPag' => $forma,
            // xPag SÓ existe para tPag = 99 (outros). Em qualquer outra forma
            // a SEFAZ recusa com **442 — "Descrição do pagamento não
            // permitida"**: medido em 16/11/2026 na nota 4639, que trazia
            // `forma_pagamento: 16` e a descrição "boleto vencimento …".
            'xPag' => $forma === '99'
                ? ($descricao !== '' ? mb_substr($descricao, 0, 60) : 'Não informada')
                : null,
            // tPag 90 (sem pagamento) não admite valor: a SEFAZ recusa com
            // **904** se o vPag vier com o total da nota. Zero é o que o
            // leiaute espera aqui (o campo é obrigatório, então não some).
            'vPag' => $this->moeda($this->isDevolucao() ? 0 : $vNF),
        ]);

        if ($parcelas > 1) {
            $this->montarDuplicatas(
                $make,
                $vNF,
                $parcelas,
                (string)($cob['primeiro_vencimento'] ?? ''),
                (int)($cob['dias_entre'] ?? 0)
            );
        }
    }

    /**
     * <cobr/fat> + <cobr/dup> — a fatura e uma duplicata por parcela.
     *
     * INFERIDO (sem forma de pagamento gravada por pedido, não há de onde
     * copiar): o total é dividido em N parcelas iguais de 2 casas e o resto da
     * divisão, em centavos, vai para a ÚLTIMA — é o jeito de a soma bater sem
     * quebrar a casa decimal. nDup = 3 dígitos; dVenc = 1º vencimento + i × dias.
     *
     * ─── O `<fat>` NÃO É OPCIONAL NA PRÁTICA ────────────────────────────────
     *
     * A regra anterior emitia só `<dup>`, com o argumento de que "o ERP antigo
     * não emitia e o XSD dispensa o grupo" — o XSD dispensa mesmo (`minOccurs=0`),
     * e foi por isso que o XML passou na validação de esquema. Mas a SEFAZ
     * aplica uma regra de NEGÓCIO por cima: pagamento a prazo (`indPag=1`) sem
     * o grupo Fatura é recusado com **905 — "Campos do grupo Fatura não
     * informados"**. Medido em 05/11/2026, nota 4587 desta instalação: XML
     * válido, `<cobr><dup>` presentes, e a recusa veio assim mesmo.
     *
     * O `<fat>` que a SEFAZ espera é o resumo da cobrança: número da fatura
     * (o da própria nota), valor original e líquido iguais ao total, desconto
     * zero — o desconto já está no item, não na fatura.
     */
    private function montarDuplicatas(Make $make, float $vNF, int $parcelas, string $primeiro, int $diasEntre): void
    {
        $base = $this->dataValida($primeiro)
            ? \DateTimeImmutable::createFromFormat('!Y-m-d', $primeiro)
            : false;
        if ($base === false || $diasEntre < 0) {
            return;
        }
        $totalCents = (int)round($vNF * 100);
        $porParcela = intdiv($totalCents, $parcelas);
        if ($porParcela <= 0) {
            return;
        }
        $make->tagfat((object)[
            'nFat' => (string)($this->pedido['numero_nota'] ?? ''),
            'vOrig' => $this->moeda($vNF),
            'vDesc' => '0.00',
            'vLiq' => $this->moeda($vNF),
        ]);
        $resto = $totalCents - $porParcela * $parcelas;
        for ($i = 0; $i < $parcelas; $i++) {
            $cents = $porParcela + ($i === $parcelas - 1 ? $resto : 0);
            $venc = $base->modify('+' . ($i * $diasEntre) . ' days');
            if ($venc === false) {
                continue;
            }
            $make->tagdup((object)[
                'nDup' => str_pad((string)($i + 1), 3, '0', STR_PAD_LEFT),
                'dVenc' => $venc->format('Y-m-d'),
                'vDup' => $this->moeda($cents / 100),
            ]);
        }
    }

    /** infRespTec — obrigatório desde a NT 2018.005 (rejeição 972). */
    private function montarRespTecnico(Make $make): void
    {
        $cnpj = preg_replace('/\D/', '', (string)getenv('FISCAL_RESP_TEC_CNPJ'));
        if (strlen($cnpj) !== 14) {
            return;
        }
        $make->taginfRespTec((object)[
            'CNPJ' => $cnpj,
            'xContato' => mb_substr(trim((string)getenv('FISCAL_RESP_TEC_CONTATO')), 0, 60),
            'email' => mb_substr(trim((string)getenv('FISCAL_RESP_TEC_EMAIL')), 0, 60),
            'fone' => substr(preg_replace('/\D/', '', (string)getenv('FISCAL_RESP_TEC_FONE')), 0, 11),
        ]);
    }

    /** infAdic (infAdFisco + infCpl). Só emite se houver texto. */
    private function montarAdicionais(Make $make): void
    {
        $a = $this->extras['adicionais'] ?? [];
        $a = is_array($a) ? $a : [];
        $infCpl = trim((string)($a['informacoes_complementares'] ?? ''));
        $infFisco = trim((string)($a['informacoes_fisco'] ?? ''));
        if ($infCpl === '' && $infFisco === '') {
            return;
        }
        $make->taginfAdic((object)[
            'infAdFisco' => $infFisco !== '' ? mb_substr($infFisco, 0, 2000) : null,
            'infCpl' => $infCpl !== '' ? mb_substr($infCpl, 0, 5000) : null,
        ]);
    }

    /** Dinheiro no leiaute da NF-e: ponto como separador, N casas. */
    /**
     * Percentual de redução do item (`p_red_ibs`/`p_red_cbs`).
     *
     * `null` = não informado (sem redução). `0` não reduz nada, e o `gRed` com
     * pRedAliq 0 é ruído — tratamos como "sem redução". Fora da faixa 0-99,99 é
     * erro de cadastro e vira 422 no chamador, nunca número truncado.
     */
    private function reducao(mixed $valor): ?float
    {
        if ($valor === null || $valor === '') {
            return null;
        }
        $n = (float)$valor;
        if ($n <= 0 || $n >= 100) {
            return null;
        }
        return $n;
    }

    private function moeda(float $v, int $casas = 2): string
    {
        return number_format($v, $casas, '.', '');
    }

    /**
     * UF de destino — o `extras.entrega` é obrigatório (`validar()`), então ela
     * sempre existe antes da montagem. A UF do emitente vem da config.
     */
    private function ufDestino(): string
    {
        $e = $this->extras['entrega'] ?? [];
        return strtoupper(trim((string)(is_array($e) ? ($e['uf'] ?? '') : '')));
    }

    /**
     * idDest do `<ide>`: 1 interna, 2 interestadual, 3 exterior.
     *
     * O produto vende para fora do estado (SC→PR, SC→RS…) e o campo estava
     * FIXO em '1'. Isso não é preferência: a SEFAZ compara idDest com a UF do
     * destinatário e recusa a nota quando não batem. Venda interestadual é
     * `2`, ponto — quem sabe o destino é o endereço de entrega, não uma
     * constante no código.
     */
    private function idDestino(): string
    {
        $emitente = strtoupper(trim((string)($this->config['uf'] ?? '')));
        $destino = $this->ufDestino();
        // `validar()` já exige UF de 2 letras no emitente e na entrega; sem
        // destino legível não há como afirmar interestadual, e o valor do
        // leiaute para "dentro do estado" é o único seguro.
        if (preg_match('/^[A-Z]{2}$/', $destino) !== 1) {
            return '1';
        }
        return $destino === $emitente ? '1' : '2';
    }

    /**
     * CFOP com o primeiro dígito coerente com o destino.
     *
     * 5xxx = operação dentro do estado; 6xxx = operação interestadual; o resto
     * dos dígitos descreve a operação (5102/6102 = venda de mercadoria). Com o
     * default `5102` fixo, uma venda SC→PR saía com CFOP de operação interna —
     * e a SEFAZ recusa essa combinação.
     *
     * O que muda é SÓ o primeiro dígito, e só quando ele é 5 ou 6: 1/2/3 são
     * entradas e 7 é exterior, que não são o caso desta venda e não podem ser
     * "corrigidos" por conta própria. CFOP com formato inesperado passa
     * intacto — validar formato não é papel desta função.
     */
    /**
     * CFOP da operação — saída na venda, ENTRADA na devolução.
     *
     * O cadastro guarda o CFOP de venda (5102/6102). A devolução de venda é o
     * grupo `20x` da entrada, não o `10x`: 5102 → **1202**, 6102 → **2202**
     * (1102 é compra para comercialização — a SEFAZ recusa como devolução com
     * **327**, medido em 16/11/2026). A conta é: escopo de entrada (1/2/3) +
     * "2" + os dois últimos dígitos da venda. Assim 5101 → 1201 e 5405 → 1205
     * caem no lugar sem uma tabela paralela.
     */
    private function cfopDaOperacao(string $cfop): string
    {
        $saida = $this->cfopParaDestino($cfop);
        if (!$this->isDevolucao() || strlen($saida) !== 4) {
            return $saida;
        }
        $escopo = ['5' => '1', '6' => '2', '7' => '3'][$saida[0]] ?? null;
        return $escopo === null ? $saida : $escopo . '2' . substr($saida, 2);
    }

    /** A finalidade vem no extras: 4 = devolução, ausente = venda (1). */
    private function isDevolucao(): bool
    {
        return (string)($this->extras['finalidade'] ?? '') === '4';
    }

    private function cfopParaDestino(string $cfop): string
    {
        $digitos = preg_replace('/\D/', '', $cfop);
        if (strlen((string)$digitos) !== 4) {
            return (string)$digitos;
        }
        $primeiro = $digitos[0];
        if ($primeiro !== '5' && $primeiro !== '6') {
            return $digitos;
        }
        $esperado = $this->idDestino() === '2' ? '6' : '5';
        return $esperado . substr($digitos, 1);
    }

    private function codigoUf(string $uf): string
    {
        $mapa = [
            'RO' => '11', 'AC' => '12', 'AM' => '13', 'RR' => '14', 'PA' => '15',
            'AP' => '16', 'TO' => '17', 'MA' => '21', 'PI' => '22', 'CE' => '23',
            'RN' => '24', 'PB' => '25', 'PE' => '26', 'AL' => '27', 'SE' => '28',
            'BA' => '29', 'MG' => '31', 'ES' => '32', 'RJ' => '33', 'SP' => '35',
            'PR' => '41', 'SC' => '42', 'RS' => '43', 'MS' => '50', 'MT' => '51',
            'GO' => '52', 'DF' => '53',
        ];
        $uf = strtoupper(trim($uf));
        return $mapa[$uf] ?? '';
    }

    /**
     * B3 — o detalhe técnico fica no log local, nunca na resposta.
     *
     * `getMessage()` do sped-nfe carrega corpo SOAP e caminho de arquivo; isso
     * vazava para `fiscal_events` e para a tela. A resposta é fixa por código;
     * o log recebe o motivo REDIGIDO (caminho e números longos fora).
     *
     * @return array<string,mixed>
     */
    private function falhaInterna(\Throwable $e): array
    {
        $detalhe = $e->getMessage();
        $detalhe = preg_replace('#(/[^\s:]+)+\.(pfx|pem|key)#i', '[caminho]', $detalhe) ?? '';
        $detalhe = preg_replace('/\d{20,}/', '[número]', $detalhe) ?? '';
        error_log('[fiscal-sidecar] ' . mb_substr($detalhe, 0, 300));
        return [
            'ok' => false,
            'codigo' => 'EXCECAO',
            'mensagem' => 'Falha interna no sidecar fiscal. Nada foi transmitido; o motivo está no log local.',
        ];
    }
}
