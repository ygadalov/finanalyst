"""Rebuild the three fixed-layout FARM documents from editable text and PDF templates."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import tempfile

import pymupdf as pdf

ROOT = Path(__file__).resolve().parents[1]
REFERENCE = ROOT / "docs/reference"
SOURCE = ROOT / "docs/pdf-text"

# Only the operators used by the pinned ReportLab and Chromium templates.
# Chromium positions individual glyphs with horizontal Td. Group them into runs.
SHOW = rb'(?:\((?:\\.|[^\\()])*\)|<[\da-fA-F]+>) Tj'
RUN = re.compile(rb'/(?P<font>\S+) [\d.]+ Tf|' + SHOW +
                 rb'(?:\s+[-\d.]+ 0 Td\s+<[\da-fA-F]+> Tj)*')
GLYPH = re.compile(SHOW)


def cmap(doc, xref):
    kind, ref = doc.xref_get_key(xref, "ToUnicode")
    if kind == "null":  # ReportLab declares Helvetica but does not print with it.
        return {}
    stream = doc.xref_stream(int(ref.split()[0]))
    result = {}
    for block in re.findall(rb'beginbf(?:char|range)(.*?)endbf', stream, re.S):
        for line in block.strip().splitlines():
            codes = re.findall(rb'<([0-9a-fA-F]+)>', line)
            if len(codes) not in (2, 3) or b'[' in line:
                raise ValueError(f"Unsupported ToUnicode entry {line!r}")
            start, end = int(codes[0], 16), int(codes[-2], 16)
            for offset in range(end - start + 1):
                key = (start + offset).to_bytes(len(codes[0]) // 2, 'big')
                value = (int(codes[-1], 16) + offset).to_bytes(len(codes[-1]) // 2, 'big')
                result[key] = value.decode('utf-16-be')
    return result


def decode(token, table):
    data = token[1:-4]
    if token.startswith(b'<'):
        data = bytes.fromhex(data.decode())
    else:
        data = re.sub(rb'\\([0-7]{1,3}|[()])',
                      lambda m: m[1] if m[1] in (b'(', b')') else bytes([int(m[1], 8)]), data)
    width = len(next(iter(table)))
    return ''.join(table[data[i:i+width]] for i in range(0, len(data), width))


def widths(doc, xref):
    """Advance widths in 1/1000 em for the two embedded font formats."""
    kind, values = doc.xref_get_key(xref, "Widths")
    if kind == "array":
        first = int(doc.xref_get_key(xref, "FirstChar")[1])
        return dict(enumerate(map(float, values[1:-1].split()), first)), 0
    cid = int(doc.xref_get_key(xref, "DescendantFonts")[1][1:].split()[0])
    default = doc.xref_get_key(cid, "DW")[1]
    values = doc.xref_get_key(cid, "W")[1]
    result = {}
    # CID widths are either start [w1 w2 ...] or first last w.
    for start, seq, end, width in re.findall(
            r'(\d+)\s*(?:\[([^\]]+)\]|(\d+)\s+([\d.]+))', values):
        if seq:
            result.update(enumerate(map(float, seq.split()), int(start)))
        else:
            result.update(dict.fromkeys(range(int(start), int(end)+1), float(width)))
    return result, 1000 if default == "null" else float(default)


def compose(page, fonts, edits=None):
    stream = page.read_contents()
    lines = []
    output = []
    pos = count = 0
    font = None
    for match in RUN.finditer(stream):
        if match['font']:
            font = match['font'].decode()
            continue
        table, xref = fonts[font]
        tokens = GLYPH.findall(match[0])
        count += len(tokens)
        original = ''.join(decode(t, table) for t in tokens)
        index = len(lines)
        lines.append(original)
        if edits is None:
            continue
        location = f"Page {page.number+1}, run {index+1}, {font}"
        if index >= len(edits) or not isinstance(edits[index], str):
            raise ValueError(f"{location}: expected a string")
        value = edits[index]
        encoder = {v: k for k, v in table.items()}
        try:
            encoded = [encoder[c] for c in value]
        except KeyError as exc:
            raise ValueError(f"Page {page.number+1}, run {index+1}, {font}: missing glyph {exc}") from exc
        if value != original:
            metrics, default = widths(page.parent, xref)

            def advance(text):
                return sum(metrics.get(int.from_bytes(encoder[c], 'big'), default) for c in text)

            if advance(value) > advance(original):
                raise ValueError(f"{location}: replacement wider than original, reflow manually")
        output.append(stream[pos:match.start()])
        # Preserve original kerning for unedited PT Sans runs. A replacement
        # starts at the same origin and uses the font's native advance widths.
        if len(tokens) > 1 and value == original:
            # A single Tj can contain several glyphs. Keep every original boundary.
            codes = iter(b''.join(encoded).hex().encode())

            def emit(token):
                payload = bytes(next(codes) for _ in token[0][1:-4])
                return b'<' + payload + b'> Tj'

            output.append(GLYPH.sub(emit, match[0]))
        else:
            output.append(b'<' + b''.join(encoded).hex().encode() + b'> Tj')
        pos = match.end()
    if count != stream.count(b' Tj') or b' TJ' in stream:
        raise ValueError("Unexpected text operators")
    if edits is not None:
        if len(lines) != len(edits):
            raise ValueError(f"Page {page.number+1}: run count changed")
        output.append(stream[pos:])
        page.parent.update_stream(page.get_contents()[0], b''.join(output))
    return lines


def verify(template, built, changed):
    with pdf.open(template) as ref, pdf.open(built) as result:
        if len(ref) != len(result) or ref.get_toc() != result.get_toc():
            raise ValueError("Pagination or outline changed")
        for a, b in zip(ref, result):
            if a.number + 1 in changed:
                continue
            if (a.rect != b.rect or a.get_text() != b.get_text() or
                    a.get_pixmap(dpi=144).samples != b.get_pixmap(dpi=144).samples):
                raise ValueError(f"{template.name}: mismatch on page {a.number+1}")


def process(template, args):
    source = args.source / (template.stem + '.json')
    digest = hashlib.sha256(template.read_bytes()).hexdigest()
    data = {'sha256': digest, 'pages': {}}
    changed = []
    if not args.extract:
        data = json.loads(source.read_text(encoding='utf-8'))
        if digest != data['sha256']:
            raise ValueError(f"Wrong template for {source}")
    with pdf.open(template) as doc:
        cache = {}
        for page in doc:
            fonts = {}
            for xref, _, _, _, name, *_ in page.get_fonts():
                if xref not in cache:
                    cache[xref] = cmap(doc, xref)
                fonts[name] = cache[xref], xref
            key = str(page.number + 1)
            if args.extract:
                data['pages'][key] = compose(page, fonts)
            else:
                edits = data['pages'][key]
                if compose(page, fonts, edits) != edits:
                    changed.append(page.number + 1)
        if args.extract:
            source.parent.mkdir(parents=True, exist_ok=True)
            with source.open('x', encoding='utf-8') as file:
                json.dump(data, file, ensure_ascii=False, indent=2)
                file.write('\n')
            return
        if len(data['pages']) != len(doc):
            raise ValueError("Unexpected page count")
        target = args.output / template.name
        args.output.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory() as tmp:
            built = Path(tmp) / template.name
            doc.save(built, deflate=True)
            verify(template, built, changed)
            if args.strict and changed:
                raise ValueError(f"{template.name}: edited pages {changed}")
            with target.open('xb') as file:
                file.write(built.read_bytes())
        print(f"{target}: {len(doc)-len(changed)}/{len(doc)} identical, review {changed}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--extract', action='store_true', help='create new JSON files')
    parser.add_argument('--source', type=Path, default=SOURCE)
    parser.add_argument('--output', type=Path, default=ROOT / 'dist/pdf')
    parser.add_argument('--strict', action='store_true', help='reject any edited pages')
    args = parser.parse_args()
    templates = sorted((ROOT / 'docs/pdf-templates' / p.name) if p.name == 'FARM_Score_v3.9.pdf' else p
                       for p in REFERENCE.glob('*.pdf'))
    if len(templates) != 3:
        parser.error('expected three reference PDFs')
    for template in templates:
        process(template, args)


if __name__ == '__main__':
    main()
