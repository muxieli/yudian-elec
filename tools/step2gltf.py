# -*- coding: utf-8 -*-
"""
step2gltf.py —— 把 STEP / IGES 的 CAD 模型转换成二进制 glTF（GLB）。

为什么需要它
------------
TraceParts、PARTcommunity、GrabCAD、McMaster-Carr、MISUMI、3D ContentCentral
这些站点给的正牌型号模型，几乎清一色是 STEP / IGES，而浏览器只认 glTF。
这个脚本把中间那一步补上，且**纯命令行、不依赖 Blender / FreeCAD 图形界面**。

实现要点
--------
* 几何内核用 gmsh 的 PyPI wheel（内部自带 OpenCASCADE），能直接读 STEP / IGES；
* **按"体"（solid）分组**建 glTF 节点，节点名取 CAD 里的产品名 —— 正好对应
  components.json 的 structure[].part，可直接接上结构高亮与剖视；
* **法线按折边角平滑**：圆柱面平滑、棱边保持硬边。这一步决定模型是"CAD 零件"
  还是"融化的面团"，是本脚本最关键的地方；
* 保持原始单位（STEP 通常是毫米），不做任何缩放，由前端按 sizeMm 统一缩放。

用法
----
    python tools/step2gltf.py incoming/contactor.step -o static/models/contactor.glb
    python tools/step2gltf.py incoming/                       # 整目录批量
    python tools/step2gltf.py a.step --tris 80000 --angle 35   # 控制精度

输出的 .glb 直接放进 static/models/<元件id>.glb 即可，程序会自动优先加载它。
"""

import argparse
import json
import math
import os
import struct
import sys

import gmsh


# --------------------------------------------------------------------------- #
#  glTF 写出（手写二进制包，不引第三方依赖，行为完全可控）
# --------------------------------------------------------------------------- #
def _pad4(b: bytes, ch: int = 0x00) -> bytes:
    """按 4 字节对齐补位。glTF 规范要求：JSON 块用空格(0x20)，BIN 块用 0x00。"""
    n = (-len(b)) % 4
    return b + bytes([ch]) * n


def write_glb(path, parts, scene_name="model"):
    """parts: [{'name': str, 'pos': [f32...], 'nrm': [f32...], 'idx': [u32...]}]"""
    blobs = []
    buffer_views = []
    accessors = []
    meshes = []
    nodes = []

    def add_view(data: bytes, target=None):
        offset = sum(len(b) for b in blobs)
        blobs.append(_pad4(data))
        view = {"buffer": 0, "byteOffset": offset, "byteLength": len(data)}
        if target:
            view["target"] = target
        buffer_views.append(view)
        return len(buffer_views) - 1

    def add_accessor(view, comp_type, count, type_str, extra=None):
        acc = {"bufferView": view, "componentType": comp_type, "count": count, "type": type_str}
        if extra:
            acc.update(extra)
        accessors.append(acc)
        return len(accessors) - 1

    F32, U32 = 5126, 5125

    for part in parts:
        n = len(part["pos"]) // 3
        if n == 0 or not part["idx"]:
            continue
        pos_bytes = struct.pack("<%df" % len(part["pos"]), *part["pos"])
        nrm_bytes = struct.pack("<%df" % len(part["nrm"]), *part["nrm"])
        idx_bytes = struct.pack("<%dI" % len(part["idx"]), *part["idx"])

        vpos = add_view(pos_bytes, 34962)
        vnrm = add_view(nrm_bytes, 34962)
        vidx = add_view(idx_bytes, 34963)

        apos = add_accessor(vpos, F32, n, "VEC3",
                            {"min": part["min"], "max": part["max"]})
        anrm = add_accessor(vnrm, F32, n, "VEC3")
        aidx = add_accessor(vidx, U32, len(part["idx"]), "SCALAR")

        meshes.append({
            "name": part["name"],
            "primitives": [{"attributes": {"POSITION": apos, "NORMAL": anrm},
                            "indices": aidx, "material": 0, "mode": 4}],
        })
        nodes.append({"name": part["name"], "mesh": len(meshes) - 1})

    if not nodes:
        raise RuntimeError("没有可导出的网格")

    buffer_bytes = b"".join(blobs)
    gltf = {
        "asset": {"version": "2.0", "generator": "step2gltf.py (gmsh/OCC)"},
        "scene": 0,
        "scenes": [{"name": scene_name, "nodes": list(range(len(nodes)))}],
        "nodes": nodes,
        "meshes": meshes,
        # 一个中性偏亮的默认材质：真实模型的观感主要靠几何和法线，
        # 材质交给前端按元件类型再覆盖
        "materials": [{
            "name": "default",
            "pbrMetallicRoughness": {
                "baseColorFactor": [0.72, 0.74, 0.78, 1.0],
                "metallicFactor": 0.15,
                "roughnessFactor": 0.45,
            },
        }],
        "accessors": accessors,
        "bufferViews": buffer_views,
        "buffers": [{"byteLength": len(buffer_bytes)}],
    }

    json_bytes = _pad4(json.dumps(gltf, separators=(",", ":")).encode("utf-8"), 0x20)
    bin_bytes = _pad4(buffer_bytes, 0x00)

    total = 12 + 8 + len(json_bytes) + 8 + len(bin_bytes)
    with open(path, "wb") as fp:
        fp.write(struct.pack("<III", 0x46546C67, 2, total))
        fp.write(struct.pack("<II", len(json_bytes), 0x4E4F534A))
        fp.write(json_bytes)
        fp.write(struct.pack("<II", len(bin_bytes), 0x004E4942))
        fp.write(bin_bytes)
    return total


# --------------------------------------------------------------------------- #
#  几何：读取 → 网格化 → 按体分组 → 折边角平滑法线
# --------------------------------------------------------------------------- #
def clean_name(raw, fallback):
    """CAD 里的名字常带路径前缀（如 Shapes/xxx、Assembly/Part1），只取最后一段。"""
    n = (raw or "").strip()
    if not n:
        return fallback
    n = n.replace("\\", "/").split("/")[-1].strip()
    n = "".join(ch if (ch.isalnum() or ch in "_-.") else "_" for ch in n)
    return n or fallback


def tri_normals(positions, indices):
    """每个三角形的面法线"""
    out = []
    for i in range(0, len(indices), 3):
        a, b, c = indices[i], indices[i + 1], indices[i + 2]
        ax, ay, az = positions[a * 3:a * 3 + 3]
        bx, by, bz = positions[b * 3:b * 3 + 3]
        cx, cy, cz = positions[c * 3:c * 3 + 3]
        u = (bx - ax, by - ay, bz - az)
        v = (cx - ax, cy - ay, cz - az)
        nx, ny, nz = (u[1] * v[2] - u[2] * v[1],
                      u[2] * v[0] - u[0] * v[2],
                      u[0] * v[1] - u[1] * v[0])
        ln = math.sqrt(nx * nx + ny * ny + nz * nz)
        if ln > 1e-12:
            out.append((nx / ln, ny / ln, nz / ln))
        else:
            out.append((0.0, 1.0, 0.0))
    return out


def smooth_normals(positions, indices, crease_deg):
    """
    按折边角平滑顶点法线。

    圆柱面需要平滑（否则一圈圈棱），箱体棱边必须保持硬边（否则像软塌塌的面团）。
    做法：把 (顶点, 面) 当成结点，相邻两面夹角小于 crease 就并到同一组，
    组内法线求和归一化；不合并的各自独立，于是硬边自然保留。
    """
    face_n = tri_normals(positions, indices)
    nfaces = len(face_n)
    cos_limit = math.cos(math.radians(max(0.0, min(180.0, crease_deg))))

    # (顶点, 面) -> 组号
    key2grp = {}
    parent = []

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[max(ra, rb)] = min(ra, rb)

    # 登记每个 (顶点,面)
    for f in range(nfaces):
        for k in range(3):
            v = indices[f * 3 + k]
            key2grp[(v, f)] = len(parent)
            parent.append(len(parent))

    # 同一个顶点上的面，若夹角够小则合并 —— 先按顶点收集面
    vert2faces = {}
    for f in range(nfaces):
        for k in range(3):
            vert2faces.setdefault(indices[f * 3 + k], []).append(f)

    for faces in vert2faces.values():
        if len(faces) < 2:
            continue
        # 若存在共享边（两个面共用该顶点且另有一公共顶点），按边的两面合并更准；
        # 这里退化为"夹角小于阈值就合并"，对工程模型已足够且稳定
        for i in range(len(faces)):
            for j in range(i + 1, len(faces)):
                f1, f2 = faces[i], faces[j]
                n1, n2 = face_n[f1], face_n[f2]
                dot = n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2]
                if dot >= cos_limit:
                    for k1 in range(3):
                        for k2 in range(3):
                            if indices[f1 * 3 + k1] == indices[f2 * 3 + k2]:
                                union(key2grp[(indices[f1 * 3 + k1], f1)],
                                      key2grp[(indices[f2 * 3 + k2], f2)])

    sums = {}
    for (v, f), g in key2grp.items():
        r = find(g)
        s = sums.setdefault(r, [v, 0.0, 0.0, 0.0])
        s[1] += face_n[f][0]
        s[2] += face_n[f][1]
        s[3] += face_n[f][2]

    # 一个顶点可能属于多个组（硬边），需要复制顶点。重建索引。
    new_pos = []
    new_nrm = []
    remap = {}
    for (v, f), g in sorted(key2grp.items()):
        r = find(g)
        if (v, r) not in remap:
            sx, sy, sz = positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]
            n = sums[r]
            ln = math.sqrt(n[1] ** 2 + n[2] ** 2 + n[3] ** 2) or 1.0
            remap[(v, r)] = len(new_pos) // 3
            new_pos.extend([sx, sy, sz])
            new_nrm.extend([n[1] / ln, n[2] / ln, n[3] / ln])

    new_idx = []
    for f in range(nfaces):
        for k in range(3):
            v = indices[f * 3 + k]
            g = find(key2grp[(v, f)])
            new_idx.append(remap[(v, g)])
    return new_pos, new_nrm, new_idx


def apply_axis_perm(pos, nrm, perm):
    """
    按轴向排列 perm 重排顶点坐标与法线。

    CAD（STEP）里的「上」不一定是 Y：有的模型是 Z-up，有的干脆把高度放在 X 轴上，
    原样转进 three 就是躺倒的。这里按 sizeMm 反推出的排列把模型扶正，
    只做轴向交换，不动比例、不动顶点数。
    """
    out_pos = [0.0] * len(pos)
    out_nrm = [0.0] * len(nrm)
    for i in range(0, len(pos), 3):
        for k in range(3):
            out_pos[i + k] = pos[i + perm[k]]
            out_nrm[i + k] = nrm[i + perm[k]]
    return out_pos, out_nrm


def convert(src, dst, target_tris, crease_deg, axis_perm=None):
    gmsh.initialize([])
    try:
        gmsh.option.setNumber("General.Verbosity", 0)
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.model.add(os.path.basename(src))
        gmsh.model.occ.importShapes(src, highestDimOnly=True)
        gmsh.model.occ.synchronize()

        # 网格密度：按包围盒尺寸估算，目标面数由参数控制
        box = gmsh.model.getBoundingBox(-1, -1)
        dims = [box[3] - box[0], box[4] - box[1], box[5] - box[2]]
        span = max(d for d in dims if d > 0) if any(d > 0 for d in dims) else 1.0
        # 三角形数 ≈ 2 * (span/h)^2 量级，反解 h
        h = span / max(4.0, math.sqrt(max(target_tris, 2000) / 6.0))
        gmsh.option.setNumber("Mesh.MeshSizeMax", h)
        gmsh.option.setNumber("Mesh.MeshSizeMin", max(h * 0.02, span * 1e-5))
        gmsh.option.setNumber("Mesh.MeshSizeFromCurvature", 16)
        gmsh.option.setNumber("Mesh.MinimumCirclePoints", 24)
        gmsh.option.setNumber("Mesh.AngleToleranceFacetOverlap", 0.05)

        gmsh.model.mesh.generate(2)

        node_tags, node_coords, _ = gmsh.model.mesh.getNodes()
        tag2idx = {t: i for i, t in enumerate(node_tags)}
        coords = list(node_coords)

        # 体（solid）优先：一个体就是一个"零件"，正好对应结构部位
        volumes = [(d, t) for d, t in gmsh.model.getEntities() if d == 3]
        groups = []
        if volumes:
            for dim, tag in volumes:
                # getAdjacencies 返回的是扁平标签数组（维度隐含为 dim-1），
                # 体的下行邻接即它的各个面
                _, down = gmsh.model.getAdjacencies(dim, tag)
                tri = []
                for t2 in down:
                    types, _, node_tags_e = gmsh.model.mesh.getElements(2, int(t2))
                    for tp, tags in zip(types, node_tags_e):
                        if tp == 2:  # 3 结点三角形
                            for k in range(0, len(tags), 3):
                                tri.append([tag2idx[int(tags[k])],
                                            tag2idx[int(tags[k + 1])],
                                            tag2idx[int(tags[k + 2])]])
                if tri:
                    name = clean_name(gmsh.model.getEntityName(dim, tag), "solid_%d" % tag)
                    groups.append((name, tri))
        else:
            # 只有曲面（薄壳类模型）：按面分组
            for dim, tag in [(d, t) for d, t in gmsh.model.getEntities() if d == 2]:
                types, _, node_tags_e = gmsh.model.mesh.getElements(dim, tag)
                tri = []
                for tp, tags in zip(types, node_tags_e):
                    if tp == 2:
                        for k in range(0, len(tags), 3):
                            tri.append([tag2idx[int(tags[k])],
                                        tag2idx[int(tags[k + 1])],
                                        tag2idx[int(tags[k + 2])]])
                if tri:
                    name = clean_name(gmsh.model.getEntityName(dim, tag), "surface_%d" % tag)
                    groups.append((name, tri))

        parts = []
        for name, tri in groups:
            idx = [i for t in tri for i in t]
            used = sorted(set(idx))
            remap = {old: new for new, old in enumerate(used)}
            local_pos = []
            for old in used:
                local_pos.extend(coords[old * 3:old * 3 + 3])
            local_idx = [remap[i] for i in idx]
            p, n, ii = smooth_normals(local_pos, local_idx, crease_deg)
            if axis_perm and tuple(axis_perm) != (0, 1, 2):
                p, n = apply_axis_perm(p, n, axis_perm)
            mn = [min(p[0::3]), min(p[1::3]), min(p[2::3])]
            mx = [max(p[0::3]), max(p[1::3]), max(p[2::3])]
            parts.append({"name": clean_name(name, "part"), "pos": p, "nrm": n,
                          "idx": ii, "min": mn, "max": mx})

        size = write_glb(dst, parts, os.path.splitext(os.path.basename(src))[0])
        return len(parts), sum(len(x["idx"]) // 3 for x in parts), size
    finally:
        gmsh.finalize()


def main():
    ap = argparse.ArgumentParser(description="STEP / IGES → GLB 转换器（基于 gmsh/OCC）")
    ap.add_argument("src", help="STEP/IGES 文件，或包含它们的目录")
    ap.add_argument("-o", "--out", default="static/models", help="输出文件或目录")
    ap.add_argument("--tris", type=int, default=60000, help="目标三角形数（默认 60000）")
    ap.add_argument("--angle", type=float, default=32.0,
                    help="法线平滑的折边角（度，默认 32：圆柱平滑、棱边硬）")
    args = ap.parse_args()

    exts = (".step", ".stp", ".iges", ".igs", ".brep")
    if os.path.isdir(args.src):
        files = [os.path.join(args.src, f) for f in sorted(os.listdir(args.src))
                 if f.lower().endswith(exts)]
        if not files:
            print("目录里没有 STEP/IGES 文件:", args.src)
            return 1
        os.makedirs(args.out, exist_ok=True)
        targets = [(f, os.path.join(args.out, os.path.splitext(os.path.basename(f))[0] + ".glb"))
                   for f in files]
    else:
        if os.path.isdir(args.out):
            os.makedirs(args.out, exist_ok=True)
            dst = os.path.join(args.out, os.path.splitext(os.path.basename(args.src))[0] + ".glb")
        else:
            dst = args.out
            os.makedirs(os.path.dirname(os.path.abspath(dst)), exist_ok=True)
        targets = [(args.src, dst)]

    ok = 0
    for src, dst in targets:
        try:
            npart, ntri, size = convert(src, dst, args.tris, args.angle)
            print("OK   %-30s → %-34s  零件 %3d  三角 %6d  %6.1f KB"
                  % (os.path.basename(src), os.path.basename(dst), npart, ntri, size / 1024))
            ok += 1
        except Exception as e:  # 单个文件失败不影响整批
            print("FAIL %-30s → %s" % (os.path.basename(src), e))
    print("\n完成 %d / %d" % (ok, len(targets)))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
