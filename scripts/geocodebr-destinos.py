#!/usr/bin/env python3
"""
BACKFILL CNEFE DOS DESTINOS — offline, no VPS, sem tocar no request.

O caminho de request continua OSM (Nominatim -> Photon -> cidade/bairro). Este
script é a janela de manutenção para os destinos que ficaram sem coordenada
precisa: lê a base CNEFE 2022 do IBGE pelo `geocodebr` (Ipea), grava
`geo_fonte = cnefe:numero_aproximado` (ou `cnefe:logradouro`) e nunca inventa
ponto quando o CNEFE não acha — nesse caso o destino fica para pino manual.

Primeira execução baixa ~1,2 GB de cache do CNEFE (uma vez). Depois é local e
sem limite de consultas. Não é chamado por rota nenhuma.

Uso (no VPS, a partir da raiz do repo):

  python -m pip install geocodebr
  python scripts/geocodebr-destinos.py --org <organization_id> --dry-run
  python scripts/geocodebr-destinos.py --org <organization_id> --executar
  python scripts/geocodebr-destinos.py --org <organization_id> --provar 9ee370a7

Flags:
  --org <uuid>          organização alvo (obrigatória para executar)
  --todas               executa em todas as organizações (explícito)
  --dry-run             default: só conta e mostra a amostra, não baixa CNEFE
  --executar            geocodifica e grava
  --provar <id|prefixo> imprime o estado do destino (aceita prefixo)
  --limite <n>          máximo de destinos nesta rodada
  --lote <n>            destinos por chamada ao geocodebr (default 200)
  --cache <dir>         pasta do cache CNEFE (default ~/.cache/geocodebr)
  --revisar-cnefe       refaz também quem já tem geo_fonte cnefe:*
  --intervalo-ms <n>    pausa entre PATCHes (default 0; o geocodebr é local)

Requisitos de ambiente (os mesmos do app):
  NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
  (o script só usa REST; a service key não é impressa em log)
"""
from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable
from urllib.parse import quote

import requests

CHUNK = 100
PAGINA = 1000
FONTES_APROXIMADAS = (
    "nominatim",
    "nominatim:rua",
    "nominatim:bairro",
    "nominatim:cidade",
    "photon:rua",
    "photon:bairro",
    "photon:cidade",
)
PRECISOES_ACEITAS = ("numero", "numero_aproximado", "logradouro")


def env(nome: str) -> str:
    valor = (os.environ.get(nome) or "").strip()
    if not valor:
        raise SystemExit(f"Falta {nome} no ambiente.")
    return valor


def supabase_url() -> str:
    return env("NEXT_PUBLIC_SUPABASE_URL").rstrip("/")


def headers() -> dict[str, str]:
    chave = env("SUPABASE_SERVICE_ROLE_KEY")
    return {
        "apikey": chave,
        "Authorization": f"Bearer {chave}",
        "Accept": "application/json",
        "Content-Type": "application/json",
    }


def get(path: str, params: dict[str, str] | None = None) -> list[dict[str, Any]]:
    resposta = requests.get(
        f"{supabase_url()}/rest/v1/{path}",
        headers=headers(),
        params=params or {},
        timeout=60,
    )
    if resposta.status_code >= 300:
        raise RuntimeError(f"GET {path} -> {resposta.status_code}: {resposta.text[:300]}")
    return resposta.json()


def get_paginado(path: str, params: dict[str, str] | None = None) -> list[dict[str, Any]]:
    saida: list[dict[str, Any]] = []
    deslocamento = 0
    base = dict(params or {})
    while True:
        pagina = get(path, {**base, "limit": str(PAGINA), "offset": str(deslocamento)})
        saida.extend(pagina)
        if len(pagina) < PAGINA:
            break
        deslocamento += PAGINA
    return saida


def patch_destino(destino: dict[str, Any], valores: dict[str, Any]) -> None:
    resposta = requests.patch(
        f"{supabase_url()}/rest/v1/shipment_destinations",
        headers={**headers(), "Prefer": "return=minimal"},
        params={
            "id": f"eq.{destino['id']}",
            "organization_id": f"eq.{destino['organization_id']}",
        },
        data=json.dumps(valores),
        timeout=60,
    )
    if resposta.status_code >= 300:
        raise RuntimeError(
            f"PATCH destino {destino['id']} -> {resposta.status_code}: {resposta.text[:300]}"
        )


def chunks(lista: list[str], tamanho: int = CHUNK) -> Iterable[list[str]]:
    for i in range(0, len(lista), tamanho):
        yield lista[i : i + tamanho]


def carregar_destinos(org: str | None) -> list[dict[str, Any]]:
    """Destinos de cargas ABERTAS — a mesma janela do backfill TS."""
    params_cargas = {"select": "id", "finished_at": "is.null"}
    if org:
        params_cargas["organization_id"] = f"eq.{org}"
    cargas = get_paginado("shipments", params_cargas)
    ids_cargas = [c["id"] for c in cargas if c.get("id")]
    if not ids_cargas:
        return []

    ids_destinos: set[str] = set()
    for grupo in chunks(ids_cargas):
        ordens = get_paginado(
            "shipment_orders",
            {
                "select": "destination_id",
                "destination_id": "not.is.null",
                "shipment_id": f"in.({','.join(grupo)})",
            },
        )
        for ordem in ordens:
            if ordem.get("destination_id"):
                ids_destinos.add(ordem["destination_id"])
    if not ids_destinos:
        return []

    destinos: list[dict[str, Any]] = []
    for grupo in chunks(sorted(ids_destinos)):
        consulta = {
            "select": (
                "id,organization_id,endereco,numero,complemento,bairro,cidade,uf,cep,"
                "latitude,longitude,geo_status,geo_fonte,geo_precisao_m,geo_em"
            ),
            "id": f"in.({','.join(grupo)})",
        }
        if org:
            consulta["organization_id"] = f"eq.{org}"
        destinos.extend(get_paginado("shipment_destinations", consulta))
    return destinos


def partes_do_destino(destino: dict[str, Any]) -> dict[str, str | None]:
    """Partes do endereço do snapshot; a linha 'RUA X, 100 — BAIRRO, CIDADE/UF, CEP' ajuda."""
    linha = (destino.get("endereco") or "").strip()
    partes_linha = re.split(r"\s*[—–]\s*", linha, maxsplit=1)
    esquerda = partes_linha[0].strip()
    direita = partes_linha[1].strip() if len(partes_linha) > 1 else ""

    cidade = (destino.get("cidade") or "").strip() or None
    uf = (destino.get("uf") or "").strip().upper() or None
    bairro = (destino.get("bairro") or "").strip() or None
    cep = (destino.get("cep") or "").strip() or None
    numero = (destino.get("numero") or "").strip() or None

    if direita:
        for segmento in [s.strip() for s in direita.split(",") if s.strip()]:
            achado = re.match(r"^(.+?)\s*[/-]\s*([A-Za-z]{2})$", segmento)
            if achado and not cidade:
                cidade = achado.group(1).strip()
                uf = achado.group(2).upper()
            elif re.fullmatch(r"\d{5}-?\d{3}", segmento):
                cep = cep or segmento
            elif not cidade and not bairro:
                bairro = segmento

    # "RODOVIA SC-477, 892" — o número colado no fim vale se não veio no campo.
    if not numero:
        colado = re.search(r",\s*(\d{1,6})\s*$", esquerda)
        if colado:
            numero = colado.group(1)
    logradouro = re.sub(r",\s*\d{1,6}\s*$", "", esquerda).strip() or None
    return {
        "logradouro": logradouro,
        "numero": numero,
        "bairro": bairro,
        "cidade": cidade,
        "uf": uf,
        "cep": cep,
    }


def motivo_sem_cnefe(partes: dict[str, str | None]) -> str | None:
    faltando = []
    if not partes.get("logradouro"):
        faltando.append("logradouro")
    if not partes.get("cidade"):
        faltando.append("município")
    if not partes.get("uf"):
        faltando.append("UF")
    return f"faltam: {', '.join(faltando)}" if faltando else None


def precisa_processar(destino: dict[str, Any], revisar_cnefe: bool) -> bool:
    fonte = (destino.get("geo_fonte") or "").strip()
    if fonte.startswith("cnefe:") and not revisar_cnefe:
        return False
    if fonte == "nominatim:numero":
        return False
    if destino.get("latitude") is None or destino.get("longitude") is None:
        return True
    return fonte in FONTES_APROXIMADAS or destino.get("geo_status") != "ok"


def imprimir_destino(destino: dict[str, Any], rotulo: str) -> bool:
    ok = (
        destino.get("latitude") is not None
        and destino.get("longitude") is not None
        and str(destino.get("geo_fonte") or "").startswith(("cnefe:", "nominatim:numero"))
    )
    print(
        f"{rotulo}: {destino['id']} | {destino.get('endereco') or '(sem endereço)'}\n"
        f"  lat/lng: {destino.get('latitude')}/{destino.get('longitude')} | "
        f"geo_status: {destino.get('geo_status')} | fonte: {destino.get('geo_fonte')} | "
        f"precisao_m: {destino.get('geo_precisao_m')} | em: {destino.get('geo_em')} | "
        f"{'PASS' if ok else 'FAIL (sem coordenada CNEFE ainda)'}"
    )
    return ok


def encontrar_por_prefixo(destinos: list[dict[str, Any]], prefixo: str) -> dict[str, Any] | None:
    return next(
        (d for d in destinos if d.get("id") == prefixo or str(d.get("id", "")).startswith(prefixo)),
        None,
    )


def resumo_por_fonte(destinos: list[dict[str, Any]]) -> dict[str, int]:
    saida: dict[str, int] = {}
    for destino in destinos:
        chave = str(destino.get("geo_fonte") or "(sem fonte)")
        saida[chave] = saida.get(chave, 0) + 1
    return dict(sorted(saida.items(), key=lambda kv: (-kv[1], kv[0])))


def executar_geocodebr(destinos: list[dict[str, Any]], cache: str, lote: int) -> list[dict[str, Any]]:
    try:
        import polars as pl
        from geocodebr import definir_campos, definir_pasta_cache, geocode
    except ImportError as erro:
        raise SystemExit(
            "geocodebr não está instalado. Rode: python -m pip install geocodebr\n"
            f"Detalhe: {erro}"
        )

    Path(cache).expanduser().mkdir(parents=True, exist_ok=True)
    definir_pasta_cache(str(Path(cache).expanduser()), verboso=False)
    campos = definir_campos(
        estado="estado",
        municipio="municipio",
        logradouro="logradouro",
        numero="numero",
        cep="cep",
        localidade="localidade",
    )

    resultados: list[dict[str, Any]] = []
    for inicio in range(0, len(destinos), lote):
        grupo = destinos[inicio : inicio + lote]
        tabela = pl.DataFrame(
            {
                "id": [d["id"] for d in grupo],
                "logradouro": [partes_do_destino(d)["logradouro"] for d in grupo],
                "numero": [partes_do_destino(d)["numero"] for d in grupo],
                "cep": [partes_do_destino(d)["cep"] for d in grupo],
                "localidade": [partes_do_destino(d)["bairro"] for d in grupo],
                "municipio": [partes_do_destino(d)["cidade"] for d in grupo],
                "estado": [partes_do_destino(d)["uf"] for d in grupo],
            }
        )
        print(f"  … geocodebr {inicio + len(grupo)}/{len(destinos)}")
        tabela_geo = geocode(
            enderecos=tabela,
            campos_endereco=campos,
            resultado_completo=True,
            resolver_empates=True,
            verboso=False,
        )
        resultados.extend(tabela_geo.to_pandas().to_dict(orient="records"))
    return resultados


def main() -> int:
    parser = argparse.ArgumentParser(description="Backfill CNEFE dos destinos (offline).")
    parser.add_argument("--org")
    parser.add_argument("--todas", action="store_true")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--executar", action="store_true")
    parser.add_argument("--provar")
    parser.add_argument("--limite", type=int, default=0)
    parser.add_argument("--lote", type=int, default=200)
    parser.add_argument("--cache", default=os.environ.get("GEOCODEBR_CACHE_DIR", "~/.cache/geocodebr"))
    parser.add_argument("--revisar-cnefe", action="store_true")
    parser.add_argument("--intervalo-ms", type=int, default=0)
    args = parser.parse_args()

    org = (args.org or "").strip() or None
    if args.executar and not org and not args.todas:
        print("Execução exige --org <uuid> (ou --todas, consciente).", file=sys.stderr)
        return 2
    if args.dry_run and args.executar:
        print("Use --dry-run OU --executar, não os dois.", file=sys.stderr)
        return 2

    destinos = carregar_destinos(org)
    if args.provar:
        achado = encontrar_por_prefixo(destinos, args.provar)
        if not achado:
            print(f"Destino {args.provar} não encontrado nas cargas abertas.", file=sys.stderr)
            return 2
        imprimir_destino(achado, "PROVA (antes)")

    sem_coord = [d for d in destinos if d.get("latitude") is None or d.get("longitude") is None]
    aproximados = [
        d for d in destinos if (d.get("geo_fonte") or "") in FONTES_APROXIMADAS
    ]
    candidatos = [d for d in destinos if precisa_processar(d, args.revisar_cnefe)]
    sem_partes = [(d, motivo_sem_cnefe(partes_do_destino(d))) for d in candidatos]
    sem_partes = [(d, motivo) for d, motivo in sem_partes if motivo]
    if args.limite > 0:
        candidatos = candidatos[: args.limite]

    print("── backfill CNEFE dos destinos ───────────────────────────")
    print(f"modo: {'EXECUTAR' if args.executar else 'dry-run'}")
    print(f"organização: {org or ('todas' if args.todas else 'todas (dry-run)')}")
    print(f"destinos em cargas abertas: {len(destinos)}")
    print(f"sem coordenada: {len(sem_coord)} | aproximados: {len(aproximados)} | candidatos: {len(candidatos)}")
    print("por fonte atual:")
    for fonte, quantidade in resumo_por_fonte(destinos).items():
        print(f"  {fonte}: {quantidade}")
    if sem_partes:
        print(f"sem logradouro/município/UF (não vão ao CNEFE): {len(sem_partes)}")
        for destino, motivo in sem_partes[:10]:
            print(f"  - {destino['id']}: {motivo}")

    if not args.executar:
        print("\nNada foi escrito. Para executar:")
        print(
            f"  python scripts/geocodebr-destinos.py --org {org or '<organization_id>'} --executar"
        )
        return 0

    if not candidatos:
        print("Nenhum destino elegível nesta rodada.")
        return 0

    resultados = executar_geocodebr(candidatos, args.cache, max(1, args.lote))
    por_id = {str(r.get("id")): r for r in resultados}
    gravados = 0
    manuais = 0
    falhas = 0
    for destino in candidatos:
        r = por_id.get(str(destino["id"]))
        if not r:
            falhas += 1
            continue
        precisao = str(r.get("precisao") or "").strip()
        lat = r.get("lat")
        lon = r.get("lon")
        try:
            lat_n = float(lat) if lat is not None else None
            lon_n = float(lon) if lon is not None else None
        except (TypeError, ValueError):
            lat_n = lon_n = None
        if (
            precisao not in PRECISOES_ACEITAS
            or lat_n is None
            or lon_n is None
            or not math.isfinite(lat_n)
            or not math.isfinite(lon_n)
        ):
            # CNEFE só achou CEP/localidade/município: é grosseiro demais para
            # pino de entrega. Fica para marcação manual, sem inventar ponto.
            manuais += 1
            continue
        try:
            desvio = r.get("desvio_metros")
            desvio_n = float(desvio) if desvio is not None else None
            if desvio_n is not None and not math.isfinite(desvio_n):
                desvio_n = None
            valores = {
                "latitude": lat_n,
                "longitude": lon_n,
                "geo_status": "ok",
                "geo_fonte": f"cnefe:{precisao}",
                "geo_precisao_m": desvio_n,
                "geo_em": datetime.now(timezone.utc).isoformat(),
            }
            patch_destino(destino, valores)
            gravados += 1
            if args.intervalo_ms > 0:
                time.sleep(args.intervalo_ms / 1000)
        except Exception as erro:  # noqa: BLE001 — o script de operador continua e conta
            falhas += 1
            print(f"  falha ao gravar {destino['id']}: {erro}", file=sys.stderr)

    print("\n── resultado ─────────────────────────────────────────────")
    print(f"gravados: {gravados} | pino manual (CNEFE sem precisão de via): {manuais} | falhas: {falhas}")

    if args.provar:
        atualizados = carregar_destinos(org)
        achado = encontrar_por_prefixo(atualizados, args.provar)
        if achado:
            imprimir_destino(achado, "PROVA (depois)")
    return 0 if falhas == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
