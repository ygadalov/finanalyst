-- Read-only preview перед 20261228_sync_fsbu4_line_mappings.sql.
-- Ничего не изменяет. Показывает факты всех версий, включая логически удалённые,
-- которым потребуется backfill canonical_code по четырём новым строкам ФСБУ 4/2023.

with new_mappings(statement, source_code, canonical_code, canonical_name) as (
  values
    ('BS', '1105', 'goodwill', 'Гудвил'),
    ('BS', '1330', 'targeted_funds', 'Целевые средства (в некоммерческой организации)'),
    ('IS', '2420', 'profit_from_discontinued_operations', 'Прибыль (убыток) от прекращаемой деятельности (за вычетом относящегося к ней налога на прибыль организаций)'),
    ('CF', '4114', 'interest_receipts_from_customers', 'Процентов по дебиторской задолженности покупателей')
)
select
  f.id as fact_id,
  c.id as company_id,
  c.inn as company_inn,
  c.name as company_name,
  p.id as period_id,
  p.period_end,
  f.statement,
  f.line_code,
  f.line_name,
  f.version,
  f.is_current,
  f.deleted_at,
  f.canonical_code as old_canonical_code,
  m.canonical_code as new_canonical_code,
  m.canonical_name as new_canonical_name
from public.report_facts as f
join public.reporting_periods as p on p.id = f.period_id
join public.companies as c on c.id = p.company_id
join new_mappings as m
  on m.statement = f.statement
 and m.source_code = f.line_code
where f.canonical_code is distinct from m.canonical_code
order by c.inn, p.period_end, f.statement, f.line_code, f.version, f.id;

-- Сводка по объёму предстоящего backfill.
with new_mappings(statement, source_code, canonical_code) as (
  values
    ('BS', '1105', 'goodwill'),
    ('BS', '1330', 'targeted_funds'),
    ('IS', '2420', 'profit_from_discontinued_operations'),
    ('CF', '4114', 'interest_receipts_from_customers')
)
select
  f.statement,
  f.line_code,
  m.canonical_code as new_canonical_code,
  count(*) as facts_to_update,
  count(*) filter (where f.is_current and f.deleted_at is null) as current_facts_to_update
from public.report_facts as f
join new_mappings as m
  on m.statement = f.statement
 and m.source_code = f.line_code
where f.canonical_code is distinct from m.canonical_code
group by f.statement, f.line_code, m.canonical_code
order by f.statement, f.line_code;
