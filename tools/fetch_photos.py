#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
元件实物照片抓取工具。

为什么不用维基共享资源（Commons）：
  它是最理想的免费实物图源，但在国内网络下 upload.wikimedia.org 直接超时，
  实测 100% 不可达。改用 360 图片（image.so.com）——JSON 接口、可达性好、
  并且会给出原图直链，而不是只能拿到缩略图。

搜索结果里混着大量广告图、CAD 图纸、内部剖视和宣传海报，直接取前几张基本
挑不出能用的。这里用「白底程度」做一轮自动排序：元件库面板与已有的 24 张
一致，都是白底产品照，所以边缘越亮的越可能是我们要的。

四种用法：
  fetch-all                            抓取内置待补清单里所有元件的候选图
  fetch <id> "<关键词>" [<关键词>...]    只抓某一个元件
  sheet <id>                           把候选图拼成一张带编号的预览图供挑选
  apply <id> <编号> [--width 900]       把选中的候选转成 static/images/<id>.jpg

候选图放在 _candidates/<id>/，选定后即可删除整个 _candidates 目录。
"""
import argparse
import glob
import io
import json
import os
import sys
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CAND_DIR = os.path.join(ROOT, '_candidates')
IMAGES_DIR = os.path.join(ROOT, 'static', 'images')

UA = ('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
      '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36')

# 待补实物图的高压一次设备。关键词给两组：带型号的更精准，泛化的覆盖更广。
TARGETS = [
    ('transformer', ['SCB10 干式变压器 产品', '干式变压器 高压绕组']),
    ('breaker', ['VS1-12 真空断路器', '10kV 手车式真空断路器']),
    ('disconnector', ['GN19-10 隔离开关', '10kV 三柱式隔离开关']),
    ('ct', ['LZZBJ9-10 电流互感器', '10kV 电流互感器 环氧浇注']),
    ('pt', ['JDZ-10 电压互感器', '10kV 电压互感器 产品']),
    ('arrester', ['YH5WS-17 避雷器', '复合绝缘 氧化锌避雷器']),
    ('busbar', ['低压配电柜 铜排', '铜母线 支柱绝缘子']),
    ('capacitor', ['BSMJ 自愈式并联电容器', '低压电力电容器 产品']),
    ('reactor', ['CKSG 串联电抗器', '铁芯 滤波电抗器']),
    ('switchgear', ['KYN28A-12 高压开关柜', '中置式高压开关柜 产品']),
]

# 这些 CDN 会校验来源，实测 403；直接跳过免得每条都要等超时
BLOCKED_HOSTS = ('pics0.baidu.com', 'pics1.baidu.com', 'pics2.baidu.com')

# 判为「白底产品图」的亮度门槛（0~255）
WHITE_BG = 200


def log(msg):
    print(msg, flush=True)


def search(keyword, want=30):
    """查询 360 图片，返回 [{url, width, height, title}]"""
    enc = urllib.parse.quote(keyword)
    api = 'https://image.so.com/j?q=%s&src=srp&sn=0&pn=%d' % (enc, want)
    req = urllib.request.Request(api, headers={
        'User-Agent': UA,
        'Referer': 'https://image.so.com/',
        'Accept': '*/*',
    })
    raw = urllib.request.urlopen(req, timeout=20).read().decode('utf-8', 'ignore')
    data = json.loads(raw)
    out = []
    for it in data.get('list') or []:
        url = it.get('img') or it.get('thumb') or ''
        if not url.startswith('http'):
            continue
        host = urllib.parse.urlparse(url).netloc
        if host in BLOCKED_HOSTS:
            continue
        if (it.get('type') or '').lower() == 'gif' or url.lower().endswith('.gif'):
            continue
        out.append({
            'url': url,
            'width': int(it.get('width') or 0),
            'height': int(it.get('height') or 0),
            'title': (it.get('title') or '').strip(),
        })
    return out


def download(url, timeout=20):
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Referer': 'https://image.so.com/'})
    return urllib.request.urlopen(req, timeout=timeout).read()


def bg_score(im):
    """背景亮度估计：取画框外圈像素的平均灰度，越高越像白底产品图"""
    g = im.convert('L').resize((48, 48))
    px = g.load()
    vals = []
    for y in range(48):
        for x in range(48):
            if x < 5 or x > 42 or y < 5 or y > 42:
                vals.append(px[x, y])
    return int(sum(vals) / float(len(vals)))


def evaluate(hit):
    """下载并评估一张候选图；不合格返回 None"""
    try:
        raw = download(hit['url'])
    except Exception:  # noqa: BLE001
        return None
    try:
        im = Image.open(io.BytesIO(raw))
        im.load()
    except Exception:  # noqa: BLE001
        return None
    w, h = im.size
    if w < 560 or h < 420:
        return None
    ratio = w / float(h)
    if ratio < 0.55 or ratio > 2.1:
        return None
    return (bg_score(im), w * h, raw, w, h, hit['url'])


def fetch_one(cid, keywords, want=8, pool=14, workers=8):
    out_dir = os.path.join(CAND_DIR, cid)
    os.makedirs(out_dir, exist_ok=True)
    for f in glob.glob(os.path.join(out_dir, '*')):
        os.remove(f)

    seen = set()
    hits = []
    for kw in keywords:
        try:
            found = search(kw)
        except Exception as e:  # noqa: BLE001
            log('  搜索失败 %s: %s' % (kw, e))
            continue
        found.sort(key=lambda x: -(x['width'] * x['height']))
        for hit in found[:pool]:
            if hit['url'] in seen:
                continue
            seen.add(hit['url'])
            hits.append(hit)

    with ThreadPoolExecutor(max_workers=workers) as ex:
        results = [r for r in ex.map(evaluate, hits) if r]

    # 白底产品图优先，同档再按分辨率
    results.sort(key=lambda r: (1 if r[0] >= WHITE_BG else 0, r[0], r[1]), reverse=True)
    picked = results[:want]
    picked.sort(key=lambda r: -r[1])
    for i, (bg, _area, raw, w, h, url) in enumerate(picked, 1):
        with open(os.path.join(out_dir, '%02d.jpg' % i), 'wb') as f:
            f.write(raw)
        log('  [%02d] %-10s bg=%3d  %s' % (i, '%dx%d' % (w, h), bg, url[:66]))
    log('  -> %s 取 %d 张（评估 %d 张）' % (cid, len(picked), len(results)))
    return len(picked)


def make_sheet(cid, cols=4, cell=320):
    files = sorted(glob.glob(os.path.join(CAND_DIR, cid, '*.jpg')))
    if not files:
        log('没有候选图')
        return None
    rows = (len(files) + cols - 1) // cols
    label_h = 26
    sheet = Image.new('RGB', (cols * cell, rows * (cell + label_h)), (245, 246, 248))
    draw = ImageDraw.Draw(sheet)
    for i, fp in enumerate(files):
        cx = (i % cols) * cell
        cy = (i // cols) * (cell + label_h)
        im = Image.open(fp).convert('RGB')
        im.thumbnail((cell - 10, cell - 10))
        sheet.paste(im, (cx + (cell - im.width) // 2, cy + (cell - im.height) // 2))
        draw.rectangle([cx, cy, cx + cell - 1, cy + cell - 1], outline=(200, 204, 210))
        draw.text((cx + 8, cy + cell + 5), '#%02d' % (i + 1), fill=(20, 24, 30))
    out = os.path.join(CAND_DIR, cid + '_sheet.jpg')
    sheet.save(out, quality=86)
    log('预览图: %s' % out)
    return out


def apply_one(cid, index, width=900):
    files = sorted(glob.glob(os.path.join(CAND_DIR, cid, '*.jpg')))
    if index < 1 or index > len(files):
        log('编号超出范围 1~%d' % len(files))
        return None
    im = Image.open(files[index - 1]).convert('RGB')
    if im.width > width:
        im = im.resize((width, max(1, round(im.height * width / im.width))), Image.LANCZOS)
    os.makedirs(IMAGES_DIR, exist_ok=True)
    out = os.path.join(IMAGES_DIR, cid + '.jpg')
    im.save(out, quality=88, optimize=True)
    log('落地: %s  %dx%d  %.0f KB' % (out, im.width, im.height, os.path.getsize(out) / 1024.0))
    return out


def main():
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest='cmd', required=True)

    sub.add_parser('fetch-all')
    p = sub.add_parser('fetch')
    p.add_argument('id')
    p.add_argument('keywords', nargs='+')
    p.add_argument('--n', type=int, default=8)
    p = sub.add_parser('sheet')
    p.add_argument('id')
    p = sub.add_parser('apply')
    p.add_argument('id')
    p.add_argument('index', type=int)
    p.add_argument('--width', type=int, default=900)

    args = ap.parse_args()
    if args.cmd == 'fetch-all':
        for cid, kws in TARGETS:
            log('== %s' % cid)
            fetch_one(cid, kws)
    elif args.cmd == 'fetch':
        fetch_one(args.id, args.keywords, args.n)
    elif args.cmd == 'sheet':
        make_sheet(args.id)
    elif args.cmd == 'apply':
        apply_one(args.id, args.index, args.width)


if __name__ == '__main__':
    main()
