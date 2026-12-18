#!/usr/bin/env python3
"""Checagem Google Maps via navegador Playwright (sem API/chave) por destino.

Generaliza o runner de navegador usado na carga 88 para qualquer conjunto de
destinos exportado em JSON/JSONL. Modo relatorio, somente leitura: NAO grava no
banco, NAO chama API e NAO usa chave. O unico acesso a rede sao as paginas
publicas do Google Maps abertas pelo Chromium.

Entrada: --entrada-arquivo JSON/JSONL com destinos contendo carga_id,
carga_numero, shipment_order_id, destination_id, seq, pedido_numero, empresa,
cnpj, endereco (ou rua/logradouro), numero, bairro, cidade, uf, cep; opcional
lat/lng (ou pino_lat/pino_lng) do pino atual.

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


def _destino_de_objeto(objeto: Any, origem: str) -> Dict[str, Any]:
    if not isinstance(objeto, dict):
        raise ErroDeUso(f"{origem}: destino deve ser um objeto JSON")
    row = dict(objeto)
    bruto = str(row.get("carga_id") or row.get("shipment_id") or "").strip()
    if not bruto:
        raise ErroDeUso(f"{origem}: destino sem carga_id")
    row["carga_id"] = validar_carga_id(bruto, origem)
    return row


def _extrair_lista_json(dados: Any, origem: str) -> List[Dict[str, Any]]:
    if isinstance(dados, list):
        itens = dados
    elif isinstance(dados, dict):
        if isinstance(dados.get("destinos"), list):
            itens = dados["destinos"]
        elif isinstance(dados.get("rows"), list):
            itens = dados["rows"]
        else:
            itens = [dados]
    else:
        raise ErroDeUso(f"{origem}: esperado JSON com lista de destinos")
    return [_destino_de_objeto(item, origem) for item in itens]


def carregar_destinos(caminho: Path) -> List[Dict[str, Any]]:
    """Le JSON (lista, objeto com destinos/rows ou objeto unico) ou JSONL."""
    try:
        texto = caminho.read_text(encoding="utf-8-sig")
    except OSError as exc:
        raise ErroDeUso(f"nao foi possivel ler a entrada: {exc.strerror or exc}")
    if not texto.strip():
        raise ErroDeUso("entrada vazia: informe destinos em JSON/JSONL")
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
            linhas.append(_destino_de_objeto(objeto, f"linha {numero}"))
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
    ident = row.get("destination_id") or row.get("shipment_order_id")
    if ident:
        return str(ident)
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
    brutos = [t for t in normalizar(empresa).split() if len(t) >= 2]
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


def _extrair_titulo_meta(html_texto: str) -> str:
    for tag in re.findall(r"<meta\b[^>]*>", html_texto, flags=re.I):
        if re.search(
            r'(?:property|name)=["\'](?:og:title|twitter:title)["\']',
            tag,
            flags=re.I,
        ):
            m = re.search(r'content=["\']([^"\']*)["\']', tag, flags=re.I)
            if m:
                return html.unescape(m.group(1))
    m = re.search(r"<title[^>]*>(.*?)</title>", html_texto, flags=re.I | re.S)
    return html.unescape(m.group(1)) if m else ""


def _limpar_titulo(titulo: str) -> str:
    limpo = normalizar_espacos(titulo)
    limpo = re.sub(r"\s*[-–|]\s*Google\s+Maps\s*$", "", limpo, flags=re.I)
    return limpo.strip()


def _extrair_endereco_html(html_texto: str) -> Optional[str]:
    for tag in re.findall(r"<[^>]*\bdata-item-id=[\"']address[\"'][^>]*>", html_texto, flags=re.I):
        m = re.search(r'aria-label=["\']([^"\']+)["\']', tag, flags=re.I)
        if not m:
            continue
        valor = html.unescape(m.group(1))
        valor = re.sub(r"^\s*(?:Endere[çc]o|Address)\s*:\s*", "", valor, flags=re.I)
        valor = normalizar_espacos(valor)
        if valor:
            return valor
    m = re.search(
        r'aria-label=["\'](?:Endere[çc]o|Address)\s*:\s*([^"\']+)["\']',
        html_texto,
        flags=re.I,
    )
    return normalizar_espacos(html.unescape(m.group(1))) if m else None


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
    nome = _limpar_titulo(_extrair_titulo_meta(html_seguro) or titulo or "")
    if not nome:
        nome = nome_do_href(href) or nome_do_href(url_final)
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
    """Escolhe o lugar do Google que casa com o nome da EMPRESA (nunca POI/cliente)."""
    empresa = normalizar_espacos(row.get("empresa"))
    if not empresa:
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
            ratio = empresa_confere(empresa, alvo)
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
    if empresa_confere(str(row.get("empresa") or ""), texto_nome) <= 0:
        return _resultado_base(
            "erro",
            "ficha aberta no Google nao confirma o nome da empresa; repetir",
        )

    endereco_ficha = ficha.get("endereco") or ""
    texto_ficha = " ".join(
        p for p in (endereco_ficha, ficha.get("texto") or "", ficha.get("titulo") or "") if p
    )
    cidade = normalizar_espacos(row.get("cidade"))
    if cidade and not cidade_confere(cidade, texto_ficha):
        return _resultado_com_ficha(
            "divergente",
            "ficha do Google em cidade diferente do destino",
            ficha,
            candidato,
            None,
        )

    confere_endereco = endereco_confere(row, texto_ficha)
    if confere_endereco is False:
        return _resultado_com_ficha(
            "divergente",
            "endereco ou numero da ficha do Google nao confere com o destino",
            ficha,
            candidato,
            None,
        )
    if confere_endereco is None:
        return _resultado_com_ficha(
            "divergente",
            "destino sem logradouro para conferir na ficha do Google",
            ficha,
            candidato,
            None,
        )

    pino_lat, pino_lng = pino_do_destino(row)
    lat_google, lng_google = ficha.get("lat"), ficha.get("lng")
    if pino_lat is not None and pino_lng is not None:
        if lat_google is None or lng_google is None:
            return _resultado_com_ficha(
                "divergente",
                "coordenada da ficha do Google ausente; nao e possivel comparar com o pino atual",
                ficha,
                candidato,
                None,
            )
        dist = haversine_m(pino_lat, pino_lng, lat_google, lng_google)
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
                f"distancia de {dist:.0f} m acima da tolerancia de {tolerancia_m:.0f} m",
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
            return {
                "consulta": consulta,
                "url": url,
                "url_final": bruto.get("url_final") or url,
                "titulo": normalizar_espacos(bruto.get("titulo")),
                "data_hora": ultima_hora,
                "tentativas": tentativa,
                "html": html_texto,
                "png": _png_bytes(bruto.get("png")),
                "resultados": normalizar_resultados(links),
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
    arquivos: List[str] = []
    for nome in ("relatorio.json", "relatorio.tsv"):
        if (carga_dir / nome).is_file():
            arquivos.append(nome)
    ev_dir = carga_dir / "evidencias"
    if ev_dir.exists():
        for caminho in sorted(ev_dir.rglob("*")):
            if caminho.is_file():
                arquivos.append(caminho.relative_to(carga_dir).as_posix())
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
) -> Dict[str, Any]:
    carga_dir = Path(saida_root) / carga_id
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
        help="JSON/JSONL com destinos (carga_id, carga_numero, shipment_order_id, destination_id, seq, pedido_numero, empresa, cnpj, endereco, numero, bairro, cidade, uf, cep)",
    )
    p.add_argument(
        "--saida",
        required=True,
        help="diretorio-raiz das pastas por carga (relatorio, evidencias, SHA256SUMS)",
    )
    p.add_argument(
        "--tolerancia-m",
        type=float,
        default=100.0,
        help="tolerancia de distancia em metros quando o pino atual e informado (default 100)",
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
