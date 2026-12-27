-- Транзакционное удаление импортированного документа и связанных версий показателей.
-- Выполнить один раз в Supabase SQL Editor перед использованием кнопки «Удалить импорт».
-- Работает под текущим пользователем: применяются его права и RLS-политики.

create or replace function public.delete_source_document(document_uuid uuid)
returns table(deleted_facts integer, restored_facts integer)
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  deleted_count integer := 0;
  restored_count integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Для удаления требуется авторизация.';
  end if;

  if not public.is_admin() then
    raise exception 'Недостаточно прав: режим только чтения.';
  end if;

  if exists (
    select 1 from public.source_documents
    where id = document_uuid and status = 'processing'
  ) then
    raise exception 'Документ обрабатывается. Дождитесь завершения импорта.';
  end if;

  if not exists (
    select 1 from public.source_documents
    where id = document_uuid
  ) then
    raise exception 'Документ не найден или у вас нет доступа к нему.';
  end if;

  select count(*) into deleted_count
  from public.report_facts
  where source_document_id = document_uuid;

  -- Ключи, для которых после удаления может потребоваться восстановить
  -- предыдущую актуальную версию из другого документа или ручной правки.
  drop table if exists pg_temp.affected_fact_keys;
  create temporary table affected_fact_keys on commit drop as
  select distinct period_id, statement, line_code
  from public.report_facts
  where source_document_id = document_uuid;

  delete from public.report_facts
  where source_document_id = document_uuid;

  -- По каждому затронутому показателю выбирается самая поздняя оставшаяся
  -- неудалённая версия. Если актуальная уже есть, ничего не меняется.
  with candidates as (
    select distinct on (facts.period_id, facts.statement, facts.line_code)
      facts.id
    from public.report_facts facts
    join affected_fact_keys affected
      on affected.period_id = facts.period_id
     and affected.statement = facts.statement
     and affected.line_code = facts.line_code
    where facts.deleted_at is null
    order by facts.period_id, facts.statement, facts.line_code,
      facts.version desc, facts.created_at desc, facts.id desc
  ), restored as (
    update public.report_facts facts
    set is_current = true
    from candidates
    where facts.id = candidates.id
      and facts.is_current = false
      and not exists (
        select 1
        from public.report_facts existing
        join affected_fact_keys affected
          on affected.period_id = existing.period_id
         and affected.statement = existing.statement
         and affected.line_code = existing.line_code
        where existing.period_id = facts.period_id
          and existing.statement = facts.statement
          and existing.line_code = facts.line_code
          and existing.is_current = true
          and existing.deleted_at is null
      )
    returning facts.id
  )
  select count(*) into restored_count from restored;

  delete from public.source_documents
  where id = document_uuid;

  return query select deleted_count, restored_count;
end;
$$;

revoke all on function public.delete_source_document(uuid) from public;
grant execute on function public.delete_source_document(uuid) to authenticated;

comment on function public.delete_source_document(uuid) is
  'Удаляет документ и его версии report_facts, восстанавливая предыдущие актуальные версии при необходимости.';
