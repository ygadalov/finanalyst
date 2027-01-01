"""Build the approved FARM 3.9 editorial revision from the frozen source."""
from io import BytesIO
import json
from pathlib import Path
import sys

import pymupdf as pdf
from reportlab.pdfgen.canvas import Canvas
from reportlab.platypus import Frame

from layout_pdf import Layout
from appendix_a import appendix

ROOT = Path(__file__).resolve().parents[1]
TEMPLATE = ROOT / 'docs/pdf-templates/FARM_Score_v3.9.pdf'
FONT_DIR = Path('/usr/share/fonts/truetype/dejavu')

# Each range ends before the next preserved block. Keep page numbers stable
# because the application and the roadmap cite this edition by page.
def sections():
    yield 10, 340, 755, [
        {'heading': 'Достаточность данных за период', 'level': 2},
        'До нормализации и применения граничных условий (§ 4.3) проверьте, достаточно ли данных для оценки. В сценарии учитывайте введённые значения строк.',
        '1. Валюта баланса. Используйте строку 1600. Только если она не раскрыта, сложите строки 1100 и 1200. Если раскрыта одна из них, примите второе слагаемое равным нулю. Если обе отсутствуют, используйте строку 1700. При нулевом результате не переходите к следующему источнику. Если валюта баланса не раскрыта или равна нулю, период не оценивается.',
        '2. Признаки деятельности. Проверьте строки 2110, 2300, 2400 (ОФР) и 4100, 4200, 4300 (ОДДС). Достаточно одного ненулевого значения любого знака. Если все шесть строк отсутствуют или равны нулю, период не оценивается.',
        'При отказе от оценки балл, грейд и рекомендации за этот период не формируются.',
        {'note': 'За самую раннюю сравнительную дату в выгрузке может быть только баланс. Без предварительной проверки отсутствие данных можно ошибочно принять за отсутствие обязательств или расходов и завысить оценку.'}]
    # Т2. В v3.9 ограничиваем базу до Delta. М1 и М5 рассматриваются отдельно.
    yield 13, 385, 793, json.loads(
        (ROOT / 'docs/pdf-layout/score_steps.json').read_text(encoding='utf8'))
    yield 16, 655, 798, [
        {'widths': [43, 19, 19, 19], 'rows': [
            ['Индивидуальные триггеры', 'Убыток', 'Риск', 'Внимание'],
            ['EBIT mg, ROS, ROE', 'N < 0.15', 'N < 0.30', 'N < 0.50'],
            ['QR, D/E, ICR, OCF/D, OCF/CX', '—', 'N < 0.30', 'N < 0.50'],
            ['ATR, RTR', '—', '—', 'N < 0.50']]},
        {'note': 'Выбирается первая подходящая зона слева направо. Прочерк означает отсутствие отдельного триггера. В общем приоритете (§ 7.3) ATR и RTR учитываются при N < 0.30 наравне с другими показателями.'}]
    # Keep the original table content except the P3 condition and scope.
    blocks = json.loads((ROOT / 'docs/pdf-layout/patterns.json').read_text(encoding='utf8'))[0]['blocks']
    blocks[2]['note'] = ('Для активации нужны все условия строки. N = 0 по граничному условию исключает показатель из проверки. Для П3 проверяется фактическая ROS (2400 / 2110). Без ROS паттерн не активируется. Рекомендация П3 заменяет отдельные рекомендации по OCF/D и OCF/CX. Триггер ROS сохраняется, если его не заменил другой паттерн.')
    blocks[5]['rows'][1][1] = 'ROS > 0\nN(OCF/D) < 0.50\nN(OCF/CX) < 0.50'
    for block in blocks[3:]:
        block['widths'] = [18, 19, 29, 34]
    yield 20, 52, 792, blocks
    yield 21, 647, 789, [
        'Для каждого неграничного показателя, рекомендацию по которому не заменил паттерн, проверьте индивидуальные триггеры (§ 7.1.2).',
        'Выведите рекомендации в порядке зон «Убыток», «Риск», «Внимание». Внутри зоны сортируйте по убыванию скорректированного веса показателя.']
    yield 22, 185, 551, [
        '1. Проверьте достаточность данных (§ 4, стр. 10). При отказе остановитесь. Иначе рассчитайте FARM-Score и нормализованные значения N.',
        '2. Определите категорию по шкале A–F.',
        '3. Сформируйте граничные рекомендации (§ 7.1.1). Показатели с граничным N = 0 исключите из шагов 4 и 5 и подсчёта рисков.',
        '4. Проверьте все паттерны в порядке П1 → П6 → П2–П5 → П7–П8. Включите рекомендации каждого активного паттерна.',
        '5. Для остальных показателей примените доступные триггеры (§ 7.1.2), включая порог N < 0.15 для EBIT mg, ROS и ROE. Учитывайте исключение для ROS в П3.',
        '6. Выберите первое подходящее правило сверху вниз. При подсчёте учитывайте все неграничные показатели, включая вошедшие в паттерны.',
        {'widths': [21, 54, 25], 'rows': [
            ['Приоритет', 'Условие', 'Действие'],
            ['Критический', 'Активен П1, есть граничная рекомендация или N < 0.15 у EBIT mg, ROS либо ROE.', 'Немедленное действие'],
            ['Высокий', 'Активен любой из П2–П8 или N < 0.30 у двух и более показателей.', 'План действий в течение 30 дней'],
            ['Средний', 'Хотя бы один показатель имеет N < 0.50.', 'Квартальный план'],
            ['Информационный', 'Остальные случаи. При всех N ≥ 0.70 список мониторинга пуст.', 'Мониторинг при 0.50 ≤ N < 0.70']]}]


def build(target):
    doc = pdf.open(TEMPLATE)
    layout = Layout(doc, FONT_DIR)
    for number, top, bottom, blocks in [*sections(), *appendix(doc, layout)]:
        page = doc[number-1]
        rect = pdf.Rect(layout.margin-1, top, page.rect.width-layout.margin+1, bottom)
        buf = BytesIO()
        canvas = Canvas(buf, pagesize=layout.size, invariant=1)
        frame = Frame(layout.margin, page.rect.height-bottom, layout.width, bottom-top, 0, 0, 0, 0)
        story = blocks if number in (26, 27) else list(layout.blocks(blocks))
        frame.addFromList(story, canvas)
        if story:
            raise ValueError(f'Overflow on page {number}: {len(story)} blocks')
        canvas.save()
        layer = pdf.open(stream=buf.getvalue(), filetype='pdf')
        if number in (20, 21, 22, 26, 27):
            page.add_redact_annot(rect, fill=False)
            page.apply_redactions(graphics=1)
        page.show_pdf_page(page.rect, layer, 0)
    with target.open('xb') as out:
        out.write(doc.tobytes(garbage=4, deflate=True, no_new_id=True))


if __name__ == '__main__':
    build(Path(sys.argv[1]))
