# -*- coding: utf-8 -*-
import sys
from docx import Document
from docx.table import Table
from docx.text.paragraph import Paragraph

path = r'd:\Trae CN\project\whoisthe4th\exp03\微信小程序开发_实验03_202XXXXXXX_NAME.docx'
doc = Document(path)

def iter_block_items(parent, doc):
    from docx.oxml.ns import qn
    body = parent.element.body
    for child in body.iterchildren():
        if child.tag == qn('w:p'):
            yield Paragraph(child, parent)
        elif child.tag == qn('w:tbl'):
            yield Table(child, parent)

idx = 0
for block in iter_block_items(doc, doc):
    idx += 1
    if isinstance(block, Paragraph):
        txt = block.text
        style = block.style.name if block.style is not None else ''
        print(f'[P{idx}] <{style}> {txt}')
    else:
        print(f'[TBL{idx}] rows={len(block.rows)} cols={len(block.columns)}')
        for r_i, row in enumerate(block.rows):
            cells = []
            for c in row.cells:
                cells.append(c.text.replace('\n', '\\n'))
            print(f'   R{r_i}: ' + ' | '.join(cells))
