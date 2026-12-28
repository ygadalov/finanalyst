# Схема базы данных FinAnalyst Admin

Документ описывает фактическую структуру проекта Supabase **finanalyst-ras** и назначение объектов базы данных FinAnalyst Admin.

- **Схема PostgreSQL:** `public`.
- **Снимок схемы:** 27.12.2026.
- **Состав:** 9 таблиц, 3 представления, 6 функций, 1 триггер, приватный Storage bucket.
- **Источник сведений:** системные каталоги рабочей базы и SQL-файлы каталога `supabase/`.
- **Данные компаний, значения показателей и секреты:** в документ не включены.

> Это документация текущего состояния, а не самостоятельная миграция. Порядок создания базовых таблиц реестра РСБУ пока не выгружен в репозиторий. Перед развёртыванием нового окружения необходимо отдельно подготовить полную воспроизводимую схему.

## 1. Назначение модели

База решает четыре задачи:

1. хранит компании, отчётные периоды и исходные документы РСБУ;
2. хранит нормализованные факты отчётности с версиями и ссылками на источник;
3. предоставляет актуальные факты и денежные значения в единой размерности;
4. рассчитывает встроенные и пользовательские показатели через семантический слой.

### Основные сущности

| Объект | Тип | Назначение |
|---|---|---|
| `companies` | Таблица | Реестр компаний |
| `reporting_periods` | Таблица | Отчётные периоды компаний |
| `source_documents` | Таблица | Метаданные исходных XLSX/ZIP и ручных загрузок |
| `report_facts` | Таблица | История фактов РСБУ и их версий |
| `line_mappings` | Таблица | Справочник канонических соответствий строк |
| `metric_definitions` | Таблица | Формулы и настройки показателей |
| `industry_profiles` | Таблица | Отраслевые профили |
| `company_industry_profiles` | Таблица | Профиль, назначенный компании |
| `metric_thresholds` | Таблица | Зарезервированные пороги показателей |
| `current_report_facts` | Представление | Актуальные неудалённые факты с контекстом |
| `semantic_facts` | Представление | Актуальные факты и значения в рублях |
| `metric_values` | Представление | Рассчитанные значения показателей по периодам |

## 2. ER-диаграмма

```mermaid
erDiagram
    COMPANIES ||--o{ REPORTING_PERIODS : company_id
    COMPANIES ||--o{ SOURCE_DOCUMENTS : company_id
    REPORTING_PERIODS ||--o{ REPORT_FACTS : period_id
    SOURCE_DOCUMENTS o|--o{ REPORT_FACTS : source_document_id
    REPORTING_PERIODS o|--o{ SOURCE_DOCUMENTS : main_period_id

    COMPANIES ||--o| COMPANY_INDUSTRY_PROFILES : company_id
    INDUSTRY_PROFILES ||--o{ COMPANY_INDUSTRY_PROFILES : profile_id

    METRIC_DEFINITIONS ||--o{ METRIC_THRESHOLDS : metric_id
    INDUSTRY_PROFILES o|--o{ METRIC_THRESHOLDS : profile_id
```

`line_mappings` намеренно не имеет внешнего ключа к фактам: это независимый справочник. Канонический код сохраняется непосредственно в `report_facts.canonical_code`.

### Поток данных

```mermaid
flowchart LR
    A[Исходный XLSX или ZIP] --> B[source_documents]
    A --> C[report_facts]
    B --> C
    D[reporting_periods] --> C
    E[companies] --> D
    C --> F[current_report_facts]
    F --> G[semantic_facts]
    G --> H[metric_eval_node и metric_eval]
    I[metric_definitions] --> H
    H --> J[metric_values]
    D --> J
    E --> J
    K[industry_profiles и company_industry_profiles] --> J
```

## 3. Общие правила и обозначения

- Первичные ключи таблиц — `uuid`, кроме `report_facts.id` и `line_mappings.id`, которые имеют тип `bigint`.
- Временные метки — `timestamp with time zone` (`timestamptz`).
- Денежные значения в `report_facts.value` хранятся в размерности периода `reporting_periods.unit`.
- В `semantic_facts.value_rub` значения приводятся к рублям: `RUB_thousand × 1000`, `RUB_million × 1 000 000`.
- `statement = 'BS'` — бухгалтерский баланс, `'IS'` — отчёт о финансовых результатах, `'CF'` — отчёт о движении денежных средств.
- Поля `created_by` содержат UUID пользователя Supabase Auth, обычно `auth.uid()`. Внешний ключ к `auth.users` не объявлен.
- Поле `format` показателя определяет представление результата в интерфейсе, а не тип хранимого результата: расчёт всегда возвращает `numeric` или `NULL`.

## 4. Таблицы

### 4.1. `companies`

Реестр юридических лиц. Одна компания может иметь несколько периодов и исходных документов.

| Столбец | Тип | NULL | По умолчанию | Описание |
|---|---|---:|---|---|
| `id` | `uuid` | Нет | `gen_random_uuid()` | Первичный ключ |
| `inn` | `text` | Нет | — | ИНН, уникальный |
| `name` | `text` | Нет | — | Наименование компании |
| `kpp` | `text` | Да | — | КПП |
| `okpo` | `text` | Да | — | ОКПО |
| `ogrn` | `text` | Да | — | ОГРН |
| `legal_form` | `text` | Да | — | Организационно-правовая форма |
| `address` | `text` | Да | — | Адрес |
| `industry` | `text` | Да | — | Текстовое описание отрасли |
| `created_at` | `timestamptz` | Нет | `now()` | Дата создания записи |

**Ограничения и индексы:** первичный ключ `id`; уникальность `inn`.

### 4.2. `reporting_periods`

Отчётный период компании и исходная денежная размерность его показателей.

| Столбец | Тип | NULL | По умолчанию | Описание |
|---|---|---:|---|---|
| `id` | `uuid` | Нет | `gen_random_uuid()` | Первичный ключ |
| `company_id` | `uuid` | Нет | — | Ссылка на `companies.id` |
| `period_start` | `date` | Нет | — | Начало периода |
| `period_end` | `date` | Нет | — | Конец периода |
| `report_kind` | `text` | Нет | — | `annual` или `interim` |
| `standard` | `text` | Нет | `'RAS'` | Только `RAS` |
| `unit` | `text` | Нет | — | `RUB`, `RUB_thousand` или `RUB_million` |
| `created_at` | `timestamptz` | Нет | `now()` | Дата создания записи |

**Ограничения и индексы:**

- `period_end >= period_start`;
- уникальность `(company_id, standard, period_start, period_end, report_kind)`;
- индекс `(company_id, period_end DESC)` для выбора последних периодов.

### 4.3. `source_documents`

Метаданные загруженного файла. Сам файл находится в приватном Storage bucket `ras-source-files`.

| Столбец | Тип | NULL | По умолчанию | Описание |
|---|---|---:|---|---|
| `id` | `uuid` | Нет | `gen_random_uuid()` | Первичный ключ |
| `company_id` | `uuid` | Нет | — | Ссылка на `companies.id` |
| `main_period_id` | `uuid` | Да | — | Основной период документа |
| `source_system` | `text` | Да | — | Система-источник, например ГИР БО или `MANUAL` |
| `source_export_number` | `text` | Да | — | Номер выгрузки |
| `source_export_date` | `date` | Да | — | Дата выгрузки |
| `source_metadata` | `jsonb` | Нет | `'{}'::jsonb` | Дополнительные метаданные источника |
| `source_file_name` | `text` | Да | — | Исходное имя файла |
| `source_file_path` | `text` | Да | — | Путь объекта в Storage |
| `source_file_sha256` | `text` | Да | — | SHA-256 содержимого файла |
| `status` | `text` | Нет | `'uploaded'` | `uploaded`, `processing`, `processed`, `needs_review`, `error` |
| `created_at` | `timestamptz` | Нет | `now()` | Дата создания записи |

**Ограничения и индексы:**

- уникальность `(company_id, source_file_sha256)` защищает от повторного импорта того же файла;
- индекс `(company_id, created_at DESC)`;
- индекс `main_period_id`;
- связь с `reporting_periods` необязательна.

### 4.4. `report_facts`

Факт отчётности: значение строки формы за конкретный период. Изменение представляется новой версией строки, а не обязательной перезаписью прежнего значения.

| Столбец | Тип | NULL | По умолчанию | Описание |
|---|---|---:|---|---|
| `id` | `bigint` | Нет | identity `BY DEFAULT` | Первичный ключ |
| `period_id` | `uuid` | Нет | — | Ссылка на `reporting_periods.id` |
| `statement` | `text` | Нет | — | `BS`, `IS` или `CF` |
| `line_code` | `text` | Нет | — | Исходный код строки |
| `line_name` | `text` | Нет | — | Исходное наименование строки |
| `canonical_code` | `text` | Да | — | Канонический код FinAnalyst |
| `value` | `numeric` | Да | — | Значение в размерности периода |
| `raw_value` | `text` | Нет | — | Исходное текстовое значение |
| `source_document_id` | `uuid` | Да | — | Документ-источник |
| `source_sheet` | `text` | Да | — | Лист исходного XLSX |
| `source_cell` | `text` | Да | — | Ячейка источника |
| `version` | `integer` | Нет | `1` | Номер версии, больше нуля |
| `is_current` | `boolean` | Нет | `true` | Признак актуальной версии |
| `deleted_at` | `timestamptz` | Да | — | Метка логического удаления |
| `change_reason` | `text` | Да | — | Причина изменения |
| `created_by` | `uuid` | Да | — | Пользователь, создавший версию |
| `created_at` | `timestamptz` | Нет | `now()` | Дата создания версии |

**Ключ версии:** `(period_id, statement, line_code, version)`.

**Ограничения и индексы:**

- уникальность `(period_id, statement, line_code, version)`;
- частичный уникальный индекс `(period_id, statement, line_code)` при `is_current = true AND deleted_at IS NULL` — не более одной актуальной версии;
- индекс `(period_id, statement, line_code, version DESC)` для истории;
- индекс `(period_id, statement, line_code)`;
- индекс `(canonical_code, period_id)`;
- индекс `source_document_id`.


### 4.5. `line_mappings`

Справочник соответствий между исходными кодами РСБУ и каноническими кодами FinAnalyst. Внешних связей с фактами нет.

| Столбец | Тип | NULL | По умолчанию | Описание |
|---|---|---:|---|---|
| `id` | `bigint` | Нет | identity `BY DEFAULT` | Первичный ключ |
| `statement` | `text` | Нет | — | `BS`, `IS` или `CF` |
| `source_code` | `text` | Нет | — | Исходный код строки |
| `source_name` | `text` | Да | — | Исходное наименование |
| `canonical_code` | `text` | Нет | — | Канонический код FinAnalyst |
| `canonical_name` | `text` | Нет | — | Каноническое наименование |

**Ограничения:** уникальность `(statement, source_code)`. SQL-файл `line_mappings.sql` обновляет справочник по этому ключу и рассчитан на повторное применение.

Актуальный перечень синхронизирован с `FORM_TEMPLATES` файла `FinAnalyst_v3.7.7.html`: **BS = 40, IS = 27, CF = 42**, всего 109 соответствий. Исторические коды `1120`, `2421`, `2430` и `2450` сохранены для отчётности прошлых лет. Уникальность `canonical_code` контролируется проверочным запросом, отдельного ограничения базы для него нет.

Изменение справочника не обновляет автоматически уже сохранённые `report_facts.canonical_code`. Миграция `20261228_sync_fsbu4_line_mappings.sql` заполняет канонические коды ранее импортированных фактов только для новых строк `1105`, `1330`, `2420` и `4114`, включая все версии и логически удалённые факты. Значения, источники, номера версий и признаки актуальности не изменяются. Перед миграцией необходимо выполнить read-only запрос `20261228_preview_fsbu4_backfill.sql` и проверить перечень затрагиваемых фактов.

### 4.6. `metric_definitions`

Определения встроенных и пользовательских показателей. Формула хранится в виде JSON AST, а не SQL-текста.

| Столбец | Тип | NULL | По умолчанию | Описание |
|---|---|---:|---|---|
| `id` | `uuid` | Нет | `gen_random_uuid()` | Первичный ключ |
| `metric_key` | `text` | Нет | — | Уникальный машинный ключ |
| `name` | `text` | Нет | — | Непустое название показателя |
| `category` | `text` | Нет | `'Прочее'` | Категория показателя |
| `format` | `text` | Нет | `'ratio'` | `ratio`, `pct` или `money` |
| `expression` | `jsonb` | Нет | — | JSON AST формулы |
| `terms` | `jsonb` | Нет | `'[]'::jsonb` | Линейные элементы конструктора |
| `formula_text` | `text` | Нет | `''` | Человекочитаемая формула и условия |
| `guard_code` | `text` | Да | — | Код дополнительного ограничения результата |
| `is_builtin` | `boolean` | Нет | `false` | Признак встроенного показателя |
| `is_active` | `boolean` | Нет | `true` | Участвует ли показатель в расчётах |
| `created_by` | `uuid` | Да | `auth.uid()` | Создатель показателя |
| `created_at` | `timestamptz` | Нет | `now()` | Дата создания |
| `updated_at` | `timestamptz` | Нет | `now()` | Обновляется триггером |

**Ограничения:**

- `metric_key` уникален и соответствует `^[A-Za-z][A-Za-z0-9_]*$`;
- `length(btrim(name)) > 0`;
- `format` ограничен тремя значениями.

### 4.7. `industry_profiles`

Справочник отраслевых профилей. Профиль не изменяет формулу показателя; он предназначен для отраслевой интерпретации и будущих порогов.

| Столбец | Тип | NULL | По умолчанию | Описание |
|---|---|---:|---|---|
| `id` | `uuid` | Нет | `gen_random_uuid()` | Первичный ключ |
| `profile_key` | `text` | Нет | — | Уникальный машинный ключ |
| `name` | `text` | Нет | — | Название профиля |
| `description` | `text` | Нет | `''` | Описание |
| `okved_rules` | `jsonb` | Нет | `'[]'::jsonb` | Диапазоны ОКВЭД для подсказки профиля |
| `is_builtin` | `boolean` | Нет | `false` | Признак встроенного профиля |
| `is_active` | `boolean` | Нет | `true` | Признак активности |
| `created_at` | `timestamptz` | Нет | `now()` | Дата создания |

**Ограничения:** уникальность `profile_key`; формат ключа `^[a-z][a-z0-9_]*$`.

Встроенные профили: `universal`, `capital_intensive`, `railway`, `trade`, `it_services`. Правила ОКВЭД дают подсказку, окончательный выбор профиля подтверждает пользователь.

### 4.8. `company_industry_profiles`

Назначение отраслевого профиля компании. Первичный ключ `company_id` обеспечивает не более одного профиля на компанию.

| Столбец | Тип | NULL | По умолчанию | Описание |
|---|---|---:|---|---|
| `company_id` | `uuid` | Нет | — | Первичный ключ и ссылка на `companies.id` |
| `profile_id` | `uuid` | Нет | — | Ссылка на `industry_profiles.id` |
| `okved_code` | `text` | Да | — | ОКВЭД, указанный или определённый для компании |
| `source` | `text` | Нет | `'manual'` | `okved` или `manual` |
| `created_by` | `uuid` | Да | `auth.uid()` | Пользователь, установивший профиль |
| `created_at` | `timestamptz` | Нет | `now()` | Дата создания |
| `updated_at` | `timestamptz` | Нет | `now()` | Дата обновления; автоматический триггер не установлен |

При удалении компании назначение профиля удаляется каскадно. Удаление профиля ограничено наличием связанных компаний.

### 4.9. `metric_thresholds`

Таблица зарезервирована для будущих отраслевых порогов. В текущем расчёте `metric_eval` пороги не используются.

| Столбец | Тип | NULL | По умолчанию | Описание |
|---|---|---:|---|---|
| `id` | `uuid` | Нет | `gen_random_uuid()` | Первичный ключ |
| `metric_id` | `uuid` | Нет | — | Ссылка на `metric_definitions.id` |
| `profile_id` | `uuid` | Да | — | Профиль; NULL может означать общий порог |
| `good_min` | `numeric` | Да | — | Нижняя граница хорошего диапазона |
| `good_max` | `numeric` | Да | — | Верхняя граница хорошего диапазона |
| `direction` | `text` | Нет | `'up'` | `up` — больше лучше, `down` — меньше лучше |
| `valid_from` | `date` | Да | — | Начало действия порога |
| `valid_to` | `date` | Да | — | Конец действия порога |
| `notes` | `text` | Да | — | Комментарий |
| `is_active` | `boolean` | Нет | `false` | Признак активности; по умолчанию выключен |
| `created_by` | `uuid` | Да | `auth.uid()` | Создатель записи |
| `created_at` | `timestamptz` | Нет | `now()` | Дата создания |

При удалении показателя или профиля связанные пороги удаляются каскадно.

## 5. Связи и поведение при удалении

| Дочерняя таблица и столбец | Родительская таблица | Обязательность | `ON DELETE` |
|---|---|---|---|
| `reporting_periods.company_id` | `companies.id` | Обязательная | `NO ACTION` |
| `source_documents.company_id` | `companies.id` | Обязательная | `NO ACTION` |
| `source_documents.main_period_id` | `reporting_periods.id` | Необязательная | `NO ACTION` |
| `report_facts.period_id` | `reporting_periods.id` | Обязательная | `NO ACTION` |
| `report_facts.source_document_id` | `source_documents.id` | Необязательная | `NO ACTION` |
| `company_industry_profiles.company_id` | `companies.id` | Обязательная | `CASCADE` |
| `company_industry_profiles.profile_id` | `industry_profiles.id` | Обязательная | `NO ACTION` |
| `metric_thresholds.metric_id` | `metric_definitions.id` | Обязательная | `CASCADE` |
| `metric_thresholds.profile_id` | `industry_profiles.id` | Необязательная | `CASCADE` |

`NO ACTION` означает, что связанные записи необходимо удалить или переназначить до удаления родителя. Для удаления документа с фактами предусмотрена отдельная функция `delete_source_document`.


## 6. Представления

Все три представления созданы с `security_invoker = true`: запрос выполняется с правами вызывающего пользователя, а не владельца представления.

### 6.1. `current_report_facts`

Актуальные факты с контекстом компании и периода.

**Источники:** `report_facts` + `reporting_periods` + `companies`.

**Фильтр:** `is_current = true AND deleted_at IS NULL`.

**Столбцы:**

- идентификатор факта `id`;
- `company_id`, `company_name`, `company_inn`;
- `period_id`, `period_start`, `period_end`, `report_kind`, `standard`, `unit`;
- `statement`, `line_code`, `line_name`, `canonical_code`;
- `value`, `raw_value`;
- `source_document_id`, `source_sheet`, `source_cell`;
- `version`, `change_reason`, `created_by`, `created_at`.

Представление используется в разделе «Показатели», при сравнении импорта и как источник `semantic_facts`.

### 6.2. `semantic_facts`

Семантическое представление актуальных фактов. Добавляет единую денежную размерность и сохраняет ссылку на первичный факт.

**Источник:** `current_report_facts`.

**Дополнительные поля:**

| Поле | Содержимое |
|---|---|
| `fact_id` | Идентификатор исходного факта |
| `source_value` | Значение в исходной размерности периода |
| `value_rub` | Значение, приведённое к рублям |

Остальные поля: `period_id`, данные компании и периода, `statement`, коды и наименования строк, `unit`, `version`, реквизиты источника.

### 6.3. `metric_values`

Результат расчёта каждого активного показателя для каждого отчётного периода.

**Источники:** `reporting_periods`, `companies`, `metric_definitions`, назначенный отраслевой профиль.

**Столбцы:**

- `period_id`, `company_id`, `company_inn`, `company_name`, `period_end`, `report_kind`;
- `metric_id`, `metric_key`, `metric_name`, `category`, `format`, `formula_text`, `is_builtin`;
- `industry_profile_key`, `industry_profile_name`, `okved_code`;
- `value` — результат `metric_eval(metric_id, period_id)`.

Если профиль не назначен, представление возвращает `universal` / «Универсальный». Активные показатели перемножаются с периодами через `CROSS JOIN`; вычисление производится при чтении представления, отдельная таблица результатов не используется.

## 7. Функции и правила расчёта

Все функции схемы работают в режиме **`security invoker`**. Они не повышают права вызывающего пользователя.

| Функция | Возвращаемый тип | Режим выполнения | Назначение |
|---|---|---|---|
| `is_admin()` | `boolean` | `stable` | Проверяет `app_metadata.role` в JWT; используется политиками записи |
| `metric_definitions_touch()` | `trigger` | `volatile` | Устанавливает `updated_at = now()` перед обновлением показателя |
| `metric_eval_node(node jsonb, p_period_id uuid, p_stack uuid[])` | `jsonb` | `stable` | Рекурсивно вычисляет узел JSON AST |
| `metric_eval(p_metric_id uuid, p_period_id uuid, p_stack uuid[])` | `numeric` | `stable` | Вычисляет показатель, учитывает циклы и `guard_code` |
| `evaluate_metric_expression(p_period_id uuid, p_expression jsonb)` | `numeric` | `stable` | Безопасный предпросмотр формулы из конструктора |
| `delete_source_document(document_uuid uuid)` | `table(deleted_facts integer, restored_facts integer)` | `volatile` | Только для admin: удаляет документ и его факты, восстанавливает предыдущие актуальные версии |

### 7.1. Типы узлов JSON AST

| `kind` | Основные поля | Поведение |
|---|---|---|
| `const` | `value` | Числовая константа |
| `fact` | `statement`, `code`, `vt` | Значение строки из `semantic_facts` |
| `metric` | `id`, `vt` | Ссылка на другой показатель |
| `binary` | `op`, `left`, `right` | Операция `+`, `-`, `*` или `/` |

Для фактов поддерживаются модификаторы `vt`:

- `end` — значение текущего периода, используется по умолчанию;
- `begin` — значение предыдущего отчётного периода той же компании и того же `report_kind`;
- `avg` — среднее текущего и предыдущего значения; если предыдущего нет, используется текущее;
- `abs` — модуль текущего значения.

### 7.2. Пустые значения и ошибки расчёта

- Если все операнды отсутствуют, результат — `NULL`.
- Отсутствующий операнд в бинарной операции обрабатывается как ноль, если второй операнд существует.
- Деление на ноль или значение по модулю меньше `0.000000001` возвращает `NULL`.
- Циклическая ссылка между показателями возвращает `NULL`, а не ошибку представления.
- Ссылка на отсутствующий или неактивный показатель возвращает `NULL`.
- Конструктор передаёт только JSON AST; произвольный SQL-текст в `evaluate_metric_expression` не принимается.

### 7.3. Коды ограничений `guard_code`

| Код | Правило |
|---|---|
| `de_nonnegative_equity` | Нет значения при собственном капитале `<= 0` или отрицательном D/E |
| `roe_positive_avg_equity` | Нет значения при отсутствии среднего собственного капитала или значении `<= 0` |
| `icr_operating_loss` | Нет значения без ненулевых процентов; при операционном убытке результат `0` |
| `ocf_nonnegative` | При отрицательном OCF результат `0` |

### 7.4. Удаление документа

`delete_source_document`:

1. требует `auth.uid()`;
2. проверяет `public.is_admin()` и отклоняет вызов reader;
3. запрещает удаление документа в статусе `processing`;
4. проверяет существование документа с учётом прав и RLS;
5. удаляет связанные строки `report_facts`;
6. для затронутых ключей восстанавливает самую позднюю оставшуюся актуальную версию, если другой актуальной версии нет;
7. удаляет запись `source_documents`;
8. возвращает количество удалённых и восстановленных фактов.

Функция не удаляет объект из Storage: файл удаляется отдельным вызовом клиентского приложения.

## 8. Триггер

| Таблица | Триггер | Событие | Функция |
|---|---|---|---|
| `metric_definitions` | `metric_definitions_touch_before_update` | `BEFORE UPDATE`, для каждой строки | `metric_definitions_touch()` |

Других пользовательских триггеров в схеме `public` нет. В частности, `company_industry_profiles.updated_at` приложение должно обновлять самостоятельно.

## 9. Ключевые индексы и уникальность

Первичные ключи и уникальные ограничения перечислены в описаниях таблиц. Дополнительно важны:

| Таблица | Индекс | Назначение |
|---|---|---|
| `report_facts` | `(period_id, statement, line_code)` при `is_current AND deleted_at IS NULL` | Одна актуальная версия факта |
| `report_facts` | `(period_id, statement, line_code, version)` | Уникальный номер версии |
| `report_facts` | `(period_id, statement, line_code, version DESC)` | Чтение истории |
| `report_facts` | `(canonical_code, period_id)` | Поиск по каноническому коду |
| `report_facts` | `(source_document_id)` | Удаление и анализ документа |
| `reporting_periods` | `(company_id, period_end DESC)` | Последние периоды компании |
| `source_documents` | `(company_id, source_file_sha256)` | Контроль повторного файла |
| `source_documents` | `(company_id, created_at DESC)` | Последние документы компании |
| `line_mappings` | `(statement, source_code)` | Уникальное соответствие строки |


## 10. RLS и права доступа

RLS включён на всех девяти таблицах схемы `public`.

### Текущая модель

Все политики относятся к роли **`authenticated`**. Для каждой таблицы действуют четыре отдельные политики:

- `SELECT` разрешён всем аутентифицированным пользователям;
- `INSERT`, `UPDATE` и `DELETE` требуют `public.is_admin()`;
- функция `is_admin()` читает `auth.jwt() → app_metadata → role`;
- `role = 'reader'` даёт режим только чтения;
- `role = 'admin'` даёт полный доступ;
- отсутствующая роль трактуется как `admin` для совместимости с существующими пользователями.

| Таблица | `reader` | `admin` |
|---|---|---|
| `companies` | Только `SELECT` | Все операции |
| `reporting_periods` | Только `SELECT` | Все операции |
| `source_documents` | Только `SELECT` | Все операции |
| `report_facts` | Только `SELECT` | Все операции |
| `line_mappings` | Только `SELECT` | Все операции |
| `metric_definitions` | Только `SELECT` | Все операции |
| `industry_profiles` | Только `SELECT` | Все операции |
| `company_industry_profiles` | Только `SELECT` | Все операции |
| `metric_thresholds` | Только `SELECT` | Все операции |

**Практический смысл:** чтение по-прежнему охватывает всю базу без разделения по компаниям или владельцам записей. Роль reader защищает от изменений, но не скрывает реальные данные. Разграничение чтения между организациями или пользователями пока не реализовано.

После назначения или изменения `app_metadata.role` пользователь должен выйти и войти снова, чтобы получить новый JWT.

Для `anon` политики доступа к таблицам не определены. Secret key и `service_role` в клиентском приложении не используются и не должны туда добавляться.

### Доступ к представлениям и функциям

- Представления используют `security_invoker = true`, поэтому RLS исходных таблиц продолжает действовать.
- Расчётные функции имеют `security invoker`; выполнение `metric_eval_node`, `metric_eval` и `evaluate_metric_expression` выдано `authenticated` и отозвано у `public` и `anon`.
- `delete_source_document` доступна `authenticated`, но дополнительно отклоняет вызовы reader через `is_admin()`; публичное выполнение отозвано.
- Права на уровне функции не заменяют проверки RLS таблиц, к которым функция обращается.

## 11. Storage

### Bucket `ras-source-files`

| Свойство | Текущее значение |
|---|---|
| Назначение | Исходные XLSX и ZIP |
| Публичность | `false`, приватный bucket |
| `file_size_limit` в метаданных bucket | `NULL`, отдельное ограничение не задано |
| `allowed_mime_types` | `NULL`, перечень MIME-типов не ограничен |
| Доступ к объекту | По аутентификации и политикам `storage.objects` |
| Ссылка на файл | `source_documents.source_file_path` |
| Скачивание в Admin | Временная signed URL, в приложении создаётся на 60 секунд |

Для роли `authenticated` действует `SELECT` при `bucket_id = 'ras-source-files'`. Операции `INSERT`, `UPDATE`, `DELETE` дополнительно требуют `public.is_admin()`. Таким образом reader может скачивать файлы, но не может загружать, изменять или удалять их. Разделения чтения по пользователям или компаниям в этих политиках нет.

> В интерфейсе Admin указано ограничение 50 МБ на файл, но в конфигурации самого bucket `file_size_limit = NULL`. Если требуется обязательное серверное ограничение размера, его следует настроить отдельно. MIME-типы также стоит ограничить при ужесточении политики загрузки.

## 12. Покрытие схемы файлами репозитория

| Файл | Что воспроизводит | Ограничения |
|---|---|---|
| `supabase/semantic_layer.sql` | `metric_definitions`, `industry_profiles`, `company_industry_profiles`, `metric_thresholds`, `semantic_facts`, `metric_values`, расчётные функции и триггер | Первоначальная установка; не запускать целиком повторно без проверки существующих объектов |
| `supabase/line_mappings.sql` | Наполнение и обновление справочника соответствий: 109 строк по шаблонам ФСБУ 4/2023 с сохранением исторических кодов | Не создаёт саму таблицу и её базовые ограничения; не выполняет backfill ранее сохранённых фактов |
| `supabase/20261228_preview_fsbu4_backfill.sql` | Read-only preview фактов, которым требуется канонический код по строкам `1105`, `1330`, `2420`, `4114` | Ничего не изменяет; выполнить и проверить перед миграцией |
| `supabase/20261228_sync_fsbu4_line_mappings.sql` | Обновление наименований и четырёх новых соответствий, точечный backfill `report_facts.canonical_code`, контрольные утверждения | Идемпотентна; не меняет значения и версии фактов; применять после preview |
| `supabase/delete_import.sql` | Функцию `delete_source_document` | Можно обновлять через `CREATE OR REPLACE FUNCTION` |
| `supabase/reader_role.sql` | `is_admin()`, политики чтения/записи для admin и reader, политики Storage, защищённую функцию удаления | Уже применено к рабочей базе; назначение роли пользователю выполняется отдельно |
| `supabase/SCHEMA.md` | Описание фактической модели и правил | Не является DDL-миграцией |

**Пока не выгружено в самостоятельную воспроизводимую миграцию:**

- `companies`;
- `reporting_periods`;
- `source_documents`;
- `report_facts`;
- `line_mappings` как объект таблицы;
- `current_report_facts`;
- базовые индексы реестра;
- конфигурация Storage bucket; политики `storage.objects` находятся в `reader_role.sql`.

## 13. Замечания для разработки и ИИ-агентов

- Для чтения актуальных фактов использовать `current_report_facts`, а не самостоятельно фильтровать `report_facts`, если не требуется история.
- Для расчётов денежных показателей использовать `semantic_facts.value_rub`.
- Для готовых расчётов использовать `metric_values`; не дублировать формулы в запросах агента.
- Для нового пользовательского показателя создавать запись `metric_definitions` с JSON AST и вызывать существующие функции расчёта.
- Не подменять JSON AST произвольным SQL.
- Помнить, что `metric_values` вычисляется при чтении и не является материализованным результатом.
- Денежный результат `money` в интерфейсе приводится обратно к размерности выбранного периода; `ratio` и `pct` как деньги не масштабируются.
- Перед удалением компании, периода или документа учитывать ограничения внешних ключей и связанные версии фактов.
- Для аналитического MCP-доступа рекомендуется read-only режим. `service_role` агенту не требуется.

## 14. Поддержание документа в актуальном состоянии

При изменении схемы обновлять одновременно:

1. соответствующую SQL-миграцию;
2. описание таблицы или представления в этом файле;
3. ER-диаграмму и перечень внешних ключей;
4. раздел RLS при изменении политик;
5. описание функций и правил расчёта при изменении JSON AST или `guard_code`;
6. `admin/src/types.ts`, если изменился контракт с интерфейсом.

После изменения полезно сверить документ с `information_schema`, `pg_constraint`, `pg_indexes`, `pg_policies` и определениями представлений в рабочем Supabase.
