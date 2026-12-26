-- FinAnalyst semantic layer MVP, version 1.
-- Read before applying: creates new objects only; existing reporting tables are not changed.
-- Built-in formulas are ported from FinAnalyst_v3.7.7.html.

create table public.metric_definitions (
  id uuid primary key default gen_random_uuid(),
  metric_key text not null unique check (metric_key ~ '^[A-Za-z][A-Za-z0-9_]*$'),
  name text not null check (length(btrim(name)) > 0),
  category text not null default 'Прочее',
  format text not null default 'ratio' check (format in ('ratio', 'pct', 'money')),
  expression jsonb not null,
  terms jsonb not null default '[]'::jsonb,
  formula_text text not null default '',
  guard_code text,
  is_builtin boolean not null default false,
  is_active boolean not null default true,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.metric_definitions enable row level security;

create policy metric_definitions_select_authenticated
  on public.metric_definitions for select to authenticated using (true);
create policy metric_definitions_insert_authenticated
  on public.metric_definitions for insert to authenticated with check (true);
create policy metric_definitions_update_authenticated
  on public.metric_definitions for update to authenticated using (true) with check (true);
create policy metric_definitions_delete_authenticated
  on public.metric_definitions for delete to authenticated using (true);

grant select, insert, update, delete on public.metric_definitions to authenticated;

create or replace function public.metric_definitions_touch()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger metric_definitions_touch_before_update
before update on public.metric_definitions
for each row execute function public.metric_definitions_touch();

-- Industry semantics is independent from formulas. OKVED gives a suggestion; the user confirms it.
create table public.industry_profiles (
  id uuid primary key default gen_random_uuid(),
  profile_key text not null unique check (profile_key ~ '^[a-z][a-z0-9_]*$'),
  name text not null,
  description text not null default '',
  okved_rules jsonb not null default '[]'::jsonb,
  is_builtin boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.company_industry_profiles (
  company_id uuid primary key references public.companies(id) on delete cascade,
  profile_id uuid not null references public.industry_profiles(id),
  okved_code text,
  source text not null default 'manual' check (source in ('okved', 'manual')),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Reserved for future assessment profiles. No thresholds are seeded or used in metric calculations.
create table public.metric_thresholds (
  id uuid primary key default gen_random_uuid(),
  metric_id uuid not null references public.metric_definitions(id) on delete cascade,
  profile_id uuid references public.industry_profiles(id) on delete cascade,
  good_min numeric,
  good_max numeric,
  direction text not null default 'up' check (direction in ('up', 'down')),
  valid_from date,
  valid_to date,
  notes text,
  is_active boolean not null default false,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

alter table public.industry_profiles enable row level security;
alter table public.company_industry_profiles enable row level security;
alter table public.metric_thresholds enable row level security;

create policy industry_profiles_select_authenticated on public.industry_profiles for select to authenticated using (true);
create policy industry_profiles_insert_authenticated on public.industry_profiles for insert to authenticated with check (true);
create policy industry_profiles_update_authenticated on public.industry_profiles for update to authenticated using (true) with check (true);
create policy industry_profiles_delete_authenticated on public.industry_profiles for delete to authenticated using (true);

create policy company_industry_profiles_select_authenticated on public.company_industry_profiles for select to authenticated using (true);
create policy company_industry_profiles_insert_authenticated on public.company_industry_profiles for insert to authenticated with check (true);
create policy company_industry_profiles_update_authenticated on public.company_industry_profiles for update to authenticated using (true) with check (true);
create policy company_industry_profiles_delete_authenticated on public.company_industry_profiles for delete to authenticated using (true);

create policy metric_thresholds_select_authenticated on public.metric_thresholds for select to authenticated using (true);
create policy metric_thresholds_insert_authenticated on public.metric_thresholds for insert to authenticated with check (true);
create policy metric_thresholds_update_authenticated on public.metric_thresholds for update to authenticated using (true) with check (true);
create policy metric_thresholds_delete_authenticated on public.metric_thresholds for delete to authenticated using (true);

grant select, insert, update, delete on public.industry_profiles to authenticated;
grant select, insert, update, delete on public.company_industry_profiles to authenticated;
grant select, insert, update, delete on public.metric_thresholds to authenticated;

insert into public.industry_profiles (profile_key, name, description, okved_rules, is_builtin)
values
  ('universal', 'Универсальный', 'Базовый профиль без отраслевой специфики.', '[]'::jsonb, true),
  ('capital_intensive', 'Капиталоёмкие отрасли', 'Добыча, производство, энергетика, ЖКХ и строительство.', '[{"from":5,"to":43}]'::jsonb, true),
  ('railway', 'ЖД-перевозки / Транспорт', 'Транспорт и хранение.', '[{"from":49,"to":53}]'::jsonb, true),
  ('trade', 'Торговля / Ритейл', 'Оптовая и розничная торговля.', '[{"from":45,"to":47}]'::jsonb, true),
  ('it_services', 'ИТ / Услуги', 'ИТ, связь, информация, профессиональные и научные услуги, консалтинг.', '[{"from":58,"to":63},{"from":69,"to":75}]'::jsonb, true)
on conflict (profile_key) do nothing;

create view public.semantic_facts with (security_invoker = true) as
select
  f.id as fact_id,
  f.period_id,
  f.company_id,
  f.company_inn,
  f.company_name,
  f.period_start,
  f.period_end,
  f.report_kind,
  f.standard,
  f.statement,
  f.line_code,
  f.line_name,
  f.canonical_code,
  f.unit,
  f.value as source_value,
  case f.unit
    when 'RUB' then f.value
    when 'RUB_thousand' then f.value * 1000
    when 'RUB_million' then f.value * 1000000
    else null
  end as value_rub,
  f.version,
  f.source_document_id,
  f.source_sheet,
  f.source_cell
from public.current_report_facts as f;

grant select on public.semantic_facts to authenticated;

-- Every node returns {"value": number|null, "hasValue": boolean}.
-- Missing operands are treated as zero, as in the FinAnalyst custom-metric engine.
-- If all operands are missing, the result is NULL. Division by zero also returns NULL.
create or replace function public.metric_eval_node(
  node jsonb,
  p_period_id uuid,
  p_stack uuid[] default '{}'::uuid[]
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  node_kind text;
  node_vt text;
  current_value numeric;
  previous_value numeric;
  result_value numeric;
  left_result jsonb;
  right_result jsonb;
  left_value numeric;
  right_value numeric;
  has_value boolean;
  operation text;
begin
  if node is null or jsonb_typeof(node) <> 'object' then
    return jsonb_build_object('value', null, 'hasValue', false);
  end if;

  node_kind = node ->> 'kind';
  node_vt = coalesce(node ->> 'vt', 'end');

  if node_kind = 'const' then
    begin
      result_value = (node ->> 'value')::numeric;
    exception when invalid_text_representation or data_exception then
      result_value = null;
    end;
    return jsonb_build_object('value', result_value, 'hasValue', result_value is not null);
  end if;

  if node_kind = 'fact' then
    if node ->> 'statement' not in ('BS', 'IS', 'CF') then
      return jsonb_build_object('value', null, 'hasValue', false);
    end if;

    select sf.value_rub
      into current_value
      from public.semantic_facts as sf
     where sf.period_id = p_period_id
       and sf.statement = node ->> 'statement'
       and sf.line_code = node ->> 'code'
     limit 1;

    if node_vt in ('begin', 'avg') then
      select previous_sf.value_rub
        into previous_value
        from public.semantic_facts as previous_sf
        join public.reporting_periods as target_period
          on target_period.id = p_period_id
       where previous_sf.company_id = target_period.company_id
         and previous_sf.statement = node ->> 'statement'
         and previous_sf.line_code = node ->> 'code'
         and previous_sf.report_kind = target_period.report_kind
         and previous_sf.period_end < target_period.period_end
       order by previous_sf.period_end desc
       limit 1;
    end if;

    case node_vt
      when 'begin' then result_value = previous_value;
      when 'avg' then
        result_value = case
          when current_value is null then null
          when previous_value is null then current_value
          else (current_value + previous_value) / 2
        end;
      when 'abs' then result_value = abs(current_value);
      else result_value = current_value;
    end case;

    return jsonb_build_object('value', result_value, 'hasValue', result_value is not null);
  end if;

  if node_kind = 'metric' then
    begin
      result_value = public.metric_eval((node ->> 'id')::uuid, p_period_id, p_stack);
    exception when invalid_text_representation then
      result_value = null;
    end;
    if node_vt = 'abs' then
      result_value = abs(result_value);
    end if;
    return jsonb_build_object('value', result_value, 'hasValue', result_value is not null);
  end if;

  if node_kind = 'binary' then
    left_result = public.metric_eval_node(node -> 'left', p_period_id, p_stack);
    right_result = public.metric_eval_node(node -> 'right', p_period_id, p_stack);
    has_value = coalesce((left_result ->> 'hasValue')::boolean, false)
      or coalesce((right_result ->> 'hasValue')::boolean, false);

    if not has_value then
      return jsonb_build_object('value', null, 'hasValue', false);
    end if;

    left_value = coalesce((left_result ->> 'value')::numeric, 0);
    right_value = coalesce((right_result ->> 'value')::numeric, 0);
    operation = node ->> 'op';

    if operation = '/' and abs(right_value) < 0.000000001 then
      return jsonb_build_object('value', null, 'hasValue', true);
    end if;

    case operation
      when '+' then result_value = left_value + right_value;
      when '-' then result_value = left_value - right_value;
      when '*' then result_value = left_value * right_value;
      when '/' then result_value = left_value / right_value;
      else return jsonb_build_object('value', null, 'hasValue', false);
    end case;

    return jsonb_build_object('value', result_value, 'hasValue', true);
  end if;

  return jsonb_build_object('value', null, 'hasValue', false);
end;
$$;

create or replace function public.metric_eval(
  p_metric_id uuid,
  p_period_id uuid,
  p_stack uuid[] default '{}'::uuid[]
)
returns numeric
language plpgsql
stable
security invoker
set search_path = public
as $$
declare
  definition public.metric_definitions%rowtype;
  result_value numeric;
  equity_value numeric;
  interest_value numeric;
  operating_profit_value numeric;
  ocf_value numeric;
  next_stack uuid[];
begin
  -- Cycles and references to missing/inactive metrics produce no value, not a failed view.
  if p_metric_id = any(p_stack) then
    return null;
  end if;

  select * into definition
    from public.metric_definitions
   where id = p_metric_id and is_active
   limit 1;
  if not found then
    return null;
  end if;

  next_stack = array_append(p_stack, p_metric_id);
  result_value = (public.metric_eval_node(definition.expression, p_period_id, next_stack) ->> 'value')::numeric;

  if definition.guard_code = 'de_nonnegative_equity' then
    equity_value = (public.metric_eval_node(
      '{"kind":"fact","statement":"BS","code":"1300","vt":"end"}'::jsonb,
      p_period_id, next_stack
    ) ->> 'value')::numeric;
    if (equity_value is not null and equity_value <= 0) or (result_value is not null and result_value < 0) then
      return null;
    end if;
  elsif definition.guard_code = 'roe_positive_avg_equity' then
    equity_value = (public.metric_eval_node(
      '{"kind":"fact","statement":"BS","code":"1300","vt":"avg"}'::jsonb,
      p_period_id, next_stack
    ) ->> 'value')::numeric;
    if equity_value is null or equity_value <= 0 then
      return null;
    end if;
  elsif definition.guard_code = 'icr_operating_loss' then
    interest_value = (public.metric_eval_node(
      '{"kind":"fact","statement":"IS","code":"2330","vt":"abs"}'::jsonb,
      p_period_id, next_stack
    ) ->> 'value')::numeric;
    operating_profit_value = (public.metric_eval_node(
      '{"kind":"fact","statement":"IS","code":"2200","vt":"end"}'::jsonb,
      p_period_id, next_stack
    ) ->> 'value')::numeric;
    if interest_value is null or interest_value = 0 then
      return null;
    end if;
    if operating_profit_value is not null and operating_profit_value <= 0 then
      return 0;
    end if;
  elsif definition.guard_code = 'ocf_nonnegative' then
    ocf_value = (public.metric_eval_node(
      '{"kind":"fact","statement":"CF","code":"4100","vt":"end"}'::jsonb,
      p_period_id, next_stack
    ) ->> 'value')::numeric;
    if ocf_value is not null and ocf_value < 0 then
      return 0;
    end if;
  end if;

  return result_value;
end;
$$;

-- Safe preview for the Admin constructor: accepts only the JSON expression tree, never SQL text.
create or replace function public.evaluate_metric_expression(
  p_period_id uuid,
  p_expression jsonb
)
returns numeric
language sql
stable
security invoker
set search_path = public
as $$
  select (public.metric_eval_node(p_expression, p_period_id, '{}'::uuid[]) ->> 'value')::numeric;
$$;

revoke execute on function public.metric_eval_node(jsonb, uuid, uuid[]) from public, anon;
revoke execute on function public.metric_eval(uuid, uuid, uuid[]) from public, anon;
revoke execute on function public.evaluate_metric_expression(uuid, jsonb) from public, anon;
grant execute on function public.metric_eval_node(jsonb, uuid, uuid[]) to authenticated;
grant execute on function public.metric_eval(uuid, uuid, uuid[]) to authenticated;
grant execute on function public.evaluate_metric_expression(uuid, jsonb) to authenticated;

create view public.metric_values with (security_invoker = true) as
select
  p.id as period_id,
  c.id as company_id,
  c.inn as company_inn,
  c.name as company_name,
  p.period_end,
  p.report_kind,
  d.id as metric_id,
  d.metric_key,
  d.name as metric_name,
  d.category,
  d.format,
  d.formula_text,
  d.is_builtin,
  coalesce(ip.profile_key, 'universal') as industry_profile_key,
  coalesce(ip.name, 'Универсальный') as industry_profile_name,
  cip.okved_code,
  public.metric_eval(d.id, p.id) as value
from public.reporting_periods as p
join public.companies as c on c.id = p.company_id
cross join public.metric_definitions as d
left join public.company_industry_profiles as cip on cip.company_id = c.id
left join public.industry_profiles as ip on ip.id = cip.profile_id
where d.is_active;

grant select on public.metric_values to authenticated;

-- Built-in metric catalog: 12 ratios from FinAnalyst v3.7.7.
insert into public.metric_definitions
  (metric_key, name, category, format, expression, formula_text, guard_code, is_builtin)
values
  ('CR', 'Коэффициент текущей ликвидности', 'Ликвидность', 'ratio',
   '{"kind":"binary","op":"/","left":{"kind":"fact","statement":"BS","code":"1200","vt":"end"},"right":{"kind":"fact","statement":"BS","code":"1500","vt":"end"}}',
   '1200 · Итого оборотных активов / 1500 · Итого краткосрочных обязательств', null, true),
  ('QR', 'Коэффициент быстрой ликвидности', 'Ликвидность', 'ratio',
   '{"kind":"binary","op":"/","left":{"kind":"binary","op":"-","left":{"kind":"fact","statement":"BS","code":"1200","vt":"end"},"right":{"kind":"fact","statement":"BS","code":"1210","vt":"end"}},"right":{"kind":"fact","statement":"BS","code":"1500","vt":"end"}}',
   '(1200 · Итого оборотных активов − 1210 · Запасы) / 1500 · Итого краткосрочных обязательств', null, true),
  ('DE', 'Финансовый рычаг (D/E)', 'Устойчивость', 'ratio',
   '{"kind":"binary","op":"/","left":{"kind":"binary","op":"+","left":{"kind":"fact","statement":"BS","code":"1400","vt":"end"},"right":{"kind":"fact","statement":"BS","code":"1500","vt":"end"}},"right":{"kind":"fact","statement":"BS","code":"1300","vt":"end"}}',
   '(1400 · Итого долгосрочных обязательств + 1500 · Итого краткосрочных обязательств) / 1300 · Итого капитал / Итого целевое финансирование (в некоммерческой организации); СК ≤ 0 или D/E < 0 → нет значения', 'de_nonnegative_equity', true),
  ('EQ_TA', 'Автономия (СК/А)', 'Устойчивость', 'pct',
   '{"kind":"binary","op":"/","left":{"kind":"fact","statement":"BS","code":"1300","vt":"end"},"right":{"kind":"fact","statement":"BS","code":"1600","vt":"end"}}',
   '1300 · Итого капитал / Итого целевое финансирование (в некоммерческой организации) / 1600 · БАЛАНС (актив)', null, true),
  ('ICR', 'Покрытие процентов (ICR)', 'Устойчивость', 'ratio',
   '{"kind":"binary","op":"/","left":{"kind":"fact","statement":"IS","code":"2200","vt":"end"},"right":{"kind":"fact","statement":"IS","code":"2330","vt":"abs"}}',
   '2200 · Прибыль (убыток) от продаж / 2330 · Проценты к уплате (модуль); операционный убыток → 0', 'icr_operating_loss', true),
  ('EBIT_PCT', 'Рентабельность EBIT', 'Рентабельность', 'pct',
   '{"kind":"binary","op":"/","left":{"kind":"fact","statement":"IS","code":"2200","vt":"end"},"right":{"kind":"fact","statement":"IS","code":"2110","vt":"end"}}',
   '2200 · Прибыль (убыток) от продаж / 2110 · Выручка', null, true),
  ('ROS', 'Рентабельность продаж', 'Рентабельность', 'pct',
   '{"kind":"binary","op":"/","left":{"kind":"fact","statement":"IS","code":"2400","vt":"end"},"right":{"kind":"fact","statement":"IS","code":"2110","vt":"end"}}',
   '2400 · Чистая прибыль (убыток) / 2110 · Выручка', null, true),
  ('ROE', 'Рентабельность собственного капитала', 'Рентабельность', 'pct',
   '{"kind":"binary","op":"/","left":{"kind":"fact","statement":"IS","code":"2400","vt":"end"},"right":{"kind":"fact","statement":"BS","code":"1300","vt":"avg"}}',
   '2400 · Чистая прибыль (убыток) / 1300 · Итого капитал / Итого целевое финансирование (в некоммерческой организации) (среднее); средний СК ≤ 0 → нет значения', 'roe_positive_avg_equity', true),
  ('OCF_D', 'OCF / Обязательства', 'Денежный поток', 'ratio',
   '{"kind":"binary","op":"/","left":{"kind":"fact","statement":"CF","code":"4100","vt":"end"},"right":{"kind":"binary","op":"+","left":{"kind":"fact","statement":"BS","code":"1400","vt":"end"},"right":{"kind":"fact","statement":"BS","code":"1500","vt":"end"}}}',
   '4100 · Сальдо денежных потоков от текущих операций / (1400 · Итого долгосрочных обязательств + 1500 · Итого краткосрочных обязательств); OCF < 0 → 0', 'ocf_nonnegative', true),
  ('OCF_CX', 'OCF / CAPEX', 'Денежный поток', 'ratio',
   '{"kind":"binary","op":"/","left":{"kind":"fact","statement":"CF","code":"4100","vt":"end"},"right":{"kind":"fact","statement":"CF","code":"4221","vt":"abs"}}',
   '4100 · Сальдо денежных потоков от текущих операций / 4221 · В связи с приобретением, созданием, модернизацией, реконструкцией и подготовкой к использованию внеоборотных активов (модуль); OCF < 0 → 0', 'ocf_nonnegative', true),
  ('ATR', 'Оборачиваемость активов', 'Деловая активность', 'ratio',
   '{"kind":"binary","op":"/","left":{"kind":"fact","statement":"IS","code":"2110","vt":"end"},"right":{"kind":"fact","statement":"BS","code":"1600","vt":"avg"}}',
   '2110 · Выручка / 1600 · БАЛАНС (актив) (среднее)', null, true),
  ('RTR', 'Оборачиваемость дебиторской задолженности', 'Деловая активность', 'ratio',
   '{"kind":"binary","op":"/","left":{"kind":"fact","statement":"IS","code":"2110","vt":"end"},"right":{"kind":"fact","statement":"BS","code":"1230","vt":"avg"}}',
   '2110 · Выручка / 1230 · Дебиторская задолженность (среднее)', null, true)
on conflict (metric_key) do nothing;
