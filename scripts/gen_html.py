# -*- coding: utf-8 -*-
"""把生成的 YAML 转 JSON 并内嵌进 Redoc HTML（复用旧版 HTML 的壳）。"""
import json, os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOCS = os.path.join(ROOT, 'docs', '接口文档')
yaml_path = os.path.join(DOCS, 'openapi.yaml')
old_html = os.path.join(DOCS, 'api-docs.html')
out_html = os.path.join(DOCS, 'api-docs.html')

# ---- 轻量 YAML 解析（仅支持本脚本生成的规整结构）----
def parse_block(lines, idx, indent):
    """返回 (value, next_idx)，解析缩进为 indent 的块"""
    # 判断是 list 还是 map
    res_map = {}
    res_list = []
    is_list = None
    i = idx
    while i < len(lines):
        line = lines[i]
        if not line.strip() or line.strip().startswith('#'):
            i += 1; continue
        cur_indent = len(line) - len(line.lstrip(' '))
        if cur_indent < indent:
            break
        if cur_indent > indent:
            i += 1; continue
        content = line[indent:]
        if content.startswith('- '):
            if is_list is False: break
            is_list = True
            item = content[2:]
            # 处理 "- key: value" 形式（对象元素）
            if ':' in item and not item.startswith('{'):
                k, v = item.split(':', 1)
                obj = {}
                v = v.strip()
                if v:
                    obj[k.strip()] = scalar(v)
                # 继续读后续同缩进+2的行作为对象其他字段
                j = i + 1
                sub, j2 = parse_block(lines, j, indent + 2)
                if isinstance(sub, dict):
                    for kk, vv in sub.items(): obj[kk] = vv
                res_list.append(obj)
                i = j2; continue
            else:
                res_list.append(scalar(item))
                i += 1; continue
        elif ':' in content:
            if is_list is True: break
            is_list = False
            k, v = content.split(':', 1)
            k = k.strip(); v = v.strip()
            if v in ('|', '|-', '>'):
                # 块标量
                j = i + 1
                buf = []
                while j < len(lines):
                    l2 = lines[j]
                    ind2 = len(l2) - len(l2.lstrip(' '))
                    if l2.strip() and ind2 <= indent: break
                    buf.append(l2[indent+2:] if l2.startswith(' '*(indent+2)) else l2.strip())
                    j += 1
                res_map[k] = '\n'.join(buf)
                i = j; continue
            elif v == '':
                j = i + 1
                sub, j2 = parse_block(lines, j, indent + 2)
                res_map[k] = sub if sub is not None else {}
                i = j2; continue
            else:
                res_map[k] = scalar(v)
                i += 1; continue
        else:
            i += 1; continue
    return (res_list if is_list else res_map), i

def scalar(v):
    v = v.strip()
    if v.startswith('"') and v.endswith('"'):
        return v[1:-1].replace('\\"','"').replace('\\\\','\\')
    if v.startswith("'") and v.endswith("'"):
        return v[1:-1]
    if v.lower() == 'true': return True
    if v.lower() == 'false': return False
    if v.lower() in ('null','~'): return None
    if re.match(r'^-?\d+$', v): return int(v)
    if re.match(r'^-?\d+\.\d+$', v): return float(v)
    if v.startswith('[') and v.endswith(']'):
        inner = v[1:-1].strip()
        return [scalar(x) for x in inner.split(',')] if inner else []
    return v

lines = open(yaml_path, encoding='utf-8').read().splitlines()
spec, _ = parse_block(lines, 0, 0)
# 校验
assert spec.get('openapi','').startswith('3.'), 'parse failed: no openapi'
assert 'paths' in spec, 'parse failed: no paths'
print('parsed paths:', len(spec['paths']), 'operations:', sum(len([k for k in v if k in ('get','post','put','delete','patch')]) for v in spec['paths'].values()))

spec_json = json.dumps(spec, ensure_ascii=False)

# ---- 构造 HTML（用 Redoc CDN + 内嵌 spec）----
html = '''<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>景区导览 AI 数字人 · 真实接口文档</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{margin:0;padding:0}#redoc-container{height:100vh}</style>
</head>
<body>
<div id="redoc-container"></div>
<script src="https://cdn.redocly.com/redoc/v2.1.5/bundles/redoc.standalone.js"></script>
<script>
const SPEC = __SPEC__;
Redoc.init(SPEC, { tagGroups: false, hideDownloadButton: false, expandResponses: '200' }, document.getElementById('redoc-container'));
</script>
</body>
</html>
'''.replace('__SPEC__', spec_json)

open(out_html, 'w', encoding='utf-8').write(html)
print('written', out_html, len(html), 'bytes')
