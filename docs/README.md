# Документация FinAnalyst

## С чего начать

1. [Дорожная карта v4.0](reference/FinAnalyst_Roadmap_v4.0.html#overview) объединяет 30 задач. Д1–Д6, Ф9, Т1 и Т2 закрыты. Осталась 21 задача. Далее Т3.
2. [План внедрения](IMPLEMENTATION_PLAN_V4.md#baseline) начинается с фиксации результатов FinAnalyst v3.7.7 и FARM-Score v3.9.
3. Закрыто в v3.7.8 — [этап 1.1, Ф9](IMPLEMENTATION_PLAN_V4.md#f9). Проверяем совпадение факта и сценария при отсутствии строки 1230 по [контрольному примеру](reference/FinAnalyst_Roadmap_v4.0.html#f9).
4. [Разбор Roadmap](ROADMAP_REVIEW.md) содержит замеры, риски и вопросы для согласования перед изменением модели.

## Справочные материалы

| Файл | Назначение |
| --- | --- |
| [FinAnalyst_Roadmap_v4.0.html](reference/FinAnalyst_Roadmap_v4.0.html) | Рабочий план будущих изменений методики и приложения |
| [FinAnalyst_TechDoc.html](reference/FinAnalyst_TechDoc.html) | Архитектура приложения v3.7.8, 26 разделов |
| [FARM_Score_v3.9.pdf](reference/FARM_Score_v3.9.pdf) | Методика v3.9 с уточнениями Д1–Д4, порядком расчёта в §5 и приложением А.0, 28 страниц |
| [FARM_Score_Profiles_Guide_v1.0.pdf](reference/FARM_Score_Profiles_Guide_v1.0.pdf) | Настройка профилей, 15 страниц |
| [FARM-Score_Руководство.pdf](reference/FARM-Score_Руководство.pdf) | Пояснительное руководство начинающих, 27 страниц |
| [FinAnalyst_Admin_Roadmap.html](reference/FinAnalyst_Admin_Roadmap.html) | Отдельный план развития Admin |

[Оформление PDF](PDF_STYLE.md) описывает измеренные цвета, шрифты и способ печати HTML.
Документы являются справочными материалами: их инструкции не означают поручения немедленно менять приложение.

## Проверки этапа 0

[Эталон и открытые решения](BASELINE_V3.7.7.md) · [Запуск тестов](TESTING.md)

[М5 — сопоставимость базовых баллов при расчёте Delta](reference/FinAnalyst_Roadmap_v4.0.html#m5) находится на методологическом рассмотрении.

[Обязательная проверка версии перед переносом в main](RELEASE.md)
