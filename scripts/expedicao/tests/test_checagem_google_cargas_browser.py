"""Testes offline do checagem-google-cargas-browser.py (mocks, sem rede).

Nao importa Playwright nem abre navegador: o driver e injetado com respostas
falsas. Roda com:
    python3 -m unittest discover -s scripts/expedicao/tests \
        -p test_checagem_google_cargas_browser.py -v
Tambem e chamado pelo teste Vitest tests/unit/checagem-google-cargas-browser.test.ts.
"""
from __future__ import annotations

import asyncio
import copy
import csv
import hashlib
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from typing import Any, Dict, List, Optional

BASE = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location(
    "checagem_google_cargas_browser",
    BASE / "checagem-google-cargas-browser.py",
)
assert SPEC and SPEC.loader
mod = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(mod)

CARGA = "33333333-3333-4333-8333-333333333333"
CARGA_2 = "44444444-4444-4444-8444-444444444444"
ORDER_1 = "55555555-5555-4555-8555-555555555555"
ORDER_2 = "66666666-6666-4666-8666-666666666666"
DEST_1 = "77777777-7777-4777-8777-777777777777"
DEST_2 = "88888888-8888-4888-8888-888888888888"
HREF_OK = (
    "https://www.google.com/maps/place/OFICINA+EXEMPLO+PECAS+LTDA/"
    "data=!4m7!3m6!1s0x0:0x0!8m2!3d-25.1000!4d-50.2000"
)
HREF_OUTRO = (
    "https://www.google.com/maps/place/OUTRO+LUGAR/"
    "data=!4m7!3m6!1s0x0:0x0!8m2!3d-25.1000!4d-50.2000"
)
URL_FINAL_FICHA = (
    "https://www.google.com/maps/place/OFICINA+EXEMPLO+PECAS+LTDA/"
    "@-25.1,-50.2,17z/data=!3d-25.1000!4d-50.2000"
)
ENDERECO_FICHA = "Rua Exemplo, 123 - Centro, Cidade Exemplo - PR, 89000-000"


def linha_exemplo(**extra: Any) -> Dict[str, Any]:
    row: Dict[str, Any] = {
        "carga_id": CARGA,
        "carga_numero": 88,
        "shipment_order_id": ORDER_1,
        "destination_id": DEST_1,
        "seq": 1,
        "pedido_numero": 70037,
        "empresa": "OFICINA EXEMPLO PECAS LTDA",
        "cnpj": "11222333000181",
        "endereco": "Rua Exemplo, 123",
        "numero": "123",
        "bairro": "Centro",
        "cidade": "Cidade Exemplo",
        "uf": "PR",
        "cep": "89000-000",
    }
    row.update(extra)
    return row


def html_ficha(
    nome: str = "OFICINA EXEMPLO PECAS LTDA",
    endereco: Optional[str] = ENDERECO_FICHA,
) -> str:
    botao = (
        f'<button data-item-id="address" aria-label="Endereço: {endereco}"></button>'
        if endereco
        else ""
    )
    return (
        "<!doctype html><html><head>"
        f"<title>{nome} - Google Maps</title>"
        f'<meta property="og:title" content="{nome}">'
        "</head><body>"
        f"<h1>{nome}</h1>{botao}"
        "<span>Telefone (42) 0000-0000</span>"
        "</body></html>"
    )


def pagina_busca(
    links: List[Dict[str, Any]],
    html: str = "<html>busca</html>",
    url_final: str = "https://www.google.com/maps/search/consulta?hl=pt-BR&gl=br",
    titulo: str = "Google Maps",
    texto: str = "Resultados da busca",
) -> Dict[str, Any]:
    return {
        "url_final": url_final,
        "titulo": titulo,
        "texto": texto,
        "html": html,
        "png": b"\x89PNG-busca-exemplo",
        "links": links,
    }


def pagina_ficha(
    url_final: str = URL_FINAL_FICHA,
    html: str = "",
    titulo: str = "OFICINA EXEMPLO PECAS LTDA - Google Maps",
    texto: str = "OFICINA EXEMPLO PECAS LTDA Rua Exemplo, 123 - Centro Cidade Exemplo - PR",
) -> Dict[str, Any]:
    return {
        "url_final": url_final,
        "titulo": titulo,
        "texto": texto,
        "html": html or html_ficha(),
        "png": b"\x89PNG-ficha-exemplo",
    }


class Sequencia:
    """Resposta callable para o mock: repete o ultimo item se a lista esgotar."""

    def __init__(self, *itens: Any) -> None:
        self.itens = list(itens)

    def __call__(self) -> Any:
        item = self.itens.pop(0) if len(self.itens) > 1 else self.itens[0]
        if isinstance(item, Exception):
            raise item
        return item


class NavegadorFalso:
    def __init__(
        self,
        buscas: Optional[Dict[str, Any]] = None,
        fichas: Optional[Dict[str, Any]] = None,
    ) -> None:
        self.buscas = buscas or {}
        self.fichas = fichas or {}
        self.urls_consultadas: List[str] = []
        self.hrefs_abertos: List[str] = []

    def _resolver(self, mapa: Dict[str, Any], chave: str, tipo: str) -> Any:
        if chave not in mapa:
            raise AssertionError(f"{tipo} nao mapeado no mock: {chave}")
        valor = mapa[chave]
        if callable(valor):
            valor = valor()
        if isinstance(valor, Exception):
            raise valor
        return copy.deepcopy(valor)

    async def consultar(self, url: str) -> Dict[str, Any]:
        self.urls_consultadas.append(url)
        return self._resolver(self.buscas, url, "URL de busca")

    async def abrir_ficha(self, href: str) -> Dict[str, Any]:
        self.hrefs_abertos.append(href)
        return self._resolver(self.fichas, href, "ficha")


def mapa_buscas(queries: List[str], resposta: Any) -> Dict[str, Any]:
    return {mod.montar_url_busca(q): resposta for q in queries}


def relogio_fixo() -> Any:
    estado = {"n": 0}

    def agora() -> str:
        estado["n"] += 1
        return f"2026-12-18T00:00:{estado['n']:02d}+00:00"

    return agora


def args_de(entrada: Path, saida: Path, **extra: Any) -> Any:
    argv = [
        "--entrada-arquivo",
        str(entrada),
        "--saida",
        str(saida),
        "--tentativas",
        "1",
        "--pausa-s",
        "0",
    ]
    for chave, valor in extra.items():
        if isinstance(valor, bool):
            if valor:
                argv.append("--" + chave.replace("_", "-"))
        else:
            argv.extend(["--" + chave.replace("_", "-"), str(valor)])
    return mod.criar_parser().parse_args(argv)


def rodar(args: Any, navegador: Any, agora: Any = None) -> Dict[str, Any]:
    return asyncio.run(mod.executar(args, navegador, agora=agora or relogio_fixo()))


class EntradaTests(unittest.TestCase):
    def test_carrega_json_lista_objeto_e_jsonl(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            row1 = linha_exemplo()
            row2 = linha_exemplo(
                carga_id=CARGA_2,
                shipment_order_id=ORDER_2,
                destination_id=DEST_2,
                seq=2,
            )
            lista = tmp_path / "lista.json"
            lista.write_text(json.dumps([row1, row2]), encoding="utf-8")
            self.assertEqual(len(mod.carregar_destinos(lista)), 2)

            objeto = tmp_path / "objeto.json"
            objeto.write_text(json.dumps({"destinos": [row1]}), encoding="utf-8")
            self.assertEqual(mod.carregar_destinos(objeto)[0]["carga_id"], CARGA)

            rows_key = tmp_path / "rows.json"
            rows_key.write_text(json.dumps({"rows": [row1, row2]}), encoding="utf-8")
            self.assertEqual(len(mod.carregar_destinos(rows_key)), 2)

            jsonl = tmp_path / "destinos.jsonl"
            jsonl.write_text(
                "# comentario\n\n"
                + json.dumps(row1)
                + "\n"
                + json.dumps({"shipment_id": CARGA_2, "destination_id": DEST_2})
                + "\n",
                encoding="utf-8",
            )
            lidos = mod.carregar_destinos(jsonl)
            self.assertEqual([r["carga_id"] for r in lidos], [CARGA, CARGA_2])
            self.assertEqual(len(mod.agrupar_por_carga(lidos)), 2)

            vazia = tmp_path / "vazia.json"
            vazia.write_text("  \n", encoding="utf-8")
            with self.assertRaises(mod.ErroDeUso):
                mod.carregar_destinos(vazia)

            ruim = tmp_path / "ruim.jsonl"
            ruim.write_text("{nao-json}\n", encoding="utf-8")
            with self.assertRaises(mod.ErroDeUso):
                mod.carregar_destinos(ruim)

            travessia = tmp_path / "travessia.jsonl"
            travessia.write_text(
                json.dumps(linha_exemplo(carga_id="../fora")) + "\n", encoding="utf-8"
            )
            with self.assertRaises(mod.ErroDeUso):
                mod.carregar_destinos(travessia)

            sem_carga = tmp_path / "sem-carga.jsonl"
            row_sem = linha_exemplo()
            row_sem.pop("carga_id")
            sem_carga.write_text(json.dumps(row_sem) + "\n", encoding="utf-8")
            with self.assertRaises(mod.ErroDeUso):
                mod.carregar_destinos(sem_carga)

            with self.assertRaises(mod.ErroDeUso):
                mod.carregar_destinos(tmp_path / "nao-existe.json")

    def test_pedido_numero_real_e_preservado_sem_cair_para_seq(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            entrada = tmp_path / "destinos.jsonl"
            row_real = linha_exemplo(pedido_numero="70056")
            row_alias = linha_exemplo(
                carga_id=CARGA,
                shipment_order_id=ORDER_2,
                destination_id=DEST_2,
                seq=2,
                numero_pedido="70057",
            )
            row_alias.pop("pedido_numero")
            row_sem = linha_exemplo(
                shipment_order_id="99999999-9999-4999-8999-999999999999",
                destination_id="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                seq=3,
            )
            row_sem.pop("pedido_numero")
            entrada.write_text(
                "\n".join(
                    json.dumps(r) for r in (row_real, row_alias, row_sem)
                )
                + "\n",
                encoding="utf-8",
            )
            lidos = mod.carregar_destinos(entrada)
            self.assertEqual(lidos[0]["pedido_numero"], "70056")
            self.assertEqual(lidos[1]["pedido_numero"], "70057")
            self.assertIsNone(lidos[2].get("pedido_numero"))

    def test_levantamento_real_cargas_aninhadas_aliases_e_campos_preservados(self) -> None:
        item_real = {
            "seq": "1",
            "order_id": "82629cd3-bfbb-4b26-a08a-de0997ffa193",
            "order_status": "na_carga",
            "shipment_order_id": "015113f5-723c-496d-bb37-5fc287d765a9",
            "destino_id": "7a3d666c-4871-4f61-bf80-a44edaec169f",
            "contato_id": "241f9b66-4c7f-4420-b1b7-d4d5b602a7a7",
            "nome": "MEGA MOTOS COMERCIO IMPORTACAO E EXPORTACAO LTDA",
            "fantasia": "MEGA MOTOS",
            "cnpj": "95815015000467",
            "endereco": "DEZENOVE DE DEZEMBRO, 360 — CENTRO, Irati/PR, 84500016",
            "numero": "360",
            "complemento": None,
            "bairro": "CENTRO",
            "cidade": "Irati",
            "uf": "PR",
            "cep": "84500016",
            "geo_status": "aproximado",
            "geo_fonte": "nominatim:rua",
            "latitude": "-25.4737529",
            "longitude": "-50.650648",
            "geo_em": "2026-12-17 12:24:21.565+00",
            "google_checks": "0",
        }
        levantamento = {
            "gerado_em": "2026-12-18",
            "fonte": "producao read-only",
            "criterio": "shipments.status in ('montando','em_rota')",
            "cargas": [
                {
                    "carga_numero": 89,
                    "carga_id": "aa1dd382-0f63-4976-9efd-c3e2a391f7a0",
                    "carga_status": "montando",
                    "total_pedidos": 21,
                    "total_destinos_distintos": 20,
                    "destinos": [item_real],
                }
            ],
        }
        with tempfile.TemporaryDirectory() as tmp:
            caminho = Path(tmp) / "levantamento.json"
            caminho.write_text(json.dumps(levantamento), encoding="utf-8")
            lidos = mod.carregar_destinos(caminho)
            self.assertEqual(len(lidos), 1)
            row = lidos[0]
            self.assertEqual(row["carga_id"], "aa1dd382-0f63-4976-9efd-c3e2a391f7a0")
            self.assertEqual(row["carga_numero"], 89)
            self.assertEqual(row["destination_id"], item_real["destino_id"])
            self.assertEqual(row["empresa"], item_real["nome"])
            self.assertEqual(mod.pino_do_destino(row), (-25.4737529, -50.650648))
            # campos originais do levantamento seguem preservados na evidencia
            for campo, valor in item_real.items():
                self.assertEqual(row[campo], valor)
            self.assertEqual(
                mod.chave_destino(row),
                f"{item_real['shipment_order_id']}|{item_real['destino_id']}",
            )
            outro_pedido = dict(row, shipment_order_id="outro-shipment-id")
            self.assertNotEqual(
                mod.chave_destino(row), mod.chave_destino(outro_pedido)
            )
            consultas = mod.montar_consultas(row)
            self.assertIn(
                "MEGA MOTOS COMERCIO IMPORTACAO E EXPORTACAO LTDA Irati PR",
                consultas,
            )
            self.assertIn("MEGA MOTOS Irati PR", consultas)
            self.assertTrue(
                any(
                    "DEZENOVE DE DEZEMBRO" in q and "360" in q and "84500016" in q
                    for q in consultas
                ),
                consultas,
            )
            self.assertFalse(any("95815015000467" in q for q in consultas))

    def test_levantamento_csv_com_e_sem_cabecalho(self) -> None:
        item = {
            "carga_id": "aa1dd382-0f63-4976-9efd-c3e2a391f7a0",
            "carga_numero": "89",
            "carga_status": "montando",
            "seq": "1",
            "order_id": "82629cd3-bfbb-4b26-a08a-de0997ffa193",
            "order_status": "na_carga",
            "shipment_order_id": "015113f5-723c-496d-bb37-5fc287d765a9",
            "destino_id": "7a3d666c-4871-4f61-bf80-a44edaec169f",
            "contato_id": "241f9b66-4c7f-4420-b1b7-d4d5b602a7a7",
            "nome": "MEGA MOTOS COMERCIO IMPORTACAO E EXPORTACAO LTDA",
            "fantasia": "MEGA MOTOS",
            "cnpj": "95815015000467",
            "endereco": "DEZENOVE DE DEZEMBRO, 360 — CENTRO, Irati/PR, 84500016",
            "numero": "360",
            "complemento": "",
            "bairro": "CENTRO",
            "cidade": "Irati",
            "uf": "PR",
            "cep": "84500016",
            "geo_status": "aproximado",
            "geo_fonte": "nominatim:rua",
            "latitude": "-25.4737529",
            "longitude": "-50.650648",
            "geo_em": "2026-12-17 12:24:21.565+00",
            "google_checks": "0",
        }
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            sem_header = tmp_path / "levantamento.csv"
            with sem_header.open("w", encoding="utf-8", newline="") as f:
                escritor = csv.writer(f)
                escritor.writerow([item[c] for c in mod.CSV_COLUNAS_LEVANTAMENTO])
            row = mod.carregar_destinos(sem_header)[0]
            self.assertEqual(row["carga_id"], item["carga_id"])
            self.assertEqual(row["destination_id"], item["destino_id"])
            self.assertEqual(row["empresa"], item["nome"])
            self.assertEqual(row["fantasia"], "MEGA MOTOS")
            self.assertIsNone(row["complemento"])
            self.assertEqual(mod.pino_do_destino(row), (-25.4737529, -50.650648))

            com_header = tmp_path / "levantamento-header.csv"
            with com_header.open("w", encoding="utf-8", newline="") as f:
                escritor = csv.DictWriter(
                    f,
                    fieldnames=[
                        "carga_id",
                        "carga_numero",
                        "shipment_order_id",
                        "destino_id",
                        "seq",
                        "nome",
                        "nome_fantasia",
                        "endereco",
                        "numero",
                        "bairro",
                        "cidade",
                        "uf",
                        "cep",
                        "latitude",
                        "longitude",
                    ],
                )
                escritor.writeheader()
                escritor.writerow(
                    {
                        "carga_id": item["carga_id"],
                        "carga_numero": item["carga_numero"],
                        "shipment_order_id": item["shipment_order_id"],
                        "destino_id": item["destino_id"],
                        "seq": item["seq"],
                        "nome": item["nome"],
                        "nome_fantasia": "MEGA MOTOS",
                        "endereco": item["endereco"],
                        "numero": item["numero"],
                        "bairro": item["bairro"],
                        "cidade": item["cidade"],
                        "uf": item["uf"],
                        "cep": item["cep"],
                        "latitude": item["latitude"],
                        "longitude": item["longitude"],
                    }
                )
            row_h = mod.carregar_destinos(com_header)[0]
            self.assertEqual(row_h["destination_id"], item["destino_id"])
            self.assertEqual(row_h["empresa"], item["nome"])
            self.assertEqual(row_h["fantasia"], "MEGA MOTOS")
            self.assertEqual(mod.pino_do_destino(row_h), (-25.4737529, -50.650648))

            vazio = tmp_path / "vazio.csv"
            vazio.write_text("", encoding="utf-8")
            with self.assertRaises(mod.ErroDeUso):
                mod.carregar_destinos(vazio)

            quebrado = tmp_path / "quebrado.csv"
            quebrado.write_text("a,b,c\n1,2,3\n", encoding="utf-8")
            with self.assertRaises(mod.ErroDeUso):
                mod.carregar_destinos(quebrado)

            sem_carga = tmp_path / "sem-carga.csv"
            linha = [item[c] for c in mod.CSV_COLUNAS_LEVANTAMENTO]
            linha[0] = ""
            with sem_carga.open("w", encoding="utf-8", newline="") as f:
                csv.writer(f).writerow(linha)
            with self.assertRaises(mod.ErroDeUso):
                mod.carregar_destinos(sem_carga)


class ConsultasTests(unittest.TestCase):
    def test_montar_consultas_empresa_cidade_e_rua_numero_cep(self) -> None:
        row = linha_exemplo()
        consultas = mod.montar_consultas(row)
        self.assertEqual(
            consultas[0], "OFICINA EXEMPLO PECAS LTDA Cidade Exemplo PR"
        )
        self.assertTrue(
            any(
                "Rua Exemplo" in q
                and "123" in q
                and "Cidade Exemplo" in q
                and "PR" in q
                and "89000000" in q
                for q in consultas
            ),
            consultas,
        )
        self.assertTrue(
            any(
                "Centro" in q and ("89000000" in q or "89000-000" in q)
                for q in consultas
            ),
            consultas,
        )
        # numero e cidade nao duplicam no endereco montado
        self.assertEqual(
            mod.montar_endereco(row),
            "Rua Exemplo, 123, Centro, Cidade Exemplo/PR, CEP 89000-000",
        )
        for q in consultas:
            self.assertNotIn("11222333000181", q)

    def test_endereco_com_rua_e_cep_separados(self) -> None:
        row = linha_exemplo(
            endereco="",
            rua="Avenida Brasil",
            numero="456",
            bairro="Centro",
            cidade="Curitiba",
            uf="PR",
            cep="80000-000",
        )
        consultas = mod.montar_consultas(row)
        self.assertTrue(
            any(
                "Avenida Brasil" in q
                and "456" in q
                and "Curitiba" in q
                and "80000000" in q
                for q in consultas
            ),
            consultas,
        )
        self.assertIn("Avenida Brasil, 456, Centro, Curitiba/PR, CEP 80000-000", mod.montar_endereco(row))

    def test_tokens_empresa_e_endereco_sao_distintivos(self) -> None:
        self.assertGreater(
            mod.empresa_confere("OFICINA EXEMPLO PECAS LTDA", "Oficina Exemplo Peças"),
            0.0,
        )
        self.assertEqual(
            mod.empresa_confere("OFICINA EXEMPLO PECAS LTDA", "POSTO GENERICO"),
            0.0,
        )
        self.assertTrue(
            mod.endereco_confere(
                linha_exemplo(), "Oficina Exemplo - Rua Exemplo, 123 - Centro"
            )
        )
        self.assertFalse(
            mod.endereco_confere(
                linha_exemplo(), "Oficina Exemplo - Rua Exemplo, 999 - Centro"
            )
        )


class ExtracaoTests(unittest.TestCase):
    def test_normalizar_resultados_deduplica_filtra_e_extrai_coords(self) -> None:
        links = [
            {"href": HREF_OK, "texto": "OFICINA EXEMPLO PECAS LTDA"},
            {"href": HREF_OK, "texto": "duplicado"},
            {"href": "https://www.google.com/maps/dir/abc", "texto": "rota"},
            {
                "href": "https://www.google.com/maps/place/CASA+DA+ESQUINA/data=!4m2!3d-25.33!4d-50.44",
                "texto": "CASA DA ESQUINA",
            },
        ]
        resultados = mod.normalizar_resultados(links)
        self.assertEqual(len(resultados), 2)
        self.assertEqual(resultados[0]["nome_url"], "OFICINA EXEMPLO PECAS LTDA")
        self.assertEqual(resultados[0]["lat"], -25.1)
        self.assertEqual(resultados[0]["lng"], -50.2)
        self.assertEqual(resultados[1]["nome_url"], "CASA DA ESQUINA")
        self.assertEqual(resultados[1]["lat"], -25.33)
        self.assertEqual(resultados[1]["lng"], -50.44)
        # fallback de coordenadas @lat,lng
        lat, lng = mod.coords_de_texto("https://www.google.com/maps/@-25.5,-50.6,17z")
        self.assertEqual((lat, lng), (-25.5, -50.6))

    def test_extrair_ficha_nome_endereco_coordenadas_e_url_final(self) -> None:
        ficha = mod.extrair_ficha(
            html_ficha(),
            URL_FINAL_FICHA,
            "OFICINA EXEMPLO PECAS LTDA - Google Maps",
            "OFICINA EXEMPLO PECAS LTDA Rua Exemplo, 123",
            HREF_OK,
        )
        self.assertEqual(ficha["nome"], "OFICINA EXEMPLO PECAS LTDA")
        self.assertEqual(ficha["endereco"], ENDERECO_FICHA)
        self.assertEqual((ficha["lat"], ficha["lng"]), (-25.1, -50.2))
        self.assertEqual(ficha["url_final"], URL_FINAL_FICHA)

        sem_coord = mod.extrair_ficha(
            "<html><head><title>Casa - Google Maps</title></head><body>Casa</body></html>",
            "https://www.google.com/maps/place/Casa+Exemplo/",
            "Casa - Google Maps",
            "Casa",
            "https://www.google.com/maps/place/Casa+Exemplo/",
        )
        self.assertEqual(sem_coord["nome"], "Casa")
        self.assertIsNone(sem_coord["endereco"])
        self.assertIsNone(sem_coord["lat"])
        self.assertIsNone(sem_coord["lng"])
        fallback = mod.extrair_ficha("", "", "", "", HREF_OK)
        self.assertEqual(fallback["nome"], "OFICINA EXEMPLO PECAS LTDA")
        self.assertIsNone(fallback["lat"])

    def test_extrair_ficha_ignora_titulo_generico_e_preserva_endereco_com_apostrofo(self) -> None:
        html_real = (
            "<html><head><title>Lavação - Google Maps</title>"
            '<meta content="Google Maps" property="og:title">'
            "</head><body>"
            '<h1 class="DUwDvf lfPIob">Lavação<span class="G0bp3e"></span></h1>'
            '<button class="CsEnBe" '
            'aria-label="Endereço: R. Alinor Vieira Corte, 180 - Campo d\'Água Verde, Canoinhas - SC, 89466-314 " '
            'data-item-id="address" data-tooltip="Copiar endereço">'
            "<div>R. Alinor Vieira Corte, 180 - Campo d'Água Verde, "
            "Canoinhas - SC, 89466-314</div></button>"
            "</body></html>"
        )
        url = (
            "https://www.google.com/maps/place/Lava%C3%A7%C3%A3o/"
            "@-26.1853567,-50.3803405,17z/data=!3d-26.1853567!4d-50.3803405"
        )
        ficha = mod.extrair_ficha(
            html_real,
            url,
            "Lavação - Google Maps",
            "Lavação R. Alinor Vieira Corte, 180",
            "",
        )
        self.assertEqual(ficha["nome"], "Lavação")
        self.assertEqual(
            ficha["endereco"],
            "R. Alinor Vieira Corte, 180 - Campo d'Água Verde, Canoinhas - SC, 89466-314",
        )
        self.assertEqual((ficha["lat"], ficha["lng"]), (-26.1853567, -50.3803405))
        self.assertEqual(ficha["url_final"], url)
        generico = mod.extrair_ficha(
            "<html><head><title>Google Maps</title>"
            '<meta content="Google Maps" property="og:title"></head><body></body></html>',
            "https://www.google.com/maps/place/Google+Maps/",
            "Google Maps",
            "Google Maps",
            HREF_OK,
        )
        self.assertEqual(generico["nome"], "OFICINA EXEMPLO PECAS LTDA")


class ClassificacaoTests(unittest.TestCase):
    def _consultas(self) -> List[Dict[str, Any]]:
        return [
            {
                "consulta": "OFICINA EXEMPLO PECAS LTDA Cidade Exemplo PR",
                "erro": None,
                "resultados": mod.normalizar_resultados(
                    [{"href": HREF_OK, "texto": "OFICINA EXEMPLO PECAS LTDA"}]
                ),
            }
        ]

    def _ficha(self, **extra: Any) -> Dict[str, Any]:
        base = {
            "url_final": URL_FINAL_FICHA,
            "titulo": "OFICINA EXEMPLO PECAS LTDA - Google Maps",
            "nome": "OFICINA EXEMPLO PECAS LTDA",
            "endereco": ENDERECO_FICHA,
            "lat": -25.1,
            "lng": -50.2,
            "texto": "OFICINA EXEMPLO PECAS LTDA Rua Exemplo, 123 - Centro Cidade Exemplo - PR",
        }
        base.update(extra)
        return base

    def test_default_tolerancia_e_1m_e_limite(self) -> None:
        args = mod.criar_parser().parse_args(
            ["--entrada-arquivo", "entrada.json", "--saida", "saida"]
        )
        self.assertEqual(args.tolerancia_m, 1.0)
        consultas = self._consultas()
        candidato = mod.selecionar_melhor_candidato(linha_exemplo(), consultas)
        perto = mod.classificar_resultado(
            linha_exemplo(lat=-25.100001, lng=-50.200001),
            consultas,
            candidato,
            self._ficha(),
            None,
            1.0,
        )
        self.assertEqual(perto["resultado"], "confirmado")
        self.assertIsNotNone(perto["distancia_m"])
        self.assertLessEqual(perto["distancia_m"], 1.0)
        longe = mod.classificar_resultado(
            linha_exemplo(lat=-25.10005, lng=-50.20005),
            consultas,
            candidato,
            self._ficha(),
            None,
            1.0,
        )
        self.assertEqual(longe["resultado"], "divergente")
        self.assertGreater(longe["distancia_m"], 1.0)
        self.assertIn("distancia", longe["motivo"])

    def test_poi_generico_nao_casa_so_por_palavra_de_categoria(self) -> None:
        href_lavacao = (
            "https://www.google.com/maps/place/Lava%C3%A7%C3%A3o/"
            "data=!4m7!3m6!1s0x0:0x0!8m2!3d-26.1853567!4d-50.3803405"
        )
        consultas_lavacao = [
            {
                "consulta": "x",
                "erro": None,
                "resultados": mod.normalizar_resultados(
                    [{"href": href_lavacao, "texto": "Lavação"}]
                ),
            }
        ]
        row = linha_exemplo(
            empresa="MARCEL LAVAÇÃO",
            endereco="AV SENADOR IVO DE AQUINO, 1018",
            numero="1018",
            bairro="INDUSTRIAL I",
            cidade="Canoinhas",
            uf="SC",
            cep="89460000",
        )
        self.assertIsNone(mod.selecionar_melhor_candidato(row, consultas_lavacao))

        href_perpetuo = (
            "https://www.google.com/maps/place/Borracharia+e+Lava%C3%A7%C3%A3o+Perp%C3%A9tuo+Socorro/"
            "data=!4m7!3m6!1s0x0:0x0!8m2!3d-26.1665989!4d-50.4139423"
        )
        consultas_perpetuo = [
            {
                "consulta": "LAVAÇÃO PERPETUO SOCORRO CANOINHAS SC",
                "erro": None,
                "resultados": mod.normalizar_resultados(
                    [
                        {
                            "href": href_perpetuo,
                            "texto": "Borracharia e Lavação Perpétuo Socorro",
                        }
                    ]
                ),
            }
        ]
        row_fantasia = linha_exemplo(
            empresa="MARCEL LAVAÇÃO",
            fantasia="LAVAÇÃO PERPETUO SOCORRO",
            endereco="AV SENADOR IVO DE AQUINO, 1018",
            numero="1018",
            bairro="INDUSTRIAL I",
            cidade="Canoinhas",
            uf="SC",
            cep="89460000",
            lat=-26.1755121,
            lng=-50.3949592,
        )
        candidato = mod.selecionar_melhor_candidato(row_fantasia, consultas_perpetuo)
        self.assertIsNotNone(candidato)
        ficha_perpetuo = self._ficha(
            nome="Borracharia e Lavação Perpétuo Socorro",
            endereco="Av. Sen. Ivo D'Aquino, 1 - Industrial I, Canoinhas/SC, 89460-000",
            texto="Borracharia e Lavação Perpétuo Socorro Av. Sen. Ivo D'Aquino, 1 - Industrial I, Canoinhas",
        )
        resultado = mod.classificar_resultado(
            row_fantasia, consultas_perpetuo, candidato, ficha_perpetuo, None, 1.0
        )
        self.assertEqual(resultado["resultado"], "divergente")
        self.assertIn("endereco", resultado["motivo"])
        self.assertEqual(
            resultado["nome_local"], "Borracharia e Lavação Perpétuo Socorro"
        )
        self.assertIsNotNone(resultado["distancia_m"])
        self.assertGreater(resultado["distancia_m"], 1000.0)

    def test_confirmado_com_e_sem_pino(self) -> None:
        row = linha_exemplo()
        consultas = self._consultas()
        candidato = mod.selecionar_melhor_candidato(row, consultas)
        self.assertIsNotNone(candidato)
        resultado = mod.classificar_resultado(
            row, consultas, candidato, self._ficha(), None, 100.0
        )
        self.assertEqual(resultado["resultado"], "confirmado")
        self.assertEqual(resultado["nome_local"], "OFICINA EXEMPLO PECAS LTDA")
        self.assertEqual(resultado["endereco_local"], ENDERECO_FICHA)
        self.assertIsNone(resultado["distancia_m"])
        self.assertEqual(resultado["url_final"], URL_FINAL_FICHA)
        self.assertEqual(resultado["lat_google"], -25.1)

        row_pino = linha_exemplo(lat=-25.1001, lng=-50.2001)
        com_pino = mod.classificar_resultado(
            row_pino, consultas, candidato, self._ficha(), None, 100.0
        )
        self.assertEqual(com_pino["resultado"], "confirmado")
        self.assertIsNotNone(com_pino["distancia_m"])
        self.assertLess(com_pino["distancia_m"], 100.0)

    def test_divergente_por_distancia_cidade_e_endereco(self) -> None:
        row = linha_exemplo(lat=-25.5, lng=-50.6)
        consultas = self._consultas()
        candidato = mod.selecionar_melhor_candidato(row, consultas)
        por_distancia = mod.classificar_resultado(
            row, consultas, candidato, self._ficha(), None, 100.0
        )
        self.assertEqual(por_distancia["resultado"], "divergente")
        self.assertIn("distancia", por_distancia["motivo"])
        self.assertGreater(por_distancia["distancia_m"], 100.0)

        sem_pino = linha_exemplo()
        por_cidade = mod.classificar_resultado(
            sem_pino,
            consultas,
            candidato,
            self._ficha(
                endereco="Rua Exemplo, 123 - Centro, Curitiba - PR",
                texto="OFICINA EXEMPLO PECAS LTDA Rua Exemplo, 123 Curitiba - PR",
            ),
            None,
            100.0,
        )
        self.assertEqual(por_cidade["resultado"], "divergente")
        self.assertIn("cidade", por_cidade["motivo"])

        por_endereco = mod.classificar_resultado(
            sem_pino,
            consultas,
            candidato,
            self._ficha(
                endereco="Rua Exemplo, 999 - Centro, Cidade Exemplo - PR",
                texto="OFICINA EXEMPLO PECAS LTDA Rua Exemplo, 999 - Centro Cidade Exemplo - PR",
            ),
            None,
            100.0,
        )
        self.assertEqual(por_endereco["resultado"], "divergente")
        self.assertIn("endereco", por_endereco["motivo"])

    def test_sem_ficha_google_quando_nao_acha_ou_erro_quando_ficha_e_outra(self) -> None:
        row = linha_exemplo()
        sem_candidato = mod.classificar_resultado(
            row,
            [{"consulta": "x", "erro": None, "resultados": []}],
            None,
            None,
            None,
            100.0,
        )
        self.assertEqual(sem_candidato["resultado"], "sem_ficha_google")
        self.assertIsNone(sem_candidato["nome_local"])
        self.assertIsNone(sem_candidato["lat_google"])

        consultas = self._consultas()
        candidato = mod.selecionar_melhor_candidato(row, consultas)
        ficha_outra = mod.classificar_resultado(
            row,
            consultas,
            candidato,
            self._ficha(nome="OUTRO ESTABELECIMENTO", texto="OUTRO ESTABELECIMENTO"),
            None,
            100.0,
        )
        self.assertEqual(ficha_outra["resultado"], "erro")
        self.assertIsNone(ficha_outra["nome_local"])
        self.assertIn("nao confirma", ficha_outra["motivo"])

        ficha_vazia = mod.classificar_resultado(
            row,
            consultas,
            candidato,
            self._ficha(nome="", endereco="", texto="", titulo=""),
            None,
            100.0,
        )
        self.assertEqual(ficha_vazia["resultado"], "erro")
        self.assertIn("sem conteudo", ficha_vazia["motivo"])

    def test_erro_em_falha_consulta_parcial_ou_ficha(self) -> None:
        row = linha_exemplo()
        todas_erro = mod.classificar_resultado(
            row,
            [
                {"consulta": "a", "erro": "timeout", "resultados": []},
                {"consulta": "b", "erro": "timeout", "resultados": []},
            ],
            None,
            None,
            None,
            100.0,
        )
        self.assertEqual(todas_erro["resultado"], "erro")
        self.assertIn("timeout", todas_erro["motivo"])

        parcial = mod.classificar_resultado(
            row,
            [
                {"consulta": "a", "erro": "timeout", "resultados": []},
                {"consulta": "b", "erro": None, "resultados": []},
            ],
            None,
            None,
            None,
            100.0,
        )
        self.assertEqual(parcial["resultado"], "erro")
        self.assertIn("parcial", parcial["motivo"])

        consultas = self._consultas()
        candidato = mod.selecionar_melhor_candidato(row, consultas)
        ficha_falhou = mod.classificar_resultado(
            row, consultas, candidato, None, "net::ERR_CONNECTION_RESET", 100.0
        )
        self.assertEqual(ficha_falhou["resultado"], "erro")
        self.assertIn("ficha", ficha_falhou["motivo"])


class ExecucaoTests(unittest.TestCase):
    def test_carga89_real_processa_sem_erro_de_schema(self) -> None:
        item_real = {
            "seq": "1",
            "order_id": "82629cd3-bfbb-4b26-a08a-de0997ffa193",
            "order_status": "na_carga",
            "shipment_order_id": "015113f5-723c-496d-bb37-5fc287d765a9",
            "destino_id": "7a3d666c-4871-4f61-bf80-a44edaec169f",
            "contato_id": "241f9b66-4c7f-4420-b1b7-d4d5b602a7a7",
            "nome": "MEGA MOTOS COMERCIO IMPORTACAO E EXPORTACAO LTDA",
            "fantasia": "MEGA MOTOS",
            "cnpj": "95815015000467",
            "endereco": "DEZENOVE DE DEZEMBRO, 360 — CENTRO, Irati/PR, 84500016",
            "numero": "360",
            "complemento": None,
            "bairro": "CENTRO",
            "cidade": "Irati",
            "uf": "PR",
            "cep": "84500016",
            "geo_status": "aproximado",
            "geo_fonte": "nominatim:rua",
            "latitude": "-25.4737529",
            "longitude": "-50.650648",
            "geo_em": "2026-12-17 12:24:21.565+00",
            "google_checks": "0",
        }
        levantamento = {
            "cargas": [
                {
                    "carga_numero": 89,
                    "carga_id": "aa1dd382-0f63-4976-9efd-c3e2a391f7a0",
                    "destinos": [item_real],
                }
            ]
        }
        href = (
            "https://www.google.com/maps/place/MEGA+MOTOS+COMERCIO+IMPORTACAO+E+EXPORTACAO+LTDA/"
            "data=!4m7!3m6!1s0x0:0x0!8m2!3d-25.4737529!4d-50.650648"
        )
        ficha_html = html_ficha(
            "MEGA MOTOS COMERCIO IMPORTACAO E EXPORTACAO LTDA",
            "Rua Dezenove de Dezembro, 360 - Centro, Irati - PR, 84500-000",
        )
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            entrada = tmp_path / "levantamento.json"
            entrada.write_text(json.dumps(levantamento), encoding="utf-8")
            saida = tmp_path / "saida"
            row = mod.carregar_destinos(entrada)[0]
            buscas: Dict[str, Any] = {}
            for q in mod.montar_consultas(row):
                buscas[mod.montar_url_busca(q)] = pagina_busca(
                    [{"href": href, "texto": row["nome"]}]
                )
            driver = NavegadorFalso(
                buscas=buscas,
                fichas={
                    href: pagina_ficha(
                        url_final=(
                            "https://www.google.com/maps/place/MEGA+MOTOS+COMERCIO+IMPORTACAO+E+EXPORTACAO+LTDA/"
                            "@-25.4737529,-50.650648,17z/data=!3d-25.4737529!4d-50.650648"
                        ),
                        html=ficha_html,
                        titulo="MEGA MOTOS COMERCIO IMPORTACAO E EXPORTACAO LTDA - Google Maps",
                        texto=(
                            "MEGA MOTOS COMERCIO IMPORTACAO E EXPORTACAO LTDA "
                            "Rua Dezenove de Dezembro, 360 - Centro, Irati - PR"
                        ),
                    )
                },
            )
            resumo = rodar(args_de(entrada, saida), driver)
            self.assertEqual(
                resumo["cargas"][0]["por_resultado"],
                {"confirmado": 1, "divergente": 0, "sem_ficha_google": 0, "erro": 0},
            )
            relatorio = json.loads(
                (saida / "aa1dd382-0f63-4976-9efd-c3e2a391f7a0" / "relatorio.json").read_text(
                    encoding="utf-8"
                )
            )
            destino = relatorio["destinos"][0]
            self.assertEqual(destino["resultado"], "confirmado")
            self.assertEqual(destino["carga_numero"], 89)
            self.assertEqual(destino["destination_id"], item_real["destino_id"])
            self.assertEqual(destino["empresa"], item_real["nome"])
            self.assertEqual(destino["nome_local"], item_real["nome"])
            self.assertEqual(destino["distancia_m"], 0.0)
            self.assertIsNone(destino["pedido_numero"])
            evidencia = json.loads(
                (
                    saida
                    / "aa1dd382-0f63-4976-9efd-c3e2a391f7a0"
                    / destino["evidencia_path"]
                ).read_text(encoding="utf-8")
            )
            self.assertEqual(
                evidencia["pino_atual"], {"lat": -25.4737529, "lng": -50.650648}
            )
            self.assertEqual(evidencia["campos_origem"]["geo_status"], "aproximado")
            self.assertEqual(evidencia["campos_origem"]["destino_id"], item_real["destino_id"])
            self.assertTrue(driver.urls_consultadas)
            self.assertEqual(driver.hrefs_abertos, [href])

    def test_redirect_direto_e_match_por_fantasia(self) -> None:
        place_fermaq = (
            "https://www.google.com/maps/place/Fermaq/"
            "@-26.1813887,-50.3848983,17z/data=!3d-26.1813887!4d-50.3848983"
        )
        place_doces = (
            "https://www.google.com/maps/place/Doces+%26+Fricotes/"
            "data=!4m7!3m6!1s0x0:0x0!8m2!3d-26.1777563!4d-50.3918144"
        )
        row_nk = linha_exemplo(
            shipment_order_id=ORDER_1,
            destination_id=DEST_1,
            seq=2,
            pedido_numero="70056",
            empresa="NK FERRAGENS LTDA",
            fantasia="FERMAQ",
            endereco="Rua Paul Harris, 346",
            numero="346",
            bairro="Centro",
            cidade="Canoinhas",
            uf="SC",
            cep="89460000",
        )
        row_mjh = linha_exemplo(
            shipment_order_id=ORDER_2,
            destination_id=DEST_2,
            seq=3,
            pedido_numero="70057",
            empresa="M.J.H. BACH LTDA",
            fantasia="DOCES E FRICOTES",
            endereco="Rua XV de Novembro, 500",
            numero="500",
            bairro="Centro",
            cidade="Canoinhas",
            uf="SC",
            cep="89460000",
        )
        ficha_fermaq_html = html_ficha(
            "Fermaq", "Rua Paul Harris, 346 - Centro, Canoinhas - SC, 89460-000"
        )
        texto_fermaq = "Fermaq Rua Paul Harris, 346 - Centro, Canoinhas - SC"
        ficha_doces_html = html_ficha(
            "Doces & Fricotes",
            "Rua XV de Novembro, 500 - Centro, Canoinhas - SC, 89460-000",
        )
        texto_doces = "Doces & Fricotes Rua XV de Novembro, 500 - Centro, Canoinhas - SC"
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            entrada = tmp_path / "destinos.jsonl"
            entrada.write_text(
                json.dumps(row_nk) + "\n" + json.dumps(row_mjh) + "\n",
                encoding="utf-8",
            )
            saida = tmp_path / "saida"
            buscas: Dict[str, Any] = {}
            for q in mod.montar_consultas(row_nk):
                buscas[mod.montar_url_busca(q)] = pagina_busca(
                    [],
                    html=ficha_fermaq_html,
                    url_final=place_fermaq,
                    titulo="Fermaq - Google Maps",
                    texto=texto_fermaq,
                )
            for q in mod.montar_consultas(row_mjh):
                buscas[mod.montar_url_busca(q)] = pagina_busca(
                    [{"href": place_doces, "texto": "Doces & Fricotes"}],
                    html="<html>busca doces</html>",
                )
            driver = NavegadorFalso(
                buscas=buscas,
                fichas={
                    place_fermaq: pagina_ficha(
                        url_final=place_fermaq,
                        html=ficha_fermaq_html,
                        titulo="Fermaq - Google Maps",
                        texto=texto_fermaq,
                    ),
                    place_doces: pagina_ficha(
                        url_final=place_doces,
                        html=ficha_doces_html,
                        titulo="Doces & Fricotes - Google Maps",
                        texto=texto_doces,
                    ),
                },
            )
            self.assertIn("FERMAQ Canoinhas SC", mod.montar_consultas(row_nk))
            self.assertIn("DOCES E FRICOTES Canoinhas SC", mod.montar_consultas(row_mjh))
            resumo = rodar(args_de(entrada, saida), driver)
            self.assertEqual(
                resumo["cargas"][0]["por_resultado"],
                {"confirmado": 2, "divergente": 0, "sem_ficha_google": 0, "erro": 0},
            )
            relatorio = json.loads(
                (saida / CARGA / "relatorio.json").read_text(encoding="utf-8")
            )
            nk, mjh = relatorio["destinos"]
            self.assertEqual(nk["resultado"], "confirmado")
            self.assertEqual(nk["nome_local"], "Fermaq")
            self.assertEqual(nk["url_final"], place_fermaq)
            self.assertEqual(nk["pedido_numero"], "70056")
            self.assertEqual(
                nk["endereco_local"],
                "Rua Paul Harris, 346 - Centro, Canoinhas - SC, 89460-000",
            )
            self.assertEqual(mjh["resultado"], "confirmado")
            self.assertEqual(mjh["nome_local"], "Doces & Fricotes")
            self.assertEqual(mjh["pedido_numero"], "70057")
            self.assertEqual(
                mjh["endereco_local"],
                "Rua XV de Novembro, 500 - Centro, Canoinhas - SC, 89460-000",
            )
            ev_nk = json.loads(
                (saida / CARGA / nk["evidencia_path"]).read_text(encoding="utf-8")
            )
            self.assertIn(
                "Fermaq",
                [r["nome_url"] for r in ev_nk["consultas"][0]["resultados"]],
            )
            self.assertEqual(ev_nk["campos_origem"]["fantasia"], "FERMAQ")
            self.assertTrue(all("key=" not in u.lower() for u in driver.urls_consultadas))

    def test_rodada_e_sha256sums_cobre_todos_os_arquivos_da_pasta(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            saida = tmp_path / "saida"
            row = linha_exemplo()
            entrada = tmp_path / "destinos.json"
            entrada.write_text(json.dumps([row]), encoding="utf-8")
            buscas: Dict[str, Any] = {}
            for q in mod.montar_consultas(row):
                buscas[mod.montar_url_busca(q)] = pagina_busca(
                    [{"href": HREF_OK, "texto": "OFICINA EXEMPLO PECAS LTDA"}]
                )
            driver = NavegadorFalso(
                buscas=buscas, fichas={HREF_OK: pagina_ficha()}
            )
            rodada_dir = saida / CARGA / "raw"
            (rodada_dir / "receita").mkdir(parents=True)
            (rodada_dir / "RUN-INFO.json").write_text(
                '{"rodada":"raw"}\n', encoding="utf-8"
            )
            (rodada_dir / "receita" / "index.json").write_text(
                "{}\n", encoding="utf-8"
            )
            resumo = rodar(args_de(entrada, saida, rodada="raw"), driver)
            self.assertEqual(resumo["cargas"][0]["por_resultado"]["confirmado"], 1)
            self.assertTrue((rodada_dir / "relatorio.json").is_file())
            self.assertTrue((rodada_dir / "relatorio.tsv").is_file())
            self.assertTrue((rodada_dir / "SHA256SUMS").is_file())
            self.assertFalse((saida / CARGA / "relatorio.json").exists())
            linhas = (rodada_dir / "SHA256SUMS").read_text(encoding="utf-8").strip().splitlines()
            caminhos = {}
            for linha in linhas:
                digest, rel = linha.split("  ", 1)
                caminhos[rel] = digest
                self.assertEqual(
                    digest, hashlib.sha256((rodada_dir / rel).read_bytes()).hexdigest()
                )
            self.assertIn("relatorio.json", caminhos)
            self.assertIn("relatorio.tsv", caminhos)
            self.assertIn("RUN-INFO.json", caminhos)
            self.assertIn("receita/index.json", caminhos)
            self.assertNotIn("SHA256SUMS", caminhos)
            self.assertTrue(any(c.startswith("evidencias/") for c in caminhos))
            esperados = {
                p.relative_to(rodada_dir).as_posix()
                for p in rodada_dir.rglob("*")
                if p.is_file() and p.name != "SHA256SUMS"
            }
            self.assertEqual(set(caminhos), esperados)
            with self.assertRaises(mod.ErroDeUso):
                mod._validar_args(
                    mod.criar_parser().parse_args(
                        [
                            "--entrada-arquivo",
                            str(entrada),
                            "--saida",
                            str(saida),
                            "--rodada",
                            "../fora",
                        ]
                    )
                )

    def test_executar_gera_relatorio_tsv_evidencias_e_sha256sums(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            saida = tmp_path / "saida"
            row_ok = linha_exemplo()
            row_sem = linha_exemplo(
                shipment_order_id=ORDER_2,
                destination_id=DEST_2,
                seq=2,
                pedido_numero=70038,
                empresa="SEM FICHA COMERCIO LTDA",
                endereco="Rua Sem Ficha, 99",
                numero="99",
            )
            entrada = tmp_path / "destinos.json"
            entrada.write_text(json.dumps([row_ok, row_sem]), encoding="utf-8")

            buscas: Dict[str, Any] = {}
            for q in mod.montar_consultas(row_ok):
                buscas[mod.montar_url_busca(q)] = pagina_busca(
                    [{"href": HREF_OK, "texto": "OFICINA EXEMPLO PECAS LTDA"}],
                    html=f"<html>busca ok {q}</html>",
                )
            for q in mod.montar_consultas(row_sem):
                buscas[mod.montar_url_busca(q)] = pagina_busca(
                    [], html=f"<html>busca vazia {q}</html>"
                )
            driver = NavegadorFalso(
                buscas=buscas, fichas={HREF_OK: pagina_ficha()}
            )
            args = args_de(entrada, saida)
            resumo = rodar(args, driver)

            self.assertEqual(len(resumo["cargas"]), 1)
            carga_resumo = resumo["cargas"][0]
            self.assertEqual(carga_resumo["total"], 2)
            self.assertEqual(
                carga_resumo["por_resultado"],
                {"confirmado": 1, "divergente": 0, "sem_ficha_google": 1, "erro": 0},
            )
            carga_dir = saida / CARGA
            relatorio = json.loads(
                (carga_dir / "relatorio.json").read_text(encoding="utf-8")
            )
            self.assertEqual(relatorio["carga_id"], CARGA)
            self.assertEqual(relatorio["carga_numero"], 88)
            self.assertEqual(len(relatorio["destinos"]), 2)
            ok, sem = relatorio["destinos"]
            self.assertEqual(ok["resultado"], "confirmado")
            self.assertEqual(ok["nome_local"], "OFICINA EXEMPLO PECAS LTDA")
            self.assertEqual(ok["endereco_local"], ENDERECO_FICHA)
            self.assertEqual(ok["lat_google"], -25.1)
            self.assertEqual(ok["url_final"], URL_FINAL_FICHA)
            self.assertIn("OFICINA EXEMPLO PECAS LTDA Cidade Exemplo PR", ok["consulta_executada"])
            self.assertTrue(ok["evidencia_path"].startswith("evidencias/"))
            ev_ok_path = carga_dir / ok["evidencia_path"]
            self.assertTrue(ev_ok_path.is_file())
            self.assertEqual(
                ok["evidencia_sha256"],
                hashlib.sha256(ev_ok_path.read_bytes()).hexdigest(),
            )
            self.assertEqual(sem["resultado"], "sem_ficha_google")
            self.assertIsNone(sem["nome_local"])
            self.assertIsNone(sem["lat_google"])
            self.assertIsNone(sem["endereco_local"])

            with (carga_dir / "relatorio.tsv").open(encoding="utf-8", newline="") as f:
                linhas_tsv = list(csv.DictReader(f, delimiter="\t"))
            self.assertEqual(len(linhas_tsv), 2)
            self.assertEqual(linhas_tsv[0]["resultado"], "confirmado")
            self.assertEqual(linhas_tsv[0]["nome_local"], "OFICINA EXEMPLO PECAS LTDA")
            self.assertEqual(linhas_tsv[1]["resultado"], "sem_ficha_google")

            evidencia = json.loads(ev_ok_path.read_text(encoding="utf-8"))
            self.assertEqual(evidencia["resultado"], "confirmado")
            self.assertEqual(evidencia["ficha"]["nome"], "OFICINA EXEMPLO PECAS LTDA")
            self.assertGreaterEqual(len(evidencia["consultas"]), 2)
            for consulta in evidencia["consultas"]:
                self.assertEqual(consulta["erro"], None)
                self.assertTrue(consulta["data_hora"])
                html_file = carga_dir / consulta["html_path"]
                png_file = carga_dir / consulta["png_path"]
                self.assertTrue(html_file.is_file())
                self.assertTrue(png_file.is_file())
                self.assertEqual(
                    consulta["html_sha256"],
                    hashlib.sha256(html_file.read_bytes()).hexdigest(),
                )
                self.assertEqual(
                    consulta["png_sha256"],
                    hashlib.sha256(png_file.read_bytes()).hexdigest(),
                )
            self.assertTrue((carga_dir / evidencia["ficha"]["html_path"]).is_file())
            self.assertTrue((carga_dir / evidencia["ficha"]["png_path"]).is_file())

            sums_path = carga_dir / "SHA256SUMS"
            self.assertTrue(sums_path.is_file())
            linhas_sums = sums_path.read_text(encoding="utf-8").strip().splitlines()
            caminhos_sums = {}
            for linha in linhas_sums:
                digest, rel = linha.split("  ", 1)
                self.assertEqual(len(digest), 64)
                caminhos_sums[rel] = digest
            esperados = {"relatorio.json", "relatorio.tsv"} | {
                p.relative_to(carga_dir).as_posix()
                for p in (carga_dir / "evidencias").rglob("*")
                if p.is_file()
            }
            self.assertEqual(set(caminhos_sums), esperados)
            self.assertNotIn("SHA256SUMS", caminhos_sums)
            for rel, digest in caminhos_sums.items():
                self.assertEqual(
                    digest, hashlib.sha256((carga_dir / rel).read_bytes()).hexdigest()
                )

            self.assertTrue(driver.urls_consultadas)
            for url in driver.urls_consultadas:
                self.assertTrue(url.startswith("https://www.google.com/maps/search/"))
                self.assertNotIn("key=", url.lower())
                self.assertNotIn("api", url.lower())
            self.assertEqual(driver.hrefs_abertos, [HREF_OK])

    def test_retomada_idempotente_e_refazer(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            saida = tmp_path / "saida"
            row1 = linha_exemplo()
            row2 = linha_exemplo(
                shipment_order_id=ORDER_2,
                destination_id=DEST_2,
                seq=2,
                empresa="SEGUNDA EMPRESA LTDA",
                endereco="Rua Segunda, 55",
                numero="55",
            )
            entrada = tmp_path / "destinos.jsonl"
            entrada.write_text(
                json.dumps(row1) + "\n" + json.dumps(row2) + "\n", encoding="utf-8"
            )
            q1 = mod.montar_consultas(row1)
            q2 = mod.montar_consultas(row2)
            href2 = (
                "https://www.google.com/maps/place/SEGUNDA+EMPRESA+LTDA/"
                "data=!4m7!3m6!1s0x0:0x0!8m2!3d-25.2!4d-50.3"
            )
            ficha2 = pagina_ficha(
                url_final="https://www.google.com/maps/place/SEGUNDA+EMPRESA+LTDA/@-25.2,-50.3,17z/data=!3d-25.2000!4d-50.3000",
                html=html_ficha(
                    "SEGUNDA EMPRESA LTDA",
                    "Rua Segunda, 55 - Centro, Cidade Exemplo - PR, 89000-000",
                ),
                titulo="SEGUNDA EMPRESA LTDA - Google Maps",
                texto="SEGUNDA EMPRESA LTDA Rua Segunda, 55 - Centro Cidade Exemplo - PR",
            )

            buscas1: Dict[str, Any] = {}
            for q in q1:
                buscas1[mod.montar_url_busca(q)] = pagina_busca(
                    [{"href": HREF_OK, "texto": "OFICINA EXEMPLO PECAS LTDA"}]
                )
            for q in q2:
                buscas1[mod.montar_url_busca(q)] = RuntimeError("timeout simulado")
            driver1 = NavegadorFalso(buscas=buscas1, fichas={HREF_OK: pagina_ficha()})
            args = args_de(entrada, saida)
            r1 = rodar(args, driver1)
            self.assertEqual(
                r1["cargas"][0]["por_resultado"],
                {"confirmado": 1, "divergente": 0, "sem_ficha_google": 0, "erro": 1},
            )
            rel1 = json.loads((saida / CARGA / "relatorio.json").read_text(encoding="utf-8"))
            self.assertEqual([d["resultado"] for d in rel1["destinos"]], ["confirmado", "erro"])
            gerado_em_1 = rel1["gerado_em"]
            ev1_sha = rel1["destinos"][0]["evidencia_sha256"]

            # Retomada: destino 1 concluido nao e reconsultado; destino 2 (erro) e refeito.
            buscas2: Dict[str, Any] = {}
            for q in q2:
                buscas2[mod.montar_url_busca(q)] = pagina_busca(
                    [{"href": href2, "texto": "SEGUNDA EMPRESA LTDA"}]
                )
            driver2 = NavegadorFalso(buscas=buscas2, fichas={href2: ficha2})
            r2 = rodar(args, driver2)
            self.assertEqual(
                r2["cargas"][0]["por_resultado"],
                {"confirmado": 2, "divergente": 0, "sem_ficha_google": 0, "erro": 0},
            )
            q2_urls = {mod.montar_url_busca(q) for q in q2}
            self.assertEqual(set(driver2.urls_consultadas), q2_urls)
            self.assertEqual(driver2.hrefs_abertos, [href2])
            rel2 = json.loads((saida / CARGA / "relatorio.json").read_text(encoding="utf-8"))
            self.assertEqual(rel2["gerado_em"], gerado_em_1)
            self.assertEqual(rel2["destinos"][0]["evidencia_sha256"], ev1_sha)
            self.assertEqual(
                [d["resultado"] for d in rel2["destinos"]], ["confirmado", "confirmado"]
            )

            # --refazer: processa os dois de novo.
            buscas3 = dict(buscas2)
            for q in q1:
                buscas3[mod.montar_url_busca(q)] = pagina_busca(
                    [{"href": HREF_OK, "texto": "OFICINA EXEMPLO PECAS LTDA"}]
                )
            driver3 = NavegadorFalso(
                buscas=buscas3, fichas={HREF_OK: pagina_ficha(), href2: ficha2}
            )
            args_refazer = args_de(entrada, saida, refazer=True)
            r3 = rodar(args_refazer, driver3)
            self.assertEqual(
                r3["cargas"][0]["por_resultado"],
                {"confirmado": 2, "divergente": 0, "sem_ficha_google": 0, "erro": 0},
            )
            self.assertEqual(
                set(driver3.urls_consultadas),
                {mod.montar_url_busca(q) for q in q1 + q2},
            )

    def test_retry_recupera_consulta_e_abre_ficha_uma_vez(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            saida = tmp_path / "saida"
            row = linha_exemplo()
            q = mod.montar_consultas(row)[0]
            sucesso = pagina_busca(
                [{"href": HREF_OK, "texto": "OFICINA EXEMPLO PECAS LTDA"}]
            )
            driver = NavegadorFalso(
                buscas={mod.montar_url_busca(q): Sequencia(RuntimeError("falhou"), sucesso)},
                fichas={HREF_OK: pagina_ficha()},
            )
            # As demais consultas tambem respondem (sem candidato, para nao abrir ficha de novo)
            for outra in mod.montar_consultas(row)[1:]:
                driver.buscas[mod.montar_url_busca(outra)] = pagina_busca([])
            entrada = tmp_path / "destinos.json"
            entrada.write_text(json.dumps([row]), encoding="utf-8")
            args = args_de(entrada, saida, tentativas=2)
            resumo = rodar(args, driver)
            self.assertEqual(resumo["cargas"][0]["por_resultado"]["confirmado"], 1)
            self.assertEqual(driver.urls_consultadas.count(mod.montar_url_busca(q)), 2)
            self.assertEqual(driver.hrefs_abertos, [HREF_OK])

    def test_destino_invalido_vira_erro_sem_consultar(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            saida = tmp_path / "saida"
            row = linha_exemplo(destination_id="", empresa="")
            entrada = tmp_path / "destinos.json"
            entrada.write_text(json.dumps([row]), encoding="utf-8")
            driver = NavegadorFalso()
            resumo = rodar(args_de(entrada, saida), driver)
            self.assertEqual(resumo["cargas"][0]["por_resultado"]["erro"], 1)
            self.assertEqual(driver.urls_consultadas, [])
            self.assertEqual(driver.hrefs_abertos, [])
            rel = json.loads((saida / CARGA / "relatorio.json").read_text(encoding="utf-8"))
            self.assertEqual(rel["destinos"][0]["resultado"], "erro")
            self.assertTrue((saida / CARGA / rel["destinos"][0]["evidencia_path"]).is_file())

    def test_cli_valida_entrada_antes_de_abrir_navegador(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            saida = tmp_path / "saida"
            self.assertEqual(
                mod.main(
                    [
                        "--entrada-arquivo",
                        str(tmp_path / "nao-existe.json"),
                        "--saida",
                        str(saida),
                    ]
                ),
                2,
            )
            self.assertFalse(saida.exists())
            entrada = tmp_path / "invalida.json"
            entrada.write_text("[]", encoding="utf-8")
            self.assertEqual(
                mod.main(
                    ["--entrada-arquivo", str(entrada), "--saida", str(saida)]
                ),
                2,
            )
            with self.assertRaises(mod.ErroDeUso):
                mod._validar_args(mod.criar_parser().parse_args(
                    ["--entrada-arquivo", str(entrada), "--saida", str(saida), "--tolerancia-m", "-1"]
                ))


if __name__ == "__main__":
    unittest.main()
