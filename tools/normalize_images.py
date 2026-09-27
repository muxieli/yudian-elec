#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把实物图统一成同一尺寸与构图。

为什么需要：34 张图来自不同来源，实测有 7 种尺寸组合（1024×1024 / 900×900 /
800×800 / 750×1333 / 900×1080 / 750×1000 / 900×1005）。它们在同一列面板里
并列出现，画布不齐会显得杂乱。统一之后，"按真实尺寸显示"的差异就完全由
sizeMm 决定，不再被图片本身的长宽比干扰。

做法：
  1. 按亮度找设备的外接矩形，裁掉纯白/近白背景 —— 否则 750×1333 这种竖长图
     被整体塞进方画布后，设备会缩得很小，和别的图不在一个视觉量级上；
  2. 等比放大到画布内侧留一圈边距；
  3. 居中贴到统一画布上，背景填白。

用法：
  python tools/normalize_images.py --check     # 只输出到临时目录并生成对照图
  python tools/normalize_images.py --apply     # 覆盖 static/images 里的原图
"""
import argparse
import glob
import os
import sys
from concurrent.futures import ThreadPoolExecutor

from PIL import Image, ImageDraw

sys.stdout.reconfigure(encoding='utf-8')

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_DIR = os.path.join(ROOT, 'static', 'images')
OUT_DIR = os.path.join(os.environ.get('TEMP', '/tmp'), 'imgcheck', 'norm')

SIZE = 1024          # 统一画布边长
MARGIN = 0.06        # 设备与画布边缘的最小留白比例
WHITE = 245          # 亮度高于此值视为背景
PAD = 6              # 裁剪时向外多留几像素，避免切掉浅色轮廓


def crop_content(im):
    """按亮度裁掉近白背景；判定不可靠时原样返回"""
    mask = im.convert('L').point(lambda v: 255 if v < WHITE else 0)
    bbox = mask.getbbox()
    if not bbox:
        return im
    x0, y0, x1, y1 = bbox
    x0, y0 = max(0, x0 - PAD), max(0, y0 - PAD)
    x1, y1 = min(im.width, x1 + PAD), min(im.height, y1 + PAD)
    ratio = (x1 - x0) * (y1 - y0) / float(im.width * im.height)
    # 几乎没裁到（画面本来就满）或裁得只剩一点（多半是误判噪点）都不动
    if ratio <= 0.06 or ratio >= 0.985:
        return im
    return im.crop((x0, y0, x1, y1))


def normalize(path, dst, size=SIZE, margin=MARGIN):
    im = Image.open(path).convert('RGB')
    im = crop_content(im)
    inner = int(size * (1 - margin * 2))
    w, h = im.size
    scale = inner / float(max(w, h))
    nw, nh = max(1, int(round(w * scale))), max(1, int(round(h * scale)))
    im = im.resize((nw, nh), Image.LANCZOS)
    canvas = Image.new('RGB', (size, size), (255, 255, 255))
    canvas.paste(im, ((size - nw) // 2, (size - nh) // 2))
    canvas.save(dst, quality=90, optimize=True)
    return (im.size, os.path.getsize(dst))


def make_sheet(pairs, out, cell=200, cols=9):
    """原图 / 处理结果并排对照，便于一眼确认有没有裁坏"""
    rows = (len(pairs) + cols - 1) // cols
    sheet = Image.new('RGB', (cols * cell * 2, rows * (cell + 20)), (248, 249, 251))
    d = ImageDraw.Draw(sheet)
    for i, (src, dst) in enumerate(pairs):
        cx, cy = (i % cols) * cell * 2, (i // cols) * (cell + 20)
        for j, fp in enumerate((src, dst)):
            t = Image.open(fp).convert('RGB')
            t.thumbnail((cell - 8, cell - 8))
            sheet.paste(t, (cx + j * cell + (cell - t.width) // 2, cy + (cell - t.height) // 2))
            d.rectangle([cx + j * cell, cy, cx + j * cell + cell - 1, cy + cell - 1], outline=(210, 213, 219))
        d.text((cx + 4, cy + cell + 3), os.path.basename(src), fill=(20, 24, 30))
    sheet.save(out, quality=85)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--apply', action='store_true', help='覆盖原图')
    ap.add_argument('--check', action='store_true', help='输出到临时目录并生成对照图')
    ap.add_argument(
        '--only',
        nargs='*',
        help='只处理这些文件（可带或不带 .jpg），用于替换个别图片时不重采样其余 30 多张',
    )
    args = ap.parse_args()

    files = sorted(glob.glob(os.path.join(SRC_DIR, '*.jpg')))
    if args.only:
        want = {(n if n.lower().endswith('.jpg') else n + '.jpg') for n in args.only}
        files = [f for f in files if os.path.basename(f) in want]
    if not files:
        print('没找到图片')
        return

    out_dir = SRC_DIR if args.apply else OUT_DIR
    os.makedirs(out_dir, exist_ok=True)

    pairs = []
    with ThreadPoolExecutor(max_workers=8) as ex:
        results = list(ex.map(
            lambda p: (p, os.path.join(out_dir, os.path.basename(p))),
            files
        ))
    for src, dst in results:
        size, kb = normalize(src, dst)
        pairs.append((src, dst))
        print('%-20s -> %-9s %6.1f KB' % (os.path.basename(src), '%dx%d' % size, kb / 1024.0))

    if not args.apply:
        sheet = make_sheet(pairs, os.path.join(OUT_DIR, '_compare.jpg'))
        print('---')
        print('对照图（左原图 / 右处理后）: %s' % sheet)
    else:
        print('---')
        print('已覆盖 %d 张原图' % len(pairs))


if __name__ == '__main__':
    main()
