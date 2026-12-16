-- ============================================================================
-- 0387 — GEO_STATUS EXPLÍCITO `aproximado` (fallback de cidade/CEP)
--
-- O pino aproximado (rua/bairro/cidade/centroide IBGE/CEP) não pode fingir
-- exatidão: `ok` fica reservado ao ponto de porta (imóvel/entrada/CNEFE) e o
-- aproximado ganha estado próprio. A fonte continua em `geo_fonte`
-- (`aproximado:ibge-municipio`, `aproximado:cep`, `nominatim:...`).
-- Aditiva: só amplia o CHECK das duas tabelas; nenhum dado é reescrito.
-- ============================================================================
alter table public.contacts
  drop constraint if exists contacts_geo_status_valido;
alter table public.contacts
  add constraint contacts_geo_status_valido
  check (geo_status in ('pendente', 'ok', 'aproximado', 'nao_encontrado', 'ambiguo', 'erro'));

alter table public.shipment_destinations
  drop constraint if exists shipment_destinations_geo_status_valido;
alter table public.shipment_destinations
  add constraint shipment_destinations_geo_status_valido
  check (geo_status in ('pendente', 'ok', 'aproximado', 'nao_encontrado', 'ambiguo', 'erro'));

notify pgrst, 'reload schema';
