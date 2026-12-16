#!/usr/bin/env python3
"""Checagem Google Maps (web, sem API) dos destinos de cargas do Nexus.

Generaliza a checagem executada na carga 087 para qualquer organização/carga:

- seleciona destinos por `shipments` / `shipment_orders` /
  `shipment_destinations` (SQL somente leitura via SSH+psql usando env/arquivo
  seguro, sem imprimir segredo) ou por `--entrada-arquivo` JSON/JSONL;
- consulta o Google Maps web (endpoint público usado pelo mapa web, sem API e
  sem chave) por nome da empresa + endereço;
- grava, por carga, relatório JSON e TSV por destino + evidências (HTML bruto
  das consultas e JSON consolidado com hash SHA-256);
- é modo relatório: NÃO grava em produção; aplicação fica com o DevOps em
  transação única auditada e com backup próprio;
- é idempotente e retomável: destinos já concluídos são pulados, erros são
  refeitos, e `--refazer` reprocessa tudo.

Campos por destino no JSON/TSV: carga_id, shipment_order_id, destination_id,
seq, empresa, endereco, consulta_executada, resultado
(confirmado|divergente|sem_ficha_google|erro), nome_local_achado, local_achado,
lat_google, lng_google, distancia_m, data_hora, evidencia_path,
evidencia_sha256, motivo.

Nunca usa nome de cliente/POI como endereço: as consultas de endereço saem só
dos campos de endereço do destino e o casamento Google exige o nome da empresa
(com tokens distintivos, sem casar só com "cliente" ou um POI genérico).
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import html
import json
import math
import os
import re
import shlex
import subprocess
import sys
import time
import unicodedata
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, List, Optional, Sequence, Tuple

UUID_RE = re.compile(
    r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
)
GOOGLE_MAPS_URL = (
    "https://maps.google.com/maps?q={consulta}&output=embed&hl=pt-BR&z=15"
)
USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 Chrome/120 Safari/537.36"
)
FONTE = "Google Maps web (maps.google.com/maps?output=embed&hl=pt-BR), sem API"

RESULTADOS = ("confirmado", "divergente", "sem_ficha_google", "erro")
RESULTADOS_CONCLUIDOS = ("confirmado", "divergente", "sem_ficha_google")

CAMPOS_TSV = [
    "carga_id",
    "shipment_order_id",
    "destination_id",
    "seq",
    "empresa",
    "endereco",
    "consulta_executada",
    "resultado",
    "nome_local_achado",
    "local_achado",
    "lat_google",
    "lng_google",
    "distancia_m",
    "data_hora",
    "evidencia_path",
    "evidencia_sha256",
    "motivo",
]

CAMPOS_CONFIG_PADRAO = {
    "EXPEDICAO_SSH_HOST": "vps",
    "EXPEDICAO_SSH_PORT": "22",
    "EXPEDICAO_SSH_KEY": "",
    "EXPEDICAO_DB_CONTAINER": "supabase_db_selfhost",
    "EXPEDICAO_PSQL_USER": "postgres",
    "EXPEDICAO_PSQL_DB": "postgres",
}

STOPWORDS_EMPRESA = {
    "LTDA",
    "ME",
    "MEI",
    "EPP",
    "EIRELI",
    "SA",
    "S",
    "A",
    "CIA",
    "COMPANHIA",
    "DE",
    "DA",
    "DO",
    "DAS",
    "DOS",
    "E",
    "EM",
    "AUTO",
    "POSTO",
    "COMERCIO",
    "INDUSTRIA",
    "SERVICO",
    "SERVICOS",
    "REPRESENTACOES",
    "PARTICIPACOES",
}

STOPWORDS_ENDERECO = {
    "RUA",
    "R",
    "AVENIDA",
    "AV",
    "RODOVIA",
    "ROD",
    "ESTRADA",
    "EST",
    "ALAMEDA",
    "AL",
    "TRAVESSA",
    "TV",
    "MARGINAL",
    "DE",
    "DA",
    "DO",
    "DAS",
    "DOS",
    "E",
    "EM",
    "NO",
    "NA",
    "SN",
    "KM",
    "BR",
    "PR",
    "SC",
    "RS",
    "SP",
    "BRASIL",
    "CEP",
    "JARDIM",
    "JD",
    "VILA",
    "VL",
    "LINHA",
    "BAIRRO",
    "CENTRO",
    "SALA",
    "LOTE",
    "QUADRA",
    "ZONA",
    "RURAL",
}


class ErroDeUso(Exception):
    """Entrada/configuração inválida (vira exit 2, sem imprimir segredo)."""


def agora_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def normalizar_espacos(texto: Optional[Any]) -> str:
    if texto is None:
        return ""
    return re.sub(r"\s+", " ", str(texto)).strip()


def sem_acento(texto: str) -> str:
    return "".join(
        c
        for c in unicodedata.normalize("NFD", texto or "")
        if unicodedata.category(c) != "Mn"
    )


def normalizar(texto: Optional[Any]) -> str:
    """Maiúsculas sem acento, pontuação vira espaço (comparação de tokens)."""
    s = sem_acento(normalizar_espacos(texto)).upper()
    s = re.sub(r"[^A-Z0-9/]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def normalizar_rua(texto: Optional[Any]) -> str:
    return normalizar(texto).replace("/", " ")


def sha256_bytes(dados: bytes) -> str:
    return hashlib.sha256(dados).hexdigest()


def sha256_texto(texto: str) -> str:
    return sha256_bytes(texto.encode("utf-8"))


def escrever_atomico(caminho: Path, conteudo: str) -> None:
    caminho.parent.mkdir(parents=True, exist_ok=True)
    temporario = caminho.with_name(caminho.name + ".tmp")
    temporario.write_text(conteudo, encoding="utf-8")
    os.replace(temporario, caminho)


# ---------------------------------------------------------------------------
# Endereço / consultas
# ---------------------------------------------------------------------------


def montar_endereco(row: Dict[str, Any]) -> str:
    """Monta o endereço do destino SÓ com campos de endereço (nunca cliente/POI)."""
    endereco = normalizar_espacos(row.get("endereco"))
    numero = normalizar_espacos(row.get("numero"))
    complemento = normalizar_espacos(row.get("complemento"))
    bairro = normalizar_espacos(row.get("bairro"))
    cidade = normalizar_espacos(row.get("cidade"))
    uf = normalizar_espacos(row.get("uf"))
    cep = normalizar_espacos(row.get("cep"))

    partes: List[str] = []

    def contem(texto: str, trecho: str) -> bool:
        return bool(trecho) and normalizar(trecho) in normalizar(texto)

    if endereco:
        partes.append(endereco)
    numero_norm = normalizar(numero)
    if numero and numero_norm not in ("S N", "SN", "S/N") and not contem(endereco, numero):
        partes.append(numero)
    if complemento and not contem(" ".join(partes), complemento):
        partes.append(complemento)
    if bairro and not contem(" ".join(partes), bairro):
        partes.append(bairro)
    if cidade:
        if not contem(" ".join(partes), cidade):
            partes.append(f"{cidade}/{uf}" if uf else cidade)
        elif uf and not contem(" ".join(partes), uf):
            partes.append(uf)
    if cep and normalizar(cep) not in normalizar(" ".join(partes)):
        partes.append(f"CEP {cep}")
    return ", ".join(p for p in partes if p)


def rua_curta(row: Dict[str, Any]) -> str:
    endereco = montar_endereco(row)
    if not endereco:
        return ""
    return endereco.split(",")[0].strip()


def montar_consultas(row: Dict[str, Any]) -> List[str]:
    """Consultas Google Maps: empresa+cidade e endereço (nunca cliente/POI)."""
    empresa = normalizar_espacos(row.get("empresa"))
    cidade = normalizar_espacos(row.get("cidade"))
    uf = normalizar_espacos(row.get("uf"))
    endereco = montar_endereco(row)
    consultas: List[str] = []

    def adicionar(q: str) -> None:
        limpa = normalizar_espacos(q)
        if limpa and limpa not in consultas:
            consultas.append(limpa)

    if empresa:
        adicionar(" ".join(p for p in (empresa, cidade, uf) if p))
    if endereco:
        adicionar(endereco if "brasil" in normalizar(endereco) else f"{endereco} Brasil")
    rua = rua_curta(row)
    if rua and cidade:
        adicionar(f"{rua}, {cidade} - {uf}".strip())
    partes = empresa.split()
    if len(partes) > 3 and cidade:
        adicionar(" ".join(partes[:3]) + f" {cidade}")
    return consultas


def tokens_empresa(empresa: str) -> List[str]:
    brutos = [t for t in normalizar(empresa).split() if len(t) >= 2]
    relevantes = [
        t for t in brutos if len(t) >= 3 and t not in STOPWORDS_EMPRESA
    ]
    if not relevantes:
        relevantes = [t for t in brutos if t not in STOPWORDS_EMPRESA] or brutos
    vistos: List[str] = []
    for t in relevantes:
        if t not in vistos:
            vistos.append(t)
    return vistos


def tokens_endereco(row: Dict[str, Any]) -> List[str]:
    endereco = normalizar_rua(montar_endereco(row))
    ignorar = set(STOPWORDS_ENDERECO)
    for campo in ("cidade", "uf", "bairro"):
        ignorar.update(normalizar(campo and row.get(campo)).split())
    tokens = []
    for t in endereco.split():
        if len(t) < 3 or not t.isalpha() or t in ignorar:
            continue
        if t not in tokens:
            tokens.append(t)
    return tokens


def empresa_confere(empresa: str, descricao: str) -> float:
    """Fração de tokens distintivos da empresa presentes na descrição Google.

    0.0 = não confere. Exigir 50% dos tokens (ou 2+ em nomes curtos) evita
    aceitar um POI que só repete uma palavra genérica ("POSTO", "REDE").
    """
    tokens = tokens_empresa(empresa)
    if not tokens:
        return 0.0
    desc_tokens = set(normalizar(descricao).split())
    presentes = [t for t in tokens if t in desc_tokens]
    if not presentes:
        return 0.0
    ratio = len(presentes) / len(tokens)
    if ratio >= 0.5 or (len(presentes) >= 2 and len(tokens) <= 4):
        return ratio
    return 0.0


def cidade_confere(cidade: str, descricao: str) -> bool:
    if not normalizar(cidade):
        return True
    return normalizar(cidade) in normalizar(descricao)


def endereco_confere(row: Dict[str, Any], descricao: str) -> Optional[bool]:
    """True/False quando há tokens de endereço; None quando o destino não tem."""
    tokens = tokens_endereco(row)
    if not tokens:
        return None
    desc_tokens = set(normalizar(descricao).split())
    return any(t in desc_tokens for t in tokens)


def separar_local(descricao: str) -> str:
    """Parte de endereço/local da descrição do Google (nome - endereço)."""
    if " - " in descricao:
        return descricao.split(" - ", 1)[1].strip()
    return descricao.strip()


# ---------------------------------------------------------------------------
# Google Maps web (sem API)
# ---------------------------------------------------------------------------

_RE_RESULTADO_GOOGLE = re.compile(
    r'\["(0x[0-9a-fA-F]+:0x[0-9a-fA-F]+)","((?:[^"\\]|\\.)*)",'
    r"\[(-?\d+\.\d+),(-?\d+\.\d+)\],\"(\d+)\"\]"
)


def _decodificar_descricao(bruta: str) -> str:
    if "\\" not in bruta:
        return bruta
    try:
        return json.loads('"' + bruta + '"')
    except Exception:
        try:
            return bruta.encode("utf-8").decode("unicode_escape")
        except Exception:
            return bruta


def parse_google_maps_html(texto: str) -> List[Dict[str, Any]]:
    """Extrai lugares (ftid, descrição, lat/lng, cid) do HTML do embed do Maps."""
    if not texto:
        return []
    desescapado = html.unescape(texto)
    achados: List[Dict[str, Any]] = []
    vistos = set()
    for m in _RE_RESULTADO_GOOGLE.finditer(desescapado):
        ftid = m.group(1)
        if ftid in vistos:
            continue
        vistos.add(ftid)
        achados.append(
            {
                "ftid": ftid,
                "descricao": _decodificar_descricao(m.group(2)),
                "lat": float(m.group(3)),
                "lng": float(m.group(4)),
                "cid": m.group(5),
            }
        )
    return achados


class NavegadorGoogleMaps:
    """Consulta o Google Maps web sem API (endpoint público do embed).

    `abrir` é injetável nos testes para devolver fixtures/mocks sem rede. A URL
    e o HTML bruto ficam na evidência de cada consulta.
    """

    def __init__(
        self,
        abrir: Optional[Callable[[str], str]] = None,
        timeout_s: float = 25.0,
    ) -> None:
        self._abrir = abrir or self._abrir_http
        self.timeout_s = timeout_s

    def _abrir_http(self, url: str) -> str:
        req = urllib.request.Request(
            url,
            headers={
                "User-Agent": USER_AGENT,
                "Accept-Language": "pt-BR,pt;q=0.9",
            },
        )
        with urllib.request.urlopen(req, timeout=self.timeout_s) as resp:
            return resp.read().decode("utf-8", "ignore")

    def consultar(self, consulta: str) -> Dict[str, Any]:
        url = GOOGLE_MAPS_URL.format(consulta=urllib.parse.quote(consulta))
        bruto = self._abrir(url)
        return {
            "url": url,
            "html": bruto,
            "itens": parse_google_maps_html(bruto),
        }


# ---------------------------------------------------------------------------
# Distância e classificação
# ---------------------------------------------------------------------------


def haversine_m(
    lat1: Optional[float],
    lng1: Optional[float],
    lat2: Optional[float],
    lng2: Optional[float],
) -> Optional[float]:
    if None in (lat1, lng1, lat2, lng2):
        return None
    try:
        la1, lo1, la2, lo2 = float(lat1), float(lng1), float(lat2), float(lng2)
    except (TypeError, ValueError):
        return None
    if not (-90 <= la1 <= 90 and -90 <= la2 <= 90 and -180 <= lo1 <= 180 and -180 <= lo2 <= 180):
        return None
    r = 6371000.0
    p1, p2 = math.radians(la1), math.radians(la2)
    dphi = math.radians(la2 - la1)
    dl = math.radians(lo2 - lo1)
    a = math.sin(dphi / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def _coord(valor: Any) -> Optional[float]:
    if valor is None or valor == "":
        return None
    try:
        return float(valor)
    except (TypeError, ValueError):
        return None


def selecionar_melhor_candidato(
    row: Dict[str, Any], resultados_consultas: Sequence[Dict[str, Any]]
) -> Optional[Dict[str, Any]]:
    """Escolhe o lugar do Google que casa com o nome da EMPRESA (não POI/cliente)."""
    empresa = normalizar_espacos(row.get("empresa"))
    if not empresa:
        return None
    lat = _coord(row.get("lat"))
    lng = _coord(row.get("lng"))
    vistos = set()
    candidatos: List[Dict[str, Any]] = []
    for reg in resultados_consultas:
        for item in reg.get("itens") or []:
            descricao = str(item.get("descricao") or "")
            if not descricao:
                continue
            ftid = str(item.get("ftid") or "")
            chave = ftid or f"{descricao}|{item.get('lat')}|{item.get('lng')}"
            if chave in vistos:
                continue
            vistos.add(chave)
            ratio = empresa_confere(empresa, descricao)
            if ratio <= 0:
                continue
            dist = haversine_m(lat, lng, item.get("lat"), item.get("lng"))
            candidatos.append(
                {
                    "ftid": ftid,
                    "descricao": descricao,
                    "lat": _coord(item.get("lat")),
                    "lng": _coord(item.get("lng")),
                    "consulta": reg.get("consulta"),
                    "empresa_ratio": ratio,
                    "cidade_confere": cidade_confere(
                        normalizar_espacos(row.get("cidade")), descricao
                    ),
                    "endereco_confere": endereco_confere(row, descricao),
                    "distancia_m": round(dist, 1) if dist is not None else None,
                }
            )
    if not candidatos:
        return None

    def chave_ordenacao(c: Dict[str, Any]) -> Tuple[Any, ...]:
        dist = c["distancia_m"]
        return (
            1 if c["cidade_confere"] else 0,
            1 if c["endereco_confere"] is True else 0,
            1 if c["endereco_confere"] is not False else 0,
            c["empresa_ratio"],
            -(dist if dist is not None else 1e12),
        )

    melhor = candidatos[0]
    for cand in candidatos[1:]:
        if chave_ordenacao(cand) > chave_ordenacao(melhor):
            melhor = cand
    return melhor


def classificar_resultado(
    row: Dict[str, Any],
    resultados_consultas: Sequence[Dict[str, Any]],
    tolerancia_m: float,
) -> Dict[str, Any]:
    melhor = selecionar_melhor_candidato(row, resultados_consultas)
    erros = [r for r in resultados_consultas if r.get("erro")]
    sucessos = [r for r in resultados_consultas if not r.get("erro")]

    if melhor is not None:
        dist = melhor["distancia_m"]
        if not melhor["cidade_confere"]:
            resultado = "divergente"
            motivo = "Google retornou a empresa em cidade diferente do destino"
        elif melhor["endereco_confere"] is False:
            resultado = "divergente"
            motivo = "endereço do local no Google não confere com o endereço do destino"
        elif dist is None:
            resultado = "divergente"
            motivo = "pino atual ausente ou coordenada inválida"
        elif dist > tolerancia_m:
            resultado = "divergente"
            motivo = (
                f"distância de {dist:.0f} m acima da tolerância de "
                f"{tolerancia_m:.0f} m"
            )
        else:
            resultado = "confirmado"
            motivo = "empresa, endereço e pino atual conferem"
        return {
            "resultado": resultado,
            "motivo": motivo,
            "nome_local_achado": melhor["descricao"],
            "local_achado": separar_local(melhor["descricao"]),
            "lat_google": melhor["lat"],
            "lng_google": melhor["lng"],
            "distancia_m": dist,
            "consulta_achado": melhor.get("consulta"),
        }

    if not sucessos:
        detalhe = erros[0].get("erro") if erros else "sem resposta do navegador"
        return {
            "resultado": "erro",
            "motivo": f"falha ao consultar o Google Maps: {detalhe}",
            "nome_local_achado": None,
            "local_achado": None,
            "lat_google": None,
            "lng_google": None,
            "distancia_m": None,
            "consulta_achado": None,
        }
    if erros:
        return {
            "resultado": "erro",
            "motivo": "consulta parcial ao Google Maps falhou; repetir",
            "nome_local_achado": None,
            "local_achado": None,
            "lat_google": None,
            "lng_google": None,
            "distancia_m": None,
            "consulta_achado": None,
        }
    return {
        "resultado": "sem_ficha_google",
        "motivo": "nenhum local com o nome da empresa encontrado no Google Maps",
        "nome_local_achado": None,
        "local_achado": None,
        "lat_google": None,
        "lng_google": None,
        "distancia_m": None,
        "consulta_achado": None,
    }


# ---------------------------------------------------------------------------
# Entrada de destinos (arquivo ou SQL read-only)
# ---------------------------------------------------------------------------


def validar_uuid(valor: str, nome: str) -> str:
    if not valor or not UUID_RE.match(valor):
        raise ErroDeUso(f"{nome} inválido: esperado UUID")
    return valor


def _ler_linhas_de_cargas(arquivo: Path) -> List[str]:
    try:
        texto = arquivo.read_text(encoding="utf-8")
    except OSError as exc:
        raise ErroDeUso(f"não foi possível ler o arquivo de cargas: {exc}")
    cargas = []
    for linha in texto.splitlines():
        linha = linha.split("#", 1)[0].strip()
        if not linha:
            continue
        for parte in re.split(r"[,\s]+", linha):
            if parte:
                cargas.append(validar_uuid(parte, "--carga"))
    return cargas


def normalizar_cargas(args: argparse.Namespace) -> List[str]:
    cargas: List[str] = []
    for valor in args.carga or []:
        for parte in re.split(r"[,\s]+", valor.strip()):
            if parte:
                cargas.append(validar_uuid(parte, "--carga"))
    if args.cargas_arquivo:
        cargas.extend(_ler_linhas_de_cargas(Path(args.cargas_arquivo)))
    unicas: List[str] = []
    for c in cargas:
        if c not in unicas:
            unicas.append(c)
    if not unicas:
        raise ErroDeUso("informe ao menos uma carga com --carga UUID (ou --cargas-arquivo)")
    return unicas


def montar_sql(org_id: str, cargas: Sequence[str]) -> str:
    lista = ", ".join(f"'{validar_uuid(c, '--carga')}'" for c in cargas)
    return f"""
select coalesce(json_agg(json_build_object(
  'organization_id', s.organization_id,
  'carga_id', s.id,
  'carga_numero', s.numero,
  'shipment_order_id', so.id,
  'destination_id', d.id,
  'seq', so.sequencia,
  'order_id', so.order_id,
  'empresa', coalesce(nullif(btrim(c.name), ''), nullif(btrim(c.display_name), '')),
  'cnpj', c.cnpj,
  'contato_anonimizado', coalesce(c.is_anonymized, false),
  'endereco', d.endereco,
  'numero', d.numero,
  'complemento', d.complemento,
  'bairro', d.bairro,
  'cidade', d.cidade,
  'uf', d.uf,
  'cep', d.cep,
  'geo_status', d.geo_status,
  'geo_fonte', d.geo_fonte,
  'lat', d.latitude,
  'lng', d.longitude,
  'geo_em', d.geo_em
) order by s.id, so.sequencia, so.id), '[]'::json)
from public.shipments s
join public.shipment_orders so
  on so.shipment_id = s.id and so.organization_id = s.organization_id
left join public.shipment_destinations d
  on d.id = so.destination_id and d.organization_id = s.organization_id
left join public.contacts c
  on c.id = d.contact_id and c.organization_id = s.organization_id
where s.organization_id = '{validar_uuid(org_id, '--org')}'
  and s.id in ({lista});
""".strip()


def carregar_env_arquivo(caminho: Path) -> Dict[str, str]:
    """Lê KEY=VALOR de arquivo seguro; ignora comentários e chaves desconhecidas."""
    try:
        linhas = caminho.read_text(encoding="utf-8").splitlines()
    except OSError as exc:
        raise ErroDeUso(f"não foi possível ler o arquivo de ambiente: {exc}")
    valores: Dict[str, str] = {}
    for linha in linhas:
        linha = linha.strip()
        if not linha or linha.startswith("#") or "=" not in linha:
            continue
        chave, valor = linha.split("=", 1)
        chave = chave.strip()
        if chave not in CAMPOS_CONFIG_PADRAO:
            continue
        valor = valor.strip()
        if len(valor) >= 2 and valor[0] == valor[-1] and valor[0] in ("'", '"'):
            valor = valor[1:-1]
        valores[chave] = valor
    return valores


def obter_config(args: argparse.Namespace) -> Dict[str, str]:
    cfg = {chave: os.environ.get(chave, padrao) for chave, padrao in CAMPOS_CONFIG_PADRAO.items()}
    arquivo = args.env_file or os.environ.get("EXPEDICAO_ENV_FILE")
    if arquivo:
        lidos = carregar_env_arquivo(Path(arquivo))
        for chave, valor in lidos.items():
            if chave not in os.environ:
                cfg[chave] = valor
    for chave in ("EXPEDICAO_SSH_HOST", "EXPEDICAO_DB_CONTAINER", "EXPEDICAO_PSQL_USER", "EXPEDICAO_PSQL_DB"):
        if not re.match(r"^[A-Za-z0-9_.@-]+$", cfg[chave] or ""):
            raise ErroDeUso(f"configuração inválida em {chave}")
    if not re.match(r"^\d{1,5}$", cfg["EXPEDICAO_SSH_PORT"] or "") or not (1 <= int(cfg["EXPEDICAO_SSH_PORT"]) <= 65535):
        raise ErroDeUso("configuração inválida em EXPEDICAO_SSH_PORT")
    return cfg


def montar_comando_ssh(org_id: str, cargas: Sequence[str], cfg: Dict[str, str]) -> List[str]:
    sql = montar_sql(org_id, cargas)
    remoto = (
        "docker exec -e PGOPTIONS='-c default_transaction_read_only=on' "
        f"{cfg['EXPEDICAO_DB_CONTAINER']} psql -U {cfg['EXPEDICAO_PSQL_USER']} "
        f"-d {cfg['EXPEDICAO_PSQL_DB']} -X -q -At -c {shlex.quote(sql)}"
    )
    comando = [
        "ssh",
        "-o",
        "BatchMode=yes",
        "-o",
        "ConnectTimeout=10",
        "-p",
        cfg["EXPEDICAO_SSH_PORT"],
    ]
    if cfg.get("EXPEDICAO_SSH_KEY"):
        comando.extend(["-i", cfg["EXPEDICAO_SSH_KEY"]])
    comando.extend([cfg["EXPEDICAO_SSH_HOST"], remoto])
    return comando


def consultar_destinos_db(org_id: str, cargas: Sequence[str], cfg: Dict[str, str]) -> List[Dict[str, Any]]:
    comando = montar_comando_ssh(org_id, cargas, cfg)
    try:
        proc = subprocess.run(
            comando, capture_output=True, text=True, timeout=45, check=False
        )
    except subprocess.TimeoutExpired:
        raise RuntimeError("tempo esgotado ao consultar destinos via ssh/psql")
    except OSError:
        raise RuntimeError("não foi possível executar ssh para consultar destinos")
    if proc.returncode != 0:
        # Não imprime comando nem variáveis de ambiente; stderr é só diagnóstico.
        detalhe = (proc.stderr or "").strip().splitlines()
        raise RuntimeError(
            "falha ao consultar destinos via ssh/psql"
            + (f": {detalhe[-1]}" if detalhe else f" (código {proc.returncode})")
        )
    saida = (proc.stdout or "").strip()
    if not saida:
        return []
    try:
        dados = json.loads(saida)
    except json.JSONDecodeError:
        raise RuntimeError("resposta inválida do psql ao consultar destinos")
    if not isinstance(dados, list):
        raise RuntimeError("resposta do psql não é uma lista de destinos")
    return [d for d in dados if isinstance(d, dict)]


def carregar_destinos_arquivo(
    caminho: Path, org_id: str, cargas: Sequence[str]
) -> List[Dict[str, Any]]:
    try:
        texto = caminho.read_text(encoding="utf-8")
    except OSError as exc:
        raise ErroDeUso(f"não foi possível ler --entrada-arquivo: {exc}")
    dados: Any
    try:
        dados = json.loads(texto)
    except json.JSONDecodeError:
        dados = []
        for linha in texto.splitlines():
            linha = linha.strip()
            if not linha:
                continue
            try:
                dados.append(json.loads(linha))
            except json.JSONDecodeError:
                raise ErroDeUso("--entrada-arquivo não é JSON nem JSONL válido")
    if isinstance(dados, dict):
        if isinstance(dados.get("destinos"), list):
            linhas = dados["destinos"]
        elif isinstance(dados.get("rows"), list):
            linhas = dados["rows"]
        else:
            linhas = [dados]
    elif isinstance(dados, list):
        linhas = dados
    else:
        raise ErroDeUso("--entrada-arquivo deve conter lista de destinos")
    alvo_cargas = set(cargas)
    filtradas: List[Dict[str, Any]] = []
    for item in linhas:
        if not isinstance(item, dict):
            raise ErroDeUso("linha inválida em --entrada-arquivo (esperado objeto)")
        if str(item.get("organization_id") or "") != org_id:
            continue
        carga = str(item.get("carga_id") or item.get("shipment_id") or "")
        if carga not in alvo_cargas:
            continue
        copia = dict(item)
        copia["carga_id"] = carga
        filtradas.append(copia)
    return filtradas


def agrupar_por_carga(rows: Iterable[Dict[str, Any]], cargas: Sequence[str]) -> Dict[str, List[Dict[str, Any]]]:
    grupos: Dict[str, List[Dict[str, Any]]] = {c: [] for c in cargas}
    for row in rows:
        carga = str(row.get("carga_id") or row.get("shipment_id") or "")
        if carga in grupos:
            grupos[carga].append(row)
    for carga in grupos:
        grupos[carga].sort(
            key=lambda r: (
                int(r.get("seq") or 0) if str(r.get("seq") or "").lstrip("-").isdigit() else 0,
                str(r.get("shipment_order_id") or ""),
            )
        )
    return grupos


# ---------------------------------------------------------------------------
# Processamento e evidência
# ---------------------------------------------------------------------------


def _sanitizar(valor: Any) -> str:
    return re.sub(r"[^A-Za-z0-9_-]+", "-", str(valor or "sem-id")).strip("-") or "sem-id"


def _executar_consulta_com_retry(
    navegador: Any, consulta: str, tentativas: int, pausa_s: float
) -> Dict[str, Any]:
    ultimo_erro: Optional[Exception] = None
    for tentativa in range(max(1, tentativas)):
        try:
            bruto = navegador.consultar(consulta)
            return {
                "consulta": consulta,
                "url": bruto.get("url"),
                "itens": bruto.get("itens") or [],
                "html": bruto.get("html") or "",
                "erro": None,
            }
        except Exception as exc:  # noqa: BLE001
            ultimo_erro = exc
            if tentativa + 1 < max(1, tentativas):
                time.sleep(pausa_s)
    return {
        "consulta": consulta,
        "url": GOOGLE_MAPS_URL.format(consulta=urllib.parse.quote(consulta)),
        "itens": [],
        "html": "",
        "erro": str(ultimo_erro) if ultimo_erro else "erro desconhecido",
    }


def _gravar_evidencia(
    carga_dir: Path,
    row: Dict[str, Any],
    resultado: Dict[str, Any],
    consultas: List[Dict[str, Any]],
    tolerancia_m: float,
    data_hora: str,
) -> Tuple[str, str]:
    ev_dir = carga_dir / "evidencias"
    ev_dir.mkdir(parents=True, exist_ok=True)
    seq = row.get("seq") if row.get("seq") is not None else 0
    base = f"seq{int(seq):02d}" if str(seq).lstrip("-").isdigit() else f"seq{_sanitizar(seq)}"
    base = f"{base}-{_sanitizar(row.get('shipment_order_id'))}"
    consultas_evidencia: List[Dict[str, Any]] = []
    for i, reg in enumerate(consultas, start=1):
        reg_limpo = {k: v for k, v in reg.items() if k != "html"}
        html_texto = reg.get("html") or ""
        if html_texto:
            nome_html = f"{base}-q{i}.html"
            caminho_html = ev_dir / nome_html
            escrever_atomico(caminho_html, html_texto)
            reg_limpo["html_path"] = f"evidencias/{nome_html}"
            reg_limpo["html_sha256"] = sha256_texto(html_texto)
        consultas_evidencia.append(reg_limpo)
    evidencia = {
        "organization_id": row.get("organization_id"),
        "carga_id": row.get("carga_id") or row.get("shipment_id"),
        "carga_numero": row.get("carga_numero"),
        "shipment_order_id": row.get("shipment_order_id"),
        "destination_id": row.get("destination_id"),
        "seq": row.get("seq"),
        "empresa": normalizar_espacos(row.get("empresa")),
        "endereco": montar_endereco(row),
        "pino_atual": {
            "lat": _coord(row.get("lat")),
            "lng": _coord(row.get("lng")),
            "geo_status": row.get("geo_status"),
            "geo_fonte": row.get("geo_fonte"),
        },
        "resultado": resultado["resultado"],
        "motivo": resultado["motivo"],
        "nome_local_achado": resultado.get("nome_local_achado"),
        "local_achado": resultado.get("local_achado"),
        "lat_google": resultado.get("lat_google"),
        "lng_google": resultado.get("lng_google"),
        "distancia_m": resultado.get("distancia_m"),
        "consulta_executada": " | ".join(r["consulta"] for r in consultas),
        "consultas": consultas_evidencia,
        "data_hora": data_hora,
        "tolerancia_m": tolerancia_m,
        "fonte": FONTE,
    }
    nome_json = f"{base}.json"
    caminho_json = ev_dir / nome_json
    conteudo = json.dumps(evidencia, ensure_ascii=False, indent=2) + "\n"
    escrever_atomico(caminho_json, conteudo)
    return f"evidencias/{nome_json}", sha256_bytes(conteudo.encode("utf-8"))


def processar_destino(
    row: Dict[str, Any],
    carga_id: str,
    carga_dir: Path,
    navegador: Any,
    tolerancia_m: float,
    tentativas: int,
    pausa_s: float,
) -> Dict[str, Any]:
    data_hora = agora_iso()
    base: Dict[str, Any] = {
        "carga_id": carga_id,
        "shipment_order_id": row.get("shipment_order_id"),
        "destination_id": row.get("destination_id"),
        "seq": row.get("seq"),
        "empresa": normalizar_espacos(row.get("empresa")),
        "endereco": montar_endereco(row),
        "consulta_executada": "",
        "resultado": "erro",
        "nome_local_achado": None,
        "local_achado": None,
        "lat_google": None,
        "lng_google": None,
        "distancia_m": None,
        "data_hora": data_hora,
        "evidencia_path": None,
        "evidencia_sha256": None,
        "motivo": "",
    }
    motivo_invalido: Optional[str] = None
    if not row.get("shipment_order_id") or not row.get("destination_id"):
        motivo_invalido = "pedido sem destino ou destino sem identificador"
    elif row.get("contato_anonimizado") is True:
        motivo_invalido = "contato anonimizado (LGPD): checagem nominal bloqueada"
    elif not base["empresa"]:
        motivo_invalido = "destino sem nome de empresa para consulta"
    elif not base["endereco"]:
        motivo_invalido = "destino sem endereço para conferência"

    consultas: List[Dict[str, Any]] = []
    if motivo_invalido:
        resultado = {
            "resultado": "erro",
            "motivo": motivo_invalido,
            "nome_local_achado": None,
            "local_achado": None,
            "lat_google": None,
            "lng_google": None,
            "distancia_m": None,
            "consulta_achado": None,
        }
    else:
        queries = montar_consultas(row)
        for i, consulta in enumerate(queries):
            reg = _executar_consulta_com_retry(navegador, consulta, tentativas, pausa_s)
            consultas.append(reg)
            if i + 1 < len(queries) and pausa_s > 0:
                time.sleep(pausa_s)
        resultado = classificar_resultado(row, consultas, tolerancia_m)

    base["resultado"] = resultado["resultado"]
    base["motivo"] = resultado["motivo"]
    base["nome_local_achado"] = resultado.get("nome_local_achado")
    base["local_achado"] = resultado.get("local_achado")
    base["lat_google"] = resultado.get("lat_google")
    base["lng_google"] = resultado.get("lng_google")
    base["distancia_m"] = resultado.get("distancia_m")
    base["consulta_executada"] = " | ".join(r["consulta"] for r in consultas)
    ev_path, ev_sha = _gravar_evidencia(
        carga_dir, row, resultado, consultas, tolerancia_m, data_hora
    )
    base["evidencia_path"] = ev_path
    base["evidencia_sha256"] = ev_sha
    return base


def escrever_tsv(caminho: Path, rows: Sequence[Dict[str, Any]]) -> None:
    caminho.parent.mkdir(parents=True, exist_ok=True)
    temporario = caminho.with_name(caminho.name + ".tmp")
    with temporario.open("w", encoding="utf-8", newline="") as f:
        escritor = csv.DictWriter(
            f,
            fieldnames=CAMPOS_TSV,
            delimiter="\t",
            extrasaction="ignore",
            lineterminator="\n",
        )
        escritor.writeheader()
        for row in rows:
            escritor.writerow(
                {
                    campo: "" if row.get(campo) is None else row.get(campo)
                    for campo in CAMPOS_TSV
                }
            )
    os.replace(temporario, caminho)


def processar_carga(
    org_id: str,
    carga_id: str,
    destinos: Sequence[Dict[str, Any]],
    saida_root: Path,
    navegador: Any,
    tolerancia_m: float,
    tentativas: int,
    pausa_s: float,
    refazer: bool = False,
) -> Dict[str, Any]:
    carga_dir = Path(saida_root) / carga_id
    carga_dir.mkdir(parents=True, exist_ok=True)
    caminho_json = carga_dir / "relatorio.json"
    caminho_tsv = carga_dir / "relatorio.tsv"
    existentes: Dict[str, Dict[str, Any]] = {}
    gerado_em = agora_iso()
    if caminho_json.exists() and not refazer:
        try:
            anterior = json.loads(caminho_json.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            anterior = {}
        if anterior.get("organization_id") == org_id and anterior.get("carga_id") == carga_id:
            gerado_em = str(anterior.get("gerado_em") or gerado_em)
            for row in anterior.get("destinos") or []:
                if isinstance(row, dict) and row.get("shipment_order_id"):
                    existentes[str(row["shipment_order_id"])] = row

    resultados: List[Dict[str, Any]] = []
    mudou = False

    def salvar() -> None:
        relatorio = {
            "organization_id": org_id,
            "carga_id": carga_id,
            "gerado_em": gerado_em,
            "tolerancia_m": tolerancia_m,
            "fonte": FONTE,
            "destinos": resultados,
        }
        escrever_atomico(
            caminho_json, json.dumps(relatorio, ensure_ascii=False, indent=2) + "\n"
        )
        escrever_tsv(caminho_tsv, resultados)

    for row in destinos:
        chave = str(row.get("shipment_order_id") or "")
        existente = existentes.get(chave) if chave else None
        if existente and existente.get("resultado") in RESULTADOS_CONCLUIDOS:
            resultados.append(existente)
            continue
        processado = processar_destino(
            row,
            carga_id,
            carga_dir,
            navegador,
            tolerancia_m,
            tentativas,
            pausa_s,
        )
        resultados.append(processado)
        existentes[str(processado.get("shipment_order_id") or "")] = processado
        mudou = True
        # Checkpoint após cada destino: interrupção retoma do próximo.
        salvar()

    if mudou or not caminho_json.exists():
        salvar()
    elif not caminho_tsv.exists():
        escrever_tsv(caminho_tsv, resultados)

    por_resultado = {r: 0 for r in RESULTADOS}
    for row in resultados:
        if row.get("resultado") in por_resultado:
            por_resultado[row["resultado"]] += 1
    return {
        "carga_id": carga_id,
        "total": len(resultados),
        "por_resultado": por_resultado,
        "relatorio_json": str(caminho_json),
        "relatorio_tsv": str(caminho_tsv),
    }


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------


def criar_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        description=(
            "Checagem Google Maps (web, sem API) por destino de cargas do Nexus — "
            "modo relatório, somente leitura."
        )
    )
    p.add_argument("--org", required=True, help="UUID da organização")
    p.add_argument(
        "--carga",
        action="append",
        default=[],
        help="UUID da carga (repetível ou separado por vírgula)",
    )
    p.add_argument(
        "--cargas-arquivo",
        help="arquivo texto com UUIDs de carga (um por linha ou separados por vírgula)",
    )
    p.add_argument(
        "--entrada-arquivo",
        help="JSON/JSONL de destinos já extraídos (offline/retorno); dispensa SSH/psql",
    )
    p.add_argument("--saida", required=True, help="diretório-raiz dos relatórios/evidências")
    p.add_argument("--env-file", help="arquivo KEY=VALOR com configuração SSH/psql (sem imprimir valores)")
    p.add_argument("--tolerancia-m", type=float, default=100.0, help="tolerância de distância em metros (default 100)")
    p.add_argument("--tentativas", type=int, default=2, help="tentativas por consulta ao Google (default 2)")
    p.add_argument("--intervalo-s", type=float, default=0.45, help="pausa entre consultas/retentativas (default 0.45)")
    p.add_argument("--timeout-s", type=float, default=25.0, help="timeout HTTP por consulta (default 25)")
    p.add_argument("--refazer", action="store_true", help="reprocessa todos os destinos, mesmo os já concluídos")
    return p


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = criar_parser()
    args = parser.parse_args(argv)
    try:
        org_id = validar_uuid(args.org, "--org")
        cargas = normalizar_cargas(args)
        if args.tolerancia_m < 0:
            raise ErroDeUso("--tolerancia-m não pode ser negativa")
        if args.tentativas < 1:
            raise ErroDeUso("--tentativas deve ser >= 1")
        saida = Path(args.saida)
        saida.mkdir(parents=True, exist_ok=True)

        if args.entrada_arquivo:
            rows = carregar_destinos_arquivo(Path(args.entrada_arquivo), org_id, cargas)
        else:
            cfg = obter_config(args)
            rows = consultar_destinos_db(org_id, cargas, cfg)

        grupos = agrupar_por_carga(rows, cargas)
        navegador = NavegadorGoogleMaps(timeout_s=args.timeout_s)
        resumos = []
        for carga in cargas:
            destinos = grupos.get(carga, [])
            if not destinos:
                print(f"aviso: carga {carga} sem destinos para a organização", file=sys.stderr)
            resumo = processar_carga(
                org_id=org_id,
                carga_id=carga,
                destinos=destinos,
                saida_root=saida,
                navegador=navegador,
                tolerancia_m=args.tolerancia_m,
                tentativas=args.tentativas,
                pausa_s=args.intervalo_s,
                refazer=args.refazer,
            )
            resumos.append(resumo)
            print(
                f"carga {carga}: {resumo['total']} destinos "
                f"{resumo['por_resultado']}",
                file=sys.stderr,
            )
        print(
            json.dumps(
                {"organization_id": org_id, "cargas": resumos},
                ensure_ascii=False,
                indent=2,
            )
        )
        return 0
    except ErroDeUso as exc:
        print(f"erro: {exc}", file=sys.stderr)
        return 2
    except RuntimeError as exc:
        print(f"erro: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
