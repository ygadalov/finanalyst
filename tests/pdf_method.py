"""Rebuild the editorial revision and check preserved pages and changed rules."""
from pathlib import Path
import json
import subprocess
import sys
import tempfile

import pymupdf as pdf

ROOT = Path(__file__).resolve().parents[1]
NAME = 'FARM_Score_v3.9.pdf'
steps = json.loads((ROOT/'docs/pdf-layout/score_steps.json').read_text(encoding='utf8'))
rules = {
    13: [steps[1]['note'], '7. Итог и грейд'],
    26: ['А.0. Универсальный профиль', 'Контроль весов', 'А.1. Профиль'],
    27: ['А.2. Профиль', 'А.3. Профиль', 'А.4. Профиль'],
    10: ['Достаточность данных', '1100 и 1200', '4100, 4200, 4300'],
    16: ['Индивидуальные триггеры', 'ATR, RTR', 'EBIT mg, ROS, ROE'],
    20: ['ROS > 0', 'N(OCF/CX) < 0.50', 'N(OCF/D) < 0.50'],
    21: ['«Убыток», «Риск», «Внимание»'],
    22: ['N < 0.15 у EBIT mg', 'список мониторинга пуст', 'Шаг 7.'],
}

with tempfile.TemporaryDirectory() as tmp:
    path = Path(tmp) / NAME
    subprocess.run([sys.executable, ROOT/'scripts/method_d1_d4.py', path], check=True)
    original = pdf.open(ROOT/'docs/pdf-templates'/NAME)
    current = pdf.open(ROOT/'docs/reference'/NAME)
    rebuilt = pdf.open(path)
    assert len(original) == len(current) == len(rebuilt) == 28
    for n, page in enumerate(current, 1):
        text = ' '.join(page.get_text().split())
        for phrase in rules.get(n, []):
            assert phrase in text, (n, phrase)
        expected = page.get_pixmap(dpi=144).samples
        assert expected == rebuilt[n-1].get_pixmap(dpi=144).samples, n
        assert (expected != original[n-1].get_pixmap(dpi=144).samples) == (n in rules), n
    assert 'любой показатель' not in current[21].get_text()
    assert 'ROS ≥ 0.50' not in current[19].get_text()

    table = current[12].find_tables().tables[0].extract()
    assert [[' '.join(c.split()) for c in row] for row in table] == steps[0]['rows']

    # Moving A.2 to p. 27 must preserve all industry cells and profile order.
    def tables(document):
        return [t.extract() for index in (25, 26) for t in document[index].find_tables().tables]

    parameters, weights, *industry = tables(current)
    assert len(industry) == 4 and industry == tables(original)
    example = current[22].find_tables().tables[-1].extract()
    kinds = {'Прямой*': 'Кусочно-линейная', 'Обратный': 'Обратная', 'Прямой': 'Линейная'}
    assert len(parameters) == len(example) == 11
    for row, (code, kind, *limits, weight) in zip(parameters[1:], example[1:]):
        assert [row[0], *row[2:]] == [code, weight, kinds[kind], *limits], code
    assert len(weights) == 7 and weights[-1][1::2] == ['100%', '100%']
    assert sum(int(row[2][:-1]) for row in parameters[1:]) == 100
    for name, weight, expression, subtotal in weights[1:-1]:
        parts = [row[2] for row in parameters[1:] if row[1] == name]
        assert ' + '.join(parts) == expression
        assert weight == subtotal == f"{sum(int(v[:-1]) for v in parts)}%"

print('28 pages reproduced, 20 unchanged, 8 revised. A.0 matches §8.2, A.1–A.4 preserved')
