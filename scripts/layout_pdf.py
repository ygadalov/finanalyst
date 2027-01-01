"""Reflow selected page ranges and insert sections into a FARM-Score PDF."""
import argparse
from io import BytesIO
import json
from pathlib import Path
import re
from xml.sax.saxutils import escape

import pymupdf as pdf
from reportlab.lib.colors import HexColor
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import BaseDocTemplate, Frame, PageTemplate, Paragraph, Table


class Layout:
    def __init__(self, source, fonts):
        self.size = tuple(source[0].rect)[2:]
        self.guide = 'Что внутри' in source[1].get_text()
        if self.guide:
            lines = source[1].get_text().splitlines()
            start = lines.index('Что внутри') + 1
            self.intro = ' '.join(lines[start:lines.index('1', start)])
        self.margin = 45 if self.guide else 53.85827
        self.width = self.size[0] - 2 * self.margin
        self.navy = '#1d3b53' if self.guide else '#1f3a5f'
        self.blue = '#1f6f6a' if self.guide else '#2c5f8a'
        self.ink = '#20303a' if self.guide else '#000000'
        names = (['PT_Sans-Web-Regular', 'PT_Sans-Web-Bold'] if self.guide else
                 ['DejaVuSans', 'DejaVuSans-Bold', 'DejaVuSans-Oblique'])
        self.files = [str(fonts / (name + '.ttf')) for name in names]
        for alias, path in zip(['Body', 'Strong', 'Note'], self.files):
            pdfmetrics.registerFont(TTFont(alias, path))

    def paragraph(self, text, font='Body', size=9.6, color=None, leading=14.5, **kwargs):
        if not isinstance(text, str):
            raise ValueError('Expected plain text')
        missing = {c for c in text if c != '\n' and ord(c) not in pdfmetrics.getFont(font).face.charWidths}
        if missing:
            raise ValueError(f'{font}: missing glyphs {missing}')
        style = ParagraphStyle('farm', fontName=font, fontSize=size, leading=leading,
                               textColor=HexColor(color or self.ink), **kwargs)
        return Paragraph(escape(text).replace('\n', '<br/>'), style)

    def table(self, rows, weights):
        if (len(rows) < 2 or not weights or min(weights) <= 0 or
                any(len(row) != len(weights) for row in rows)):
            raise ValueError('Table needs a header, data and matching positive widths')
        widths = [self.width * w / sum(weights) for w in weights]
        if min(widths) < 24:
            raise ValueError('Column too narrow')
        cells = [[self.paragraph(value, 'Body' if i else 'Strong', 8.3,
                                 self.ink if i else '#ffffff', 11.2)
                  for value in row] for i, row in enumerate(rows)]
        style = [('BACKGROUND', (0, 0), (-1, 0), HexColor(self.navy)),
                 ('ROWBACKGROUNDS', (0, 1), (-1, -1), ['#ffffff', '#eef2f7']),
                 ('GRID', (0, 0), (-1, -1), .45, HexColor('#c2c9d2')),
                 ('VALIGN', (0, 0), (-1, -1), 'MIDDLE')]
        for side in ['LEFT', 'RIGHT', 'TOP', 'BOTTOM']:
            style.append((side + 'PADDING', (0, 0), (-1, -1), 5))
        return Table(cells, widths, style=style, repeatRows=1, splitInRow=1, spaceAfter=8)

    def blocks(self, items):
        for item in items:
            if isinstance(item, str):
                yield self.paragraph(item, size=11 if self.guide else 9.6,
                                     leading=16 if self.guide else 14.5, spaceAfter=6)
            elif 'heading' in item:
                level = item.get('level', 1)
                if level not in (1, 2):
                    raise ValueError('Heading level must be 1 or 2')
                size = (20 if self.guide else 15) if level == 1 else 11.5
                title = self.paragraph(item['heading'], 'Strong', size,
                                       self.navy if level == 1 else self.blue, size+5,
                                       spaceBefore=10, spaceAfter=8, keepWithNext=True)
                title.entry = (level, item['heading'])
                yield title
            elif 'note' in item:
                yield self.paragraph(item['note'], 'Body' if self.guide else 'Note',
                                     8.8, '#555555', 12, spaceAfter=8)
            else:
                yield self.table(item['rows'], item['widths'])

    def render(self, story):
        buf = BytesIO()
        doc = BaseDocTemplate(buf, pagesize=self.size)
        frame = Frame(self.margin, 54, self.width, self.size[1]-111, 0, 0, 0, 0)
        doc.addPageTemplates(PageTemplate('body', [frame]))
        headings = []

        def record(flowable):
            if hasattr(flowable, 'entry'):
                headings.append((*flowable.entry, doc.page))
        doc.afterFlowable = record
        doc.build(list(story))
        return pdf.open(stream=buf.getvalue(), filetype='pdf'), headings

    def contents(self, entries, offset):
        yield self.paragraph('Что внутри' if self.guide else 'Содержание',
                             'Strong', 15, self.navy, 21, spaceAfter=16)
        if self.guide:
            yield self.paragraph(self.intro, size=11, leading=16, spaceAfter=12)
        for level, title, page in entries:
            font = 'Strong' if level == 1 else 'Body'
            size = 10 if level == 1 else 9
            row = [self.paragraph(title, font, size, self.navy, 13, leftIndent=16*(level-1)),
                   self.paragraph(str(page+offset), font, size, self.blue, 13, alignment=2)]
            yield Table([row], [self.width-35, 35], style=[
                ('TOPPADDING', (0, 0), (-1, -1), 1),
                ('BOTTOMPADDING', (0, 0), (-1, -1), 1),
                ('VALIGN', (0, 0), (-1, -1), 'TOP')])

    def footer(self, page, old):
        if old is not None:
            if old == page.number+1:
                return
            # Remove only the previous page number, leaving the guide's caption.
            boxes = [w[:4] for w in page.get_text('words') if w[1] > 805 and w[4] == str(old)]
            if len(boxes) != 1:
                raise ValueError(f'Cannot identify footer on page {old}')
            page.add_redact_annot(boxes[0], fill=False)
            page.apply_redactions(images=0, graphics=0)
        elif self.guide:
            caption = 'FARM-Score — руководство для начинающих'
            x = (self.size[0] - pdfmetrics.stringWidth(caption, 'Body', 8))/2
            page.insert_text((x, 819.75), caption, fontsize=8, fontname='FarmBody',
                             fontfile=self.files[0], color=pdf.sRGB_to_pdf(0x1f6f6a))
        label = str(page.number+1)
        size = 9 if self.guide else 8
        width = pdfmetrics.stringWidth(label, 'Body', size)
        x = self.size[0]-45-width if self.guide else (self.size[0]-width)/2
        page.insert_text((x, 819.75 if self.guide else 816.622), label, fontsize=size,
                         fontname='FarmBody', fontfile=self.files[0],
                         color=pdf.sRGB_to_pdf(0x1f6f6a if self.guide else 0x555555))


def headings(page, guide):
    for block in page.get_text('dict', flags=pdf.TEXTFLAGS_TEXT)['blocks']:
        lines = block['lines']
        size = round(lines[0]['spans'][0]['size'], 1)
        title = ' '.join(''.join(s['text'] for s in line['spans']) for line in lines)
        if size == (20 if guide else 15):
            if guide:
                numbers = [w[4] for w in page.get_text('words')
                           if w[1] < 95 and w[4].isdigit()]
                if numbers:
                    title = numbers[0] + '. ' + title
            yield 1, title
        elif not guide and size == 11.5 and re.match(r'\d+\.\d+\. ', title):
            yield 2, title


def build(source, edits, fonts, target):
    layout = Layout(source, fonts)
    body = pdf.open()
    originals, entries = [], []
    cursor = 3

    def retain(stop):
        nonlocal cursor
        for number in range(cursor, stop):
            body.insert_pdf(source, from_page=number-1, to_page=number-1)
            originals.append(number)
            for level, title in headings(source[number-1], layout.guide):
                entries.append((level, title, len(body)))
        cursor = stop

    for edit in edits:
        start = edit['before']
        count = edit.get('replace', 0)
        if not cursor <= start <= start+count <= len(source)+1 or not edit['blocks']:
            raise ValueError('Invalid or overlapping page edits')
        retain(start)
        cursor += count
        part, labels = layout.render(layout.blocks(edit['blocks']))
        entries.extend((level, title, n+len(body)) for level, title, n in labels)
        originals.extend([None]*len(part))
        body.insert_pdf(part)
    retain(len(source)+1)
    # Reserve the cover and iterate until the contents page count is stable.
    offset = 2
    for _ in range(5):
        toc, _ = layout.render(layout.contents(entries, offset))
        if len(toc)+1 == offset:
            break
        offset = len(toc)+1
    else:
        raise ValueError('Contents pagination did not converge')

    result = pdf.open()
    result.insert_pdf(source, from_page=0, to_page=0)
    result.insert_pdf(toc)
    result.insert_pdf(body)
    result.set_metadata(source.metadata)
    result.set_toc([[1, 'Содержание', 2]] + [[l, t, n+offset] for l, t, n in entries])
    for i, old in enumerate([None]*len(toc) + originals, 1):
        layout.footer(result[i], old)
    result.subset_fonts()
    data = result.tobytes(garbage=4, deflate=True)
    with pdf.open(stream=data, filetype='pdf') as check:
        for i, old in enumerate([1]+[None]*len(toc)+originals):
            if old is None:
                continue
            clip = pdf.Rect(0, 0, *layout.size)
            if old != i+1:
                clip.y1 = 805
            if (source[old-1].get_pixmap(clip=clip, dpi=144).samples !=
                    check[i].get_pixmap(clip=clip, dpi=144).samples):
                raise ValueError(f'Unexpected visual change on original page {old}')
    target.parent.mkdir(parents=True, exist_ok=True)
    with target.open('xb') as file:
        file.write(data)
    print(f'{target}: {len(result)} pages, {len(entries)} headings')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('layout', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--fonts', type=Path, default=Path('/usr/share/fonts/truetype/dejavu'))
    args = parser.parse_args()
    with pdf.open(args.source) as document:
        build(document, json.loads(args.layout.read_text(encoding='utf-8')), args.fonts, args.output)
