#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
incoming/ 批量导入：STEP → static/models/<元件id>.glb

从厂商 CAD 库下载的 STEP（zip 也行）丢进 incoming/，跑一条命令就能：
解压 → 认领元件 id → 转换 → 体检，并告诉你这个模型能不能直接接进教学系统。

用法：
    python tools/import_models.py                     # 处理 incoming/ 里的全部文件
    python tools/import_models.py incoming/a.stp --id mcb   # 单个文件、手动指定元件
    python tools/import_models.py --audit             # 只体检 static/models/ 里已有的模型
    python tools/import_models.py --tris 120000       # 提高面数上限
    python tools/import_models.py --apply-size        # 把实测尺寸写回 components.json

体检三项，都是"接进去之前必须知道"的：

  1. **零件数** —— 厂商把整机导成一个实体的很常见。只有 1 个零件的模型，
     节点名接不上「结构组成」的 part（pole / chamber / contacts…），
     结构高亮、点击反查、局部剖视都会失效（scene.js 里已做降级：悬停时
     不再整体虚化，只是不高亮）。要真正可用，得换一个按装配体导出的文件，
     或者先手工拆件。
  2. **三角面** —— 面数太高会拖慢网页加载与拾取。
  3. **尺寸** —— 实测包围盒 vs data/components.json 里的 sizeMm。前端是拿
     sizeMm 去归一化真实模型的，声明值不准，这个元件在场景里的相对大小就是错的。
"""

import argparse
import json
import os
import re
import struct
import sys
import zipfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import step2gltf  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
INCOMING = os.path.join(ROOT, "incoming")
MODELS = os.path.join(ROOT, "static", "models")
COMPONENTS = os.path.join(ROOT, "data", "components.json")

STEP_EXT = (".step", ".stp", ".iges", ".igs", ".brep", ".stl")

# 型号关键词 → 系统元件 id。按顺序匹配，先命中先返回，所以具体的写在前面。
# 关键词一律小写，匹配时文件名也转小写。
ALIASES = [
    # —— 低压配电电器 ——
    ("ic65", "mcb"), ("acti9", "mcb"), ("5sl", "mcb"), ("s200", "mcb"),
    ("plc-mcb", "mcb"), ("dz47", "mcb"),
    ("nsx", "mccb"), ("cvs", "mccb"), ("easypact", "mccb"), ("3va", "mccb"),
    ("nzm", "mccb"), ("xt2", "mccb"), ("xt4", "mccb"),
    ("masterpact", "lv_breaker"), ("mtz", "lv_breaker"), ("ar220", "lv_breaker"),
    ("emax", "lv_breaker"), ("3wl", "lv_breaker"), ("dw45", "lv_breaker"),
    ("lc1d", "contactor"), ("lc1", "contactor"), ("tesys", "contactor"),
    ("cjx2", "contactor"), ("3rt", "contactor"),
    ("watsn", "ats"), ("cap3", "ats"), ("ats", "ats"),
    ("iprd", "spd"), ("ovr", "spd"), ("val-ms", "spd"), ("spd", "spd"),
    ("vigi", "rcd"), ("rccb", "rcd"), ("rcd", "rcd"),
    # —— 二次与自动化 ——
    ("gateway", "gateway"), ("anet", "gateway"),
    ("apm", "power_meter"), ("acr", "power_meter"), ("power-meter", "power_meter"),
    ("adw", "energy_meter"), ("energy-meter", "energy_meter"),
    ("arcm", "arcm"), ("fire", "arcm"),
    ("ate", "temp_sensor"), ("temp-sensor", "temp_sensor"),
    ("am5se", "protection"), ("relay-protection", "protection"),
    ("motor-protector", "motor_protector"), ("mpd", "motor_protector"),
    ("jz7", "relay"), ("finder", "relay"), ("omron", "relay"),
    ("st3p", "time_relay"), ("time-relay", "time_relay"),
    ("push-button", "push_button"), ("pushbutton", "push_button"), ("button", "push_button"),
    ("indicator", "indicator"), ("signal-lamp", "indicator"),
    ("fuse", "fuse"), ("terminal", "terminal"), ("phoenix", "terminal"),
    ("meter", "meter"),
    # —— 一次设备 ——
    ("mccb-transformer", "transformer"), ("transformer", "transformer"), ("sce", "transformer"),
    ("vs1", "breaker"), ("vcb", "breaker"), ("vacuum", "breaker"),
    ("disconnector", "disconnector"), ("isolator", "disconnector"),
    ("current-transformer", "ct"), ("akh", "ct"),
    ("voltage-transformer", "pt"), ("potential", "pt"),
    ("arrester", "arrester"), ("surge-arrester", "arrester"),
    ("busbar", "busbar"), ("bus-bar", "busbar"),
    ("capacitor", "capacitor"), ("reactor", "reactor"),
    ("kyn28", "switchgear"), ("switchgear", "switchgear"), ("blokset", "switchgear"),
    ("vfd", "vfd"), ("inverter", "vfd"), ("atv", "vfd"),
    ("soft-starter", "soft_starter"), ("softstarter", "soft_starter"), ("ats48", "soft_starter"),
    ("composite-switch", "composite_switch"),
]


def load_components():
    """读 components.json，返回 {id: 元件条目} 与文件原文（写回时用）"""
    with open(COMPONENTS, encoding="utf-8") as fp:
        data = json.load(fp)
    items = data["components"] if isinstance(data, dict) and "components" in data else data
    return {c["id"]: c for c in items if "id" in c}


def guess_id(path, comps):
    """按文件名猜元件 id，返回 (id 或 None, 依据)"""
    stem = os.path.splitext(os.path.basename(path))[0].lower()
    if stem in comps:
        return stem, "文件名即元件 id"
    for kw, cid in ALIASES:
        if kw in stem and cid in comps:
            return cid, "关键词 %s" % kw
    for cid in sorted(comps, key=len, reverse=True):
        if cid in stem:
            return cid, "文件名含 %s" % cid
    return None, ""


def extract_zip(zip_path):
    """解压到同名子目录，返回该目录（已存在则直接复用）"""
    outdir = os.path.join(os.path.dirname(zip_path) or ".",
                          os.path.splitext(os.path.basename(zip_path))[0])
    if not os.path.isdir(outdir):
        os.makedirs(outdir, exist_ok=True)
        with zipfile.ZipFile(zip_path) as z:
            z.extractall(outdir)
        print("  解压 %s → %s/" % (os.path.basename(zip_path), os.path.basename(outdir)))
    return outdir


def collect_inputs(folder, extract=True):
    """收集 STEP 文件；zip 先解压到同名子目录"""
    if not os.path.isdir(folder):
        return []
    found = []
    for name in sorted(os.listdir(folder)):
        p = os.path.join(folder, name)
        low = name.lower()
        if low.endswith(".zip") and extract:
            try:
                extract_zip(p)
            except Exception as e:
                print("  解压失败 %s: %s" % (name, e))
        elif low.endswith(STEP_EXT):
            found.append(p)
    # 解压出来的文件也一并收进来（递归一层）
    for name in sorted(os.listdir(folder)):
        sub = os.path.join(folder, name)
        if os.path.isdir(sub):
            for root, _dirs, files in os.walk(sub):
                for f in sorted(files):
                    if f.lower().endswith(STEP_EXT):
                        found.append(os.path.join(root, f))
    # 去重并保持顺序
    seen = set()
    uniq = []
    for p in found:
        key = os.path.abspath(p).lower()
        if key not in seen:
            seen.add(key)
            uniq.append(p)
    return uniq


def inspect_glb(path):
    """解析 glb：零件数、节点数、材质数、三角面、包围盒"""
    raw = open(path, "rb").read()
    off = 12
    js = None
    while off < len(raw):
        clen, ctype = struct.unpack("<II", raw[off:off + 8])
        if ctype == 0x4E4F534A:
            js = json.loads(raw[off + 8:off + 8 + clen].decode("utf-8"))
        off += 8 + clen
    if js is None:
        return None
    mins = [1e18, 1e18, 1e18]
    maxs = [-1e18, -1e18, -1e18]
    tris = 0
    for mesh in js.get("meshes", []):
        for prim in mesh.get("primitives", []):
            acc = js["accessors"][prim["attributes"]["POSITION"]]
            for i in range(3):
                mins[i] = min(mins[i], acc["min"][i])
                maxs[i] = max(maxs[i], acc["max"][i])
            if "indices" in prim:
                tris += js["accessors"][prim["indices"]]["count"] // 3
    return {
        "parts": len(js.get("meshes", [])),
        "nodes": len(js.get("nodes", [])),
        "materials": len(js.get("materials", [])),
        "animations": len(js.get("animations", [])),
        "uv": any("TEXCOORD_0" in p.get("attributes", {})
                  for m in js.get("meshes", []) for p in m.get("primitives", [])),
        "tris": tris,
        "size": [maxs[i] - mins[i] for i in range(3)],
        "names": [n.get("name") for n in js.get("nodes", [])][:5],
    }


def probe_bbox(src):
    """只读 CAD 的包围盒，不做网格化（很快，用来判断模型是不是躺着的）"""
    import gmsh
    gmsh.initialize([])
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.model.add("probe")
        gmsh.model.occ.importShapes(src, highestDimOnly=True)
        gmsh.model.occ.synchronize()
        box = gmsh.model.getBoundingBox(-1, -1)
        return [box[3] - box[0], box[4] - box[1], box[5] - box[2]]
    finally:
        gmsh.finalize()


def guess_axis_perm(size, declared):
    """
    反推 CAD 模型的轴向排列。

    STEP 里的「上」不一定是 Y：有的用 Z-up，有的把高度放在 X 轴上，原样转进
    three 就是躺倒的。做法是拿实测的三轴尺寸去和 sizeMm 的「宽/高/深」比例比对，
    6 种排列里挑最贴合的那个 —— 电气设备「哪根轴最长对应高度」这个特征很稳定，
    所以即便声明尺寸有出入也能定得住。

    返回 (排列, 该排列下的最大逐轴偏差)。排列语义：新轴 k 的尺寸来自旧轴 perm[k]。
    """
    import itertools
    if not declared or max(size) <= 0:
        return (0, 1, 2), 1.0
    rmax = max(declared)
    mmax = max(size)
    best_perm = (0, 1, 2)
    best_dev = None
    for perm in itertools.permutations(range(3)):
        cand = [size[perm[0]], size[perm[1]], size[perm[2]]]
        dev = 0.0
        for v, r in zip(cand, declared):
            if r <= 0:
                continue
            dev = max(dev, abs(v / mmax - r / rmax) / (r / rmax))
        if best_dev is None or dev < best_dev:
            best_dev = dev
            best_perm = perm
    return best_perm, best_dev


def compare_size(size, declared):
    """逐轴比例偏差：把两组尺寸各自归一化到最大边，再比每轴占比"""
    if not declared or max(size) <= 0:
        return None
    rmax = max(declared)
    mmax = max(size)
    dev = 0.0
    for v, r in zip(size, declared):
        if r <= 0:
            continue
        dev = max(dev, abs(v / mmax - r / rmax) / (r / rmax))
    return dev


def apply_size(comp_id, size):
    """把实测尺寸写回 components.json（文本替换，保持原文件排版），先备份"""
    with open(COMPONENTS, encoding="utf-8") as fp:
        txt = fp.read()
    m_id = re.search(r'"id"\s*:\s*"%s"' % re.escape(comp_id), txt)
    if not m_id:
        return False
    m_sz = re.compile(r'"sizeMm"\s*:\s*\[[^\]]*\]').search(txt, m_id.end())
    if not m_sz:
        return False
    nums = ", ".join(str(int(round(v))) for v in size)
    new = '"sizeMm": [%s]' % nums
    with open(COMPONENTS + ".bak", "w", encoding="utf-8") as fp:
        fp.write(txt)
    with open(COMPONENTS, "w", encoding="utf-8") as fp:
        fp.write(txt[:m_sz.start()] + new + txt[m_sz.end():])
    return True


def fmt_size(v):
    return "%d×%d×%d" % (round(v[0]), round(v[1]), round(v[2]))


def report(path, comp_id, reason, comps, info, note=""):
    """打印单个模型的体检结果"""
    print("  元件 id  : %s%s" % (comp_id or "(未识别)", "  [%s]" % reason if reason else ""))
    if not info:
        print("  体检     : 读取失败")
        return
    print("  几何     : %d 个零件 / %d 节点 / %d 三角面 / %d 材质%s"
          % (info["parts"], info["nodes"], info["tris"], info["materials"],
             " / 有 UV" if info["uv"] else ""))
    declared = (comps.get(comp_id) or {}).get("sizeMm")
    line = "  尺寸     : %s mm" % fmt_size(info["size"])
    dev = compare_size(info["size"], declared)
    if declared:
        line += "   声明 %s   偏差 %.0f%%" % (fmt_size(declared), (dev or 0) * 100)
    print(line)
    if note:
        print("  提醒     : %s" % note)


def main():
    ap = argparse.ArgumentParser(description="incoming/ → static/models/<元件id>.glb 批量导入")
    ap.add_argument("paths", nargs="*", help="要处理的文件或目录，默认 incoming/")
    ap.add_argument("--id", dest="force_id", help="强制指定元件 id（只处理一个文件时用）")
    ap.add_argument("-o", "--out", default=MODELS, help="输出目录，默认 static/models")
    ap.add_argument("--tris", type=int, default=80000, help="目标三角面数（默认 80000）")
    ap.add_argument("--angle", type=float, default=32.0, help="法线平滑折边角（默认 32°）")
    ap.add_argument("--audit", action="store_true", help="只体检 static/models 里已有的 glb，不转换")
    ap.add_argument("--apply-size", action="store_true",
                    help="把实测尺寸写回 components.json（会先备份 .bak）")
    ap.add_argument("--keep-zip", action="store_true", help="不自动解压 zip")
    ap.add_argument("--no-rotate", action="store_true",
                    help="不做轴向自动校正（默认会自动把躺倒的 CAD 模型扶正）")
    args = ap.parse_args()

    comps = load_components()

    # —— 只体检模式 ——
    if args.audit:
        print("== 体检 static/models/ 已有模型 ==")
        names = sorted(f for f in os.listdir(MODELS) if f.endswith(".glb"))
        single = []
        for name in names:
            cid = os.path.splitext(name)[0]
            info = inspect_glb(os.path.join(MODELS, name))
            note = ""
            if info and info["parts"] <= 1:
                note = "单实体：接不了结构高亮/局部剖视"
                single.append(cid)
            print("\n[%s]" % name)
            report(os.path.join(MODELS, name), cid, "文件名", comps, info, note)
        print("\n%d 个模型，其中 %d 个是单实体：%s"
              % (len(names), len(single), "、".join(single) if single else "无"))
        return 0

    # —— 收集输入 ——
    targets = []
    if args.paths:
        for p in args.paths:
            if os.path.isdir(p):
                targets.extend(collect_inputs(p, extract=not args.keep_zip))
            elif os.path.isfile(p):
                # 直接传一个 zip（从下载目录拖过来的常见情形）：先解压再收 STEP
                if p.lower().endswith(".zip") and not args.keep_zip:
                    try:
                        targets.extend(collect_inputs(extract_zip(p)))
                    except Exception as e:
                        print("  解压失败 %s: %s" % (os.path.basename(p), e))
                else:
                    targets.append(p)
    else:
        print("扫描 %s" % INCOMING)
        targets = collect_inputs(INCOMING, extract=not args.keep_zip)

    if not targets:
        print("没有找到 STEP/IGES/ZIP 文件。把从厂商 CAD 库下载的文件放进 %s 再跑一次。" % INCOMING)
        return 1

    os.makedirs(args.out, exist_ok=True)
    print("\n待处理 %d 个文件\n" % len(targets))

    ok = 0
    singles = []
    for i, src in enumerate(targets, 1):
        print("[%d/%d] %s" % (i, len(targets), os.path.basename(src)))

        cid = args.force_id
        reason = "手动指定" if cid else ""
        if not cid:
            cid, reason = guess_id(src, comps)
        if cid and cid not in comps:
            print("  提醒     : 元件 id '%s' 不在 components.json 里" % cid)
            cid = None

        out_name = (cid or os.path.splitext(os.path.basename(src))[0]) + ".glb"
        dst = os.path.join(args.out, out_name)
        if os.path.exists(dst):
            print("  覆盖     : 已存在 %s" % out_name)

        # 先量一下 CAD 里的原始包围盒（不网格化，很快），判断它是不是躺着的
        perm = (0, 1, 2)
        if not args.no_rotate:
            try:
                raw = probe_bbox(src)
                perm, dev = guess_axis_perm(raw, (comps.get(cid) or {}).get("sizeMm"))
                if tuple(perm) != (0, 1, 2):
                    fixed = [raw[i] for i in perm]
                    print("  轴向校正 : %s → %s（按声明尺寸反推，偏差 %.0f%%）"
                          % (fmt_size(raw), fmt_size(fixed), (dev or 0) * 100))
            except Exception as e:
                print("  轴向探测失败，按原样转换：%s" % e)
                perm = (0, 1, 2)

        try:
            npart, ntri, nbytes = step2gltf.convert(src, dst, args.tris, args.angle, perm)
        except Exception as e:
            print("  转换失败 : %s" % e)
            continue

        info = inspect_glb(dst)
        note = ""
        if info and info["parts"] <= 1:
            note = ("单实体：厂商把整机导成了一个零件，结构高亮/局部剖视会失效。"
                    "建议换按装配体导出的文件，或先手工拆件。")
            singles.append(out_name)
        elif info and info["parts"] > 1:
            note = "已分件，节点名：%s" % "、".join([n for n in info["names"] if n][:4])
        report(src, cid, reason, comps, info, note)

        if cid and info and args.apply_size:
            if apply_size(cid, info["size"]):
                print("  已写回   : components.json 的 sizeMm（备份在 components.json.bak）")
        print("  → %s（%.0f KB）\n" % (out_name, nbytes / 1024))
        ok += 1

    print("完成 %d / %d" % (ok, len(targets)))
    if singles:
        print("单实体模型 %d 个：%s" % (len(singles), "、".join(singles)))
        print("这些模型外观真实，但用不了结构联动——取舍见上面的提醒。")
    return 0 if ok else 1


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    sys.exit(main())
