"""Integration checks with temporary text changes only."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile

import pymupdf as pdf

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / 'scripts/build_pdfs.py'
CASES = {
    'FARM_Score_v3.9': ('ROS ≥ 0.50', 'ROS ≥ 0.51'),
    'FARM-Score_Руководство': ('Что внутри', 'Внутри'),
    'FARM_Score_Profiles_Guide_v1.0': ('Июнь 2026', 'Июнь 2025'),
}

with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    src = root / 'source'
    command = [sys.executable, str(SCRIPT), '--source', str(src)]
    subprocess.run(command + ['--extract'], check=True)
    subprocess.run(command + ['--strict', '--output', str(root / 'exact')], check=True)
    pages = {}
    for stem, (old, new) in CASES.items():
        path = src / (stem + '.json')
        data = json.loads(path.read_text(encoding='utf-8'))
        key = next(k for k, runs in data['pages'].items() if old in runs)
        runs = data['pages'][key]
        runs[runs.index(old)] = new
        pages[stem] = int(key) - 1
        path.write_text(json.dumps(data), encoding='utf-8')
    subprocess.run(command + ['--output', str(root / 'edited')], check=True)
    for stem, (old, new) in CASES.items():
        with pdf.open(root / 'edited' / (stem + '.pdf')) as doc:
            assert new in doc[pages[stem]].get_text(), stem
    path = src / 'FARM_Score_Profiles_Guide_v1.0.json'
    data = json.loads(path.read_text(encoding='utf-8'))
    runs = data['pages']['1']
    index = runs.index('Июнь 2025')
    for value, error in [('Июнь 202555', 'wider'), ('🚀', 'missing glyph')]:
        runs[index] = value
        path.write_text(json.dumps(data), encoding='utf-8')
        result = subprocess.run(command + ['--output', str(root / error)], capture_output=True)
        assert result.returncode and error.encode() in result.stderr, result.stderr
