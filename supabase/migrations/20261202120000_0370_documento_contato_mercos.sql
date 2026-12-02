-- ============================================================================
-- 0370 — DOCUMENTO DO DESTINATÁRIO QUANDO O MERCOS MUDA (hotfix 3.2.7)
--
-- O pedido guarda `cliente_documento` (snapshot do Mercos) e aponta para um
-- contato. A sincronização atualizava o snapshot, mas o contato ficava velho
-- (`coalesce(cnpj, …)` e `source_metadata` intocado) — e a emissão prefere o
-- cadastro. A nota do pedido 19713 sairia com o CNPJ antigo.
--
-- Este trigger fecha os DOIS caminhos (importação e sincronização) sem
-- reemitir as funções grandes:
--
--   1. se já existe OUTRO contato da mesma organização com o documento novo,
--      REVINCULA o pedido a ele — o cadastro inteiro (documento, IE, endereço)
--      vem de uma fonte só; não se mistura CNPJ de um com IE de outro;
--   2. se não existe, atualiza o contato vinculado sob a condição que preserva
--      edição manual: `cnpj` nulo, igual ao snapshot ANTIGO do pedido ou igual
--      ao documento do Mercos nos metadados. `cnpj` divergente é edição manual
--      e NÃO é sobrescrito;
--   3. o metadado `source_metadata.mercos.documento` acompanha, senão a próxima
--      mudança deixa de propagar.
--
-- A IE não vem do Mercos: quando falta no cadastro, a emissão fica bloqueada
-- pelo resolvedor (não se inventa IE). Sem correção em massa de dados.
-- ============================================================================

create or replace function public.fn_mercos_propagar_documento_contato()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_novo text;
  v_antigo text;
  v_cnpj text;
  v_meta text;
  v_outro uuid;
begin
  if new.origem is distinct from 'mercos' or new.contact_id is null then
    return new;
  end if;

  v_novo := regexp_replace(coalesce(new.cliente_documento, ''), '\D', '', 'g');
  if length(v_novo) not in (11, 14) then
    return new;
  end if;

  v_antigo := case
    when tg_op = 'UPDATE' then regexp_replace(coalesce(old.cliente_documento, ''), '\D', '', 'g')
    else ''
  end;

  select
    regexp_replace(coalesce(cnpj, ''), '\D', '', 'g'),
    regexp_replace(coalesce(source_metadata->'mercos'->>'documento', ''), '\D', '', 'g')
    into v_cnpj, v_meta
    from public.contacts
   where id = new.contact_id
     and organization_id = new.organization_id
   for update;

  if not found then
    return new;
  end if;

  -- 1) Há cadastro com o documento novo? Revincular é melhor que reescrever:
  --    o cliente pode ter dois cadastros (um com IE antiga), e a nota tem de
  --    levar documento + IE + endereço do MESMO cadastro.
  if v_cnpj is distinct from v_novo or v_cnpj = '' then
    select c.id into v_outro
      from public.contacts c
     where c.organization_id = new.organization_id
       and c.id <> new.contact_id
       and (
         regexp_replace(coalesce(c.cnpj, ''), '\D', '', 'g') = v_novo
         or regexp_replace(coalesce(c.source_metadata->'mercos'->>'documento', ''), '\D', '', 'g') = v_novo
       )
     order by c.created_at
     limit 1;

    if v_outro is not null then
      update public.commercial_orders
         set contact_id = v_outro
       where id = new.id
         and organization_id = new.organization_id;
      return new;
    end if;
  end if;

  -- 2) Sem cadastro correspondente: atualiza o vinculado SÓ se o documento não
  --    foi editado à mão (nulo, igual ao metadado ou igual ao snapshot antigo).
  if v_cnpj <> '' and v_cnpj <> v_meta and v_cnpj <> v_antigo then
    return new;
  end if;

  update public.contacts
     set cnpj = case when length(v_novo) = 14 then v_novo else null end,
         -- jsonb_set NÃO cria objeto intermediário: sem o set de '{mercos}'
         -- antes, um contato com source_metadata '{}' ficava sem o documento
         -- e o resolvedor o tratava como edição manual (emitia errado).
         source_metadata = jsonb_set(
           jsonb_set(
             coalesce(source_metadata, '{}'::jsonb),
             '{mercos}',
             case
               when jsonb_typeof(coalesce(source_metadata, '{}'::jsonb)->'mercos') = 'object'
                 then coalesce(source_metadata, '{}'::jsonb)->'mercos'
               else '{}'::jsonb
             end,
             true
           ),
           '{mercos,documento}',
           to_jsonb(new.cliente_documento),
           true
         ),
         updated_at = now()
   where id = new.contact_id
     and organization_id = new.organization_id;

  return new;
end;
$$;

revoke execute on function public.fn_mercos_propagar_documento_contato() from public, anon, authenticated;
grant execute on function public.fn_mercos_propagar_documento_contato() to service_role;

drop trigger if exists trg_mercos_documento_contato on public.commercial_orders;
create trigger trg_mercos_documento_contato
  after insert or update of cliente_documento on public.commercial_orders
  for each row
  execute function public.fn_mercos_propagar_documento_contato();

comment on function public.fn_mercos_propagar_documento_contato() is
  'Propaga o documento do pedido Mercos para o contato: revincula quando há cadastro com o documento, senão atualiza cnpj/metadado preservando edição manual (cnpj divergente). Não inventa IE.';

notify pgrst, 'reload schema';
