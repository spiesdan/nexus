"""Testes offline do checagem-google-cargas.py (fixtures/mocks, sem rede).

Roda com:
    python3 -m unittest discover -s scripts/expedicao/tests -v
Também é chamado pelo teste Vitest `tests/unit/checagem-google-cargas.test.ts`
para entrar no `pnpm test:unit`.
"""
from __future__ import annotations

import argparse
import contextlib
import hashlib
import importlib.util
import io
import json
import os
import subprocess
import tempfile
import unittest
import urllib.parse
from pathlib import Path
from unittest import mock

BASE = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location(
    "checagem_google_cargas", BASE / "checagem-google-cargas.py"
)
assert SPEC and SPEC.loader
mod = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(mod)

FIXTURES = BASE / "fixtures"
ORG = "11111111-1111-4111-8111-111111111111"
OUTRA_ORG = "22222222-2222-4222-8222-222222222222"
CARGA = "33333333-3333-4333-8333-333333333333"
CARGA_2 = "44444444-4444-4444-8444-444444444444"
ORDER_1 = "55555555-5555-4555-8555-555555555555"
ORDER_2 = "66666666-6666-4666-8666-666666666666"
DEST_1 = "77777777-7777-4777-8777-777777777777"
DEST_2 = "88888888-8888-4888-8888-888888888888"


def fixture(nome: str) -> str:
    return (FIXTURES / nome).read_text(encoding="utf-8")


def linha_exemplo(**extra):
    row = {
        "organization_id": ORG,
        "carga_id": CARGA,
        "shipment_order_id": ORDER_1,
        "destination_id": DEST_1,
        "seq": 2,
        "empresa": "OFICINA EXEMPLO PECAS LTDA",
        "endereco": "AVENIDA BRASIL DAS FLORES, 123, BAIRRO EXEMPLO, Cidade Exemplo/PR",
        "numero": "671",
        "bairro": "BAIRRO EXEMPLO",
        "cidade": "Cidade Exemplo",
        "uf": "PR",
        "cep": "89000000",
        "geo_status": "ok",
        "geo_fonte": "nominatim:rua",
        "lat": -23.1234,
        "lng": -46.1234,
    }
    row.update(extra)
    return row


def linha_sem_ficha(**extra):
    row = {
        "organization_id": ORG,
        "carga_id": CARGA,
        "shipment_order_id": ORDER_2,
        "destination_id": DEST_2,
        "seq": 3,
        "empresa": "ACME PECAS LTDA",
        "endereco": "Avenida Brasil das Flores, 123, Cidade Exemplo/PR",
        "numero": "671",
        "bairro": "BAIRRO EXEMPLO",
        "cidade": "Cidade Exemplo",
        "uf": "PR",
        "cep": "89000000",
        "lat": -23.1230,
        "lng": -46.1230,
        "cliente_nome": "JOAO DA SILVA CLIENTE",
    }
    row.update(extra)
    return row


def navegador_por_fixture(mapa, chamadas=None):
    """Fake de browser: devolve HTML de fixture pela consulta (sem rede)."""

    def abrir(url: str) -> str:
        q = urllib.parse.parse_qs(urllib.parse.urlparse(url).query).get("q", [""])[0]
        if chamadas is not None:
            chamadas.append(q)
        for trecho, conteudo in mapa.items():
            if trecho.upper() in q.upper():
                if isinstance(conteudo, Exception):
                    raise conteudo
                return conteudo
        return fixture("google_maps_vazio.html")

    return mod.NavegadorGoogleMaps(abrir=abrir)


def processar(row, navegador, tmp: Path, **kwargs):
    return mod.processar_carga(
        org_id=ORG,
        carga_id=CARGA,
        destinos=[row],
        saida_root=tmp,
        navegador=navegador,
        tolerancia_m=kwargs.pop("tolerancia_m", 100.0),
        tentativas=kwargs.pop("tentativas", 2),
        pausa_s=kwargs.pop("pausa_s", 0.0),
        refazer=kwargs.pop("refazer", False),
    )


class TestNormalizacaoEndereco(unittest.TestCase):
    def test_normaliza_acentos_case_e_pontuacao(self):
        self.assertEqual(mod.normalizar("  Rua São José, nº 10  "), "RUA SAO JOSE N 10")
        self.assertEqual(mod.normalizar("Av. Brasil / PR-522"), "AV BRASIL / PR 522")

    def test_montar_endereco_usa_so_campos_do_destino_e_nao_repete(self):
        row = {
            "endereco": "Rua A, 10",
            "numero": "10",
            "bairro": "Centro",
            "cidade": "Irati",
            "uf": "PR",
            "cep": "84500000",
            "empresa": "EMPRESA X LTDA",
            "cliente_nome": "FULANO DE TAL",
            "poi": "POI CLIENTE",
        }
        endereco = mod.montar_endereco(row)
        self.assertIn("Rua A, 10", endereco)
        self.assertIn("Centro", endereco)
        self.assertIn("Irati/PR", endereco)
        self.assertIn("CEP 84500000", endereco)
        self.assertNotIn("FULANO", endereco)
        self.assertNotIn("POI CLIENTE", endereco)
        self.assertEqual(endereco.count("10"), 1)

    def test_montar_endereco_ignora_numero_sn_e_nao_duplica_cidade_uf(self):
        row = {
            "endereco": "Rua Marginal, S/N, Linha Rio dos Patos, Prudentópolis/PR",
            "numero": "S/N",
            "bairro": "Linha Rio dos Patos",
            "cidade": "Prudentópolis",
            "uf": "PR",
            "cep": "84400000",
        }
        endereco = mod.montar_endereco(row)
        self.assertEqual(endereco.count("S/N"), 1, "S/N já em endereço não pode ser duplicado")
        self.assertEqual(endereco.count("Prudentópolis"), 1)
        self.assertEqual(endereco.count("Linha Rio dos Patos"), 1)
        self.assertIn("CEP 84400000", endereco)

    def test_consultas_usam_empresa_e_endereco_nunca_cliente_ou_poi(self):
        row = linha_exemplo(cliente_nome="JOAO DA SILVA CLIENTE", poi="POI GENERICO")
        consultas = mod.montar_consultas(row)
        self.assertGreaterEqual(len(consultas), 3)
        self.assertTrue(any("OFICINA" in q.upper() for q in consultas))
        self.assertTrue(any("BRASIL DAS FLORES" in q.upper() for q in consultas))
        self.assertTrue(any("Brasil" in q or "BRASIL" in q for q in consultas))
        for q in consultas:
            self.assertNotIn("JOAO", q.upper())
            self.assertNotIn("POI", q.upper())

    def test_tokens_empresa_removem_legal_e_genericos_mas_mantem_distintivos(self):
        self.assertEqual(mod.tokens_empresa("CONSTRUTORA ALFA LTDA"), ["CONSTRUTORA", "ALFA"])
        self.assertEqual(mod.tokens_empresa("AUTO POSTO BETA LTDA"), ["BETA"])
        self.assertEqual(
            mod.tokens_empresa("OFICINA EXEMPLO PECAS LTDA"),
            ["OFICINA", "EXEMPLO", "PECAS"],
        )

    def test_tokens_endereco_ignoram_tipo_de_logradouro_e_cidade(self):
        tokens = mod.tokens_endereco(linha_exemplo())
        self.assertIn("FLORES", tokens)
        self.assertNotIn("AVENIDA", tokens)
        self.assertNotIn("CIDADE", tokens)
        self.assertNotIn("EXEMPLO", tokens)
        self.assertNotIn("PR", tokens)
        self.assertNotIn("BRASIL", tokens, "BRASIL é sufixo genérico e não pode confirmar endereço sozinho")


class TestParseGoogleMaps(unittest.TestCase):
    def test_parse_fixture_decodifica_unicode_e_deduplica_ftid(self):
        itens = mod.parse_google_maps_html(fixture("google_maps_oficina_exemplo.html"))
        self.assertEqual(len(itens), 2)
        primeiro = itens[0]
        self.assertEqual(primeiro["ftid"], "0xaaaa111122223333:0x4444555566667777")
        self.assertIn("EXEMPLO PECAS", primeiro["descricao"])
        self.assertAlmostEqual(primeiro["lat"], -23.1234567, places=7)
        self.assertAlmostEqual(primeiro["lng"], -46.1234567, places=7)
        self.assertEqual(itens[1]["descricao"], "Outro Lugar Sem Relacao - Rua Teste, 10, Cidade Exemplo - PR")

    def test_parse_html_vazio(self):
        self.assertEqual(mod.parse_google_maps_html(fixture("google_maps_vazio.html")), [])
        self.assertEqual(mod.parse_google_maps_html(""), [])

    def test_navegador_monta_url_embed_e_parseia(self):
        chamadas = []
        nav = navegador_por_fixture({"OFICINA": fixture("google_maps_oficina_exemplo.html")}, chamadas)
        bruto = nav.consultar("OFICINA Cidade Exemplo PR")
        self.assertEqual(len(chamadas), 1)
        self.assertIn("maps.google.com/maps?q=", bruto["url"])
        self.assertIn("output=embed", bruto["url"])
        self.assertIn("hl=pt-BR", bruto["url"])
        self.assertNotIn("key=", bruto["url"].lower())
        self.assertEqual(len(bruto["itens"]), 2)


class TestClassificacao(unittest.TestCase):
    def test_empresa_confere_exige_tokens_distintivos(self):
        self.assertGreater(mod.empresa_confere("OFICINA EXEMPLO PECAS LTDA", "OFICINA COMUNICAÇÃO VISUAL - CIDADE EXEMPLO"), 0)
        self.assertGreater(mod.empresa_confere("MECANICA EXEMPLO TORNO E SOLDA LTDA", "MECANICA EXEMPLO - CIDADE EXEMPLO"), 0)
        self.assertEqual(mod.empresa_confere("ACME PECAS LTDA", "JOAO DA SILVA CLIENTE - RUA X"), 0.0)
        self.assertEqual(mod.empresa_confere("ACME PECAS LTDA", "POSTO GENERICO - RUA X"), 0.0)

    def test_confirmado_quando_empresa_endereco_cidade_e_distancia_conferem(self):
        chamadas = []
        nav = navegador_por_fixture(
            {
                "OFICINA": fixture("google_maps_oficina_exemplo.html"),
                "FLORES": fixture("google_maps_oficina_exemplo.html"),
            },
            chamadas,
        )
        with tempfile.TemporaryDirectory() as tmp:
            resumo = processar(linha_exemplo(), nav, Path(tmp))
            self.assertEqual(resumo["por_resultado"]["confirmado"], 1)
            relatorio = json.loads((Path(tmp) / CARGA / "relatorio.json").read_text(encoding="utf-8"))
            row = relatorio["destinos"][0]
            self.assertEqual(row["resultado"], "confirmado")
            self.assertIsNone(row.get("erro"))
            self.assertGreaterEqual(len(chamadas), 2)
            self.assertIn("OFICINA EXEMPLO PECAS LTDA", row["consulta_executada"])
            self.assertIn("Cidade Exemplo", row["consulta_executada"])
            self.assertIsNotNone(row["nome_local_achado"])
            self.assertIn("OFICINA", row["nome_local_achado"])
            self.assertIn("FLORES", row["local_achado"].upper())
            self.assertAlmostEqual(row["lat_google"], -23.1234567, places=7)
            self.assertAlmostEqual(row["lng_google"], -46.1234567, places=7)
            self.assertIsNotNone(row["distancia_m"])
            self.assertLessEqual(row["distancia_m"], 100)
            self.assertTrue(row["evidencia_path"].startswith("evidencias/"))
            ev = Path(tmp) / CARGA / row["evidencia_path"]
            self.assertTrue(ev.exists())
            self.assertEqual(row["evidencia_sha256"], hashlib.sha256(ev.read_bytes()).hexdigest())
            ev_data = json.loads(ev.read_text(encoding="utf-8"))
            self.assertEqual(ev_data["resultado"], "confirmado")
            self.assertTrue(any(c.get("html_path") for c in ev_data["consultas"]))
            html_ev = Path(tmp) / CARGA / ev_data["consultas"][0]["html_path"]
            self.assertTrue(html_ev.exists())
            self.assertEqual(
                ev_data["consultas"][0]["html_sha256"],
                hashlib.sha256(html_ev.read_bytes()).hexdigest(),
            )
            tsv = (Path(tmp) / CARGA / "relatorio.tsv").read_text(encoding="utf-8").splitlines()
            cabecalho = tsv[0].split("\t")
            self.assertEqual(cabecalho, mod.CAMPOS_TSV)
            self.assertEqual(len(tsv), 2)
            valores = dict(zip(cabecalho, tsv[1].split("\t")))
            self.assertEqual(valores["resultado"], "confirmado")
            self.assertEqual(valores["carga_id"], CARGA)
            self.assertEqual(valores["shipment_order_id"], ORDER_1)
            self.assertTrue(valores["evidencia_sha256"])

    def test_divergente_por_distancia_acima_da_tolerancia(self):
        nav = navegador_por_fixture(
            {
                "OFICINA": fixture("google_maps_oficina_exemplo.html"),
                "FLORES": fixture("google_maps_oficina_exemplo.html"),
            }
        )
        with tempfile.TemporaryDirectory() as tmp:
            # ponto atual longe do local Google (mais de 100 m)
            processar(linha_exemplo(lat=-23.20, lng=-46.20), nav, Path(tmp))
            row = json.loads((Path(tmp) / CARGA / "relatorio.json").read_text(encoding="utf-8"))["destinos"][0]
            self.assertEqual(row["resultado"], "divergente")
            self.assertIn("distância", row["motivo"])
            self.assertGreater(row["distancia_m"], 100)

    def test_divergente_por_endereco_ou_cidade_do_google(self):
        nav = navegador_por_fixture(
            {
                "OFICINA": fixture("google_maps_oficina_exemplo.html"),
                "BRASIL": fixture("google_maps_oficina_exemplo.html"),
            }
        )
        with tempfile.TemporaryDirectory() as tmp:
            # mesmo pino perto, mas destino em endereço que o Google não mostra
            processar(
                linha_exemplo(endereco="Rua Sem Correspondencia, 123, Cidade Exemplo/PR"),
                nav,
                Path(tmp),
            )
            row = json.loads((Path(tmp) / CARGA / "relatorio.json").read_text(encoding="utf-8"))["destinos"][0]
            self.assertEqual(row["resultado"], "divergente")
            self.assertIn("endereço", row["motivo"])

        with tempfile.TemporaryDirectory() as tmp:
            nav = navegador_por_fixture({"OFICINA": fixture("google_maps_oficina_exemplo.html")})
            processar(linha_exemplo(cidade="Outra Cidade"), nav, Path(tmp))
            row = json.loads((Path(tmp) / CARGA / "relatorio.json").read_text(encoding="utf-8"))["destinos"][0]
            self.assertEqual(row["resultado"], "divergente")
            self.assertIn("cidade", row["motivo"])

    def test_sem_ficha_google_quando_so_ha_poi_ou_nome_de_cliente(self):
        chamadas = []
        nav = navegador_por_fixture(
            {"FLORES": fixture("google_maps_poi_cliente.html")}, chamadas
        )
        with tempfile.TemporaryDirectory() as tmp:
            processar(linha_sem_ficha(), nav, Path(tmp))
            row = json.loads((Path(tmp) / CARGA / "relatorio.json").read_text(encoding="utf-8"))["destinos"][0]
            self.assertEqual(row["resultado"], "sem_ficha_google")
            self.assertIsNone(row["nome_local_achado"])
            self.assertIsNone(row["local_achado"])
            self.assertIsNone(row["lat_google"])
            self.assertTrue(any("JOAO" in c.upper() for c in chamadas) is False)
            self.assertTrue(any("FLORES" in c.upper() for c in chamadas))

    def test_erro_quando_browser_falha_e_registra_evidencia(self):
        chamadas = []

        def abrir(_url):
            chamadas.append(_url)
            raise RuntimeError("falha simulada de rede")

        nav = mod.NavegadorGoogleMaps(abrir=abrir)
        with tempfile.TemporaryDirectory() as tmp:
            resumo = processar(linha_exemplo(), nav, Path(tmp), tentativas=2, pausa_s=0.0)
            self.assertEqual(resumo["por_resultado"]["erro"], 1)
            row = json.loads((Path(tmp) / CARGA / "relatorio.json").read_text(encoding="utf-8"))["destinos"][0]
            self.assertEqual(row["resultado"], "erro")
            self.assertIn("Google Maps", row["motivo"])
            self.assertEqual(len(chamadas), len(mod.montar_consultas(linha_exemplo())) * 2)
            ev = Path(tmp) / CARGA / row["evidencia_path"]
            self.assertTrue(ev.exists())
            self.assertEqual(row["evidencia_sha256"], hashlib.sha256(ev.read_bytes()).hexdigest())

    def test_retry_recupera_falha_temporaria(self):
        estado = {"n": 0}

        def abrir(_url):
            estado["n"] += 1
            if estado["n"] == 1:
                raise RuntimeError("falha temporária")
            return fixture("google_maps_oficina_exemplo.html")

        nav = mod.NavegadorGoogleMaps(abrir=abrir)
        with tempfile.TemporaryDirectory() as tmp:
            processar(linha_exemplo(), nav, Path(tmp), tentativas=2, pausa_s=0.0)
            row = json.loads((Path(tmp) / CARGA / "relatorio.json").read_text(encoding="utf-8"))["destinos"][0]
            self.assertEqual(row["resultado"], "confirmado")
            self.assertGreaterEqual(estado["n"], 2)

    def test_destino_invalido_vira_erro_sem_consultar_browser(self):
        chamadas = []
        nav = navegador_por_fixture({}, chamadas)
        with tempfile.TemporaryDirectory() as tmp:
            processar(linha_exemplo(empresa=""), nav, Path(tmp))
            row = json.loads((Path(tmp) / CARGA / "relatorio.json").read_text(encoding="utf-8"))["destinos"][0]
            self.assertEqual(row["resultado"], "erro")
            self.assertIn("empresa", row["motivo"])
            self.assertEqual(chamadas, [])


class TestIdempotenciaRetomada(unittest.TestCase):
    def test_segunda_execucao_nao_consulta_nem_duplica(self):
        chamadas_1 = []
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            nav1 = navegador_por_fixture(
                {"OFICINA": fixture("google_maps_oficina_exemplo.html")}, chamadas_1
            )
            resumo1 = mod.processar_carga(
                ORG, CARGA, [linha_exemplo()], tmp_path, nav1, 100.0, 2, 0.0
            )
            self.assertEqual(resumo1["total"], 1)
            self.assertGreater(len(chamadas_1), 0)
            json_antes = (tmp_path / CARGA / "relatorio.json").read_bytes()
            tsv_antes = (tmp_path / CARGA / "relatorio.tsv").read_bytes()

            chamadas_2 = []
            nav2 = navegador_por_fixture(
                {"OFICINA": fixture("google_maps_oficina_exemplo.html")}, chamadas_2
            )
            resumo2 = mod.processar_carga(
                ORG, CARGA, [linha_exemplo()], tmp_path, nav2, 100.0, 2, 0.0
            )
            self.assertEqual(resumo2["total"], 1)
            self.assertEqual(chamadas_2, [])
            self.assertEqual((tmp_path / CARGA / "relatorio.json").read_bytes(), json_antes)
            self.assertEqual((tmp_path / CARGA / "relatorio.tsv").read_bytes(), tsv_antes)
            self.assertEqual(len(list((tmp_path / CARGA / "evidencias").glob("*.json"))), 1)

    def test_retoma_so_o_que_falhou_e_mantem_concluido(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            row1 = linha_exemplo()
            row2 = linha_exemplo(
                shipment_order_id=ORDER_2,
                destination_id=DEST_2,
                seq=3,
                empresa="FALHA TEMPORARIA LTDA",
            )
            # Primeira execução: row2 sempre falha; row1 confirma.
            def abrir1(url):
                q = urllib.parse.parse_qs(urllib.parse.urlparse(url).query).get("q", [""])[0]
                if "FALHA" in q.upper():
                    raise RuntimeError("fora do ar")
                return fixture("google_maps_oficina_exemplo.html")

            nav1 = mod.NavegadorGoogleMaps(abrir=abrir1)
            resumo1 = mod.processar_carga(
                ORG, CARGA, [row1, row2], tmp_path, nav1, 100.0, 1, 0.0
            )
            self.assertEqual(resumo1["por_resultado"]["confirmado"], 1)
            self.assertEqual(resumo1["por_resultado"]["erro"], 1)
            antes = json.loads((tmp_path / CARGA / "relatorio.json").read_text(encoding="utf-8"))["destinos"]
            row1_antes = [r for r in antes if r["shipment_order_id"] == ORDER_1][0]
            self.assertEqual(row1_antes["resultado"], "confirmado")
            self.assertEqual(row1_antes["evidencia_sha256"], antes[0]["evidencia_sha256"])

            chamadas_2 = []
            nav2 = navegador_por_fixture({}, chamadas_2)
            resumo2 = mod.processar_carga(
                ORG, CARGA, [row1, row2], tmp_path, nav2, 100.0, 1, 0.0
            )
            self.assertEqual(resumo2["total"], 2)
            self.assertEqual(resumo2["por_resultado"]["erro"], 0)
            depois = json.loads((tmp_path / CARGA / "relatorio.json").read_text(encoding="utf-8"))["destinos"]
            self.assertEqual(len(depois), 2)
            row1_depois = [r for r in depois if r["shipment_order_id"] == ORDER_1][0]
            self.assertEqual(row1_depois, row1_antes)
            self.assertTrue(chamadas_2)
            self.assertTrue(any("FALHA" in q.upper() for q in chamadas_2))
            self.assertTrue(
                all("OFICINA" not in q.upper() for q in chamadas_2),
                "destino já concluído não pode voltar ao browser",
            )
            row2_depois = [r for r in depois if r["shipment_order_id"] == ORDER_2][0]
            self.assertEqual(row2_depois["resultado"], "sem_ficha_google")

    def test_refazer_reprocessa_todos(self):
        chamadas = []
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            nav = navegador_por_fixture(
                {"OFICINA": fixture("google_maps_oficina_exemplo.html")}, chamadas
            )
            mod.processar_carga(ORG, CARGA, [linha_exemplo()], tmp_path, nav, 100.0, 1, 0.0)
            n1 = len(chamadas)
            mod.processar_carga(
                ORG, CARGA, [linha_exemplo()], tmp_path, nav, 100.0, 1, 0.0, refazer=True
            )
            self.assertGreater(len(chamadas), n1)


class TestEntradaConfigSql(unittest.TestCase):
    def test_valida_uuids_e_cargas_repetidas(self):
        self.assertEqual(mod.validar_uuid(ORG, "--org"), ORG)
        with self.assertRaises(mod.ErroDeUso):
            mod.validar_uuid("nao-e-uuid", "--org")
        args = argparse.Namespace(
            carga=[f"{CARGA},{CARGA_2}", CARGA], cargas_arquivo=None
        )
        self.assertEqual(mod.normalizar_cargas(args), [CARGA, CARGA_2])
        with self.assertRaises(mod.ErroDeUso):
            mod.normalizar_cargas(argparse.Namespace(carga=[], cargas_arquivo=None))

    def test_carregar_destinos_arquivo_filtra_org_e_cargas(self):
        linhas = [
            linha_exemplo(),
            linha_exemplo(
                organization_id=OUTRA_ORG, shipment_order_id="99999999-9999-4999-8999-999999999999"
            ),
            linha_exemplo(
                carga_id=CARGA_2,
                shipment_order_id="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
                destination_id="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
            ),
        ]
        with tempfile.TemporaryDirectory() as tmp:
            arq_json = Path(tmp) / "destinos.json"
            arq_json.write_text(json.dumps(linhas), encoding="utf-8")
            filtrados = mod.carregar_destinos_arquivo(arq_json, ORG, [CARGA])
            self.assertEqual(len(filtrados), 1)
            self.assertEqual(filtrados[0]["shipment_order_id"], ORDER_1)
            self.assertEqual(filtrados[0]["organization_id"], ORG)

            arq_jsonl = Path(tmp) / "destinos.jsonl"
            arq_jsonl.write_text("\n".join(json.dumps(l) for l in linhas), encoding="utf-8")
            filtrados2 = mod.carregar_destinos_arquivo(arq_jsonl, OUTRA_ORG, [CARGA])
            self.assertEqual(len(filtrados2), 1)
            self.assertEqual(filtrados2[0]["organization_id"], OUTRA_ORG)

    def test_sql_select_readonly_com_filtro_de_tenant_e_cargas(self):
        sql = mod.montar_sql(ORG, [CARGA, CARGA_2])
        baixo = sql.lower()
        self.assertTrue(sql.strip().startswith("select"))
        self.assertIn("public.shipments", sql)
        self.assertIn("public.shipment_orders", sql)
        self.assertIn("public.shipment_destinations", sql)
        self.assertIn(f"'{ORG}'", sql)
        self.assertIn(f"'{CARGA}'", sql)
        self.assertIn(f"'{CARGA_2}'", sql)
        self.assertIn("s.organization_id", sql)
        self.assertIn("so.organization_id", sql)
        for proibido in ("insert ", "update ", "delete ", "alter ", "drop "):
            self.assertNotIn(proibido, baixo)
        with self.assertRaises(mod.ErroDeUso):
            mod.montar_sql(ORG, ["x'; drop table contacts; --"])

    def test_comando_ssh_le_arquivo_seguro_sem_imprimir_valor(self):
        with tempfile.TemporaryDirectory() as tmp:
            env_file = Path(tmp) / ".env.expedicao"
            env_file.write_text(
                "EXPEDICAO_SSH_HOST=host-teste\n"
                "EXPEDICAO_DB_CONTAINER=container-teste\n"
                "EXPEDICAO_PSQL_USER=leitor\n"
                "EXPEDICAO_PSQL_DB=banco\n"
                "EXPEDICAO_SSH_PORT=2222\n"
                "SEGREDO_NAO_DEVE_SAIR=super-secreto\n",
                encoding="utf-8",
            )
            self.assertEqual(
                mod.carregar_env_arquivo(env_file).get("EXPEDICAO_SSH_HOST"), "host-teste"
            )
            self.assertNotIn("SEGREDO_NAO_DEVE_SAIR", mod.carregar_env_arquivo(env_file))
            with mock.patch.dict(os.environ, {}, clear=True):
                cfg = mod.obter_config(argparse.Namespace(env_file=str(env_file)))
            self.assertEqual(cfg["EXPEDICAO_SSH_HOST"], "host-teste")
            self.assertEqual(cfg["EXPEDICAO_DB_CONTAINER"], "container-teste")
            comando = mod.montar_comando_ssh(ORG, [CARGA], cfg)
            self.assertEqual(comando[0], "ssh")
            self.assertIn("host-teste", comando)
            remoto = comando[-1]
            self.assertIn("default_transaction_read_only=on", remoto)
            self.assertIn("container-teste", remoto)
            self.assertIn("psql -U leitor -d banco", remoto)
            self.assertNotIn("super-secreto", " ".join(comando))

    def test_config_invalida_falha_fechado(self):
        with tempfile.TemporaryDirectory() as tmp:
            env_file = Path(tmp) / ".env.expedicao"
            env_file.write_text("EXPEDICAO_SSH_HOST=host;rm -rf /\n", encoding="utf-8")
            with mock.patch.dict(os.environ, {}, clear=True):
                with self.assertRaises(mod.ErroDeUso):
                    mod.obter_config(argparse.Namespace(env_file=str(env_file)))

    def test_consultar_destinos_db_parseia_saida_e_nao_vaza_segredo(self):
        cfg = {
            "EXPEDICAO_SSH_HOST": "vps",
            "EXPEDICAO_SSH_PORT": "22",
            "EXPEDICAO_SSH_KEY": "",
            "EXPEDICAO_DB_CONTAINER": "supabase_db_selfhost",
            "EXPEDICAO_PSQL_USER": "postgres",
            "EXPEDICAO_PSQL_DB": "postgres",
        }
        proc_ok = mock.Mock(returncode=0, stdout=json.dumps([linha_exemplo()]), stderr="")
        with mock.patch.object(mod.subprocess, "run", return_value=proc_ok):
            rows = mod.consultar_destinos_db(ORG, [CARGA], cfg)
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0]["destination_id"], DEST_1)

        proc_err = mock.Mock(returncode=1, stdout="", stderr="falha de conexao sem segredo")
        with mock.patch.object(mod.subprocess, "run", return_value=proc_err):
            with self.assertRaises(RuntimeError) as ctx:
                mod.consultar_destinos_db(ORG, [CARGA], cfg)
            self.assertNotIn("EXPEDICAO_SSH", str(ctx.exception))

    @unittest.skipIf(not Path("/bin/sh").exists(), "shell POSIX indisponível")
    def test_consultar_destinos_db_passa_sql_intacto_pelo_shell_real(self):
        """Sem mock de subprocess: ssh/docker falsos no PATH executam o shell real.

        Se o SQL for citado com json.dumps (aspas duplas), o \\n chega literal
        ao psql e o Postgres falha com syntax error; aqui o docker falso captura
        o argumento de -c e o teste compara com o SQL multi-linha esperado.
        """
        cfg = {
            "EXPEDICAO_SSH_HOST": "vps",
            "EXPEDICAO_SSH_PORT": "22",
            "EXPEDICAO_SSH_KEY": "",
            "EXPEDICAO_DB_CONTAINER": "supabase_db_selfhost",
            "EXPEDICAO_PSQL_USER": "postgres",
            "EXPEDICAO_PSQL_DB": "postgres",
        }
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            bin_dir = tmp_path / "bin"
            bin_dir.mkdir()
            captura = tmp_path / "sql.txt"
            row = linha_exemplo()
            saida_json = json.dumps([row])
            ssh_falso = bin_dir / "ssh"
            ssh_falso.write_text(
                "#!/bin/sh\n"
                "for ultimo in \"$@\"; do :; done\n"
                "exec /bin/sh -c \"$ultimo\"\n",
                encoding="utf-8",
            )
            docker_falso = bin_dir / "docker"
            docker_falso.write_text(
                "#!/bin/sh\n"
                "anterior=\"\"\n"
                "for arg in \"$@\"; do\n"
                "  if [ \"$anterior\" = \"-c\" ]; then\n"
                "    printf '%s' \"$arg\" > \"$CAPTURA_SQL\"\n"
                "    printf '%s' \"$SAIDA_JSON\"\n"
                "    exit 0\n"
                "  fi\n"
                "  anterior=\"$arg\"\n"
                "done\n"
                "echo psql sem -c >&2\n"
                "exit 2\n",
                encoding="utf-8",
            )
            ssh_falso.chmod(0o755)
            docker_falso.chmod(0o755)
            env = os.environ.copy()
            env["PATH"] = f"{bin_dir}{os.pathsep}{env.get('PATH', '')}"
            env["CAPTURA_SQL"] = str(captura)
            env["SAIDA_JSON"] = saida_json
            with mock.patch.dict(os.environ, env, clear=True):
                rows = mod.consultar_destinos_db(ORG, [CARGA], cfg)
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0]["destination_id"], DEST_1)
            recebido = captura.read_text(encoding="utf-8")
            self.assertEqual(recebido, mod.montar_sql(ORG, [CARGA]))
            self.assertIn("\n", recebido)
            self.assertNotIn("\\n", recebido)

    def test_main_arquivo_offline_grava_relatorio(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            entrada = tmp_path / "destinos.json"
            entrada.write_text(json.dumps([linha_exemplo()]), encoding="utf-8")
            saida = tmp_path / "saida"
            # Sem browser real: substitui NavegadorGoogleMaps no processo.
            chamadas = []
            nav = navegador_por_fixture(
                {"OFICINA": fixture("google_maps_oficina_exemplo.html")}, chamadas
            )
            with mock.patch.object(mod, "NavegadorGoogleMaps", return_value=nav):
                out = io.StringIO()
                err = io.StringIO()
                with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                    rc = mod.main(
                        [
                            "--org",
                            ORG,
                            "--carga",
                            CARGA,
                            "--entrada-arquivo",
                            str(entrada),
                            "--saida",
                            str(saida),
                            "--intervalo-s",
                            "0",
                        ]
                    )
            self.assertEqual(rc, 0)
            resumo = json.loads(out.getvalue())
            self.assertEqual(resumo["cargas"][0]["total"], 1)
            self.assertEqual(resumo["cargas"][0]["por_resultado"]["confirmado"], 1)
            self.assertTrue((saida / CARGA / "relatorio.json").exists())
            self.assertTrue((saida / CARGA / "relatorio.tsv").exists())

    def test_main_rejeita_org_invalida(self):
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            rc = mod.main(["--org", "x", "--carga", CARGA, "--saida", "/tmp/nao-usado"])
        self.assertEqual(rc, 2)
        self.assertIn("--org", err.getvalue())


if __name__ == "__main__":
    unittest.main()
