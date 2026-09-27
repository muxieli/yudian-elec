#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
打一个干净的部署包。

源目录里躺着一些已经不再被引用的东西：三维时代的 scene.js / models.js、
three.js 全家桶、glb 模型、实物图的原图备份。它们在本地留着无妨（想恢复三维
随时能翻出来），但不该进部署包 —— 既占空间和流量，也会让接手的人以为还在用。

所以打包走「排除清单」而不是白名单：这样以后新增文件会自动进包，不会漏。

用法：
  python tools/make_release.py            # 生成 release/元件教学系统_YYYYMMDD.zip
  python tools/make_release.py --list     # 只看会打包哪些文件，不生成
"""
import argparse
import datetime
import os
import sys
import zipfile

sys.stdout.reconfigure(encoding='utf-8')

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, 'release')

# 整个目录排除（相对项目根，用 / 分隔）
SKIP_DIRS = {
    'node_modules',
    '__pycache__',
    '_deprecated',
    '_candidates',
    'release',
    '.playwright-cli',
    '.git',
    'incoming',
    'static/vendor',            # three.js 及 addons（三维已下线）
    'static/models',            # glb 模型（同上）
    'static/images/_orig',      # 实物图原图备份，发布包不需要
}

# 单个文件排除（按文件名，任何层级都会命中）
SKIP_FILES = {
    'scene.js',                 # three.js 视口管理器
    'models.js',                # 程序化模型库
    'step2gltf.py',             # 三维时代：STEP → glTF
    'import_models.py',
    'audit_models.py',
}

# 按扩展名排除
SKIP_EXTS = {'.bak', '.pyc', '.pyo', '.log', '.tmp'}


def should_skip_dir(rel):
    rel = rel.replace(os.sep, '/')
    return rel in SKIP_DIRS


def should_skip_file(rel):
    rel_norm = rel.replace(os.sep, '/')
    name = os.path.basename(rel_norm)
    if name in SKIP_FILES:
        return True
    if os.path.splitext(name)[1].lower() in SKIP_EXTS:
        return True
    # 父目录命中排除清单的，也跟着排除
    parts = rel_norm.split('/')
    for i in range(1, len(parts)):
        if '/'.join(parts[:i]) in SKIP_DIRS:
            return True
    return False


def collect():
    out = []
    for dirpath, dirnames, filenames in os.walk(ROOT):
        rel_dir = os.path.relpath(dirpath, ROOT)
        if rel_dir == '.':
            rel_dir = ''
        # 原地裁剪 dirnames，避免走进被排除的目录
        dirnames[:] = [d for d in dirnames if not should_skip_dir(os.path.join(rel_dir, d))]
        for fn in filenames:
            rel = os.path.join(rel_dir, fn) if rel_dir else fn
            if should_skip_file(rel):
                continue
            out.append(rel)
    return sorted(out)


def human(n):
    for unit in ('B', 'KB', 'MB'):
        if n < 1024 or unit == 'MB':
            return '%.1f %s' % (n, unit)
        n /= 1024.0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--list', action='store_true', help='只列出文件，不生成压缩包')
    args = ap.parse_args()

    files = collect()
    total = sum(os.path.getsize(os.path.join(ROOT, f)) for f in files)

    print('项目根目录: %s' % ROOT)
    print('待打包 %d 个文件，未压缩合计 %s' % (len(files), human(total)))
    print('-' * 68)
    for f in files:
        size = os.path.getsize(os.path.join(ROOT, f))
        print('  %-52s %9s' % (f, human(size)))

    if args.list:
        return

    os.makedirs(OUT_DIR, exist_ok=True)
    stamp = datetime.datetime.now().strftime('%Y%m%d')
    zip_path = os.path.join(OUT_DIR, '元件教学系统_%s.zip' % stamp)

    with zipfile.ZipFile(zip_path, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for f in files:
            zf.write(os.path.join(ROOT, f), os.path.join('elec-teach', f))

    print('-' * 68)
    print('已生成: %s' % zip_path)
    print('压缩后: %s' % human(os.path.getsize(zip_path)))


if __name__ == '__main__':
    main()
