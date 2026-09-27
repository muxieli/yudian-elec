#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
模型几何审计：在 Node 里把 34 个构建器全跑一遍。

查三件事：
  1. 几何有效性 —— 有没有 NaN 顶点、包围盒算不算得出来（NaN 会让模型整片消失）；
  2. 规模 —— mesh 数与三角面，用来判断一个元件是"二十个方块拼的"还是"有零件"；
  3. 比例 —— 包围盒与 data/components.json 里 sizeMm 的逐轴偏差。
     前端是拿 sizeMm 去归一化的，声明值不准，这个元件在场景里的相对大小就是错的。

只读模型代码，不改任何文件。three.js 用 static/vendor 里的本地副本，不联网。

用法：
    python tools/audit_models.py              # 全量审计
    python tools/audit_models.py --top 12     # 只看偏差最大的 12 个
"""

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODELS_JS = os.path.join(ROOT, "static", "js", "models.js")
THREE_JS = os.path.join(ROOT, "static", "vendor", "three", "three.module.js")
COMPONENTS = os.path.join(ROOT, "data", "components.json")

AUDIT_JS = r'''
import fs from 'node:fs';
import * as THREE from './three.module.mjs';
import { buildModel, MODEL_IDS, setStyle } from './models.mjs';

const sizes = JSON.parse(fs.readFileSync(new URL('./sizes.json', import.meta.url), 'utf8'));

/* 与 scene.js 的 _measureBox 同口径：排除描边线、铭牌贴片(decor)与附件(aux) */
function measureBox(root) {
  const box = new THREE.Box3();
  const tmp = new THREE.Box3();
  let hit = false;
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!o.isMesh || o.userData.decor) return;
    for (let p = o; p; p = p.parent) { if (p.userData && p.userData.aux) return; }
    box.union(tmp.setFromObject(o));
    hit = true;
  });
  return hit ? box : new THREE.Box3().setFromObject(root);
}

setStyle('real');
const rows = [];
let nanTotal = 0;
let buildFail = 0;

for (const id of MODEL_IDS) {
  let api;
  try {
    api = buildModel(id);
  } catch (e) {
    console.log('BUILD FAIL ' + id + ' : ' + e.message);
    buildFail += 1;
    continue;
  }
  if (api.setOn) api.setOn(true);
  if (api.update) api.update(0.5, true, 0.016);

  let meshes = 0, tris = 0, nan = 0, lathe = 0;
  api.root.traverse((o) => {
    if (!o.isMesh) return;
    meshes += 1;
    const g = o.geometry;
    if (g.type === 'LatheGeometry') lathe += 1;
    const pos = g.attributes.position;
    tris += g.index ? g.index.count / 3 : pos.count / 3;
    const arr = pos.array;
    for (let i = 0; i < arr.length; i += 1) { if (!Number.isFinite(arr[i])) { nan += 1; break; } }
  });

  const box = measureBox(api.root);
  const s = box.getSize(new THREE.Vector3());
  const dims = [s.x, s.y, s.z];
  const real = sizes[id];
  let dev = 0;
  let got = null;
  if (real) {
    const rMax = Math.max(...real), mMax = Math.max(...dims);
    if (!(mMax > 0)) { nan += 1; }
    else {
      dims.forEach((v, i) => { dev = Math.max(dev, Math.abs(v / mMax - real[i] / rMax) / (real[i] / rMax)); });
      got = dims.map((v) => Math.round((v / mMax) * rMax));
    }
  }
  nanTotal += nan;
  rows.push({ id, meshes, tris: Math.round(tris), lathe, dev, real, got, nan });
}

rows.sort((a, b) => b.dev - a.dev);
console.log('id'.padEnd(18) + 'mesh'.padStart(5) + 'lathe'.padStart(6) + 'tris'.padStart(8) + 'dev'.padStart(7) + '   声明 -> 实测');
rows.forEach((r) => {
  const flag = r.nan ? '  NaN!' : (r.dev > 0.13 ? '  [比例超标]' : '');
  console.log(
    r.id.padEnd(18) + String(r.meshes).padStart(5) + String(r.lathe).padStart(6) +
    String(r.tris).padStart(8) + (r.dev * 100).toFixed(0).padStart(6) + '%   ' +
    (r.real ? JSON.stringify(r.real) + ' -> ' + JSON.stringify(r.got) : '-') + flag
  );
});

const over = rows.filter((r) => r.dev > 0.13);
const sumMesh = rows.reduce((a, r) => a + r.meshes, 0);
const sumTris = rows.reduce((a, r) => a + r.tris, 0);
console.log('---');
console.log('元件 ' + rows.length + ' | mesh 合计 ' + sumMesh + ' | 三角面合计 ' + sumTris +
            ' | 构建失败 ' + buildFail + ' | NaN ' + nanTotal);
console.log('比例超标(>13%) ' + over.length + ' 个：' +
            (over.map((r) => r.id + '(' + (r.dev * 100).toFixed(0) + '%)').join('、') || '无'));
'''


def main():
    ap = argparse.ArgumentParser(description="模型几何审计（只读）")
    ap.add_argument("--top", type=int, default=0, help="只显示偏差最大的 N 个（默认全部）")
    ap.add_argument("--keep", action="store_true", help="保留临时工作目录，便于排查")
    args = ap.parse_args()

    for p in (MODELS_JS, THREE_JS, COMPONENTS):
        if not os.path.isfile(p):
            print("缺少文件：%s" % p)
            return 1

    work = tempfile.mkdtemp(prefix="comp-audit-")
    try:
        shutil.copyfile(THREE_JS, os.path.join(work, "three.module.mjs"))
        with open(MODELS_JS, encoding="utf-8") as fp:
            src = fp.read()
        # 模型模块里的 'three' 换成同目录的本地副本，Node 才解析得到
        src = src.replace("from 'three'", "from './three.module.mjs'")
        with open(os.path.join(work, "models.mjs"), "w", encoding="utf-8", newline="\n") as fp:
            fp.write(src)

        with open(COMPONENTS, encoding="utf-8") as fp:
            data = json.load(fp)
        items = data["components"] if isinstance(data, dict) and "components" in data else data
        sizes = {c["id"]: c["sizeMm"] for c in items if "id" in c and "sizeMm" in c}
        with open(os.path.join(work, "sizes.json"), "w", encoding="utf-8") as fp:
            json.dump(sizes, fp, ensure_ascii=False)

        with open(os.path.join(work, "audit.mjs"), "w", encoding="utf-8", newline="\n") as fp:
            fp.write(AUDIT_JS)

        print("模型审计（three.js %s）…\n" % os.path.basename(THREE_JS))
        r = subprocess.run(["node", "audit.mjs"], cwd=work)
        return r.returncode
    finally:
        if args.keep:
            print("\n工作目录保留：%s" % work)
        else:
            shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    sys.exit(main())
