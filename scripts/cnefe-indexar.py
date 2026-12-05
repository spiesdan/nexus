#!/usr/bin/env python3
"""ÍNDICE CNEFE POR UF — o artefato offline que o backfill consome.

O parquet do CNEFE (agregado por logradouro+número, com o centroide do setor) é
a entrada; a saída é um JSONL gzip por UF, uma linha por par:

    {"m":"CANOINHAS","s":"RUA X","n":123,"c":"89460-000","y":-26.1,"x":-50.3,"q":2,"d":6.0}

`m` município, `s` logradouro, `n` número, `c` CEP, `y`/`x` lat/lon, `q` quantos
endereços caíram no ponto, `d` desvio do centroide em metros.

Uso (na VPS, fora do request):

    python3 -m pip install duckdb           # uma vez
    python3 scripts/cnefe-indexar.py \
        --parquet /dados/cnefe.parquet \
        --saida /dados/cnefe \
        --uf SC,PR

O script NÃO fala com o banco e NÃO grava pino: ele só monta o índice. O
`scripts/cnefe-destinos.ts` é quem casa e grava, sempre com dry-run primeiro.
"""
from __future__ import annotations

import argparse
import gzip
import json
import os
import shutil
import sys


def argumentos() -> argparse.Namespace:
    # `pnpm cnefe:indexar -- --parquet ...` entrega um `--` literal ao script;
    # o argparse o trataria como fim de opções e ignoraria as flags seguintes.
    argv = sys.argv[1:]
    if argv and argv[0] == "--":
        argv = argv[1:]
    p = argparse.ArgumentParser(description="Monta o índice CNEFE por UF (JSONL gzip).")
    p.add_argument("--parquet", required=True, help="parquet do CNEFE (agregado por logradouro+número)")
    p.add_argument("--saida", required=True, help="diretório de saída")
    p.add_argument("--uf", default="SC,PR", help="UFs separadas por vírgula (default SC,PR)")
    return p.parse_args(argv)


def escapar(caminho: str) -> str:
    return caminho.replace("'", "''")


def main() -> int:
    args = argumentos()
    try:
        import duckdb
    except ModuleNotFoundError:
        print("duckdb não instalado: python3 -m pip install duckdb", file=sys.stderr)
        return 2
    if not os.path.exists(args.parquet):
        print(f"parquet não encontrado: {args.parquet}", file=sys.stderr)
        return 2

    ufs = [u.strip().upper() for u in args.uf.split(",") if u.strip()]
    if not ufs:
        print("--uf vazio", file=sys.stderr)
        return 2
    os.makedirs(args.saida, exist_ok=True)
    con = duckdb.connect()
    municipios: dict[str, list[str]] = {}

    for uf in ufs:
        destino = os.path.join(args.saida, f"cnefe-{uf.lower()}.jsonl.gz")
        temporario = os.path.join(args.saida, f".cnefe-{uf.lower()}.tmp.json")
        if os.path.exists(temporario):
            os.remove(temporario)
        consulta = f"""
            COPY (
                SELECT municipio AS m, logradouro AS s, numero AS n, cep AS c,
                       lat AS y, lon AS x, n_casos AS q, desvio_metros AS d
                FROM read_parquet('{escapar(args.parquet)}')
                WHERE estado = '{escapar(uf)}' AND numero IS NOT NULL
            ) TO '{escapar(temporario)}' (FORMAT JSON, ARRAY false)
        """
        con.execute(consulta)
        with open(temporario, "rb") as origem, gzip.open(destino, "wb", compresslevel=6) as saida:
            shutil.copyfileobj(origem, saida, length=1024 * 1024)
        os.remove(temporario)
        nomes = [
            linha[0]
            for linha in con.execute(
                "SELECT DISTINCT municipio FROM read_parquet(?) WHERE estado = ? AND numero IS NOT NULL ORDER BY 1",
                [args.parquet, uf],
            ).fetchall()
        ]
        municipios[uf] = nomes
        print(f"{uf}: {len(nomes)} municípios → {destino}")

    with gzip.open(os.path.join(args.saida, "cnefe-municipios.json.gz"), "wt", encoding="utf-8") as f:
        json.dump(municipios, f, ensure_ascii=False, separators=(",", ":"))
    print(f"municípios → {os.path.join(args.saida, 'cnefe-municipios.json.gz')}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
