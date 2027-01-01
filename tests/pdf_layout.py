"""Run from the repository root. Pass --pt-sans DIR for the Chromium guide."""
import argparse
import json
from pathlib import Path
import tempfile
import subprocess
import sys

import pymupdf as pdf

parser = argparse.ArgumentParser()
parser.add_argument('--pt-sans')
args = parser.parse_args()
reference = Path('docs/reference')
patterns = Path('docs/pdf-layout/patterns.json')
method = Path('docs/pdf-templates') / 'FARM_Score_v3.9.pdf'


def run(source, spec, output, *extra):
    subprocess.run([sys.executable, 'scripts/layout_pdf.py', source, spec, output, *extra],
                   check=True)
    return pdf.open(output)


def content(page):
    return ''.join(w[4] for w in page.get_text('words') if w[1] < 805)


with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    with run(method, patterns, root/'patterns.pdf') as doc, pdf.open(method) as source:
        assert len(doc) == len(source)
        assert content(doc[19]) == content(source[19])
        assert any(t.startswith('7.2.') and n == 20 for _, t, n in doc.get_toc())
    spec = root/'flow.json'
    blocks = [{'heading': 'Проверка переноса'}, 'Длинный абзац. '*450,
              {'widths': [1, 3], 'rows': [['Код', 'Значение'], ['Длина', 'Перенос. '*700]] +
               [[f'Тест{i:03}', 'Проверка ячейки. '*6] for i in range(60)]}]
    blocks.extend({'heading': f'Пункт {i}', 'level': 2} for i in range(12))
    blocks.append('Конец проверки.')
    spec.write_text(json.dumps([{'before': 4, 'blocks': blocks}]), encoding='utf-8')
    for path in reference.glob('*.pdf'):
        guide = 'Руководство' in path.name
        if guide and not args.pt_sans:
            print('PT Sans test skipped')
            continue
        extra = ['--fonts', args.pt_sans] if guide else []
        with run(path, spec, root/path.name, *extra) as doc, pdf.open(path) as source:
            assert len(doc) > len(source)+3
            text = ''.join(p.get_text() for p in doc)
            assert text.count('Длинный') == 450
            assert text.count('Перенос.') == 700
            assert text.count('ячейки.') == 360
            assert all(text.count(f'Тест{i:03}') == 1 for i in range(60))
            for p in list(doc)[1:]:
                assert any(w[1] > 805 and w[4] == str(p.number+1) for w in p.get_text('words'))
                if 'Тест0' in p.get_text():
                    assert 'Значение' in p.get_text()
            for _, title, n in doc.get_toc()[1:]:
                if guide and title.split('.')[0].isdigit():
                    title = title.split('. ', 1)[1]
                assert title[:12] in doc[n-1].get_text(), (title, n)
