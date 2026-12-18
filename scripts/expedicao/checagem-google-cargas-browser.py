#!/usr/bin/env python3
"""Checagem Google Maps via navegador Playwright (sem API/chave) por destino.

Generaliza o runner de navegador usado na carga 88 para qualquer conjunto de
destinos exportado em JSON/JSONL. Modo relatorio, somente leitura: NAO grava no
banco, NAO chama API e NAO usa chave. O unico acesso a rede sao as paginas
publicas do Google Maps abertas pelo Chromium.

Entrada: --entrada-arquivo JSON/JSONL/CSV com destinos. Aceita o formato real
do levantamento da Fase 1 ({cargas:[{carga_id,carga_numero,destinos:[...]}]}),
listas, {destinos:[...]}, {rows:[...]} e JSONL; o CSV pode ter cabecalho ou vir
no layout sem cabecalho do levantamento (25 colunas). Cada destino deve conter
carga_id (herdado da carga pai quando aninhado), shipment_order_id, destination_id
(ou destino_id), seq, pedido_numero, empresa (ou nome/fantasia), cnpj, endereco
(ou rua/logradouro), numero, bairro, cidade, uf, cep; opcional lat/lng (ou
latitude/longitude/pino_lat/pino_lng) do pino atual. Campos extras do
levantamento sao preservados na evidencia (campos_origem).

Por destino:
- consulta o Google Maps web por empresa + cidade/UF e por endereco/rua +
  numero + CEP;
- abre a ficha do primeiro candidato que casa com o nome da empresa;
- extrai nome, endereco, coordenadas e URL final da ficha;
- grava HTML bruto e PNG de cada consulta e da ficha, com data/hora e
  SHA-256 em evidencias/ e um JSON consolidado por destino;
- classifica em confirmado | divergente | sem_ficha_google | erro, sem
  inventar pista ou coordenada.

Saida por carga em <saida>/<carga_id>/: relatorio.json, relatorio.tsv,
evidencias/ e SHA256SUMS. A retomada e idempotente: resultados concluidos
(confirmado, divergente, sem_ficha_google) sao pulados; erro e reprocessado;
--refazer forca todos.
"""
from __future__ import annotations

import argparse
import asyncio
import csv
import hashlib
import html
import io
import json
import math
import os
import re
import sys
import unicodedata
import urllib.parse
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, List, Optional, Sequence, Tuple

RESULTADOS = ("confirmado", "divergente", "sem_ficha_google", "erro")
RESULTADOS_CONCLUIDOS = ("confirmado", "divergente", "sem_ficha_google")

CAMPOS_TSV = [
    "carga_id",
    "carga_numero",
    "shipment_order_id",
    "destination_id",
    "seq",
    "pedido_numero",
    "empresa",
    "cnpj",
    "endereco",
    "consulta_executada",
    "resultado",
    "motivo",
    "nome_local",
    "endereco_local",
    "lat_google",
    "lng_google",
    "distancia_m",
    "url_final",
    "data_hora",
    "evidencia_path",
    "evidencia_sha256",
]

FONTE = "Google Maps web (www.google.com/maps/search) via navegador Playwright, sem API/chave"
METODO = "Google Maps web via navegador headless (Playwright Chromium), sem API/chave"
USER_AGENT = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/160.0.0.0 Safari/537.36"
)
GOOGLE_SEARCH_URL = "https://www.google.com/maps/search/{consulta}?hl=pt-BR&gl=br"
JS_LINKS_PLACE = """() => Array.from(document.querySelectorAll('a[href*="/maps/place/"]')).map(a => ({
  href: a.href,
  texto: (a.getAttribute('aria-label') || a.innerText || '').trim().slice(0, 220)
}))"""

CARGA_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")

# Layout sem cabecalho do levantamento.csv da Fase 1 (25 colunas, nesta ordem).
CSV_COLUNAS_LEVANTAMENTO = [
    "carga_id",
    "carga_numero",
    "carga_status",
    "seq",
    "order_id",
    "order_status",
    "shipment_order_id",
    "destino_id",
    "contato_id",
    "nome",
    "fantasia",
    "cnpj",
    "endereco",
    "numero",
    "complemento",
    "bairro",
    "cidade",
    "uf",
    "cep",
    "geo_status",
    "geo_fonte",
    "latitude",
    "longitude",
    "geo_em",
    "google_checks",
]
COORD_3D_RE = re.compile(r"!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)")
COORD_AT_RE = re.compile(r"@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)")
COORD_HTML_RE = re.compile(
    r'"latitude"\s*:\s*(-?\d+(?:\.\d+)?)\s*,\s*"longitude"\s*:\s*(-?\d+(?:\.\d+)?)'
)

STOPWORDS_EMPRESA = {
    "LTDA",
    "ME",
    "MEI",
    "EPP",
    "EIRELI",
    "CIA",
    "SA",
    "S",
    "A",
    "DE",
    "DA",
    "DO",
    "DAS",
    "DOS",
    "E",
    "COMERCIO",
    "INDUSTRIA",
    "SERVICOS",
    "SERVICO",
    "AUTO",
    "POSTO",
    "LOJA",
    "REDE",
    "GRUPO",
    "LAVACAO",
    "LAVAGEM",
    "LAVA",
    "BORRACHARIA",
    "OFICINA",
    "MECANICA",
    "ELETRICA",
    "PNEU",
    "PNEUS",
    "PECA",
    "PECAS",
    "ACESSORIOS",
    "AUTOMOTIVA",
    "CENTER",
    "MOTO",
    "MOTOS",
    "MOTOCICLETAS",
    "MATERIAIS",
    "CONSTRUCAO",
    "MERCADO",
    "MERCADINHO",
    "FARMACIA",
    "PADARIA",
    "RESTAURANTE",
    "LANCHONETE",
    "SALAO",
    "BARBEARIA",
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
    """Entrada ou argumento invalido (exit 2, sem imprimir segredo)."""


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
    s = sem_acento(normalizar_espacos(texto)).upper()
    s = re.sub(r"[^A-Z0-9/]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def sha256_bytes(dados: bytes) -> str:
    return hashlib.sha256(dados).hexdigest()


def sha256_texto(texto: str) -> str:
    return sha256_bytes(texto.encode("utf-8"))


def sha256_file(caminho: Path) -> str:
    return hashlib.sha256(caminho.read_bytes()).hexdigest()


def _escrever_bytes_atomico(caminho: Path, conteudo: bytes) -> None:
    caminho.parent.mkdir(parents=True, exist_ok=True)
    temporario = caminho.with_name(caminho.name + ".tmp")
    temporario.write_bytes(conteudo)
    os.replace(temporario, caminho)


def escrever_atomico(caminho: Path, conteudo: str) -> None:
    _escrever_bytes_atomico(caminho, conteudo.encode("utf-8"))


# ---------------------------------------------------------------------------
# Entrada JSON/JSONL e agrupamento por carga
# ---------------------------------------------------------------------------


def validar_carga_id(valor: str, origem: str = "destino") -> str:
    carga_id = str(valor or "").strip()
    if not carga_id or carga_id in (".", "..") or not CARGA_ID_RE.match(carga_id):
        raise ErroDeUso(
            f"{origem}: carga_id invalido (use letras, numeros, ponto, hifen ou sublinhado)"
        )
    return carga_id


def _preenchido(valor: Any) -> bool:
    return valor is not None and str(valor).strip() != ""


def _destino_de_objeto(
    objeto: Any,
    origem: str,
    carga_pai: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Normaliza aliases do levantamento sem descartar nenhum campo original."""
    if not isinstance(objeto, dict):
        raise ErroDeUso(f"{origem}: destino deve ser um objeto JSON")
    row = dict(objeto)
    if carga_pai:
        for campo in ("carga_id", "carga_numero", "carga_status"):
            if not _preenchido(row.get(campo)) and _preenchido(carga_pai.get(campo)):
                row[campo] = carga_pai[campo]
    if not _preenchido(row.get("destination_id")) and _preenchido(row.get("destino_id")):
        row["destination_id"] = row.get("destino_id")
    if not _preenchido(row.get("fantasia")) and _preenchido(row.get("nome_fantasia")):
        row["fantasia"] = row.get("nome_fantasia")
    if not _preenchido(row.get("empresa")):
        for alias in ("nome", "fantasia", "nome_fantasia"):
            if _preenchido(row.get(alias)):
                row["empresa"] = row.get(alias)
                break
    if not _preenchido(row.get("lat")) and _preenchido(row.get("latitude")):
        row["lat"] = row.get("latitude")
    if not _preenchido(row.get("lng")) and _preenchido(row.get("longitude")):
        row["lng"] = row.get("longitude")
    if not _preenchido(row.get("pedido_numero")):
        for alias in ("numero_pedido", "order_number", "pedido"):
            if _preenchido(row.get(alias)):
                row["pedido_numero"] = row.get(alias)
                break
    bruto = str(row.get("carga_id") or row.get("shipment_id") or "").strip()
    if not bruto:
        raise ErroDeUso(f"{origem}: destino sem carga_id")
    row["carga_id"] = validar_carga_id(bruto, origem)
    return row


def _destinos_de_carga(
    carga: Any, origem: str
) -> List[Dict[str, Any]]:
    if not isinstance(carga, dict):
        raise ErroDeUso(f"{origem}: carga deve ser um objeto JSON")
    destinos = carga.get("destinos")
    if destinos is None:
        raise ErroDeUso(f"{origem}: carga sem destinos")
    if not isinstance(destinos, list):
        raise ErroDeUso(f"{origem}: destinos deve ser uma lista")
    rotulo = origem
    numero_carga = carga.get("carga_numero")
    if _preenchido(numero_carga):
        rotulo = f"{origem} (carga_numero {numero_carga})"
    linhas: List[Dict[str, Any]] = []
    for i, item in enumerate(destinos, start=1):
        linhas.append(
            _destino_de_objeto(item, f"{rotulo} destino {i}", carga_pai=carga)
        )
    return linhas


def _extrair_lista_json(dados: Any, origem: str) -> List[Dict[str, Any]]:
    if isinstance(dados, list):
        return [_destino_de_objeto(item, origem) for item in dados]
    if isinstance(dados, dict):
        if "cargas" in dados:
            cargas = dados.get("cargas")
            if not isinstance(cargas, list):
                raise ErroDeUso(f"{origem}: 'cargas' deve ser uma lista")
            linhas: List[Dict[str, Any]] = []
            for i, carga in enumerate(cargas, start=1):
                linhas.extend(_destinos_de_carga(carga, f"{origem} carga {i}"))
            return linhas
        if isinstance(dados.get("destinos"), list):
            return [
                _destino_de_objeto(item, origem, carga_pai=dados)
                for item in dados["destinos"]
            ]
        if isinstance(dados.get("rows"), list):
            return [
                _destino_de_objeto(item, origem, carga_pai=dados)
                for item in dados["rows"]
            ]
        return [_destino_de_objeto(dados, origem)]
    raise ErroDeUso(f"{origem}: esperado JSON com lista de destinos")


def _carregar_csv(texto: str) -> List[Dict[str, Any]]:
    """Le CSV do levantamento com cabecalho ou no layout padrao sem cabecalho."""
    linhas: List[Dict[str, Any]] = []
    cabecalho: Optional[List[str]] = None
    conhecidas = set(CSV_COLUNAS_LEVANTAMENTO) | {"carga"}
    leitor = csv.reader(io.StringIO(texto))
    try:
        for campos in leitor:
            numero = leitor.line_num
            if not campos or all(not str(c).strip() for c in campos):
                continue
            if cabecalho is None:
                nomes = [str(c).strip().lower() for c in campos]
                if nomes[0] in conhecidas and len(set(nomes) & conhecidas) >= 2:
                    cabecalho = [str(c).strip() for c in campos]
                    continue
                cabecalho = list(CSV_COLUNAS_LEVANTAMENTO)
            if len(campos) != len(cabecalho):
                raise ErroDeUso(
                    f"CSV linha {numero}: esperado {len(cabecalho)} colunas, "
                    f"recebido {len(campos)}"
                )
            registro = {
                nome: (valor if str(valor).strip() != "" else None)
                for nome, valor in zip(cabecalho, campos)
            }
            linhas.append(_destino_de_objeto(registro, f"CSV linha {numero}"))
    except csv.Error as exc:
        raise ErroDeUso(f"CSV invalido na linha {leitor.line_num}: {exc}")
    return linhas


def carregar_destinos(caminho: Path) -> List[Dict[str, Any]]:
    """Le JSON (lista, cargas, destinos/rows ou objeto), JSONL ou CSV."""
    try:
        texto = caminho.read_text(encoding="utf-8-sig")
    except OSError as exc:
        raise ErroDeUso(f"nao foi possivel ler a entrada: {exc.strerror or exc}")
    if not texto.strip():
        raise ErroDeUso("entrada vazia: informe destinos em JSON/JSONL/CSV")
    if caminho.suffix.lower() == ".csv":
        destinos = _carregar_csv(texto)
        if not destinos:
            raise ErroDeUso("entrada sem destinos")
        return destinos
    try:
        dados = json.loads(texto)
    except json.JSONDecodeError:
        linhas: List[Dict[str, Any]] = []
        for numero, bruta in enumerate(texto.splitlines(), start=1):
            linha = bruta.strip()
            if not linha or linha.startswith("#"):
                continue
            try:
                objeto = json.loads(linha)
            except json.JSONDecodeError as exc:
                raise ErroDeUso(f"JSONL invalido na linha {numero}: {exc.msg}")
            linhas.extend(_extrair_lista_json(objeto, f"linha {numero}"))
        if not linhas:
            raise ErroDeUso("entrada sem destinos")
        return linhas
    destinos = _extrair_lista_json(dados, "entrada")
    if not destinos:
        raise ErroDeUso("entrada sem destinos")
    return destinos


def agrupar_por_carga(rows: Iterable[Dict[str, Any]]) -> Dict[str, List[Dict[str, Any]]]:
    grupos: Dict[str, List[Dict[str, Any]]] = {}
    for row in rows:
        grupos.setdefault(str(row["carga_id"]), []).append(row)
    return grupos


def chave_destino(row: Dict[str, Any]) -> str:
    shipment = row.get("shipment_order_id")
    destino = row.get("destination_id")
    if shipment or destino:
        if shipment and destino:
            return f"{shipment}|{destino}"
        return str(shipment or destino)
    return "|".join(
        (
            str(row.get("seq") or ""),
            normalizar(row.get("empresa")),
            normalizar(row.get("endereco")),
        )
    )


# ---------------------------------------------------------------------------
# Endereco, consultas e tokens
# ---------------------------------------------------------------------------


def _contem(texto: str, trecho: str) -> bool:
    return bool(normalizar(trecho)) and normalizar(trecho) in normalizar(texto)


def montar_endereco(row: Dict[str, Any]) -> str:
    """Monta o endereco do destino so com campos de endereco (nunca cliente)."""
    endereco = normalizar_espacos(
        row.get("endereco") or row.get("logradouro") or row.get("rua")
    )
    numero = normalizar_espacos(row.get("numero"))
    bairro = normalizar_espacos(row.get("bairro"))
    cidade = normalizar_espacos(row.get("cidade"))
    uf = normalizar_espacos(row.get("uf"))
    cep = normalizar_espacos(row.get("cep"))

    partes: List[str] = []
    if endereco:
        partes.append(endereco)
    numero_norm = normalizar(numero)
    if numero and numero_norm not in ("S N", "SN", "S/N") and not _contem(endereco, numero):
        partes.append(numero)
    if bairro and not _contem(" ".join(partes), bairro):
        partes.append(bairro)
    if cidade:
        if not _contem(" ".join(partes), cidade):
            partes.append(f"{cidade}/{uf}" if uf else cidade)
        elif uf and not _contem(" ".join(partes), uf):
            partes.append(uf)
    if cep and not _contem(" ".join(partes), cep):
        partes.append(f"CEP {cep}")
    return ", ".join(p for p in partes if p)


def rua_do_destino(row: Dict[str, Any]) -> str:
    explicita = normalizar_espacos(row.get("rua") or row.get("logradouro"))
    if explicita:
        return explicita
    endereco = normalizar_espacos(row.get("endereco"))
    if not endereco:
        return ""
    rua = endereco.split(",", 1)[0]
    for separador in (" — ", " - "):
        if separador in rua:
            rua = rua.split(separador, 1)[0]
    return rua.strip()


def montar_consultas(row: Dict[str, Any]) -> List[str]:
    """Consultas por empresa+cidade/UF e por rua/endereco + numero + CEP."""
    empresa = normalizar_espacos(row.get("empresa"))
    cidade = normalizar_espacos(row.get("cidade"))
    uf = normalizar_espacos(row.get("uf"))
    numero = normalizar_espacos(row.get("numero"))
    cep = re.sub(r"\D", "", str(row.get("cep") or "")) or normalizar_espacos(row.get("cep"))
    endereco = montar_endereco(row)
    rua = rua_do_destino(row)

    consultas: List[str] = []
    vistos = set()

    def adicionar(q: str) -> None:
        limpa = normalizar_espacos(q)
        chave = normalizar(limpa)
        if limpa and chave and chave not in vistos:
            vistos.add(chave)
            consultas.append(limpa)

    if empresa:
        adicionar(" ".join(p for p in (empresa, cidade, uf) if p))
        fantasia = normalizar_espacos(row.get("fantasia") or row.get("nome_fantasia"))
        if fantasia and normalizar(fantasia) != normalizar(empresa):
            adicionar(" ".join(p for p in (fantasia, cidade, uf) if p))

    if rua:
        partes = [rua]
        if numero and normalizar(numero) not in ("S N", "SN", "S/N") and not _contem(rua, numero):
            partes.append(numero)
        if cidade:
            partes.append(cidade)
        if uf:
            partes.append(uf)
        if cep:
            partes.append(cep)
        adicionar(" ".join(partes))

    if endereco:
        completa = endereco
        if numero and not _contem(completa, numero):
            completa = f"{completa} {numero}"
        if cep and cep not in re.sub(r"\D", "", completa):
            completa = f"{completa} CEP {cep}"
        adicionar(completa)

    return consultas


def montar_url_busca(consulta: str) -> str:
    return GOOGLE_SEARCH_URL.format(consulta=urllib.parse.quote_plus(consulta))


def tokens_empresa(empresa: str) -> List[str]:
    brutos = [
        t
        for t in normalizar(empresa).split()
        if len(t) >= 2 and any(ch.isalpha() for ch in t)
    ]
    relevantes = [t for t in brutos if len(t) >= 3 and t not in STOPWORDS_EMPRESA]
    if not relevantes:
        relevantes = [t for t in brutos if t not in STOPWORDS_EMPRESA] or brutos
    vistos: List[str] = []
    for t in relevantes:
        if t not in vistos:
            vistos.append(t)
    return vistos


def tokens_endereco(row: Dict[str, Any]) -> List[str]:
    base_txt = rua_do_destino(row) or montar_endereco(row)
    endereco = normalizar(base_txt)
    ignorar = set(STOPWORDS_ENDERECO)
    for campo in ("cidade", "uf", "bairro"):
        ignorar.update(normalizar(row.get(campo)).split())
    brutos = [
        t
        for t in endereco.split()
        if len(t) >= 3 and t.isalpha() and t not in STOPWORDS_ENDERECO
    ]
    filtrados = [t for t in brutos if t not in ignorar]
    # Se o unico token do logradouro coincide com cidade/bairro (ex.: Rua
    # Exemplo em Cidade Exemplo), nao zera a lista: o numero ainda desempata.
    usar = filtrados or brutos
    tokens: List[str] = []
    for t in usar:
        if t not in tokens:
            tokens.append(t)
    return tokens


def empresa_confere(empresa: str, descricao: str) -> float:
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


def aliases_empresa(row: Dict[str, Any]) -> List[str]:
    """Nomes usados para casar a ficha: razao social e fantasia (sem duplicar)."""
    aliases: List[str] = []
    vistos = set()
    for campo in ("empresa", "nome", "fantasia", "nome_fantasia"):
        valor = normalizar_espacos(row.get(campo))
        chave = normalizar(valor)
        if chave and chave not in vistos:
            vistos.add(chave)
            aliases.append(valor)
    return aliases


def empresa_confere_aliases(aliases: Sequence[str], descricao: str) -> float:
    melhor = 0.0
    for alias in aliases:
        ratio = empresa_confere(alias, descricao)
        if ratio > melhor:
            melhor = ratio
    return melhor


def cidade_confere(cidade: str, descricao: str) -> bool:
    if not normalizar(cidade):
        return True
    return normalizar(cidade) in normalizar(descricao)


def numero_confere(row: Dict[str, Any], descricao: str) -> bool:
    numero = normalizar(row.get("numero"))
    if not numero or numero in ("S N", "SN", "S/N"):
        return True
    desc_tokens = set(normalizar(descricao).split())
    return all(t in desc_tokens for t in numero.split())


def endereco_confere(row: Dict[str, Any], descricao: str) -> Optional[bool]:
    tokens = tokens_endereco(row)
    if not tokens:
        return None
    desc_tokens = set(normalizar(descricao).split())
    if not any(t in desc_tokens for t in tokens):
        return False
    return numero_confere(row, descricao)


# ---------------------------------------------------------------------------
# Extracao de links e ficha
# ---------------------------------------------------------------------------


def coords_de_texto(valor: str) -> Tuple[Optional[float], Optional[float]]:
    for regex in (COORD_3D_RE, COORD_AT_RE):
        m = regex.search(valor or "")
        if not m:
            continue
        try:
            lat, lng = float(m.group(1)), float(m.group(2))
        except ValueError:
            continue
        if -90 <= lat <= 90 and -180 <= lng <= 180:
            return lat, lng
    return None, None


def nome_do_href(href: str) -> str:
    m = re.search(r"/maps/place/([^/]+)/", href or "")
    return urllib.parse.unquote_plus(m.group(1)) if m else ""


def normalizar_resultados(links: Any) -> List[Dict[str, Any]]:
    if not isinstance(links, list):
        return []
    vistos = set()
    saida: List[Dict[str, Any]] = []
    for item in links:
        if not isinstance(item, dict):
            continue
        href = normalizar_espacos(item.get("href"))
        if "/maps/place/" not in href or href in vistos:
            continue
        vistos.add(href)
        lat, lng = coords_de_texto(href)
        if lat is None or lng is None:
            lat_c, lng_c = _coord(item.get("lat")), _coord(item.get("lng"))
            if lat_c is not None and lng_c is not None:
                lat, lng = lat_c, lng_c
        nome_url = normalizar_espacos(item.get("nome_url")) or nome_do_href(href)
        texto = normalizar_espacos(item.get("texto"))[:220]
        saida.append(
            {
                "href": href,
                "nome_url": nome_url,
                "texto": texto or nome_url,
                "lat": lat,
                "lng": lng,
            }
        )
    return saida


def _atributo_html(tag: str, nome: str) -> Optional[str]:
    padrao = re.compile(
        r"""\b%s\s*=\s*(?:"([^"]*)"|'([^']*)')""" % re.escape(nome),
        flags=re.I,
    )
    m = padrao.search(tag)
    if not m:
        return None
    valor = m.group(1) if m.group(1) is not None else m.group(2)
    return html.unescape(valor)


def _nome_generico(valor: str) -> bool:
    n = normalizar(valor)
    if not n:
        return True
    if n in ("GOOGLE MAPS", "GOOGLE", "MAPS", "GOOGLE MAPS PLATFORM", "GOOGLE MAPS BRASIL"):
        return True
    if n.startswith("BEFORE YOU CONTINUE TO GOOGLE MAPS"):
        return True
    if n.startswith("ANTES DE CONTINUAR PARA O GOOGLE MAPS"):
        return True
    return False


def _extrair_nome_h1(html_texto: str) -> str:
    m = re.search(r"<h1\b[^>]*>(.*?)</h1>", html_texto or "", flags=re.I | re.S)
    if not m:
        return ""
    sem_tags = re.sub(r"<[^>]+>", " ", m.group(1))
    return normalizar_espacos(html.unescape(sem_tags))


def _extrair_titulo_meta(html_texto: str) -> str:
    for tag in re.findall(r"<meta\b[^>]*>", html_texto, flags=re.I):
        prop = (_atributo_html(tag, "property") or "").lower()
        name = (_atributo_html(tag, "name") or "").lower()
        if prop in ("og:title", "twitter:title") or name in (
            "og:title",
            "twitter:title",
        ):
            m = _atributo_html(tag, "content")
            if m and not _nome_generico(_limpar_titulo(m)):
                return m
    m = re.search(r"<title[^>]*>(.*?)</title>", html_texto, flags=re.I | re.S)
    if not m:
        return ""
    titulo = html.unescape(m.group(1))
    return "" if _nome_generico(_limpar_titulo(titulo)) else titulo


def _limpar_titulo(titulo: str) -> str:
    limpo = normalizar_espacos(titulo)
    limpo = re.sub(r"\s*[-–|]\s*Google\s+Maps\s*$", "", limpo, flags=re.I)
    limpo = re.sub(r"\s*[-–|]\s*Google\s*$", "", limpo, flags=re.I)
    return limpo.strip()


def _candidato_da_pagina_place(
    url_final: str, titulo: str, texto: str
) -> Optional[Dict[str, Any]]:
    """Quando a busca redireciona direto para /maps/place/, a propria pagina e a ficha."""
    if "/maps/place/" not in (url_final or ""):
        return None
    nome_url = nome_do_href(url_final) or _limpar_titulo(titulo or "")
    lat, lng = coords_de_texto(url_final)
    corpo = normalizar_espacos(f"{_limpar_titulo(titulo or '')} {(texto or '')[:1500]}")
    return {
        "href": url_final,
        "nome_url": nome_url,
        "texto": corpo[:2000],
        "lat": lat,
        "lng": lng,
    }


def _extrair_endereco_html(html_texto: str) -> Optional[str]:
    tags = re.findall(r"<[^>]+>", html_texto or "")
    for tag in tags:
        item_id = _atributo_html(tag, "data-item-id")
        if item_id and item_id.strip().lower() == "address":
            valor = _atributo_html(tag, "aria-label")
            if valor:
                valor = re.sub(
                    r"^\s*(?:Endere[çc]o|Address)\s*:\s*", "", valor, flags=re.I
                )
                valor = normalizar_espacos(valor)
                if valor:
                    return valor
    for tag in tags:
        valor = _atributo_html(tag, "aria-label")
        if not valor:
            continue
        m = re.match(r"^\s*(?:Endere[çc]o|Address)\s*:\s*(.+)$", valor, flags=re.I | re.S)
        if m:
            return normalizar_espacos(m.group(1))
    return None


def extrair_ficha(
    html_texto: str,
    url_final: str,
    titulo: str,
    texto: str,
    href: str = "",
) -> Dict[str, Any]:
    """Extrai nome, endereco, coordenadas e URL final da ficha aberta."""
    html_seguro = html_texto or ""
    lat, lng = coords_de_texto(url_final)
    if lat is None or lng is None:
        m = COORD_HTML_RE.search(html_seguro)
        if m:
            try:
                lat_c, lng_c = float(m.group(1)), float(m.group(2))
                if -90 <= lat_c <= 90 and -180 <= lng_c <= 180:
                    lat, lng = lat_c, lng_c
            except ValueError:
                pass
    nome = ""
    for bruto in (
        _extrair_nome_h1(html_seguro),
        _extrair_titulo_meta(html_seguro),
        titulo,
    ):
        limpo = _limpar_titulo(bruto or "")
        if limpo and not _nome_generico(limpo):
            nome = limpo
            break
    if not nome:
        nome = _limpar_titulo(nome_do_href(href) or nome_do_href(url_final))
    if not nome or _nome_generico(nome):
        nome = ""
    return {
        "url_final": url_final or href,
        "titulo": normalizar_espacos(titulo),
        "nome": nome or None,
        "endereco": _extrair_endereco_html(html_seguro),
        "lat": lat,
        "lng": lng,
        "texto": normalizar_espacos(texto)[:8000],
    }


# ---------------------------------------------------------------------------
# Selecao de candidato, distancia e classificacao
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
        n = float(valor)
    except (TypeError, ValueError):
        return None
    return n if math.isfinite(n) else None


def pino_do_destino(row: Dict[str, Any]) -> Tuple[Optional[float], Optional[float]]:
    lat = _coord(row.get("lat") if row.get("lat") is not None else row.get("pino_lat"))
    lng = _coord(row.get("lng") if row.get("lng") is not None else row.get("pino_lng"))
    return lat, lng


def selecionar_melhor_candidato(
    row: Dict[str, Any], consultas: Sequence[Dict[str, Any]]
) -> Optional[Dict[str, Any]]:
    """Escolhe o lugar do Google que casa com a empresa ou fantasia (nunca POI/cliente)."""
    aliases = aliases_empresa(row)
    if not aliases:
        return None
    cidade = normalizar_espacos(row.get("cidade"))
    vistos = set()
    melhor: Optional[Dict[str, Any]] = None
    melhor_chave: Optional[Tuple[Any, ...]] = None
    for reg in consultas:
        for item in reg.get("resultados") or []:
            href = str(item.get("href") or "")
            if not href or href in vistos or "/maps/place/" not in href:
                continue
            vistos.add(href)
            nome_url = str(item.get("nome_url") or nome_do_href(href))
            texto = str(item.get("texto") or "")
            alvo = f"{nome_url} {texto}"
            ratio = empresa_confere_aliases(aliases, alvo)
            if ratio <= 0:
                continue
            addr = endereco_confere(row, alvo)
            chave = (
                1 if cidade_confere(cidade, alvo) else 0,
                1 if addr is True else 0,
                1 if addr is not False else 0,
                round(ratio, 3),
            )
            if melhor is None or melhor_chave is None or chave > melhor_chave:
                lat, lng = item.get("lat"), item.get("lng")
                if lat is None or lng is None:
                    lat, lng = coords_de_texto(href)
                melhor = {
                    "href": href,
                    "nome_url": nome_url,
                    "texto": texto,
                    "lat": _coord(lat),
                    "lng": _coord(lng),
                    "consulta": reg.get("consulta"),
                    "empresa_ratio": round(ratio, 3),
                }
                melhor_chave = chave
    return melhor


def _resultado_base(resultado: str, motivo: str) -> Dict[str, Any]:
    return {
        "resultado": resultado,
        "motivo": motivo,
        "nome_local": None,
        "endereco_local": None,
        "lat_google": None,
        "lng_google": None,
        "distancia_m": None,
        "url_final": None,
        "consulta_achado": None,
    }


def _resultado_com_ficha(
    resultado: str,
    motivo: str,
    ficha: Dict[str, Any],
    candidato: Dict[str, Any],
    distancia: Optional[float],
) -> Dict[str, Any]:
    return {
        "resultado": resultado,
        "motivo": motivo,
        "nome_local": ficha.get("nome") or candidato.get("nome_url"),
        "endereco_local": ficha.get("endereco"),
        "lat_google": ficha.get("lat"),
        "lng_google": ficha.get("lng"),
        "distancia_m": round(distancia, 1) if distancia is not None else None,
        "url_final": ficha.get("url_final"),
        "consulta_achado": candidato.get("consulta"),
    }


def classificar_resultado(
    row: Dict[str, Any],
    consultas: Sequence[Dict[str, Any]],
    candidato: Optional[Dict[str, Any]],
    ficha: Optional[Dict[str, Any]],
    erro_ficha: Optional[str],
    tolerancia_m: float,
) -> Dict[str, Any]:
    sucessos = [c for c in consultas if not c.get("erro")]
    erros = [c for c in consultas if c.get("erro")]
    if not consultas or not sucessos:
        detalhe = str(erros[0].get("erro")) if erros else "sem resposta do navegador"
        return _resultado_base("erro", f"falha ao consultar o Google Maps: {detalhe}")

    if candidato is None:
        if erros:
            return _resultado_base(
                "erro", "consulta parcial ao Google Maps falhou; repetir"
            )
        return _resultado_base(
            "sem_ficha_google",
            "nenhum local com o nome da empresa encontrado no Google Maps",
        )

    if erro_ficha or not ficha:
        detalhe = erro_ficha or "sem resposta do navegador"
        return _resultado_base(
            "erro", f"falha ao abrir ficha do candidato no Google Maps: {detalhe}"
        )

    if not (ficha.get("texto") or ficha.get("endereco") or ficha.get("titulo")):
        return _resultado_base(
            "erro", "ficha do Google sem conteudo ou bloqueada; repetir"
        )

    nome_ficha = normalizar_espacos(ficha.get("nome")) or str(
        candidato.get("nome_url") or ""
    )
    texto_nome = f"{nome_ficha} {ficha.get('texto') or ''}"
    if empresa_confere_aliases(aliases_empresa(row), texto_nome) <= 0:
        return _resultado_base(
            "erro",
            "ficha aberta no Google nao confirma o nome da empresa/fantasia; repetir",
        )

    endereco_ficha = ficha.get("endereco") or ""
    texto_ficha = " ".join(
        p for p in (endereco_ficha, ficha.get("texto") or "", ficha.get("titulo") or "") if p
    )
    pino_lat, pino_lng = pino_do_destino(row)
    lat_google, lng_google = ficha.get("lat"), ficha.get("lng")
    dist = None
    if pino_lat is not None and pino_lng is not None:
        dist = haversine_m(pino_lat, pino_lng, lat_google, lng_google)
    cidade = normalizar_espacos(row.get("cidade"))
    if cidade and not cidade_confere(cidade, texto_ficha):
        return _resultado_com_ficha(
            "divergente",
            "ficha do Google em cidade diferente do destino",
            ficha,
            candidato,
            dist,
        )

    confere_endereco = endereco_confere(row, texto_ficha)
    if confere_endereco is False:
        return _resultado_com_ficha(
            "divergente",
            "endereco ou numero da ficha do Google nao confere com o destino",
            ficha,
            candidato,
            dist,
        )
    if confere_endereco is None:
        return _resultado_com_ficha(
            "divergente",
            "destino sem logradouro para conferir na ficha do Google",
            ficha,
            candidato,
            dist,
        )

    if pino_lat is not None and pino_lng is not None:
        if lat_google is None or lng_google is None:
            return _resultado_com_ficha(
                "divergente",
                "coordenada da ficha do Google ausente; nao e possivel comparar com o pino atual",
                ficha,
                candidato,
                None,
            )
        if dist is None:
            return _resultado_com_ficha(
                "divergente",
                "pino atual ou coordenada Google invalidos",
                ficha,
                candidato,
                None,
            )
        if dist > tolerancia_m:
            return _resultado_com_ficha(
                "divergente",
                f"distancia de {dist:.1f} m acima da tolerancia de {tolerancia_m:g} m",
                ficha,
                candidato,
                dist,
            )
        return _resultado_com_ficha(
            "confirmado",
            "empresa, cidade, endereco e pino atual conferem com a ficha do Google",
            ficha,
            candidato,
            dist,
        )

    return _resultado_com_ficha(
        "confirmado",
        "empresa, cidade e endereco conferem com a ficha do Google (sem pino atual informado)",
        ficha,
        candidato,
        None,
    )


# ---------------------------------------------------------------------------
# Evidencias e relatorios
# ---------------------------------------------------------------------------


def _erro_curto(exc: BaseException) -> str:
    return normalizar_espacos(str(exc))[:300] or exc.__class__.__name__


def _png_bytes(valor: Any) -> Optional[bytes]:
    if valor is None:
        return None
    if isinstance(valor, bytes):
        return valor
    if isinstance(valor, (bytearray, memoryview)):
        return bytes(valor)
    try:
        return bytes(valor)
    except Exception:
        return None


async def _consultar_com_retry(
    navegador: Any,
    consulta: str,
    tentativas: int,
    pausa_s: float,
    agora: Callable[[], str],
) -> Dict[str, Any]:
    url = montar_url_busca(consulta)
    ultimo_erro = "sem resposta do navegador"
    ultima_hora = agora()
    for tentativa in range(1, max(1, tentativas) + 1):
        ultima_hora = agora()
        try:
            bruto = await navegador.consultar(url)
            if not isinstance(bruto, dict):
                raise RuntimeError("resposta invalida do navegador")
            if bruto.get("erro"):
                raise RuntimeError(str(bruto["erro"]))
            links = bruto.get("links") if "links" in bruto else bruto.get("resultados")
            html_texto = str(bruto.get("html") or "")
            url_final = str(bruto.get("url_final") or url)
            titulo = normalizar_espacos(bruto.get("titulo"))
            texto = normalizar_espacos(bruto.get("texto"))
            resultados = normalizar_resultados(links)
            direto = _candidato_da_pagina_place(url_final, titulo, texto)
            if direto is not None and not any(
                r.get("href") == direto["href"] for r in resultados
            ):
                resultados.insert(0, direto)
            return {
                "consulta": consulta,
                "url": url,
                "url_final": url_final,
                "titulo": titulo,
                "data_hora": ultima_hora,
                "tentativas": tentativa,
                "html": html_texto,
                "png": _png_bytes(bruto.get("png")),
                "resultados": resultados,
                "erro": None,
            }
        except Exception as exc:
            ultimo_erro = _erro_curto(exc)
            if tentativa < tentativas and pausa_s > 0:
                await asyncio.sleep(pausa_s)
    return {
        "consulta": consulta,
        "url": url,
        "url_final": None,
        "titulo": None,
        "data_hora": ultima_hora,
        "tentativas": max(1, tentativas),
        "html": "",
        "png": None,
        "resultados": [],
        "erro": ultimo_erro,
    }


async def _abrir_ficha_com_retry(
    navegador: Any,
    candidato: Dict[str, Any],
    tentativas: int,
    pausa_s: float,
    agora: Callable[[], str],
) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    href = str(candidato.get("href") or "")
    ultimo_erro = "sem resposta do navegador"
    for tentativa in range(1, max(1, tentativas) + 1):
        data_hora = agora()
        try:
            bruto = await navegador.abrir_ficha(href)
            if not isinstance(bruto, dict):
                raise RuntimeError("resposta invalida do navegador")
            if bruto.get("erro"):
                raise RuntimeError(str(bruto["erro"]))
            html_texto = str(bruto.get("html") or "")
            url_final = str(bruto.get("url_final") or href)
            titulo = normalizar_espacos(bruto.get("titulo"))
            texto = normalizar_espacos(bruto.get("texto"))[:8000]
            extraida = extrair_ficha(html_texto, url_final, titulo, texto, href)
            return (
                {
                    "url_final": extraida["url_final"],
                    "titulo": titulo,
                    "texto": texto,
                    "nome": extraida["nome"],
                    "endereco": extraida["endereco"],
                    "lat": extraida["lat"],
                    "lng": extraida["lng"],
                    "data_hora": data_hora,
                    "tentativas": tentativa,
                    "html": html_texto,
                    "png": _png_bytes(bruto.get("png")),
                },
                None,
            )
        except Exception as exc:
            ultimo_erro = _erro_curto(exc)
            if tentativa < tentativas and pausa_s > 0:
                await asyncio.sleep(pausa_s)
    return None, ultimo_erro


def _gravar_evidencia(
    carga_dir: Path,
    base_nome: str,
    row: Dict[str, Any],
    classificacao: Dict[str, Any],
    consultas: Sequence[Dict[str, Any]],
    candidato: Optional[Dict[str, Any]],
    ficha: Optional[Dict[str, Any]],
    erro_ficha: Optional[str],
    tolerancia_m: float,
    data_hora: str,
) -> Tuple[str, str]:
    ev_dir = carga_dir / "evidencias"
    ev_dir.mkdir(parents=True, exist_ok=True)
    consultas_ev: List[Dict[str, Any]] = []
    for i, reg in enumerate(consultas, start=1):
        item = {k: v for k, v in reg.items() if k not in ("html", "png")}
        item["resultados"] = reg.get("resultados") or []
        if not reg.get("erro"):
            html_txt = str(reg.get("html") or "")
            nome_html = f"{base_nome}-q{i}-busca.html"
            escrever_atomico(ev_dir / nome_html, html_txt)
            item["html_path"] = f"evidencias/{nome_html}"
            item["html_sha256"] = sha256_texto(html_txt)
            png = _png_bytes(reg.get("png"))
            if png is not None:
                nome_png = f"{base_nome}-q{i}-busca.png"
                _escrever_bytes_atomico(ev_dir / nome_png, png)
                item["png_path"] = f"evidencias/{nome_png}"
                item["png_sha256"] = sha256_bytes(png)
        consultas_ev.append(item)

    ficha_ev: Optional[Dict[str, Any]] = None
    if ficha is not None:
        item_ficha = {k: v for k, v in ficha.items() if k not in ("html", "png")}
        html_txt = str(ficha.get("html") or "")
        nome_html = f"{base_nome}-ficha.html"
        escrever_atomico(ev_dir / nome_html, html_txt)
        item_ficha["html_path"] = f"evidencias/{nome_html}"
        item_ficha["html_sha256"] = sha256_texto(html_txt)
        png = _png_bytes(ficha.get("png"))
        if png is not None:
            nome_png = f"{base_nome}-ficha.png"
            _escrever_bytes_atomico(ev_dir / nome_png, png)
            item_ficha["png_path"] = f"evidencias/{nome_png}"
            item_ficha["png_sha256"] = sha256_bytes(png)
        ficha_ev = item_ficha
    elif erro_ficha:
        ficha_ev = {"erro": erro_ficha}

    pino_lat, pino_lng = pino_do_destino(row)
    evidencia = {
        "fonte": FONTE,
        "metodo": METODO,
        "gerado_em": data_hora,
        "tolerancia_m": tolerancia_m,
        "carga_id": row.get("carga_id"),
        "carga_numero": row.get("carga_numero"),
        "shipment_order_id": row.get("shipment_order_id"),
        "destination_id": row.get("destination_id"),
        "seq": row.get("seq"),
        "pedido_numero": row.get("pedido_numero"),
        "empresa": normalizar_espacos(row.get("empresa")),
        "cnpj": normalizar_espacos(row.get("cnpj")) or None,
        "endereco": montar_endereco(row),
        "campos_origem": dict(row),
        "pino_atual": (
            {"lat": pino_lat, "lng": pino_lng}
            if pino_lat is not None or pino_lng is not None
            else None
        ),
        "consultas": consultas_ev,
        "candidato_aberto": candidato,
        "ficha": ficha_ev,
        "resultado": classificacao.get("resultado"),
        "motivo": classificacao.get("motivo"),
        "nome_local": classificacao.get("nome_local"),
        "endereco_local": classificacao.get("endereco_local"),
        "lat_google": classificacao.get("lat_google"),
        "lng_google": classificacao.get("lng_google"),
        "distancia_m": classificacao.get("distancia_m"),
        "url_final": classificacao.get("url_final"),
        "consulta_achado": classificacao.get("consulta_achado"),
        "data_hora": data_hora,
    }
    nome_json = f"{base_nome}.json"
    conteudo = json.dumps(evidencia, ensure_ascii=False, indent=2) + "\n"
    escrever_atomico(ev_dir / nome_json, conteudo)
    return f"evidencias/{nome_json}", sha256_texto(conteudo)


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


def escrever_sha256sums(carga_dir: Path) -> Path:
    """Cobre todos os artefatos da pasta da carga/rodada, exceto o proprio manifesto."""
    arquivos = sorted(
        p.relative_to(carga_dir).as_posix()
        for p in carga_dir.rglob("*")
        if p.is_file() and p.name != "SHA256SUMS"
    )
    linhas = [f"{sha256_file(carga_dir / rel)}  {rel}" for rel in arquivos]
    destino = carga_dir / "SHA256SUMS"
    escrever_atomico(destino, "\n".join(linhas) + ("\n" if linhas else ""))
    return destino


def _nome_base(row: Dict[str, Any]) -> str:
    try:
        seq = int(row.get("seq") or 0)
    except (TypeError, ValueError):
        seq = 0
    ident = row.get("destination_id") or row.get("shipment_order_id") or "destino"
    seguro = re.sub(r"[^A-Za-z0-9_-]+", "_", str(ident))[:48].strip("_") or "destino"
    return f"seq{seq:02d}-{seguro}"


async def processar_destino(
    row: Dict[str, Any],
    carga_id: str,
    carga_dir: Path,
    base_nome: str,
    navegador: Any,
    tolerancia_m: float,
    tentativas: int,
    pausa_s: float,
    agora: Callable[[], str],
) -> Dict[str, Any]:
    data_hora = agora()
    base: Dict[str, Any] = {
        "carga_id": carga_id,
        "carga_numero": row.get("carga_numero"),
        "shipment_order_id": row.get("shipment_order_id"),
        "destination_id": row.get("destination_id"),
        "seq": row.get("seq"),
        "pedido_numero": row.get("pedido_numero"),
        "empresa": normalizar_espacos(row.get("empresa")),
        "cnpj": normalizar_espacos(row.get("cnpj")) or None,
        "endereco": montar_endereco(row),
        "consulta_executada": "",
        "resultado": "erro",
        "motivo": "",
        "nome_local": None,
        "endereco_local": None,
        "lat_google": None,
        "lng_google": None,
        "distancia_m": None,
        "url_final": None,
        "data_hora": data_hora,
        "evidencia_path": None,
        "evidencia_sha256": None,
    }

    motivo_invalido: Optional[str] = None
    if not row.get("shipment_order_id") or not row.get("destination_id"):
        motivo_invalido = "destino sem shipment_order_id ou destination_id"
    elif not base["empresa"]:
        motivo_invalido = "destino sem nome de empresa para consulta"
    elif not (
        normalizar_espacos(row.get("endereco"))
        or normalizar_espacos(row.get("rua"))
        or normalizar_espacos(row.get("logradouro"))
    ):
        motivo_invalido = "destino sem endereco/logradouro para conferencia"

    consultas: List[Dict[str, Any]] = []
    candidato: Optional[Dict[str, Any]] = None
    ficha: Optional[Dict[str, Any]] = None
    erro_ficha: Optional[str] = None

    if motivo_invalido:
        classificacao = _resultado_base("erro", motivo_invalido)
    else:
        consultas_lista = montar_consultas(row)
        for i, consulta in enumerate(consultas_lista, start=1):
            reg = await _consultar_com_retry(
                navegador, consulta, tentativas, pausa_s, agora
            )
            consultas.append(reg)
            if pausa_s > 0 and i < len(consultas_lista):
                await asyncio.sleep(pausa_s)
        candidato = selecionar_melhor_candidato(row, consultas)
        if candidato is not None:
            ficha, erro_ficha = await _abrir_ficha_com_retry(
                navegador, candidato, tentativas, pausa_s, agora
            )
        classificacao = classificar_resultado(
            row, consultas, candidato, ficha, erro_ficha, tolerancia_m
        )

    ev_path, ev_sha = _gravar_evidencia(
        carga_dir,
        base_nome,
        row,
        classificacao,
        consultas,
        candidato,
        ficha,
        erro_ficha,
        tolerancia_m,
        data_hora,
    )
    base["resultado"] = classificacao["resultado"]
    base["motivo"] = classificacao["motivo"]
    base["nome_local"] = classificacao.get("nome_local")
    base["endereco_local"] = classificacao.get("endereco_local")
    base["lat_google"] = classificacao.get("lat_google")
    base["lng_google"] = classificacao.get("lng_google")
    base["distancia_m"] = classificacao.get("distancia_m")
    base["url_final"] = classificacao.get("url_final")
    base["consulta_executada"] = " | ".join(c["consulta"] for c in consultas)
    base["evidencia_path"] = ev_path
    base["evidencia_sha256"] = ev_sha
    return base


async def processar_carga(
    carga_id: str,
    destinos: Sequence[Dict[str, Any]],
    saida_root: Path,
    navegador: Any,
    tolerancia_m: float,
    tentativas: int,
    pausa_s: float,
    refazer: bool = False,
    agora: Callable[[], str] = agora_iso,
    rodada: Optional[str] = None,
) -> Dict[str, Any]:
    carga_dir = Path(saida_root) / carga_id
    if rodada:
        carga_dir = carga_dir / validar_carga_id(rodada, "--rodada")
    carga_dir.mkdir(parents=True, exist_ok=True)
    caminho_json = carga_dir / "relatorio.json"
    caminho_tsv = carga_dir / "relatorio.tsv"
    existentes: Dict[str, Dict[str, Any]] = {}
    gerado_em = agora()
    carga_numero = next(
        (d.get("carga_numero") for d in destinos if d.get("carga_numero") is not None),
        None,
    )
    if caminho_json.exists() and not refazer:
        try:
            anterior = json.loads(caminho_json.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            anterior = {}
        if isinstance(anterior, dict) and str(anterior.get("carga_id")) == carga_id:
            gerado_em = str(anterior.get("gerado_em") or gerado_em)
            if carga_numero is None:
                carga_numero = anterior.get("carga_numero")
            for reg in anterior.get("destinos") or []:
                if isinstance(reg, dict):
                    existentes[chave_destino(reg)] = reg

    resultados: List[Dict[str, Any]] = []
    mudou = False
    nomes_usados: Dict[str, int] = {}

    def salvar() -> None:
        relatorio = {
            "carga_id": carga_id,
            "carga_numero": carga_numero,
            "gerado_em": gerado_em,
            "tolerancia_m": tolerancia_m,
            "fonte": FONTE,
            "metodo": METODO,
            "destinos": resultados,
        }
        escrever_atomico(
            caminho_json, json.dumps(relatorio, ensure_ascii=False, indent=2) + "\n"
        )
        escrever_tsv(caminho_tsv, resultados)
        escrever_sha256sums(carga_dir)

    for row in destinos:
        chave = chave_destino(row)
        existente = existentes.get(chave)
        if existente and existente.get("resultado") in RESULTADOS_CONCLUIDOS:
            resultados.append(existente)
            continue
        base_nome = _nome_base(row)
        nomes_usados[base_nome] = nomes_usados.get(base_nome, 0) + 1
        if nomes_usados[base_nome] > 1:
            base_nome = f"{base_nome}-{nomes_usados[base_nome]}"
        processado = await processar_destino(
            row,
            carga_id,
            carga_dir,
            base_nome,
            navegador,
            tolerancia_m,
            tentativas,
            pausa_s,
            agora,
        )
        resultados.append(processado)
        existentes[chave] = processado
        mudou = True
        salvar()

    if mudou or not caminho_json.exists():
        salvar()
    elif not caminho_tsv.exists():
        escrever_tsv(caminho_tsv, resultados)
        escrever_sha256sums(carga_dir)
    elif not (carga_dir / "SHA256SUMS").exists():
        escrever_sha256sums(carga_dir)

    por_resultado = {r: 0 for r in RESULTADOS}
    for row in resultados:
        if row.get("resultado") in por_resultado:
            por_resultado[str(row["resultado"])] += 1
    return {
        "carga_id": carga_id,
        "carga_numero": carga_numero,
        "total": len(resultados),
        "por_resultado": por_resultado,
        "relatorio_json": str(caminho_json),
        "relatorio_tsv": str(caminho_tsv),
        "sha256sums": str(carga_dir / "SHA256SUMS"),
    }


async def executar(
    args: argparse.Namespace,
    navegador: Any,
    agora: Callable[[], str] = agora_iso,
) -> Dict[str, Any]:
    rows = carregar_destinos(Path(args.entrada_arquivo))
    saida = Path(args.saida)
    saida.mkdir(parents=True, exist_ok=True)
    grupos = agrupar_por_carga(rows)
    resumos: List[Dict[str, Any]] = []
    for carga_id, destinos in grupos.items():
        resumo = await processar_carga(
            carga_id=carga_id,
            destinos=destinos,
            saida_root=saida,
            navegador=navegador,
            tolerancia_m=args.tolerancia_m,
            tentativas=args.tentativas,
            pausa_s=args.pausa_s,
            refazer=args.refazer,
            agora=agora,
            rodada=getattr(args, "rodada", None),
        )
        resumos.append(resumo)
        print(
            f"carga {carga_id}: {resumo['total']} destinos {resumo['por_resultado']}",
            file=sys.stderr,
            flush=True,
        )
    return {"cargas": resumos}


# ---------------------------------------------------------------------------
# Driver Playwright (import tardio: testes nao abrem navegador nem rede)
# ---------------------------------------------------------------------------


class NavegadorPlaywright:
    """Chromium headless sem API/chave; coordenadas so das paginas do Google."""

    def __init__(
        self,
        timeout_ms: int = 45000,
        espera_ms: int = 4500,
        espera_ficha_ms: int = 5500,
        headless: bool = True,
    ) -> None:
        self.timeout_ms = timeout_ms
        self.espera_ms = espera_ms
        self.espera_ficha_ms = espera_ficha_ms
        self.headless = headless
        self._pw: Any = None
        self._browser: Any = None
        self._context: Any = None
        self._page: Any = None

    async def iniciar(self) -> None:
        try:
            from playwright.async_api import async_playwright
        except ImportError as exc:
            raise RuntimeError(
                "Playwright nao instalado no ambiente (pip install playwright && "
                "playwright install chromium)"
            ) from exc
        self._pw = await async_playwright().start()
        self._browser = await self._pw.chromium.launch(
            headless=self.headless,
            args=["--no-sandbox", "--disable-dev-shm-usage", "--lang=pt-BR"],
        )
        self._context = await self._browser.new_context(
            locale="pt-BR",
            timezone_id="America/Sao_Paulo",
            viewport={"width": 1366, "height": 900},
            user_agent=USER_AGENT,
        )
        self._page = await self._context.new_page()

    async def fechar(self) -> None:
        for objeto in (self._context, self._browser):
            if objeto is not None:
                try:
                    await objeto.close()
                except Exception:
                    pass
        if self._pw is not None:
            try:
                await self._pw.stop()
            except Exception:
                pass
        self._pw = self._browser = self._context = self._page = None

    async def consultar(self, url: str) -> Dict[str, Any]:
        page = self._page
        if page is None:
            raise RuntimeError("navegador nao iniciado")
        await page.goto(url, wait_until="domcontentloaded", timeout=self.timeout_ms)
        await page.wait_for_timeout(self.espera_ms)
        html_texto = await page.content()
        png = await page.screenshot(full_page=False)
        texto = normalizar_espacos((await page.inner_text("body"))[:4000])
        links = await page.evaluate(JS_LINKS_PLACE)
        return {
            "url_final": page.url,
            "titulo": await page.title(),
            "texto": texto,
            "html": html_texto,
            "png": png,
            "links": links,
        }

    async def abrir_ficha(self, href: str) -> Dict[str, Any]:
        page = self._page
        if page is None:
            raise RuntimeError("navegador nao iniciado")
        await page.goto(href, wait_until="domcontentloaded", timeout=self.timeout_ms)
        await page.wait_for_timeout(self.espera_ficha_ms)
        html_texto = await page.content()
        png = await page.screenshot(full_page=False)
        texto = normalizar_espacos((await page.inner_text("body"))[:8000])
        return {
            "url_final": page.url,
            "titulo": await page.title(),
            "texto": texto,
            "html": html_texto,
            "png": png,
        }


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------


def criar_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        description=(
            "Checagem Google Maps (navegador Playwright, sem API/chave) por destino "
            "de carga - modo relatorio, somente leitura."
        )
    )
    p.add_argument(
        "--entrada-arquivo",
        required=True,
        help=(
            "JSON/JSONL/CSV com destinos (aceita {cargas:[{carga_id,carga_numero,"
            "destinos:[...]}]}, aliases destino_id/nome/latitude/longitude e CSV do "
            "levantamento com ou sem cabecalho)"
        ),
    )
    p.add_argument(
        "--saida",
        required=True,
        help="diretorio-raiz das pastas por carga (relatorio, evidencias, SHA256SUMS)",
    )
    p.add_argument(
        "--tolerancia-m",
        type=float,
        default=1.0,
        help=(
            "tolerancia de distancia em metros quando o pino atual e informado; "
            "default 1 m, alinhado a regua QA (confirmado <= 1 m)"
        ),
    )
    p.add_argument(
        "--tentativas",
        type=int,
        default=2,
        help="tentativas por consulta/ficha (default 2)",
    )
    p.add_argument(
        "--pausa-s",
        type=float,
        default=0.45,
        help="pausa entre consultas/retentativas em segundos (default 0.45)",
    )
    p.add_argument(
        "--timeout-ms",
        type=int,
        default=45000,
        help="timeout de navegacao por pagina em ms (default 45000)",
    )
    p.add_argument(
        "--espera-ms",
        type=int,
        default=4500,
        help="espera apos abrir a busca em ms (default 4500)",
    )
    p.add_argument(
        "--espera-ficha-ms",
        type=int,
        default=5500,
        help="espera apos abrir a ficha em ms (default 5500)",
    )
    p.add_argument(
        "--rodada",
        default=None,
        help=(
            "subpasta propria da rodada dentro de cada carga (ex.: raw ou final); "
            "isola relatorio/evidencias/SHA256SUMS de rodadas diferentes"
        ),
    )
    p.add_argument(
        "--refazer",
        action="store_true",
        help="reprocessa todos os destinos, mesmo os ja concluidos",
    )
    return p


def _validar_args(args: argparse.Namespace) -> None:
    if args.tolerancia_m < 0:
        raise ErroDeUso("--tolerancia-m nao pode ser negativa")
    if args.tentativas < 1:
        raise ErroDeUso("--tentativas deve ser >= 1")
    if args.pausa_s < 0:
        raise ErroDeUso("--pausa-s nao pode ser negativa")
    if args.timeout_ms < 1 or args.espera_ms < 0 or args.espera_ficha_ms < 0:
        raise ErroDeUso("timeouts/esperas invalidos")
    if args.rodada is not None:
        validar_carga_id(args.rodada, "--rodada")


async def _main_async(args: argparse.Namespace) -> Dict[str, Any]:
    navegador = NavegadorPlaywright(
        timeout_ms=args.timeout_ms,
        espera_ms=args.espera_ms,
        espera_ficha_ms=args.espera_ficha_ms,
    )
    await navegador.iniciar()
    try:
        return await executar(args, navegador)
    finally:
        await navegador.fechar()


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = criar_parser()
    args = parser.parse_args(argv)
    try:
        _validar_args(args)
        # Valida a entrada e a saida antes de subir o Chromium: arquivo errado
        # vira exit 2 sem abrir navegador.
        carregar_destinos(Path(args.entrada_arquivo))
        Path(args.saida).mkdir(parents=True, exist_ok=True)
        resultado = asyncio.run(_main_async(args))
        print(json.dumps(resultado, ensure_ascii=False, indent=2))
        return 0
    except ErroDeUso as exc:
        print(f"erro: {exc}", file=sys.stderr)
        return 2
    except OSError as exc:
        print(f"erro: {_erro_curto(exc)}", file=sys.stderr)
        return 2
    except RuntimeError as exc:
        print(f"erro: {_erro_curto(exc)}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
