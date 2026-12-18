#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把项目导出成一份纯静态站点，用于 Cloudflare Pages / 对象存储。

为什么需要：
  本地版由 server.py 提供接口，静态托管上跑不了 Python。app.js 里带了一层静态
  数据层 —— 只要页面读到 window.__ELEC_STATIC__，它就从 data/*.json 就地复刻出
  全部只读接口。这个脚本负责把该带的东西凑齐、并且把那个开关打开。

产出（可直接拖进 Cloudflare Pages 的 Upload assets）：
  index.html        与 templates/index.html 同源，额外注入静态模式开关
  404.html          内容同 index.html，作为兜底页
  _headers          Cloudflare Pages 的缓存策略（其他平台会忽略此文件）
  data/*.json       5 个数据文件（跳过 .bak 备份）
  static/           css / js / images / favicon.svg（three.js 等三维遗留不进包）
  functions/        Pages Function：/api/visit 访问量计数（读写 Cloudflare KV）
  _routes.json      只让 /api/* 走 Function，静态资源仍直连 CDN
                   —— 这两个只对 Cloudflare 有意义，别的平台会忽略

用法：
  python tools/make_static.py                # 生成 release/static/
  python tools/make_static.py --out dist     # 换个输出目录
  python tools/make_static.py --zip          # 同时打一个 zip，便于拖拽上传

发布到 Cloudflare Pages（授权做一次即可，之后直接跑这条）：
  npx wrangler pages deploy release/static --project-name=yudian-elec
  线上地址 https://yudian-elec.pages.dev
"""
import argparse
import datetime
import os
import shutil
import sys
import zipfile

sys.stdout.reconfigure(encoding='utf-8')

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TPL_PATH = os.path.join(ROOT, 'templates', 'index.html')
DATA_DIR = os.path.join(ROOT, 'data')
STATIC_DIR = os.path.join(ROOT, 'static')
DEFAULT_OUT = os.path.join(ROOT, 'release', 'static')

# 打开静态模式：app.js 读到它就改走浏览器本地的数据层，不再请求 /api/*
STATIC_FLAG = '  <script>window.__ELEC_STATIC__ = true;</script>\n'

# 进包的静态资源。vendor 现在只放二维码生成库（three.js 那批早随三维下线清掉了），
# icons 是 PWA 图标；manifest 让手机能"添加到主屏幕"。
STATIC_SUBDIRS = ('css', 'js', 'images', 'vendor', 'icons')
STATIC_LOOSE = ('favicon.ico', 'favicon.png', 'manifest.webmanifest')

# Service Worker 单独处理：它必须落在站点根路径，不能待在 /static/ 下
SW_SOURCE = os.path.join(STATIC_DIR, 'sw.js')

# Pages Functions（访问量计数接口）与它的路由规则，只对 Cloudflare 有意义
FUNCTIONS_DIR = os.path.join(ROOT, 'functions')
ROUTES_PATH = os.path.join(ROOT, '_routes.json')

# 不进部署包的内容
SKIP_DIRS = (
    '_orig',   # 实物图的原图备份（归一化之前的那一版）
    'three',   # three.js 全家桶：三维下线后已无任何引用，1.4 MB 白占流量
)
SKIP_FILES = ('scene.js', 'models.js')      # 三维时代的遗留：已无任何引用
SKIP_EXTS = ('.bak', '.pyc', '.pyo', '.log')

HEADERS = """\
# Cloudflare Pages 的响应头配置（其他平台会忽略本文件）
#
# 图片缓存只给 1 小时：实物图的文件名是固定的（<元件id>.jpg），换图时路径不变，
# 缓存给太长的话，改完图重新发布，学员那边看到的还是旧图。
# 页面与数据同理，短缓存 + 重新发布即可生效。

/static/images/*
  Cache-Control: public, max-age=3600

/index.html
  Cache-Control: public, max-age=300

/data/*
  Cache-Control: public, max-age=300
"""

# 线上站点地址。SEO 相关文件（robots.txt / sitemap.xml / canonical / og:url）都指向它。
# 绑定自己的域名后，把这里改成 https://你的域名，再重新导出即可。
SITE_URL = 'https://yudian-elec.pages.dev'

# 本地预览端口。不用 8080：本机常有别的开发服务（如 Next.js / Tomcat）占着它，
# 预览命令一跑就报 "address already in use"。8090 与 .vscode/launch.json 保持一致。
PREVIEW_PORT = 8090

# 站点根目录的额外文件：搜索引擎 / 平台的所有权校验文件。文件名与内容由平台给定，
# 必须原样放在站点根（/xxx.txt），重新导出时不能被清掉，所以在这里显式列出。
ROOT_EXTRA_FILES = ('7fec956ddd05c144017a801efd9103bc.txt',)

# 爬虫规则：放行全部页面；/api/ 只是访问量计数接口，没有可索引内容
ROBOTS = """\
User-agent: *
Allow: /

Sitemap: %s/sitemap.xml
""" % SITE_URL

# 站点地图。本站是单页应用，全部内容都挂在首页这一个 URL 上，所以只列首页。
SITEMAP = """\
<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>%s/</loc>
    <lastmod>%s</lastmod>
    <changefreq>weekly</changefreq>
    <priority>1.0</priority>
  </url>
</urlset>
"""


def log(msg):
    print(msg, flush=True)


def human(n):
    for unit in ('B', 'KB', 'MB'):
        if n < 1024 or unit == 'MB':
            return '%.1f %s' % (n, unit)
        n /= 1024.0


def render_index():
    """读取模板并注入静态模式开关"""
    if not os.path.exists(TPL_PATH):
        raise SystemExit('找不到模板：%s' % TPL_PATH)
    with open(TPL_PATH, encoding='utf-8') as fp:
        html = fp.read()

    if '{{' in html:
        raise SystemExit(
            '模板里还有服务端变量（{{ ... }}），静态托管上没人替换它们。\n'
            '请先把这些值改由前端填充（见 app.js 的 applyMeta）。'
        )
    if '</head>' not in html:
        raise SystemExit('模板里找不到 </head>，无法注入静态模式开关。')
    return html.replace('</head>', STATIC_FLAG + '</head>', 1)


def copy_tree(src, dst):
    """复制目录，跳过备份目录与三维遗留文件；返回（文件数，字节数）"""
    count = 0
    size = 0
    for dirpath, dirnames, filenames in os.walk(src):
        # 原地裁剪，备份目录整个不进去
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        rel = os.path.relpath(dirpath, src)
        target = os.path.join(dst, rel) if rel != '.' else dst
        os.makedirs(target, exist_ok=True)
        for fn in filenames:
            if fn in SKIP_FILES or os.path.splitext(fn)[1].lower() in SKIP_EXTS:
                continue
            full = os.path.join(dirpath, fn)
            shutil.copy2(full, os.path.join(target, fn))
            count += 1
            size += os.path.getsize(full)
    return count, size


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=DEFAULT_OUT, help='输出目录（默认 release/static）')
    ap.add_argument('--zip', action='store_true', help='同时打一个 zip')
    args = ap.parse_args()

    out = args.out if os.path.isabs(args.out) else os.path.join(ROOT, args.out)
    if os.path.exists(out):
        shutil.rmtree(out)
    os.makedirs(out)

    html = render_index()
    for name in ('index.html', '404.html'):
        with open(os.path.join(out, name), 'w', encoding='utf-8', newline='\n') as fp:
            fp.write(html)
    with open(os.path.join(out, '_headers'), 'w', encoding='utf-8', newline='\n') as fp:
        fp.write(HEADERS)

    # SEO：爬虫规则与站点地图（放在站点根，搜索引擎按约定找 /robots.txt、/sitemap.xml）
    with open(os.path.join(out, 'robots.txt'), 'w', encoding='utf-8', newline='\n') as fp:
        fp.write(ROBOTS)
    lastmod = datetime.datetime.now().strftime('%Y-%m-%d')
    with open(os.path.join(out, 'sitemap.xml'), 'w', encoding='utf-8', newline='\n') as fp:
        fp.write(SITEMAP % (SITE_URL, lastmod))

    # 站点根校验文件：文件名与内容都由平台规定，原样复制，不做任何改写
    for fn in ROOT_EXTRA_FILES:
        src = os.path.join(ROOT, fn)
        if os.path.isfile(src):
            shutil.copy2(src, os.path.join(out, fn))
            log('  %-24s 站点根校验文件' % fn)

    # 数据文件：app.js 的静态层直接读 data/ 下的这几个
    data_out = os.path.join(out, 'data')
    os.makedirs(data_out)
    data_files = [f for f in sorted(os.listdir(DATA_DIR)) if f.endswith('.json')]
    if not data_files:
        raise SystemExit('data/ 下没有 JSON 数据文件。')
    for fn in data_files:
        shutil.copy2(os.path.join(DATA_DIR, fn), os.path.join(data_out, fn))

    # 静态资源
    asset_count = 0
    asset_size = 0
    for sub in STATIC_SUBDIRS:
        src = os.path.join(STATIC_DIR, sub)
        if not os.path.isdir(src):
            continue
        c, s = copy_tree(src, os.path.join(out, 'static', sub))
        asset_count += c
        asset_size += s
        log('  static/%-8s %4d 个文件  %9s' % (sub + '/', c, human(s)))
    for fn in STATIC_LOOSE:
        src = os.path.join(STATIC_DIR, fn)
        if os.path.isfile(src):
            os.makedirs(os.path.join(out, 'static'), exist_ok=True)
            shutil.copy2(src, os.path.join(out, 'static', fn))

    # Service Worker 必须从站点根路径提供：放在 /static/ 下的话，它的默认作用域
    # 只有 /static/，拦不到页面与数据请求，离线缓存就形同虚设。
    if os.path.isfile(SW_SOURCE):
        shutil.copy2(SW_SOURCE, os.path.join(out, 'sw.js'))
        log('  sw.js        站点根路径（Service Worker 的作用域要求）')

    # Pages Functions：必须出现在部署目录里，Cloudflare 才会把它编译成接口
    if os.path.isdir(FUNCTIONS_DIR):
        c, s = copy_tree(FUNCTIONS_DIR, os.path.join(out, 'functions'))
        log('  functions/   %4d 个文件  %9s' % (c, human(s)))
    if os.path.isfile(ROUTES_PATH):
        shutil.copy2(ROUTES_PATH, os.path.join(out, '_routes.json'))

    # 自检：静态层要能跑起来，这几样缺一不可
    problems = []
    if not os.path.exists(os.path.join(out, 'functions', 'api', 'visit.js')):
        problems.append('缺少 functions/api/visit.js（页脚访问量接口）')
    app_js = os.path.join(out, 'static', 'js', 'app.js')
    if not os.path.exists(app_js):
        problems.append('缺少 static/js/app.js')
    else:
        with open(app_js, encoding='utf-8') as fp:
            if '__ELEC_STATIC__' not in fp.read():
                problems.append('app.js 里没有静态数据层（版本不对？）')
    with open(os.path.join(out, 'index.html'), encoding='utf-8') as fp:
        if '__ELEC_STATIC__ = true' not in fp.read():
            problems.append('index.html 没有注入静态开关')
    img_dir = os.path.join(out, 'static', 'images')
    img_count = len([f for f in os.listdir(img_dir) if f.lower().endswith('.jpg')]) if os.path.isdir(img_dir) else 0
    if not img_count:
        problems.append('static/images 里没有实物图')

    total_files = 0
    total_size = 0
    for dirpath, _d, files in os.walk(out):
        for fn in files:
            total_files += 1
            total_size += os.path.getsize(os.path.join(dirpath, fn))

    log('')
    log('输出目录: %s' % out)
    log('文件合计: %d 个  %s（其中实物图 %d 张、数据 %d 个）'
        % (total_files, human(total_size), img_count, len(data_files)))

    if problems:
        log('')
        for p in problems:
            log('  [自检未通过] %s' % p)
        raise SystemExit(1)
    log('自检通过：静态数据层、实物图与数据文件齐备。')

    if args.zip:
        stamp = datetime.datetime.now().strftime('%Y%m%d')
        zip_path = os.path.join(ROOT, 'release', '元件教学系统_静态版_%s.zip' % stamp)
        os.makedirs(os.path.dirname(zip_path), exist_ok=True)
        with zipfile.ZipFile(zip_path, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
            for dirpath, _d, files in os.walk(out):
                for fn in files:
                    full = os.path.join(dirpath, fn)
                    zf.write(full, os.path.relpath(full, out))
        log('压缩包: %s  %s' % (zip_path, human(os.path.getsize(zip_path))))

    log('')
    log('本地预览（%d 端口；8080 可能被本机其他服务占用）：' % PREVIEW_PORT)
    log('  python -m http.server %d --directory "%s"' % (PREVIEW_PORT, os.path.relpath(out, ROOT)))
    log(' 浏览器打开 http://127.0.0.1:%d' % PREVIEW_PORT)


if __name__ == '__main__':
    main()
