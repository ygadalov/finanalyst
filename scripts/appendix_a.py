"""T1: keep the five profiles on pages 26–27 of the 3.9 edition."""
from reportlab.platypus import TableStyle

# The example in §8.2 already contains every parameter. Reuse its cells
# verbatim and cross-check against the application in tests/pdf_method.py.
GROUPS = [
    ('Ликвидность', 10, ['QR']),
    ('Фин. устойчивость', 20, ['D/E', 'ICR']),
    ('Рентабельность', 25, ['EBIT mg', 'ROS', 'ROE']),
    ('Денежный поток', 25, ['OCF/D', 'OCF/CX']),
    ('Деловая активность', 20, ['ATR', 'RTR']),
]


def universal(rows):
    data = {row[0]: row[1:] for row in rows[1:]}
    params = [['Код', 'Категория', 'Вес', 'Тип', 'Мин', 'Порог', 'Опт', 'Макс']]
    totals = [['Категория', 'Вес категории', 'Веса показателей', 'Сумма']]
    types = {'Прямой*': 'Кусочно-линейная', 'Обратный': 'Обратная', 'Прямой': 'Линейная'}
    for category, weight, codes in GROUPS:
        parts = []
        for code in codes:
            kind, *limits, percent = data.pop(code)
            params.append([code, category, percent, types[kind], *limits])
            parts.append(int(percent.rstrip('%')))
        if sum(parts) != weight:
            raise ValueError(f'Weight mismatch in {category}')
        totals.append([category, f'{weight}%', ' + '.join(f'{v}%' for v in parts), f'{sum(parts)}%'])
    if data or len(rows) != 11 or sum(g[1] for g in GROUPS) != 100:
        raise ValueError('Unexpected universal profile in §8.2')
    totals.append(['Итого', '100%', '10 показателей', '100%'])
    return params, totals


def appendix(doc, layout):
    def title(text, size=11.5):
        return layout.paragraph(text, 'Strong', size, layout.blue if size < 15 else layout.navy,
                                size+4, spaceAfter=6)

    def table(rows, widths, padding=3):
        grid = layout.table(rows, widths)
        grid.setStyle(TableStyle([(edge+'PADDING', (0, 0), (-1, -1), padding)
                                  for edge in ('TOP', 'BOTTOM')] +
                                 [('ALIGN', (0, 0), (-1, -1), 'LEFT')]))
        return grid

    params, totals = universal(doc[22].find_tables().tables[-1].extract())
    first = [title('10. Приложения', 15), title('Приложение А. Параметры профилей'),
             title('А.0. Универсальный профиль'),
             layout.paragraph('Профиль по умолчанию. Веса указаны до перераспределения. Прочерк означает, что параметр не применяется. Пример расчёта приведён в § 8.', spaceAfter=8),
             table(params, [12, 24, 9, 23, 10, 11, 10, 10]),
             title('Контроль весов', 10),
             table(totals, [33, 22, 30, 15]),
             layout.paragraph('Сумма весов показателей и сумма весов категорий равны 100%. Внутри каждой категории сумма весов показателей равна весу категории.', spaceAfter=10),
             layout.paragraph('А.1–А.4. Стартовые параметры отраслевых профилей подлежат калибровке на реальных данных.',
                              'Note', 8.8, '#555555', 12, spaceAfter=5)]
    second = []
    # Extract all four tables before replacing either page.
    for index in (25, 26):
        page = doc[index]
        labels = [b[4].strip() for b in page.get_text('blocks') if b[4].startswith('А.')]
        for label, grid in zip(labels, page.find_tables().tables, strict=True):
            dest = first if label.startswith('А.1.') else second
            dest.extend([title(label, 10), table(grid.extract(), [20, 16, 16, 16, 16, 16], 3.5)])
    return [(26, 53, 791, first), (27, 53, 791, second)]
