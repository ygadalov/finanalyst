"""Offline smoke test for the methodology tab, its anchors and print order."""
from pathlib import Path
import re
import shutil

from playwright.sync_api import sync_playwright
import pymupdf as pdf

root = Path(__file__).resolve().parents[1]
version = (root / 'VERSION').read_text().strip()
url = 'http://localhost/'
with sync_playwright() as pl:
    browser = pl.chromium.launch(executable_path=shutil.which('chromium'))
    page = browser.new_page(viewport={'width': 1366, 'height': 850})
    page.set_default_timeout(3500)
    page.route('**/*', lambda r: r.fulfill(path=root / f'FinAnalyst_v{version}.html')
               if r.request.url == url else r.abort())
    page.goto(url)
    page.locator('[data-menu="methodology"]').click()
    tab = page.locator('#methodology-content')
    headings = tab.locator('.meth-section h3').all_text_contents()
    assert [h.split('.')[0] for h in headings[:-1]] == [str(i) for i in range(1,11)], headings
    assert headings[-1] == 'Навигация по вкладкам'
    with pdf.open(root/'docs/reference/FARM_Score_v3.9.pdf') as doc:
        reference = '\n'.join(p.get_text() for p in doc)
        for h in headings[:-1]:
            assert h in reference, h
        numbers = re.findall(r'^(\d+\.\d+\.) ', doc[1].get_text(), re.M)
        titles = tab.locator('h4').all_text_contents()
        for number in numbers:
            assert sum(t.startswith(number+' ') for t in titles) == 1, number
    thresholds = tab.locator('#m-triggers tbody tr').evaluate_all(
        'rows => rows.map(r => [r.cells[0].textContent,r.cells[1].textContent])')
    expected = page.evaluate('''Object.entries(TRIGGER_RECOMMENDATIONS).flatMap(
        ([k, rules]) => rules.map(r => [k === "EBIT%" ? "EBIT mg" : k,
                                        "N<" + r.threshold.toFixed(2)]))''')
    assert sorted(thresholds) == sorted(expected)
    links = tab.locator('.meth-toc a')
    assert links.count() == 14
    for link in links.all():
        target = link.get_attribute('data-scroll')
        section = tab.locator('#'+target)
        assert section.count() == 1, target
        assert section.text_content().strip().split()[0] == link.text_content().split()[0], target
        link.click()
        page.wait_for_function("""id => {
            const y = document.getElementById(id).getBoundingClientRect().top;
            return Math.abs(y-16) < 2;
        }""", arg=target)
    with pdf.open(stream=page.pdf(format='A4'), filetype='pdf') as printed:
        text = ' '.join(' '.join(p.get_text() for p in printed).split())
        position = 0
        for h in headings:
            position = text.index(h, position) + len(h)
    browser.close()
print('T3: PDF headings, 14 navigation links and print checked')
