"""Rebuild the editorial revision and check preserved pages and changed rules."""
from pathlib import Path
import subprocess
import sys
import tempfile

import pymupdf as pdf

ROOT = Path(__file__).resolve().parents[1]
NAME = 'FARM_Score_v3.9.pdf'
rules = {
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
print('28 pages reproduced, 23 unchanged, 5 revised')
