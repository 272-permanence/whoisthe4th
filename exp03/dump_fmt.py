# -*- coding: utf-8 -*-
import re
from docx import Document

path = r'd:\Trae CN\project\whoisthe4th\exp03\微信小程序开发_实验03_202XXXXXXX_NAME.docx'
doc = Document(path)
ps = doc.paragraphs

def clean(x):
    if x is None:
        return 'None'
    x = re.sub(r' xmlns:[a-zA-Z0-9]+="[^"]*"', '', x)
    return x

out = []
for i, p in enumerate(ps):
    out.append('=' * 50)
    out.append(f'{i} {p.text!r} style={p.style.name}')
    out.append('pPr: ' + clean(p._p.pPr.xml if p._p.pPr is not None else None))
    for r in p.runs:
        out.append('  run ' + repr(r.text[:30]) + ' | ' + clean(r._r.rPr.xml if r._r.rPr is not None else None))
open(r'd:\Trae CN\project\whoisthe4th\exp03\fmt_dump.txt', 'w', encoding='utf-8').write('\n'.join(out))
print('done')
s = doc.sections[0]
print('page', s.page_width, s.page_height, 'margins', s.left_margin, s.right_margin, s.top_margin, s.bottom_margin)
print('normal style font:', doc.styles['Normal'].font.name, doc.styles['Normal'].font.size)
