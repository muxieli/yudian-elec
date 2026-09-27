"""生成实物图核对总览（带元件名与分类），用于逐张确认图文是否相符。

一次输出两张：36 张全挤在一张时缩略图太小，设备面板上的细节（有没有显示屏、
是不是带互感器、是柜还是单体）都看不清，起不到核对作用。

用法：
  python tools/audit_images.py              # 输出 _audit1.jpg / _audit2.jpg
  python tools/audit_images.py --cell 220   # 想要更小的图省事
"""
import argparse
import glob
import io
import json
import os
import sys

from PIL import Image, ImageDraw

sys.stdout.reconfigure(encoding='utf-8')
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
IMAGES = os.path.join(ROOT, 'static', 'images')


def load_meta():
    with io.open(os.path.join(ROOT, 'data', 'components.json'), encoding='utf-8') as f:
        data = json.load(f)
    names = {c['id']: c['name'] for c in data['components']}
    cats = {c['id']: c['short'] for c in data['categories']}
    cat_of = {c['id']: c.get('category', '') for c in data['components']}
    return names, cats, cat_of


def make_sheet(files, out, names, cats, cat_of, cols, cell):
    label = 44
    rows = (len(files) + cols - 1) // cols
    sheet = Image.new('RGB', (cols * cell, rows * (cell + label)), (250, 250, 252))
    draw = ImageDraw.Draw(sheet)
    for i, fp in enumerate(files):
        cid = os.path.splitext(os.path.basename(fp))[0]
        x, y = (i % cols) * cell, (i // cols) * (cell + label)
        im = Image.open(fp).convert('RGB')
        im.thumbnail((cell - 8, cell - 8))
        sheet.paste(im, (x + (cell - im.width) // 2, y + (cell - im.height) // 2))
        draw.rectangle([x, y, x + cell - 1, y + cell - 1], outline=(205, 208, 214))
        draw.text((x + 5, y + cell + 4), cid, fill=(18, 22, 28))
        tag = '[%s] %s' % (cats.get(cat_of.get(cid, ''), '?'), names.get(cid, cid))
        draw.text((x + 5, y + cell + 19), tag[:22], fill=(88, 94, 104))
        draw.text((x + 5, y + cell + 32), tag[22:44], fill=(88, 94, 104))
    sheet.save(out, quality=88)
    print('%s  %dx%d  %d 张' % (out, sheet.size[0], sheet.size[1], len(files)))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--cell', type=int, default=300)
    ap.add_argument('--cols', type=int, default=6)
    args = ap.parse_args()

    names, cats, cat_of = load_meta()
    files = sorted(glob.glob(os.path.join(IMAGES, '*.jpg')))
    half = (len(files) + 1) // 2
    make_sheet(files[:half], os.path.join(ROOT, '_audit1.jpg'), names, cats, cat_of, args.cols, args.cell)
    make_sheet(files[half:], os.path.join(ROOT, '_audit2.jpg'), names, cats, cat_of, args.cols, args.cell)


if __name__ == '__main__':
    main()
