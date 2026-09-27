#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""从 _assets/logo-source.png 生成站点用的全部 logo 与图标。

原图是一张草稿截图，直接拿来用有三个问题：左上角压着橙色水印、右下角带着
悬浮二维码、四边还有截图残留的浅灰线。脚本按下面的步骤处理，换一张 logo 图
重跑即可：

    1. 抹掉左上角水印（该区域与字形不重叠）与右下角二维码，清掉四边伪影；
    2. 按行切分内容块，前两块是字标「渝电」和英文「YU DIAN」，其余（底部
       slogan 那行在原图里已被裁断）一律不要；
    3. 字标行内按列找最大间隙，右半就是「电」字，用它做方形图标 ——
       字形辨识度高，缩到 16px 仍然认得出；
    4. 方形图标做白底圆角：站点有明暗两套主题，而 logo 是黑白配红闪电的
       字，直接抠透明放到深色主题下会糊成一团描边，给个固定白底最稳。

输出：
    static/icons/logo-full.png         主 logo（透明底，供浅色背景下使用）
    static/icons/brand-logo.png        顶栏方形图标
    static/icons/icon-192.png          PWA 图标
    static/icons/icon-512.png          PWA 图标
    static/icons/apple-touch-icon.png  iOS 主屏图标
    static/favicon.png                 浏览器标签
    static/favicon.ico                 浏览器标签（多尺寸，兼容老浏览器）

用法：
    python tools/make_logo.py
"""
import os
import sys
from collections import deque

from PIL import Image, ImageDraw, ImageFilter

sys.stdout.reconfigure(encoding='utf-8')

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, '_assets', 'logo-source.png')
ICON_DIR = os.path.join(ROOT, 'static', 'icons')

BG = (253, 253, 253)          # 原图背景色
INK = 205                     # 亮度低于它算作「有内容」

# 左上角水印的清除范围。该图的水印压在 y 0-17，字形从 y=17 才开始，互不重叠，
# 所以可以整块抹掉。换 logo 图时若水印位置不同，调这里。
WATERMARK_BOX = (0, 0, 147, 20)


def is_dark(p, t=INK):
    return (p[0] + p[1] + p[2]) / 3.0 < t


def is_bg(p, tol=8):
    return abs(p[0] - BG[0]) <= tol and abs(p[1] - BG[1]) <= tol and abs(p[2] - BG[2]) <= tol


def clean(im):
    """去掉水印、二维码与四边伪影，返回清理后的 RGB 图"""
    px = im.load()
    w, h = im.size

    # 1) 左上角水印整块抹掉
    x0, y0, x1, y1 = WATERMARK_BOX
    for y in range(y0, min(y1, h)):
        for x in range(x0, min(x1, w)):
            px[x, y] = BG
    # 水印下缘可能还有零星暖色像素渗到字形区，按颜色单独清（不动黑色笔画）
    for y in range(min(y1, h), min(y1 + 14, h)):
        for x in range(x0, min(x1, w)):
            p = px[x, y]
            if p[0] > p[2] + 40 and p[0] > 140:
                px[x, y] = BG

    # 2) 四边各几列截图残留的浅灰线
    for y in range(h):
        for x in list(range(3)) + list(range(w - 3, w)):
            px[x, y] = BG
    for x in range(w):
        for y in list(range(2)) + list(range(h - 2, h)):
            px[x, y] = BG

    # 3) 按行切块，找右下角那块实心的二维码并抹掉（密度高、靠右）
    rows = [sum(1 for x in range(w) if is_dark(px[x, y])) for y in range(h)]
    blocks = []
    s = None
    for y in range(h):
        if rows[y] > 2:
            if s is None:
                s = y
        elif s is not None:
            if y - s >= 4:
                blocks.append((s, y - 1))
            s = None
    if s is not None:
        blocks.append((s, h - 1))

    for (by0, by1) in blocks:
        xs = [x for y in range(by0, by1 + 1) for x in range(w) if is_dark(px[x, y])]
        if not xs:
            continue
        bx0, bx1 = min(xs), max(xs)
        density = len(xs) / float((by1 - by0 + 1) * (bx1 - bx0 + 1))
        if bx0 > w * 0.5 and density > 0.3 and (by1 - by0) < h * 0.25:
            for y in range(max(0, by0 - 2), min(h, by1 + 3)):
                for x in range(max(0, bx0 - 3), min(w, bx1 + 4)):
                    px[x, y] = BG

    return im, blocks


def content_blocks(im):
    """重新按行提取内容块（抹掉二维码之后再算一次）"""
    px = im.load()
    w, h = im.size
    rows = [sum(1 for x in range(w) if is_dark(px[x, y])) for y in range(h)]
    out = []
    s = None
    for y in range(h):
        if rows[y] > 2:
            if s is None:
                s = y
        elif s is not None:
            if y - s >= 4:
                out.append((s, y - 1))
            s = None
    if s is not None:
        out.append((s, h - 1))
    return out


def bbox(im, box=None, min_lum=INK):
    """求区域内的内容包围盒（半开区间 (x0,y0,x1,y1)）"""
    px = im.load()
    w, h = im.size
    ax0, ay0, ax1, ay1 = box or (0, 0, w, h)
    xs, ys = [], []
    for y in range(ay0, ay1):
        for x in range(ax0, ax1):
            if is_dark(px[x, y], min_lum):
                xs.append(x)
                ys.append(y)
    if not xs:
        return None
    return (min(xs), min(ys), max(xs) + 1, max(ys) + 1)


def to_alpha(img, bg=BG, tol=30):
    """四边漫水填充：只把与边缘连通的背景变透明，字形内部的白色保留"""
    img = img.convert('RGBA')
    p = img.load()
    w, h = img.size
    seen = [[False] * w for _ in range(h)]
    dq = deque()
    for x in range(w):
        for y in (0, h - 1):
            seen[y][x] = True
            dq.append((x, y))
    for y in range(h):
        for x in (0, w - 1):
            if not seen[y][x]:
                seen[y][x] = True
                dq.append((x, y))
    while dq:
        cx, cy = dq.popleft()
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nx, ny = cx + dx, cy + dy
            if 0 <= nx < w and 0 <= ny < h and not seen[ny][nx]:
                q = p[nx, ny]
                if abs(q[0] - bg[0]) <= tol and abs(q[1] - bg[1]) <= tol and abs(q[2] - bg[2]) <= tol:
                    seen[ny][nx] = True
                    dq.append((nx, ny))
    for y in range(h):
        for x in range(w):
            if seen[y][x]:
                p[x, y] = (0, 0, 0, 0)
    return img


def square_icon(glyph, size, radius_ratio, scale, bg=(255, 255, 255)):
    """白底圆角 + 居中字形"""
    icon = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    mask = Image.new('L', (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        [0, 0, size - 1, size - 1], radius=int(size * radius_ratio), fill=255)
    icon.paste(Image.new('RGB', (size, size), bg), (0, 0), mask)

    gw, gh = glyph.size
    k = min((size * scale) / gw, (size * scale) / gh)
    nw, nh = max(1, int(gw * k)), max(1, int(gh * k))
    g = glyph.resize((nw, nh), Image.LANCZOS)
    icon.paste(g, ((size - nw) // 2, (size - nh) // 2))

    out = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    out.paste(icon, (0, 0), mask)
    return out


def embed_brand_logo(png_path):
    """把顶栏图标内联进 templates/index.html 的 LOGO:START / LOGO:END 之间。

    图标只有 3 KB 左右，内联后随页面一起到达，渲染即有；外链则要多等一次网络
    请求，站点托管在 Cloudflare，国内访问不稳时经常取不到，顶栏就会空一块。
    """
    import base64
    import re

    with open(png_path, 'rb') as fp:
        b64 = base64.b64encode(fp.read()).decode('ascii')

    tpl = os.path.join(ROOT, 'templates', 'index.html')
    with open(tpl, encoding='utf-8') as fp:
        html = fp.read()

    tag = '<img src="data:image/png;base64,%s" alt="">' % b64
    new, n = re.subn(
        r'(?s)(<!-- LOGO:START -->).*?(<!-- LOGO:END -->)',
        lambda m: m.group(1) + '\n      ' + tag + '\n      ' + m.group(2),
        html)

    if n == 0:
        print('  [跳过] templates/index.html 里没找到 LOGO:START / LOGO:END 标记')
        return
    with open(tpl, 'w', encoding='utf-8', newline='\n') as fp:
        fp.write(new)
    print('  已内联进 templates/index.html（%.1f KB）' % (len(tag) / 1024.0))


def main():
    if not os.path.exists(SRC):
        print('找不到源图：%s' % SRC)
        print('把 logo 原图放到 _assets/logo-source.png 再跑。')
        return 1
    os.makedirs(ICON_DIR, exist_ok=True)

    im = Image.open(SRC).convert('RGB')
    print('源图 %dx%d' % im.size)
    im, _ = clean(im)
    blocks = content_blocks(im)
    print('内容块：%s' % (blocks,))
    if len(blocks) < 2:
        print('内容块不足，无法识别字标与英文行。')
        return 1

    # ---- 主 logo：字标行 + 英文行（底部 slogan 在原图里已被裁断，不要） ----
    ytop = blocks[0][0]
    ybot = blocks[1][1]
    bb = bbox(im, (0, ytop, im.size[0], ybot + 1))
    full = to_alpha(im.crop((max(0, bb[0] - 2), max(0, bb[1] - 2),
                             min(im.size[0], bb[2] + 2), min(im.size[1], bb[3] + 2))))
    full.save(os.path.join(ICON_DIR, 'logo-full.png'))
    print('  logo-full.png            %dx%d' % full.size)

    # ---- 字标行内按列找最大间隙，右半是「电」字 ----
    s0, s1 = blocks[0]
    px = im.load()
    runs, s = [], None
    for x in range(im.size[0]):
        if any(is_dark(px[x, y]) for y in range(s0, s1 + 1)):
            if s is None:
                s = x
        elif s is not None:
            runs.append((s, x - 1))
            s = None
    if s is not None:
        runs.append((s, im.size[0] - 1))
    if len(runs) < 2:
        print('字标行内没有找到两个字的分界。')
        return 1
    gap = max(range(len(runs) - 1), key=lambda i: runs[i + 1][0] - runs[i][1])
    gx0, gx1 = runs[gap + 1]
    print('  字标列区间 %s，取右半 x %d-%d 作方形图标' % (runs, gx0, gx1))

    gb = bbox(im, (gx0, max(0, s0 - 6), gx1 + 1, min(im.size[1], s1 + 7)))
    glyph = im.crop(gb)
    # 放大成母版：粗笔画字在大尺寸下依然干净
    master = 1024
    side = max(glyph.size)
    sq = Image.new('RGB', (side, side), BG)
    sq.paste(glyph, ((side - glyph.size[0]) // 2, (side - glyph.size[1]) // 2))
    master_img = sq.resize((master, master), Image.LANCZOS)
    master_img = master_img.filter(ImageFilter.UnsharpMask(radius=3, percent=70, threshold=3))
    # 收紧到真实字形范围，免得四周留白把字挤小
    mb = bbox(master_img)
    glyph_master = master_img.crop(mb)
    print('  字形母版 %dx%d' % glyph_master.size)

    jobs = [
        (os.path.join(ICON_DIR, 'icon-512.png'), 512, 0.22, 0.70),
        (os.path.join(ICON_DIR, 'icon-192.png'), 192, 0.22, 0.70),
        (os.path.join(ICON_DIR, 'apple-touch-icon.png'), 180, 0.0, 0.68),
        (os.path.join(ICON_DIR, 'brand-logo.png'), 96, 0.20, 0.74),
        (os.path.join(ROOT, 'static', 'favicon.png'), 64, 0.20, 0.72),
    ]
    for path, size, rr, sc in jobs:
        square_icon(glyph_master, size, rr, sc).save(path)
        print('  %-24s %dx%d' % (os.path.basename(path), size, size))

    # favicon.ico：打包多尺寸，兼容老浏览器
    ico = square_icon(glyph_master, 64, 0.20, 0.72)
    ico.save(os.path.join(ROOT, 'static', 'favicon.ico'),
             sizes=[(16, 16), (32, 32), (48, 48), (64, 64)])
    print('  favicon.ico              16/32/48/64')

    embed_brand_logo(os.path.join(ICON_DIR, 'brand-logo.png'))

    print('完成。')
    return 0


if __name__ == '__main__':
    sys.exit(main())
