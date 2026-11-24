# -*- coding: utf-8 -*-
import re
x = open(r'd:\Trae CN\project\whoisthe4th\exp03\tpl\word\styles.xml', encoding='utf-8').read()
x = re.sub(r' xmlns:[a-zA-Z0-9]+="[^"]*"', '', x)
m = re.search(r'<w:style [^>]*w:styleId="a".*?</w:style>', x, re.S)
print(m.group(0) if m else 'none')
