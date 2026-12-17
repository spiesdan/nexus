-- ============================================================================
-- 0389 — CHECAGEM GOOGLE MAPS: `confirmado` SÓ COM EVIDÊNCIA REAL COMPLETA
--
-- Regra do dono (16/12/2026) + QA (17/12/2026): `confirmado` sem empresa,
-- endereço, resultado, coordenadas, URL/fonte com URL, arquivo + sha256 e
-- checked_at/by liberava o gate `montando -> em_rota` sem prova nenhuma. A
-- tabela tem 0 linhas hoje, então a constraint entra sem migração de dados.
-- A API/schema e o gate repetem a mesma régua (defesa em profundidade).
-- ============================================================================

alter table public.shipment_destination_google_checks
  drop constraint if exists shipment_destination_google_checks_confirmado_com_evidencia;

alter table public.shipment_destination_google_checks
  add constraint shipment_destination_google_checks_confirmado_com_evidencia
  check (
    status <> 'confirmado'
    or (
      length(btrim(coalesce(empresa_consultada, ''))) > 0
      and length(btrim(coalesce(endereco_consultado, ''))) > 0
      and length(btrim(coalesce(resultado_nome, ''))) > 0
      and latitude_google is not null
      and longitude_google is not null
      and (
        coalesce(url_ref, '') ~* '^https?://[^[:space:]]+$'
        or coalesce(fonte, '') ~* 'https?://[^[:space:]]+'
      )
      and length(btrim(coalesce(evidencia_path, ''))) > 0
      and coalesce(evidencia_sha256, '') ~ '^[a-f0-9]{64}$'
      and checked_at is not null
      and length(btrim(coalesce(checked_by, ''))) > 0
    )
  );

comment on constraint shipment_destination_google_checks_confirmado_com_evidencia
  on public.shipment_destination_google_checks is
  'confirmado exige empresa/endereço/resultado, coordenadas, URL ou fonte com URL, arquivo + sha256 e checked_at/by; sem isso o gate não libera.';

notify pgrst, 'reload schema';
