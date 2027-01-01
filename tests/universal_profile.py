"""Cross-check the live methodology tab, FARM configuration and PDF A.0."""
from pathlib import Path
import shutil

from playwright.sync_api import sync_playwright
import pymupdf as pdf

root = Path(__file__).resolve().parents[1]
version = (root / 'VERSION').read_text().strip()
with sync_playwright() as pl:
    browser = pl.chromium.launch(executable_path=shutil.which('chromium'))
    page = browser.new_page()
    url = 'http://localhost/'
    page.route('**/*', lambda r: r.fulfill(path=root / f'FinAnalyst_v{version}.html')
               if r.request.url == url else r.abort())
    page.goto(url)
    page.evaluate('renderMethodology()')
    rows = page.locator('#m-universal tr').evaluate_all(
        'rows => rows.map(row => Array.from(row.cells, cell => cell.textContent))')
    categories = page.evaluate('FARM_PROFILES.universal.categories')
    browser.close()

with pdf.open(root / 'docs/reference/FARM_Score_v3.9.pdf') as doc:
    params, totals, _ = doc[25].find_tables().tables
    assert rows == params.extract(), rows
    assert [(c['name'], c['weight']) for c in categories.values()] == [
        (r[0], int(r[1][:-1])/100) for r in totals.extract()[1:-1]]
print('A.0 matches the application for 10 indicators and 5 categories')
