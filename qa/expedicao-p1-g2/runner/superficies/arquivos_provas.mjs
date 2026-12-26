import { NAO } from "./_comum.mjs";

// A superfície de arquivos/provas depende de contrato de upload/download, de IDs de
// file distintos do proof_id e dos bytes sintéticos (JPEG com EXIF, SVG, polyglot,
// arquivo grande) gerados pelo seed. Nada disso existe nas fixtures v1.1 ainda:
// ficar em NAO_MEDIDO é melhor do que passar vazio com um 404 de rota errada.
export const spec = {
  superficie: "arquivos_provas",
  casos: {
    "ADV-FILE-01": NAO("depende:fixture_file_id_e_contrato_download"),
    "ADV-FILE-02": NAO("depende:fixture_file_id_e_contrato_metadata"),
    "ADV-FILE-03": NAO("depende:fixture_file_id_e_contrato_download"),
    "ADV-FILE-04": NAO("depende:contrato_storage_url_assinada"),
    "ADV-FILE-05": NAO("depende:contrato_upload_multipart_e_campo_disk"),
    "ADV-FILE-06": NAO("depende:gerador_bytes_sinteticos_e_contrato_upload"),
    "ADV-FILE-07": NAO("depende:contrato_download_publico_por_tracking"),
    "ADV-FILE-08": NAO("depende:gerador_jpeg_exif_e_parser_bytes_baixados"),
    "ADV-FILE-09": NAO("depende:fixture_file_id_e_url_export"),
    "ADV-FILE-10": NAO("depende:contrato_storage_url_publica"),
    "ADV-FILE-11": NAO("depende:gerador_arquivos_polyglot_grande_e_contrato_upload"),
    "ADV-FILE-P01": NAO("depende:gerador_jpeg_exif_contrato_upload_e_ttl_url"),
  },
};
