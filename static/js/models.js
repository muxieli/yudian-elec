/**
 * models.js —— 电气一二次元件的 three.js 三维模型库
 *
 * 每个元件模型都遵循统一约定：
 *   {
 *     root       : THREE.Group        // y = 0 为安装基准面
 *     hasToggle  : boolean            // 是否有"分/合"等状态切换
 *     toggleOff  : string             // 复位状态按钮文字
 *     toggleOn   : string             // 动作状态按钮文字
 *     setOn(on)                       // 立即把模型置为某个状态
 *     update(t, on, dt)               // 每帧动画，t 为秒
 *   }
 *
 * 结构高亮依赖 mesh.userData.part 与数据文件中的 structure[].part 一一对应。
 */

import * as THREE from 'three';

/* ========================================================================== */
/*  调色板                                                                    */
/*  参照常见工业涂装与绝缘件，整体降低饱和度、提高明度层次，避免"塑料玩具感"  */
/* ========================================================================== */
const C = {
  // —— 金属 ——
  metal: 0x9aa3ad,
  metalDark: 0x5c6570,
  steel: 0x8f98a2, // 镀锌钢
  steelLight: 0xc2cad3, // 不锈钢亮面
  iron: 0x6a737d,
  ironDark: 0x474e57,
  alu: 0xa6aeb6, // 铝合金
  zinc: 0x818a94,
  copper: 0xb8763a, // 紫铜
  copperBright: 0xcb8a4a, // 光亮铜排
  silver: 0xccd3da,
  // —— 绝缘材料 ——
  porcelain: 0xe9e6db, // 瓷釉
  porcelainWarm: 0xd2ccbe,
  epoxy: 0x8a5a3e, // 环氧浇注
  epoxyDark: 0x6d4630,
  silicone: 0x8d96a1, // 硅橡胶复合绝缘
  bakelite: 0x24272c,
  plasticIvory: 0xd8d9dc, // 米白塑壳
  plasticGrey: 0x6f7681,
  plasticDark: 0x30353c,
  rubber: 0x1a1d21,
  // —— 柜体涂装 ——
  cabinet: 0x71797f, // RAL 7035 类浅灰
  cabinetLight: 0x8a9298,
  cabinetDark: 0x40464d, // RAL 7016 类深灰
  // —— 其他 ——
  glass: 0xbfe0f5,
  oil: 0x4e4636,
  black: 0x1a1e23,
  pcb: 0x1d5f36,
  // —— 相色与接地 ——
  phaseA: 0xd9ae38, // A 黄
  phaseB: 0x3f9e5c, // B 绿
  phaseC: 0xbe3a33, // C 红
  neutral: 0x4a7fc1,
  // —— 指示色 ——
  red: 0xc93f38,
  green: 0x2fae6a,
  yellow: 0xdfb43c,
  blue: 0x4a7fc1,
  cyan: 0x38bdf8,
};

const PHASE_COLORS = [C.phaseA, C.phaseB, C.phaseC]; // A黄 B绿 C红

/* ========================================================================== */
/*  程序化表面纹理                                                            */
/*  用 Canvas 现场生成拉丝、磨砂、瓷釉等细微纹理，消除纯色高光带来的"塑料感"； */
/* 不依赖任何外部贴图文件，Node 校验环境下自动跳过。                          */
/* ========================================================================== */
const HAS_DOM = typeof document !== 'undefined';
const _texCache = new Map();

/* -------------------------------------------------------------------------- *
 *  渲染风格
 *
 *  cad  —— SolidWorks「带边线着色」：低金属度、高粗糙度、无清漆、弱环境反射。
 *          光只负责明暗，形体完全靠分色 + 边线表达。
 *  real —— 写实产品摄影：拉丝金属、瓷釉清漆、镜面高光溢出。
 *
 *  材质参数在建模期生效，所以切换风格需要让场景重新构建模型。
 * -------------------------------------------------------------------------- */
let STYLE = 'real';

export function setStyle(name) {
  STYLE = name === 'real' ? 'real' : 'cad';
}

export function getStyle() {
  return STYLE;
}

export function surfaceTexture(kind, repeat = 2) {
  if (!HAS_DOM) return null;
  const key = `${kind}|${repeat}`;
  if (_texCache.has(key)) return _texCache.get(key);

  // 512 基准：贴到 2~3m 的柜面上时 256 会明显发糊，纹理细节全被抹平
  const S = 512;
  const K = S / 256; // 相对 256 基准的缩放系数，保证纹理密度不随分辨率稀释
  const cv = document.createElement('canvas');
  cv.width = S;
  cv.height = S;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, S, S);

  if (kind === 'brushed') {
    // 金属拉丝：沿一个方向的长细纹理
    for (let i = 0; i < 1100 * K * K; i += 1) {
      const y = Math.random() * S;
      const a = 0.012 + Math.random() * 0.04;
      ctx.strokeStyle = Math.random() > 0.5 ? `rgba(255,255,255,${a})` : `rgba(18,24,32,${a})`;
      ctx.lineWidth = (0.5 + Math.random() * 0.8) * K;
      const x0 = Math.random() * S;
      ctx.beginPath();
      ctx.moveTo(x0, y);
      ctx.lineTo(x0 + (30 + Math.random() * 170) * K, y);
      ctx.stroke();
    }
  } else if (kind === 'grain') {
    // 磨砂塑料 / 粉末涂装：细密噪点叠一层大颗粒，避免只有高频噪点显得"电子感"
    const img = ctx.getImageData(0, 0, S, S);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 255 - Math.random() * 11;
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
    }
    ctx.putImageData(img, 0, 0);
    for (let i = 0; i < 260 * K * K; i += 1) {
      const g = 236 + Math.random() * 19;
      ctx.fillStyle = `rgba(${g | 0},${g | 0},${g | 0},0.5)`;
      ctx.beginPath();
      ctx.arc(Math.random() * S, Math.random() * S, (2 + Math.random() * 7) * K, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 'glaze') {
    // 瓷釉：纵向釉痕与轻微色斑
    for (let i = 0; i < 80 * K * K; i += 1) {
      const x = Math.random() * S;
      ctx.strokeStyle = `rgba(112,120,132,${0.02 + Math.random() * 0.045})`;
      ctx.lineWidth = (1 + Math.random() * 3) * K;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + (Math.random() - 0.5) * 9 * K, S);
      ctx.stroke();
    }
    for (let i = 0; i < 240 * K * K; i += 1) {
      ctx.fillStyle = `rgba(255,255,255,${0.05 + Math.random() * 0.12})`;
      ctx.beginPath();
      ctx.arc(Math.random() * S, Math.random() * S, (1 + Math.random() * 4) * K, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 'mesh') {
    // 通风网孔
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.lineWidth = 2.2 * K;
    for (let i = 0; i <= S; i += 14 * K) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, S);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(S, i);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.colorSpace = THREE.SRGBColorSpace;
  // 斜视柜面时各向异性滤波能显著减少纹理糊成一片
  tex.anisotropy = 8;
  _texCache.set(key, tex);
  return tex;
}

/* ========================================================================== */
/*  微表面：法线图与粗糙度图                                                  */
/*                                                                            */
/*  只上 albedo 的材质近看就是"印在塑料上的一张照片"：颜色有变化，表面却是平的。 */
/*  真实质感来自微法线（拉丝沟槽、磨砂颗粒、釉面波纹）与微粗糙度的相互调制 ——   */
/*  高光被沟槽拉开、被颗粒打碎，才会"立"起来。                                 */
/*                                                                            */
/*  这里用同一张高度场派生出法线与粗糙度，三张图共用同一套纹路走向（拉丝方向、 */
/*  颗粒尺度都一致），不会出现"颜色往东、高光往西"的错位。                      */
/*                                                                            */
/*  两条实现约束：                                                             */
/*   1. 高度场在 U 方向环绕绘制（同一笔在 ±S 各补一遍），法线采样也用环绕索引， */
/*      贴图四周才是无缝的；否则 RepeatWrapping 下每个元件上都会有一条竖直亮线。 */
/*   2. 法线图与粗糙度图必须留在线性空间 —— 标成 SRGB 会让凹凸方向与强弱全错。   */
/*      高度场取 256 即可：它表达的是微观起伏，在屏幕上的尺度本来就很小。       */
/* ========================================================================== */
const MICRO_SIZE = 256;
const _microCanvas = new Map(); // kind -> { normal, rough }
const _microTexture = new Map(); // kind|repeat -> { albedo, normal, rough }

/** 生成灰度高度场：128 为无起伏，亮 = 凸，暗 = 凹 */
function heightCanvas(kind) {
  const S = MICRO_SIZE;
  const cv = document.createElement('canvas');
  cv.width = S;
  cv.height = S;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, S, S);

  if (kind === 'brushed') {
    // 与 albedo 同向的横向拉丝，沿 U 环绕补画，接缝处才连续
    for (let i = 0; i < 550; i += 1) {
      const y = Math.random() * S;
      const a = 0.05 + Math.random() * 0.16;
      ctx.strokeStyle = Math.random() > 0.5 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`;
      ctx.lineWidth = 0.5 + Math.random() * 0.9;
      const x0 = Math.random() * S;
      const len = 20 + Math.random() * 110;
      [-S, 0, S].forEach((dx) => {
        ctx.beginPath();
        ctx.moveTo(x0 + dx, y);
        ctx.lineTo(x0 + dx + len, y);
        ctx.stroke();
      });
    }
  } else if (kind === 'grain') {
    // 磨砂 / 粉末涂装：细密颗粒叠少量大颗粒（橘皮感）
    const img = ctx.getImageData(0, 0, S, S);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 128 + (Math.random() - 0.5) * 62;
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
    }
    ctx.putImageData(img, 0, 0);
    for (let i = 0; i < 130; i += 1) {
      const g = 128 + (Math.random() - 0.5) * 96;
      ctx.fillStyle = `rgba(${g | 0},${g | 0},${g | 0},0.5)`;
      ctx.beginPath();
      ctx.arc(Math.random() * S, Math.random() * S, 1.5 + Math.random() * 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 'glaze') {
    // 瓷釉：纵向釉痕 + 釉泡，起伏比金属细得多
    for (let i = 0; i < 40; i += 1) {
      const x = Math.random() * S;
      ctx.strokeStyle = `rgba(${Math.random() > 0.5 ? '255,255,255' : '0,0,0'},${0.03 + Math.random() * 0.07})`;
      ctx.lineWidth = 0.8 + Math.random() * 2.2;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + (Math.random() - 0.5) * 5, S);
      ctx.stroke();
    }
    for (let i = 0; i < 90; i += 1) {
      const g = 128 + (Math.random() - 0.5) * 70;
      ctx.fillStyle = `rgba(${g | 0},${g | 0},${g | 0},0.45)`;
      ctx.beginPath();
      ctx.arc(Math.random() * S, Math.random() * S, 1 + Math.random() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // 通风网孔之类的"图案"不是表面起伏，硬做法线只会得到一圈假凹凸
    return null;
  }
  return cv;
}

/** 高度场 → 切线空间法线图（Sobel 梯度，环绕采样保证无缝） */
function normalFromHeight(cv, strength = 0.55) {
  const S = cv.width;
  const src = cv.getContext('2d').getImageData(0, 0, S, S).data;
  const out = document.createElement('canvas');
  out.width = S;
  out.height = S;
  const octx = out.getContext('2d');
  const dst = octx.createImageData(S, S);
  const h = (x, y) => src[(((y % S) + S) % S) * S * 4 + (((x % S) + S) % S) * 4] / 255;
  for (let y = 0; y < S; y += 1) {
    for (let x = 0; x < S; x += 1) {
      const gx =
        h(x + 1, y - 1) + 2 * h(x + 1, y) + h(x + 1, y + 1) -
        (h(x - 1, y - 1) + 2 * h(x - 1, y) + h(x - 1, y + 1));
      const gy =
        h(x - 1, y + 1) + 2 * h(x, y + 1) + h(x + 1, y + 1) -
        (h(x - 1, y - 1) + 2 * h(x, y - 1) + h(x + 1, y - 1));
      // canvas 的 v 轴向下，three 采样时按 flipY 翻正，故 y 梯度取反补偿
      const nx = -gx * strength;
      const ny = gy * strength;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      const i = (y * S + x) * 4;
      dst.data[i] = (nx * inv * 0.5 + 0.5) * 255;
      dst.data[i + 1] = (ny * inv * 0.5 + 0.5) * 255;
      dst.data[i + 2] = (inv * 0.5 + 0.5) * 255;
      dst.data[i + 3] = 255;
    }
  }
  octx.putImageData(dst, 0, 0);
  return out;
}

/**
 * 高度场 → 粗糙度图。
 *
 * 乘算通道只能表达"更光滑"，所以基准压在 0.78（比材质自身粗糙度低 22%），
 * 凸起处回到 1.0。这样拉丝沟槽底部更利、颗粒顶部更散，高光才有层次，
 * 而不是整块表面同一档粗糙度、一片灰。
 */
function roughnessFromHeight(cv) {
  const S = cv.width;
  const src = cv.getContext('2d').getImageData(0, 0, S, S).data;
  const out = document.createElement('canvas');
  out.width = S;
  out.height = S;
  const octx = out.getContext('2d');
  const dst = octx.createImageData(S, S);
  for (let i = 0; i < src.length; i += 4) {
    const v = (0.78 + 0.22 * (src[i] / 255)) * 255;
    dst.data[i] = v;
    dst.data[i + 1] = v;
    dst.data[i + 2] = v;
    dst.data[i + 3] = 255;
  }
  octx.putImageData(dst, 0, 0);
  return out;
}

function microTexture(canvas, repeat, srgb) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 某种表面纹理的全套贴图：albedo + 法线 + 粗糙度 */
export function surfaceMaps(kind, repeat = 2) {
  if (!HAS_DOM) return null;
  const key = `${kind}|${repeat}`;
  if (_microTexture.has(key)) return _microTexture.get(key);

  let canvases = _microCanvas.get(kind);
  if (!canvases) {
    const height = heightCanvas(kind);
    canvases = height ? { normal: normalFromHeight(height), rough: roughnessFromHeight(height) } : {};
    _microCanvas.set(kind, canvases);
  }

  const maps = {
    albedo: surfaceTexture(kind, repeat),
    normal: canvases.normal ? microTexture(canvases.normal, repeat, false) : null,
    rough: canvases.rough ? microTexture(canvases.rough, repeat, false) : null,
  };
  _microTexture.set(key, maps);
  return maps;
}

/* ========================================================================== */
/*  基础构造工具                                                              */
/* ========================================================================== */

/**
 * 创建带基准状态记录的标准材质。
 * opts.grain / opts.grainRepeat 用于挂载程序化表面纹理，其余参数原样传给
 * MeshStandardMaterial（含 envMapIntensity）。
 */
function mat(color, opts = {}) {
  const { grain, grainRepeat, coat, coatRoughness, shell, normal = 0.6, ...params } = opts;
  const base = Object.assign({ color, metalness: 0.35, roughness: 0.55 }, params);

  let coatAmount = coat;

  if (STYLE === 'cad') {
    // SolidWorks 观感：金属度压到很低、粗糙度抬到中高，去掉清漆与强环境反射。
    // 高反射材质在 CAD 渲染里会抢戏 —— 光斑盖住形体，反而看不清结构关系。
    // 透明件例外，保留通透感，只压低环境反射避免夸张的镜面花。
    if (base.transparent) {
      base.envMapIntensity = Math.min(base.envMapIntensity ?? 1, 0.6);
    } else {
      base.metalness = Math.min(base.metalness * 0.4, 0.42);
      base.roughness = Math.max(base.roughness, 0.42);
      base.envMapIntensity = Math.min(base.envMapIntensity ?? 1, 0.55);
    }
    coatAmount = 0;
  }

  // 带清漆层的材质换用 MeshPhysicalMaterial：
  // 瓷釉绝缘子、烘漆柜面、注塑外壳表面都有一层薄清漆，
  // 加上之后高光会"立"起来，而不是一层灰扑扑的漫反射。
  const m = coatAmount
    ? new THREE.MeshPhysicalMaterial(
        Object.assign({}, base, { clearcoat: coatAmount, clearcoatRoughness: coatRoughness ?? 0.14 })
      )
    : new THREE.MeshStandardMaterial(base);

  if (grain) {
    const maps = surfaceMaps(grain, grainRepeat || 2);
    if (maps) {
      m.map = maps.albedo;
      // 微法线 + 微粗糙度：只有 albedo 的材质近看是一张"印在塑料上的照片"，
      // 加上这两张图，高光才会沿拉丝沟槽被拉开、被磨砂颗粒打碎。
      if (maps.normal) {
        m.normalMap = maps.normal;
        m.normalScale.set(normal, normal);
      }
      if (maps.rough) m.roughnessMap = maps.rough;
      m.needsUpdate = true;
    }
  }
  m.userData.base = {
    color,
    opacity: m.opacity,
    transparent: m.transparent,
    emissive: m.emissive.getHex(),
    emissiveIntensity: m.emissiveIntensity,
    depthWrite: m.depthWrite,
  };

  if (shell !== undefined) {
    // 可剖视外壳：默认就是上面的实体状态（不透明），从外面看不见内部。
    // 打开「剖视」或聚焦某个内部零件时，才按 shell 指定的透明度露出结构。
    // 注意 base 记录的是实体状态，所以退出剖视能准确还原。
    m.userData.shell = true;
    m.userData.xrayOpacity = shell;
  }
  return m;
}

const M = {
  // —— 金属 ——
  // normal 是微法线强度：拉丝金属只要一点点（过量会像砂纸），磨砂涂装可以强一些。
  metal: (o) => mat(C.metal, { metalness: 0.86, roughness: 0.3, grain: 'brushed', grainRepeat: 2, normal: 0.45, ...o }),
  steel: (o) => mat(C.steel, { metalness: 0.8, roughness: 0.38, grain: 'brushed', grainRepeat: 2, normal: 0.45, ...o }),
  stain: (o) => mat(C.steelLight, { metalness: 0.92, roughness: 0.18, grain: 'brushed', grainRepeat: 3, normal: 0.35, ...o }),
  alu: (o) => mat(C.alu, { metalness: 0.88, roughness: 0.26, grain: 'brushed', grainRepeat: 2, normal: 0.4, ...o }),
  zinc: (o) => mat(C.zinc, { metalness: 0.66, roughness: 0.46, grain: 'grain', grainRepeat: 2, normal: 0.8, ...o }),
  iron: (o) => mat(C.iron, { metalness: 0.74, roughness: 0.46, grain: 'brushed', grainRepeat: 2, normal: 0.5, ...o }),
  copper: (o) => mat(C.copper, { metalness: 0.92, roughness: 0.26, grain: 'brushed', grainRepeat: 2, normal: 0.4, ...o }),
  copperBright: (o) => mat(C.copperBright, { metalness: 0.97, roughness: 0.16, grain: 'brushed', grainRepeat: 2, normal: 0.3, ...o }),
  silver: (o) => mat(C.silver, { metalness: 0.96, roughness: 0.18, grain: 'grain', grainRepeat: 3, normal: 0.5, ...o }),
  // —— 绝缘材料：瓷釉与环氧都有光泽表层，靠清漆把高光"拉"出来 ——
  // 瓷釉是烧结出来的光滑面，微法线只有一丝釉痕；硅橡胶则是最粗的一档。
  porcelain: (o) =>
    mat(C.porcelain, { metalness: 0.02, roughness: 0.22, coat: 1, coatRoughness: 0.06, grain: 'glaze', grainRepeat: 1, normal: 0.3, envMapIntensity: 1.15, ...o }),
  porcelainWarm: (o) =>
    mat(C.porcelainWarm, { metalness: 0.02, roughness: 0.28, coat: 1, coatRoughness: 0.08, grain: 'glaze', grainRepeat: 1, normal: 0.3, envMapIntensity: 1.15, ...o }),
  silicone: (o) => mat(C.silicone, { metalness: 0.03, roughness: 0.68, coat: 0.35, coatRoughness: 0.4, grain: 'grain', grainRepeat: 2, normal: 0.9, ...o }),
  epoxy: (o) => mat(C.epoxy, { metalness: 0.06, roughness: 0.4, coat: 0.7, coatRoughness: 0.2, grain: 'grain', grainRepeat: 2, normal: 0.5, ...o }),
  bakelite: (o) => mat(C.bakelite, { metalness: 0.14, roughness: 0.62, coat: 0.55, coatRoughness: 0.24, grain: 'grain', grainRepeat: 2, normal: 0.7, ...o }),
  plastic: (o) => mat(C.plasticIvory, { metalness: 0.04, roughness: 0.34, coat: 0.6, coatRoughness: 0.16, grain: 'grain', grainRepeat: 2, normal: 0.5, ...o }),
  plasticGrey: (o) => mat(C.plasticGrey, { metalness: 0.08, roughness: 0.42, coat: 0.5, coatRoughness: 0.2, grain: 'grain', grainRepeat: 2, normal: 0.6, ...o }),
  rubber: (o) => mat(C.rubber, { metalness: 0.02, roughness: 0.88, grain: 'grain', grainRepeat: 2, normal: 1.0, ...o }),
  pcb: (o) => mat(C.pcb, { metalness: 0.12, roughness: 0.7, coat: 0.4, coatRoughness: 0.3, grain: 'grain', grainRepeat: 2, normal: 0.4, ...o }),
  // —— 柜体涂装：烘漆表面有一层清漆，反射光带更利落 ——
  cabinet: (o) => mat(C.cabinet, { metalness: 0.35, roughness: 0.42, coat: 0.55, coatRoughness: 0.22, grain: 'grain', grainRepeat: 3, normal: 0.5, ...o }),
  cabinetDark: (o) => mat(C.cabinetDark, { metalness: 0.33, roughness: 0.48, coat: 0.5, coatRoughness: 0.24, grain: 'grain', grainRepeat: 3, normal: 0.5, ...o }),
  // —— 透明件 ——
  glass: (o) =>
    mat(C.glass, {
      metalness: 0.04,
      roughness: 0.03,
      coat: 1,
      coatRoughness: 0.02,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      envMapIntensity: 2.4,
      ...o,
    }),
  clear: (o) =>
    mat(0xffffff, {
      metalness: 0.02,
      roughness: 0.05,
      coat: 1,
      coatRoughness: 0.03,
      transparent: true,
      opacity: 0.13,
      depthWrite: false,
      envMapIntensity: 2.6,
      ...o,
    }),
};

/* ========================================================================== */
/*  外部 CAD 模型的材质                                                        */
/*                                                                            */
/*  tools/step2gltf.py 转出来的模型通篇只有一个中性灰材质，节点名是厂商编号，    */
/*  浏览器里就是一块灰橡皮泥，和程序化模型差了一整档。这里按元件型号换一个      */
/*  工程上说得通的材料，观感立刻回来，也才能跟着场景一起响应写实 / CAD 风格。   */
/*                                                                            */
/*  为什么不做零件分色：这类模型是「一个实体」，所有零件彼此焊在一起（把重合  */
/*  顶点合并后整块只剩一个连通体），节点名也没有零件语义，几何上无从判断哪里  */
/*  是螺钉、哪里是外壳 —— 硬拆只会得到随机上色。所以只换整机材质，不再分件。   */
/*                                                                            */
/*  注意：CAD 导出的网格没有 UV，程序化表面纹理采样不到，所以不带 grain ——     */
/*  质感靠金属度、粗糙度与清漆层表达。                                         */
/* ========================================================================== */
const EXTERNAL_MATERIALS = {
  // 唯一留存的外部模型：incoming/push_button.step 导出的绿色按钮
  // （节点名 Botao de Pulso Verde，实测 36 × 69 × 30 mm，与声明的
  //   Φ22 安装孔、整体 40 × 62 × 45 mm 基本吻合，且竖直方向本来就正确）
  push_button: () => M.plastic({ grain: undefined }), // 控制按钮：米白塑壳按钮座
  // 未知型号的兜底：通用电气设备的浅灰柜体涂装
  default: () => M.cabinet({ grain: undefined }),
};

/**
 * 取外部 glTF 模型的兜底材质，按元件 id 查表，查不到用通用柜体材质。
 *
 * 必须按 id 复用同一个实例：一个 glTF 整机往往有几十上百个 mesh，
 * 每个 mesh 现场 new 一份材质，draw call 与显存会随零件数线性膨胀；
 * 共享实例也是能被 disposeModel 一次性管住的前提（见 userData.shared）。
 */
const _externalCache = new Map();

export function externalMaterial(id) {
  const key = EXTERNAL_MATERIALS[id] ? id : 'default';
  if (!_externalCache.has(key)) {
    const m = EXTERNAL_MATERIALS[key]();
    m.userData.shared = true;
    _externalCache.set(key, m);
  }
  return _externalCache.get(key);
}

/* ========================================================================== */
/*  铭牌 / 标牌                                                               */
/*  Canvas 生成文字贴图，让设备具备真实产品的"标识感"                          */
/* ========================================================================== */
const _textCache = new Map();

export function textTexture(text, opt = {}) {
  if (!HAS_DOM) return null;
  const {
    w = 256,
    h = 96,
    bg = '#e7eaee',
    fg = '#1d232b',
    border = 'rgba(0,0,0,0.22)',
    font = 'bold 46px "PingFang SC", "Microsoft YaHei", Arial, sans-serif',
    key = '',
  } = opt;
  const ck = `${text}|${w}|${h}|${bg}|${fg}|${key}`;
  if (_textCache.has(ck)) return _textCache.get(ck);

  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = border;
  ctx.lineWidth = Math.max(3, w * 0.016);
  ctx.strokeRect(ctx.lineWidth / 2, ctx.lineWidth / 2, w - ctx.lineWidth, h - ctx.lineWidth);
  ctx.fillStyle = fg;
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w / 2, h / 2 + h * 0.02);

  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  _textCache.set(ck, tex);
  return tex;
}

/** 贴在设备正面的铭牌（Plane 默认朝 +Z） */
function nameplate(w, h, text, opt = {}) {
  const tex = textTexture(text, opt);
  if (!tex) return box(w, h, 0.012, mat(0xd8dde3, { metalness: 0.3, roughness: 0.5 }));
  const m = new THREE.MeshStandardMaterial({ map: tex, metalness: 0.22, roughness: 0.42 });
  m.userData.base = {
    color: 0xffffff,
    opacity: 1,
    transparent: false,
    emissive: 0x000000,
    emissiveIntensity: 1,
    depthWrite: true,
  };
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m);
  mesh.userData.decor = true; // 贴片不参与投影，避免自阴影条纹
  return mesh;
}

function grp(x = 0, y = 0, z = 0) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  return g;
}

function place(o, pos, rot) {
  if (pos) o.position.set(pos[0], pos[1], pos[2]);
  if (rot) o.rotation.set(rot[0], rot[1], rot[2]);
  return o;
}

/**
 * 按半径自适应分段数。
 * 固定 28 段对细小的螺钉够用，但对 1m 直径的瓷套就会看出明显棱面，
 * 照相机拉到近处尤其明显，所以按半径给分辨率。
 */
function segs(radius, min = 12) {
  const r = Math.abs(radius);
  if (r > 0.9) return 64;
  if (r > 0.5) return 48;
  if (r > 0.25) return 40;
  if (r > 0.1) return 28;
  return Math.max(min, 18);
}

function box(w, h, d, material, pos, rot) {
  return place(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material), pos, rot);
}

function cyl(rt, rb, h, material, pos, rot, seg) {
  const n = seg || segs(Math.max(Math.abs(rt), Math.abs(rb)));
  return place(new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, n), material), pos, rot);
}

function tube(r, h, material, pos, rot, seg) {
  const n = seg || segs(r);
  return place(new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, n, 1, true), material), pos, rot);
}

/** 圆环：管壁越粗，截面圆度越要够，否则电流互感器铁芯会露出多边形棱 */
function ring(r, t, material, pos, rot, arc = Math.PI * 2) {
  const radial = t > 0.06 ? 24 : t > 0.028 ? 16 : 12;
  const tubular = Math.abs(r) > 0.4 ? 72 : Math.abs(r) > 0.2 ? 56 : 44;
  return place(new THREE.Mesh(new THREE.TorusGeometry(r, t, radial, tubular, arc), material), pos, rot);
}

function ball(r, material, pos, seg) {
  const n = seg || (Math.abs(r) > 0.3 ? 32 : Math.abs(r) > 0.12 ? 26 : 20);
  return place(new THREE.Mesh(new THREE.SphereGeometry(r, n, Math.max(6, Math.round(n * 0.62))), material), pos);
}

/**
 * 回转体：把一条剖面折线绕 Y 轴旋转成形。
 *
 * 这是让一次设备「像工业件」的关键原语。固封极柱、瓷套、触头座、灭弧室管、
 * 熔断器管、套管——全是回转体，之前只能用「圆柱 + 若干圆环」拼：
 * 收腰弧面根本做不出来，圆柱与圆环的接缝还会露出来，一眼就是搭积木。
 * 用剖面旋转一次成型，轮廓连续、法线平滑。
 *
 * 两个用法要点：
 * 1. 要硬边就在同一坐标「重复取点」——LatheGeometry 会把零长线段当作折痕，
 *    肩部、台阶段才能保持锐利，否则法线会把直角抹圆。
 * 2. 端面半径不为 0 时自动补一个轴心点封成平端盖，否则端面敞开、能看到内部。
 *
 * @param {Array<[number, number]>} profile 剖面点 [半径, 高度]，沿轴向排列
 * @param {THREE.Material} material 材质
 * @param {number[]} [pos] 位置（回转轴位于模型原点）
 * @param {number[]} [rot] 旋转
 * @param {number} [seg] 环向分段数，默认按最大半径自适应
 */
function lathe(profile, material, pos, rot, seg) {
  const src = profile.map(([r, y]) => [Math.abs(r), y]);
  if (src[0][0] > 1e-4) src.unshift([0, src[0][1]]);
  if (src[src.length - 1][0] > 1e-4) src.push([0, src[src.length - 1][1]]);
  const maxR = src.reduce((m, p) => Math.max(m, p[0]), 0);
  const n = seg || segs(maxR);
  const v = src.map(([r, y]) => new THREE.Vector2(Math.max(r, 1e-4), y));
  return place(new THREE.Mesh(new THREE.LatheGeometry(v, n), material), pos, rot);
}

/**
 * 圆角箱体：用挤出几何一次成型。
 *
 * 之前是「三块方盒 + 四根圆柱」拼出来的，棱线处会露出拼接缝，
 * 而且顶面底板是直角，一眼就能看出是搭积木。
 * 挤出几何带倒角参数，四条竖棱是大圆角、上下缘是小倒角，
 * 轮廓连续、法线平滑，接近真实注塑 / 钣金外壳。
 */
function roundedBox(w, h, d, r, material, pos) {
  const b = Math.max(0.0008, Math.min(r * 0.55, d * 0.18, 0.035));
  const sw = Math.max(0.002, w - 2 * b);
  const sh = Math.max(0.002, h - 2 * b);
  const depth = Math.max(0.002, d - 2 * b);
  const rad = Math.max(0.0008, Math.min(r - b, sw / 2 - 0.001, sh / 2 - 0.001));

  const s = new THREE.Shape();
  const x0 = -sw / 2;
  const y0 = -sh / 2;
  s.moveTo(x0 + rad, y0);
  s.lineTo(x0 + sw - rad, y0);
  s.quadraticCurveTo(x0 + sw, y0, x0 + sw, y0 + rad);
  s.lineTo(x0 + sw, y0 + sh - rad);
  s.quadraticCurveTo(x0 + sw, y0 + sh, x0 + sw - rad, y0 + sh);
  s.lineTo(x0 + rad, y0 + sh);
  s.quadraticCurveTo(x0, y0 + sh, x0, y0 + sh - rad);
  s.lineTo(x0, y0 + rad);
  s.quadraticCurveTo(x0, y0, x0 + rad, y0);

  const geo = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelSize: b,
    bevelThickness: b,
    // 单段倒角：一圈 45° 斜面，正好让 outline() 的 30° 阈值能描出这道棱，
    // 透明外壳的轮廓线才不会因为倒角过平滑而消失
    bevelSegments: 1,
    curveSegments: 6,
  });
  geo.translate(0, 0, -depth / 2);
  geo.computeVertexNormals();
  return place(new THREE.Mesh(geo, material), pos);
}

/**
 * 倒角箱体：显式指定倒角尺寸，用于需要"方但棱边不割手"的钣金 / 注塑件。
 * 相比纯 BoxGeometry，强光下棱边不会出现一条生硬的白边。
 */
function chamferBox(w, h, d, c, material, pos, rot) {
  const k = Math.max(0.0008, Math.min(c, w * 0.2, h * 0.2, d * 0.2));
  const sw = Math.max(0.002, w - 2 * k);
  const sh = Math.max(0.002, h - 2 * k);
  const depth = Math.max(0.002, d - 2 * k);
  const s = new THREE.Shape();
  s.moveTo(-sw / 2, -sh / 2);
  s.lineTo(sw / 2, -sh / 2);
  s.lineTo(sw / 2, sh / 2);
  s.lineTo(-sw / 2, sh / 2);
  const geo = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelSize: k,
    bevelThickness: k,
    bevelSegments: 1,
    curveSegments: 1,
  });
  geo.translate(0, 0, -depth / 2);
  geo.computeVertexNormals();
  return place(new THREE.Mesh(geo, material), pos, rot);
}

/**
 * 支柱绝缘子：中心瓷柱 + 若干伞裙。
 *
 * 用回转剖面一次成型（原来是一根圆柱外面套九个圆锥台）——
 * 伞裙是从柱身连续"长"出来的收腰曲面，而不是套上去的圆环，
 * 强光下不会在接缝处露出一圈生硬的亮边，轮廓也才对得上实物瓷瓶。
 * 伞沿靠"同点重复"保住硬折边，不会被平滑法线抹圆。
 */
function postInsulator(h, discCount, rRod, rDisc, material) {
  const g = grp();
  const step = h / discCount;
  const profile = [[rRod, 0]];
  for (let i = 0; i < discCount; i += 1) {
    const y = step * i;
    profile.push([rRod, y + step * 0.1]);
    profile.push([rDisc, y + step * 0.3]);
    profile.push([rDisc, y + step * 0.44]); // 同点重复 → 伞沿硬边
    profile.push([rRod, y + step * 0.64]);
  }
  profile.push([rRod, h]);
  g.add(lathe(profile, material));
  g.add(cyl(rRod * 1.25, rRod * 1.4, 0.05, M.steel(), [0, 0.02, 0]));
  g.add(cyl(rRod * 1.25, rRod * 1.4, 0.05, M.steel(), [0, h - 0.02, 0]));
  return g;
}

/**
 * 碟形瓷套（避雷器、套管用）—— 伞裙更密、伞沿下垂。
 * 一次成型的回转剖面：伞裙从柱身连续长出，伞沿留一道薄硬边。
 */
function shedStack(h, count, rCore, rShed, material) {
  const g = grp();
  const step = h / count;
  const profile = [[rCore, 0]];
  for (let i = 0; i < count; i += 1) {
    const y = step * i;
    profile.push([rCore, y + step * 0.16]);
    profile.push([rShed, y + step * 0.44]);
    profile.push([rShed * 0.94, y + step * 0.56]); // 伞沿下垂的薄边
    profile.push([rCore, y + step * 0.84]);
  }
  profile.push([rCore, h]);
  g.add(lathe(profile, material));
  return g;
}

/** 触点组：静触点片 + 可动桥接片 */
function contactPair(material, pos, rot) {
  const g = grp();
  g.add(box(0.14, 0.02, 0.09, material, [-0.09, 0, 0]));
  g.add(box(0.14, 0.02, 0.09, material, [0.09, 0, 0]));
  place(g, pos, rot);
  return g;
}

/** 接地符号（三条递减横线） */
function groundSymbol(material, pos) {
  const g = grp();
  place(g, pos);
  g.add(box(0.34, 0.02, 0.02, material, [0, 0, 0]));
  g.add(box(0.22, 0.02, 0.02, material, [0, -0.06, 0]));
  g.add(box(0.1, 0.02, 0.02, material, [0, -0.12, 0]));
  return g;
}

/* ========================================================================== */
/*  制造细节                                                                  */
/*  这些特征占的屏幕面积很小，却是「这是一台真实设备」和                     */
/*  「这是一个方块」之间的全部差别。                                          */
/* ========================================================================== */

/** 百叶通风孔：一排横向百叶（配电柜、机箱散热口的标志性特征） */
function louvers(w, h, count, material, pos, rot) {
  const g = grp();
  const step = h / count;
  for (let i = 0; i < count; i += 1) {
    g.add(box(w, step * 0.32, step * 0.55, material, [0, -h / 2 + step * (i + 0.5), 0], [-0.42, 0, 0]));
  }
  place(g, pos, rot);
  return g;
}

/** 沉头螺钉：盘头 + 一字槽，机械紧固的视觉信号 */
function screw(r, material, pos, rot) {
  const g = grp();
  g.add(cyl(r, r * 0.9, r * 0.55, material));
  g.add(
    box(r * 1.5, r * 0.18, r * 0.24, material, [0, r * 0.28, 0], [0, Math.random() > 0.5 ? 0 : Math.PI / 2, 0])
  );
  place(g, pos, rot);
  return g;
}

/** 内嵌式门拉手（凹槽 + 横杆） */
function pullHandle(len, material, pos, rot) {
  const g = grp();
  g.add(box(len * 1.6, len * 0.46, len * 0.2, mat(0x1c2229, { metalness: 0.3, roughness: 0.7 })));
  g.add(box(len * 1.25, len * 0.17, len * 0.15, material, [0, 0, len * 0.09]));
  place(g, pos, rot);
  return g;
}

/** 铰链：销轴 + 三片铰链板 */
function hinge(h, material, pos, rot) {
  const g = grp();
  g.add(cyl(h * 0.055, h * 0.055, h, material));
  for (let i = 0; i < 3; i += 1) {
    g.add(box(h * 0.55, h * 0.2, h * 0.07, material, [h * 0.26, -h / 2 + h * (0.2 + i * 0.3), 0]));
  }
  place(g, pos, rot);
  return g;
}

/** 把 partId 写到整棵子树，便于结构高亮 */
function part(object, id) {
  object.userData.part = id;
  object.traverse((o) => {
    o.userData.part = id;
  });
  return object;
}

/** 给透明外壳加描边，视觉更清晰（只标记线本身，不影响被描边网格的投影） */
function outline(object, color = 0x8fb6d6, opacity = 0.5) {
  // CAD 风格下由全局深色边线统一接管轮廓，不再叠加彩色描边
  if (STYLE === 'cad') return object;
  object.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    // 实体外壳不描边：它们已经是不透明实心件，加彩色描边会像线框模型
    if (o.material && o.material.userData && o.material.userData.shell) return;
    const line = new THREE.LineSegments(
      new THREE.EdgesGeometry(o.geometry, 30),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity })
    );
    line.userData.decor = true;
    o.add(line);
  });
  return object;
}

/**
 * 标记附属件（导轨、安装支架、接地引线等）。
 * 附属件照常渲染，但不参与自动取景的包围盒计算，
 * 避免一段长导轨把设备主体"压小"。
 */
function aux(object) {
  object.userData.aux = true;
  object.traverse((o) => {
    o.userData.aux = true;
  });
  return object;
}

/**
 * 真实尺寸建模辅助。
 *
 * 各元件的外形尺寸按主流产品的公开样本以毫米（宽/高/深）给出，
 * 本函数返回「毫米 → 模型单位」的换算系数，使模型最大边等于 target。
 * 这样每个元件内部以及元件之间的**比例都与真实产品一致**，
 * 同时所有模型在场景中仍保持相近的视觉大小。
 */
function mmScale(realWhd, target = 3.0) {
  return target / Math.max(realWhd[0], realWhd[1], realWhd[2]);
}

/** 电流流动动画：沿一条直线路径移动的高亮小球 */
function flowDots(count, color, materialOptions = {}) {
  const dots = [];
  const g = grp();
  const m = mat(color, Object.assign(
    { metalness: 0, roughness: 0.2, emissive: color, emissiveIntensity: 1.6, transparent: true, opacity: 0.95 },
    materialOptions
  ));
  for (let i = 0; i < count; i += 1) {
    const s = ball(0.045, m.clone());
    s.userData.decor = true;
    dots.push(s);
    g.add(s);
  }
  g.userData.dots = dots;
  return g;
}

/* ========================================================================== */
/*  通用构件                                                                  */
/* ========================================================================== */

/** 三相接线端子（顶帽 + 螺栓） */
function terminalHead(width, material, capMaterial, pos) {
  const g = grp();
  g.add(box(width, 0.06, 0.22, material));
  g.add(cyl(0.05, 0.05, 0.08, capMaterial, [0, 0.06, 0]));
  g.add(box(0.02, 0.1, 0.02, capMaterial, [width / 2 - 0.04, 0.07, 0]));
  g.add(box(0.02, 0.1, 0.02, capMaterial, [-width / 2 + 0.04, 0.07, 0]));
  place(g, pos);
  return g;
}

/* ========================================================================== */
/*  1. 电力变压器                                                             */
/* ========================================================================== */
function buildTransformer() {
  const root = grp();
  const bodyMat = mat(0x4e5d55, { metalness: 0.45, roughness: 0.6 });

  // —— 油箱与器身 ——
  // 真实 1900×2100×1200mm：油箱按 2.6 宽 × 2.25 高 × 1.83 深（深宽比已是 0.70），
  // 侧挂散热器是最大宽度来源（±1.45），三项合成 2.9 : 3.2 : 1.83 ≈ 0.91 : 1 : 0.57
  const tank = grp();
  tank.add(roundedBox(2.6, 2.25, 1.83, 0.1, bodyMat, [0, 1.3, 0]));
  tank.add(box(2.65, 0.12, 1.79, M.steel(), [0, 0.06, 0]));
  tank.add(box(2.65, 0.1, 1.79, M.steel(), [0, 2.42, 0]));
  for (let i = 0; i < 7; i += 1) {
    tank.add(box(0.06, 2.2, 0.2, mat(0x59685e, { metalness: 0.5, roughness: 0.6, grain: 'grain', grainRepeat: 2 }), [-1.15 + i * 0.38, 1.3, 0.79]));
  }
  // 铭牌
  const plate = nameplate(0.68, 0.28, 'S11-M-1000/10', { w: 320, h: 130, font: 'bold 40px "PingFang SC", Arial, sans-serif' });
  plate.position.set(0, 1.62, 0.916);
  tank.add(plate);
  const plate2 = nameplate(0.5, 0.2, '1000kVA 10±5%/0.4kV', { w: 320, h: 120, bg: '#20262e', fg: '#cfd6de', font: 'bold 30px Arial, sans-serif' });
  plate2.position.set(0, 1.28, 0.916);
  tank.add(plate2);
  root.add(part(tank, 'tank'));

  // —— 铁芯与绕组（藏于油箱内，高亮时可见） ——
  const core = grp();
  const lamination = mat(0x707a86, { metalness: 0.85, roughness: 0.45 });
  for (let i = 0; i < 3; i += 1) {
    const x = -0.75 + i * 0.75;
    core.add(box(0.42, 1.6, 0.5, lamination, [x, 1.4, 0]));
    core.add(cyl(0.34, 0.34, 1.34, M.copper(), [x, 1.4, 0]));
    core.add(cyl(0.35, 0.35, 0.08, mat(0xd0a06a, { metalness: 0.85, roughness: 0.35 }), [x, 1.4, 0]));
  }
  core.add(box(2.15, 0.34, 0.5, lamination, [0, 2.28, 0]));
  core.add(box(2.15, 0.34, 0.5, lamination, [0, 0.52, 0]));
  root.add(part(core, 'core'));

  // —— 片式散热器 ——
  const radiator = grp();
  const finMat = mat(0x9aa7b2, { metalness: 0.75, roughness: 0.45 });
  [-1.0, 1.0].forEach((side) => {
    // 散热器紧贴油箱侧壁（箱宽 1.3 + 片厚 0.08 = 1.38，加上 0.07 间隙 → ±1.45 正好是总宽 2.9）
    const rad = grp(side * 1.37, 1.3, 0);
    // 上下两条集油管改为沿深度方向（与片束同长），不再向上/向下垂出油箱
    rad.add(cyl(0.09, 0.09, 0.95, finMat, [0, 0.95, 0], [Math.PI / 2, 0, 0]));
    rad.add(cyl(0.09, 0.09, 0.95, finMat, [0, -0.95, 0], [Math.PI / 2, 0, 0]));
    for (let i = 0; i < 9; i += 1) {
      const z = -0.42 + i * 0.105;
      rad.add(box(0.16, 1.9, 0.04, finMat, [0, 0, z]));
    }
    radiator.add(rad);
  });
  root.add(part(radiator, 'radiator'));

  // —— 储油柜 ——
  const conservator = grp(0, 2.78, -0.1);
  conservator.add(cyl(0.32, 0.32, 2.1, M.steel(), [0, 0, 0], [0, 0, Math.PI / 2]));
  conservator.add(ball(0.32, M.steel(), [-1.05, 0, 0]));
  conservator.add(ball(0.32, M.steel(), [1.05, 0, 0]));
  conservator.add(cyl(0.03, 0.03, 0.35, M.steel(), [0, -0.3, 0]));
  conservator.add(box(0.2, 0.16, 0.2, M.steel(), [-0.7, 0.34, 0]));
  root.add(part(conservator, 'conservator'));

  // —— 高压套管 ——
  const hv = grp();
  for (let i = 0; i < 3; i += 1) {
    const x = -0.8 + i * 0.8;
    const bush = grp(x, 2.42, 0.42);
    bush.add(shedStack(0.62, 5, 0.06, 0.155, M.porcelain()));
    bush.add(cyl(0.1, 0.1, 0.1, M.silver(), [0, -0.05, 0]));
    bush.add(terminalHead(0.42, M.copper(), M.silver(), [0, 0.66, 0]));
    bush.add(cyl(0.2, 0.2, 0.03, M.porcelain(), [0, 0.64, 0]));
    hv.add(bush);
  }
  root.add(part(hv, 'hv_bushing'));

  // —— 低压套管 ——
  const lv = grp();
  for (let i = 0; i < 3; i += 1) {
    const x = -0.7 + i * 0.7;
    const bush = grp(x, 2.42, -0.42);
    bush.add(shedStack(0.55, 4, 0.06, 0.14, mat(0xd8d5c8, { metalness: 0.05, roughness: 0.4 })));
    bush.add(terminalHead(0.36, M.copper(), M.silver(), [0, 0.6, 0]));
    lv.add(bush);
  }
  root.add(part(lv, 'lv_bushing'));

  // 呼吸器（细节装饰）
  root.add(cyl(0.09, 0.09, 0.5, M.glass({ opacity: 0.75, color: 0xbfd8e8 }), [-1.3, 2.6, 0.6]));

  const state = { on: true };
  const api = {
    root,
    hasToggle: true,
    toggleOff: '空载停运',
    toggleOn: '带负荷运行',
    setOn(on) {
      state.on = on;
    },
    update(t) {
      const k = state.on ? 0.5 + 0.5 * Math.sin(t * 3) : 0;
      core.traverse((o) => {
        if (o.isMesh && o.material.emissive) {
          o.material.emissive.setHex(state.on ? 0xff8a2b : 0x000000);
          o.material.emissiveIntensity = k * 0.35;
        }
      });
      hv.rotation.z = Math.sin(t * 1.2) * 0.002;
    },
  };
  api.setOn(true);
  return api;
}

/* ========================================================================== */
/*  2. 高压断路器（真空断路器，手车式）                                        */
/* ========================================================================== */
function buildBreaker() {
  const root = grp();
  const movingGroups = [];

  // ===== 真实尺寸：宽 620 × 高 700 × 深 660 mm =====
  // VS1-12 型户内手车式真空断路器本体，三相同心距 210mm（本体接近立方形）
  const K = mmScale([620, 700, 660], 2.6);
  const W = 620 * K;
  const H = 700 * K;
  const D = 660 * K;
  const PITCH = 210 * K; // 相间中心距
  const xPh = [-PITCH, 0, PITCH];
  const zPole = -D * 0.1; // 三相极柱所在深度

  // —— 手车底盘（带滚轮，可推进推出） ——
  const base = grp();
  base.add(box(W, 0.17, D * 0.86, M.zinc(), [0, 0.085, zPole * 0.4]));
  base.add(box(W * 0.96, 0.05, D * 0.8, M.steel(), [0, 0.19, zPole * 0.4]));
  [-1, 1].forEach((sx) => {
    [-1, 1].forEach((sz) => {
      base.add(
        cyl(0.065, 0.065, 0.055, M.bakelite(), [sx * (W / 2 - 0.2), 0.028, zPole * 0.4 + sz * D * 0.3], [Math.PI / 2, 0, 0])
      );
    });
  });
  root.add(part(base, 'base'));

  // —— 弹簧操动机构箱（位于手车前部） ——
  const mech = grp(0, 0, D * 0.27);
  mech.add(box(W * 0.86, 0.92, D * 0.32, mat(0x5c6a78, { metalness: 0.5, roughness: 0.5, grain: 'grain', grainRepeat: 3 }), [0, 0.72, 0]));
  mech.add(box(W * 0.7, 0.44, 0.03, mat(0x39424d, { metalness: 0.4, roughness: 0.6 }), [0, 0.78, D * 0.16]));
  // 分合闸指示牌（红=合闸，绿=分闸）
  const flagMat = mat(C.green, { emissive: C.green, emissiveIntensity: 0.4 });
  mech.add(box(0.22, 0.2, 0.025, flagMat, [-W * 0.2, 0.88, D * 0.165]));
  mech.add(box(0.22, 0.2, 0.025, mat(0x2b3138, { metalness: 0.3, roughness: 0.7 }), [W * 0.2, 0.88, D * 0.165]));
  // 手动分、合闸按钮
  mech.add(cyl(0.04, 0.04, 0.045, mat(C.green, { emissive: C.green, emissiveIntensity: 0.55 }), [0.16, 0.5, D * 0.165], [Math.PI / 2, 0, 0]));
  mech.add(cyl(0.04, 0.04, 0.045, mat(C.red, { emissive: C.red, emissiveIntensity: 0.55 }), [-0.16, 0.5, D * 0.165], [Math.PI / 2, 0, 0]));
  // 储能手柄
  mech.add(cyl(0.03, 0.03, 0.34, M.silver(), [W * 0.3, 0.72, D * 0.18], [0, 0, Math.PI / 2]));
  mech.add(cyl(0.06, 0.06, 0.12, mat(0xc0392b, { metalness: 0.3, roughness: 0.5 }), [W * 0.3 + 0.2, 0.72, D * 0.18], [0, 0, Math.PI / 2]));
  root.add(part(mech, 'mechanism'));

  // —— 三相固封极柱 + 上下出线座 + 前后触臂 ——
  const pole = grp();
  xPh.forEach((x) => {
    // 下出线座（铸铝件，圆角）
    pole.add(roundedBox(0.5, 0.3, 0.5, 0.05, mat(0x8d7a5f, { metalness: 0.26, roughness: 0.46, grain: 'grain' }), [x, 0.46, zPole]));
    pole.add(cyl(0.055, 0.055, 0.5, M.copper(), [x, 0.68, zPole]));
    // 固封极柱：环氧浇注回转体，一次成型（肩部重复取点 → 硬边；腰部平缓 → 收腰弧面）
    pole.add(lathe(
      [
        [0.150, 0.000], [0.150, 0.000],
        [0.198, 0.028], [0.224, 0.140], [0.232, 0.520],
        [0.226, 0.900], [0.206, 1.120], [0.206, 1.120],
        [0.172, 1.240], [0.140, 1.378], [0.140, 1.440],
      ],
      M.epoxy(), [x, 0.66, zPole]
    ));
    // 上出线座
    pole.add(roundedBox(0.5, 0.3, 0.5, 0.05, mat(0x8d7a5f, { metalness: 0.26, roughness: 0.46, grain: 'grain' }), [x, 2.28, zPole]));
    // 上下触臂（向后伸向静触头盒）
    [2.33, 0.44].forEach((y) => {
      pole.add(box(0.1, 0.1, D * 0.3, M.copper(), [x, y, zPole - D * 0.3]));
      pole.add(cyl(0.085, 0.085, 0.14, M.silver(), [x, y, zPole - D * 0.45], [Math.PI / 2, 0, 0]));
    });
  });
  root.add(part(pole, 'pole'));

  // —— 真空灭弧室（半透明，内部动静触头可见） ——
  const chamber = grp();
  const contacts = grp();
  xPh.forEach((x) => {
    const c = grp(x, 1.45, zPole);
    // 真空灭弧室瓷壳：中段收腰、两端鼓出 —— 真实灭弧室就是这种"鼓形"，
    // 一根等径圆柱看不出这个特征
    c.add(lathe(
      [
        [0.135, -0.33], [0.135, -0.27], [0.117, -0.2],
        [0.111, 0], [0.117, 0.2], [0.135, 0.27], [0.135, 0.33],
      ],
      M.porcelain({ shell: 0.26 })
    ));
    c.add(ring(0.135, 0.02, M.silver(), [0, 0.33, 0], [Math.PI / 2, 0, 0]));
    c.add(ring(0.135, 0.02, M.silver(), [0, -0.33, 0], [Math.PI / 2, 0, 0]));
    outline(c, 0x9fd8ff, 0.45);
    chamber.add(c);

    // 静触头（固定，接上出线）
    const st = grp(x, 1.45, zPole);
    st.add(cyl(0.05, 0.05, 0.34, M.copper(), [0, 0.24, 0]));
    st.add(cyl(0.095, 0.095, 0.06, M.silver(), [0, 0.04, 0]));
    contacts.add(st);

    // 动触头（可上下移动，接下出线）
    const mv = grp(x, 1.45, zPole);
    mv.add(cyl(0.05, 0.05, 0.34, M.copperBright(), [0, -0.22, 0]));
    mv.add(cyl(0.09, 0.09, 0.07, M.silver(), [0, -0.02, 0]));
    mv.userData.offset = -0.22;
    contacts.add(mv);
    movingGroups.push(mv);
  });
  root.add(part(chamber, 'chamber'));
  root.add(part(contacts, 'contacts'));

  // —— 顶部绝缘横梁与接线端子 ——
  const beam = grp();
  beam.add(box(W * 0.9, 0.13, 0.32, mat(0x9aa88f, { metalness: 0.15, roughness: 0.55, grain: 'grain' }), [0, 2.5, zPole]));
  root.add(part(beam, 'beam'));

  const terms = grp();
  xPh.forEach((x) => {
    terms.add(box(0.46, 0.05, 0.26, M.copperBright(), [x, 2.46, zPole]));
    terms.add(cyl(0.045, 0.045, 0.09, M.silver(), [x, 2.52, zPole]));
    terms.add(box(0.4, 0.05, 0.22, M.copper(), [x, 0.3, zPole]));
  });
  root.add(part(terms, 'terminals'));

  const state = { on: false };
  const api = {
    root,
    hasToggle: true,
    toggleOff: '分闸（断开）',
    toggleOn: '合闸（接通）',
    setOn(on) {
      state.on = on;
    },
    update(t) {
      // 动触头向上闭合（合闸）/ 向下分离（分闸）
      const target = state.on ? 1 : 0;
      movingGroups.forEach((g) => {
        g.userData.k = g.userData.k === undefined ? target : g.userData.k;
        g.userData.k += (target - g.userData.k) * 0.16;
        g.position.y = 1.33 + 0.18 * g.userData.k;
        // 合闸到位后的轻微弹跳
        if (g.userData.k > 0.94) g.position.y = 1.51 + Math.sin(t * 22) * 0.004;
      });
      // 分合闸指示：红=合闸，绿=分闸
      flagMat.emissive.setHex(state.on ? C.red : C.green);
      flagMat.emissiveIntensity = state.on ? 0.7 : 0.45;
    },
  };
  api.setOn(false);
  return api;
}

/* ========================================================================== */
/*  3. 隔离开关（三柱式）                                                     */
/* ========================================================================== */
function buildDisconnector() {
  const root = grp();
  const blades = [];

  // —— 槽钢底架：腹板 + 上下翼缘 + 横撑 + 地脚螺栓 + 接地端子 ——
  // 真实的隔离开关架在一副槽钢底架上，不是一个实心方箱。
  const base = grp();
  [-1, 1].forEach((sz) => {
    base.add(box(2.9, 0.1, 0.09, M.zinc(), [0, 0.07, sz * 0.36]));
    base.add(box(2.9, 0.025, 0.2, M.zinc(), [0, 0.132, sz * 0.36]));
    base.add(box(2.9, 0.025, 0.2, M.zinc(), [0, 0.012, sz * 0.36]));
  });
  [-1.15, 1.15].forEach((x) => {
    base.add(box(0.09, 0.1, 0.62, M.zinc(), [x, 0.07, 0]));
  });
  base.add(box(2.6, 0.055, 0.86, M.steel(), [0, 0.172, 0]));
  [[-1.28, -0.4], [1.28, -0.4], [-1.28, 0.4], [1.28, 0.4]].forEach(([x, z]) => {
    base.add(cyl(0.032, 0.032, 0.05, M.steel(), [x, 0.025, z]));
    base.add(cyl(0.05, 0.05, 0.012, M.steel(), [x, 0.055, z]));
  });
  // 接地端子：底架一角的铜鼻 + 螺栓
  base.add(box(0.16, 0.05, 0.16, M.copper(), [1.42, 0.2, 0]));
  base.add(cyl(0.03, 0.03, 0.08, M.silver(), [1.42, 0.25, 0]));
  root.add(part(base, 'base'));

  for (let i = 0; i < 3; i += 1) {
    const x = -0.85 + i * 0.85;

    // 静触头支柱
    // 真实 1350×1000×500mm：支柱绝缘子高 1.34（≈624mm），加上引弧角后静触头顶面 1.96，
    // 闸刀张开时刀尖约 2.19 —— 静态/动态总高都落在 2.146 目标附近
    const insA = grp(x, 0.26, -0.3);
    insA.add(postInsulator(1.34, 9, 0.075, 0.18, M.porcelain()));
    const sc = grp(0, 1.34, 0);
    // 静触头座
    sc.add(box(0.1, 0.06, 0.24, M.copperBright()));
    // 一对触指夹片（刀片插进去被它们夹住）
    [-1, 1].forEach((sz) => {
      sc.add(box(0.06, 0.34, 0.06, M.copperBright(), [0, 0.19, sz * 0.1]));
      // 触指压簧
      sc.add(cyl(0.024, 0.024, 0.1, M.steel(), [0, 0.1, sz * 0.14], [Math.PI / 2, 0, 0]));
      // 夹片前端的弧形引导口
      sc.add(cyl(0.035, 0.035, 0.062, M.copperBright(), [0, 0.36, sz * 0.1]));
      // 引弧角：向上外张的一对引弧棒
      sc.add(box(0.045, 0.17, 0.045, M.steel(), [0, 0.46, sz * 0.14], [0.45 * sz, 0, 0]));
    });
    insA.add(sc);
    root.add(part(insA, 'contact'));

    // 动触头（刀臂）支柱
    const insB = grp(x, 0.26, 0.3);
    insB.add(postInsulator(1.34, 9, 0.075, 0.18, M.porcelain()));
    root.add(part(insB, 'insulator'));

    const pivot = grp(0, 1.36, 0);
    // 转动轴与轴套
    pivot.add(cyl(0.07, 0.07, 0.18, M.copper(), [0, 0, 0], [Math.PI / 2, 0, 0]));
    pivot.add(cyl(0.085, 0.085, 0.05, M.steel(), [0, 0, 0.09], [Math.PI / 2, 0, 0]));

    // 刀臂：真实闸刀是双刀片，中间留缝，前端有夹持块
    const blade = grp(0, 0.03, -0.3);
    [-1, 1].forEach((sx) => {
      blade.add(box(0.028, 0.045, 0.62, M.copperBright(), [sx * 0.028, 0, 0]));
    });
    blade.add(box(0.09, 0.06, 0.15, M.copperBright(), [0, 0, -0.3]));
    blade.add(box(0.086, 0.05, 0.07, M.copperBright(), [0, 0, 0.29]));
    blade.add(cyl(0.022, 0.022, 0.1, M.steel(), [0, 0, 0.18], [Math.PI / 2, 0, 0]));
    pivot.add(blade);
    insB.add(pivot);
    part(pivot, 'blade');
    blades.push(pivot);
  }

  // —— 传动连杆 + 轴承座 + 操作手柄 + 分合位置指示 ——
  const linkage = grp();
  linkage.add(cyl(0.035, 0.035, 2.2, M.steel(), [0, 1.13, 0.42], [0, 0, Math.PI / 2]));
  // 传动轴两端的轴承座
  [-1.18, 1.18].forEach((x) => {
    linkage.add(box(0.14, 0.14, 0.1, M.zinc(), [x, 1.13, 0.42]));
    linkage.add(cyl(0.052, 0.052, 0.14, M.steel(), [x, 1.13, 0.42], [0, 0, Math.PI / 2]));
    linkage.add(box(0.1, 0.06, 0.16, M.zinc(), [x, 1.04, 0.42]));
  });
  // 每相一根竖拉杆连到刀臂
  blades.forEach((b, i) => {
    linkage.add(cyl(0.028, 0.028, 0.5, M.steel(), [-0.85 + i * 0.85, 1.37, 0.36], [0, 0, 0]));
    linkage.add(cyl(0.04, 0.04, 0.03, M.steel(), [-0.85 + i * 0.85, 1.14, 0.36]));
  });
  // 操作手柄（带绝缘握把）
  linkage.add(box(0.09, 0.3, 0.09, M.zinc(), [1.28, 1.75, 0.36]));
  linkage.add(cyl(0.045, 0.045, 0.16, mat(0x1f2429, { metalness: 0.1, roughness: 0.85 }), [1.28, 1.95, 0.36]));
  // 分合位置指示牌（红=合 / 绿=分）
  linkage.add(box(0.14, 0.18, 0.012, mat(C.green, { metalness: 0.2, roughness: 0.6 }), [1.02, 1.75, 0.42]));
  linkage.add(box(0.14, 0.18, 0.012, mat(0x2b3138, { metalness: 0.3, roughness: 0.7 }), [1.22, 1.75, 0.42]));
  root.add(part(linkage, 'base'));

  const state = { on: false };
  const api = {
    root,
    hasToggle: true,
    toggleOff: '分闸（有明显断开点）',
    toggleOn: '合闸（接通）',
    setOn(on) {
      state.on = on;
    },
    update() {
      const target = state.on ? 0 : 1;
      blades.forEach((b) => {
        b.userData.k = b.userData.k === undefined ? target : b.userData.k;
        b.userData.k += (target - b.userData.k) * 0.14;
        b.rotation.x = 0.86 * b.userData.k;
      });
    },
  };
  api.setOn(false);
  return api;
}

/* ========================================================================== */
/*  4. 电流互感器                                                             */
/* ========================================================================== */
function buildCT() {
  const root = grp();

  // 真实 Φ300 × 420mm：底座做成正方的 300×300 安装法兰（1.553 单位），
  // 于是回转体的 X 与 Z 由同一块法兰同时决定、必然相等 → 1.553 : 2.175 : 1.553 = 0.71 : 1 : 0.71
  const base = grp();
  // 安装底板：矩形底板 + 四角安装孔 + 接地端子 + 支柱绝缘子
  base.add(box(1.553, 0.1, 1.553, M.zinc(), [0, 0.05, 0]));
  base.add(box(1.3, 0.05, 1.3, M.steel(), [0, 0.115, 0]));
  [-1, 1].forEach((sx) => {
    [-1, 1].forEach((sz) => {
      base.add(cyl(0.05, 0.05, 0.13, mat(0x1a1f26, { metalness: 0.2, roughness: 0.9 }), [sx * 0.58, 0.05, sz * 0.58]));
    });
  });
  base.add(postInsulator(0.42, 3, 0.11, 0.22, M.porcelain()).translateY(0.14));
  // 接地端子：一次侧 P2、二次侧 S2 都要在此接地
  base.add(box(0.16, 0.05, 0.16, M.copper(), [0.56, 0.2, -0.56]));
  base.add(cyl(0.028, 0.028, 0.08, M.silver(), [0.56, 0.25, -0.56]));
  root.add(part(base, 'base'));

  // 环形铁芯（环氧浇注体）——外径 Φ1.50（≈Φ290），窗口 Φ0.70。
  // 上下缘做出分型凸缘：浇注件的分模线是它最好认的特征之一。
  const coreGroup = grp(0, 1.05, 0);
  coreGroup.add(ring(0.55, 0.2, M.epoxy(), [0, 0, 0], [Math.PI / 2, 0, 0]));
  [0.2, -0.2].forEach((y) => {
    coreGroup.add(cyl(0.775, 0.75, 0.045, M.epoxy(), [0, y, 0]));
  });
  // 浇注体轮缘上的型号铭牌
  const ctTag = nameplate(0.46, 0.2, 'AKH-0.66', { w: 256, h: 112, font: 'bold 52px Arial, sans-serif' });
  ctTag.position.set(0, 0.48, 0.79);
  root.add(ctTag);
  // 内部铁芯（剖视可见）
  coreGroup.add(ring(0.55, 0.1, mat(0x6a7480, { metalness: 0.9, roughness: 0.4 }), [0, 0, 0], [Math.PI / 2, 0, 0]));
  // 二次绕组（铜线圈，上下露出浇注体便于观察）
  for (let i = 0; i < 26; i += 1) {
    const a = (i / 26) * Math.PI * 2;
    const r = 0.55;
    coreGroup.add(cyl(0.03, 0.03, 0.46, M.copper(), [Math.cos(a) * r, 0, Math.sin(a) * r], null, 8));
  }
  root.add(part(coreGroup, 'core'));

  // 一次导体（穿心铜排）
  const primary = grp();
  primary.add(box(0.22, 1.9, 0.1, M.copperBright(), [0, 1.05, 0]));
  primary.add(box(0.6, 0.06, 0.26, M.copper(), [0, 2.05, 0]));
  primary.add(cyl(0.05, 0.05, 0.1, M.silver(), [0, 2.12, 0]));
  primary.add(box(0.6, 0.06, 0.26, M.copper(), [0, 0.16, 0]));
  root.add(part(primary, 'primary'));

  // 二次接线端子盒（贴在浇注体轮缘上，整体收进 Φ 内，最外缘 x=0.775 与法兰边齐平）
  const secondary = grp(0.46, 1.05, 0);
  secondary.add(box(0.33, 0.36, 0.44, M.bakelite(), [0.15, 0, 0]));
  for (let i = 0; i < 2; i += 1) {
    for (let j = 0; j < 2; j += 1) {
      secondary.add(cyl(0.045, 0.045, 0.06, M.silver(), [0.09 + j * 0.12, 0.2, -0.12 + i * 0.24]));
    }
  }
  secondary.add(cyl(0.03, 0.03, 0.5, mat(0x2f3b46, { metalness: 0.2, roughness: 0.8 }), [0.15, -0.28, 0]));
  root.add(part(secondary, 'secondary'));

  // 电流流动粒子
  const flow = flowDots(6, 0x7ef0ff);
  root.add(flow);

  const state = { on: true };
  const api = {
    root,
    hasToggle: true,
    toggleOff: '一次侧无电流',
    toggleOn: '一次侧有电流',
    setOn(on) {
      state.on = on;
    },
    update(t) {
      flow.visible = state.on;
      flow.userData.dots.forEach((d, i) => {
        const k = ((t * 0.45 + i / flow.userData.dots.length) % 1);
        d.position.set(0, 0.2 + k * 1.8, 0);
        d.material.opacity = state.on ? 0.35 + 0.65 * Math.sin(k * Math.PI) : 0;
      });
      // 二次电流同步闪烁
      secondary.children.forEach((c) => {
        if (c.isMesh && c.material.emissive) {
          c.material.emissive.setHex(state.on ? 0x2b6e8f : 0x000000);
          c.material.emissiveIntensity = state.on ? 0.25 : 0;
        }
      });
    },
  };
  api.setOn(true);
  return api;
}

/* ========================================================================== */
/*  5. 电压互感器                                                             */
/* ========================================================================== */
function buildPT() {
  const root = grp();

  // ===== 真实尺寸：宽 320 × 高 600 × 深 320 mm =====
  // JDZ-10 型环氧浇注式电压互感器：细高的浇注体 + 顶部一次套管 + 前侧二次端子盒
  const K = mmScale([320, 600, 320], 2.4);
  const W = 320 * K;
  const H = 600 * K;
  const D = 320 * K;

  // —— 安装底座：底板 + 安装孔 + 接地端子 ——
  const base = grp();
  base.add(box(W, 0.12, D, M.zinc(), [0, 0.06, 0]));
  base.add(box(W * 0.94, 0.06, D * 0.94, M.steel(), [0, 0.15, 0]));
  [-1, 1].forEach((sx) => {
    [-1, 1].forEach((sz) => {
      base.add(cyl(0.04, 0.04, 0.05, M.silver(), [sx * W * 0.34, 0.17, sz * D * 0.34]));
    });
  });
  // 接地端子：二次侧 S2 与外壳接地
  base.add(box(0.15, 0.05, 0.15, M.copper(), [W * 0.42, 0.2, -D * 0.42]));
  base.add(cyl(0.026, 0.026, 0.08, M.silver(), [W * 0.42, 0.25, -D * 0.42]));
  root.add(part(base, 'base'));

  // —— 一次绕组环氧浇注体 + 顶部一次套管 ——
  // 浇注体是带圆角的整体浇注件，表面还有几道横向爬电裙边，
  // 不是一个直角方箱。
  const primary = grp();
  primary.add(roundedBox(W * 0.6, 1.42, D * 0.6, 0.075, M.epoxy(), [0, 0.92, 0]));
  primary.add(roundedBox(W * 0.68, 0.08, D * 0.68, 0.03, M.epoxy(), [0, 0.24, 0]));
  primary.add(roundedBox(W * 0.64, 0.08, D * 0.64, 0.03, M.epoxy(), [0, 1.6, 0]));
  [0.62, 0.92, 1.22].forEach((y) => {
    primary.add(box(W * 0.635, 0.035, D * 0.635, M.epoxy(), [0, y, 0]));
  });
  // 浇注体正面的型号铭牌
  const ptTag = nameplate(W * 0.42, 0.17, 'JDZ-10', { w: 224, h: 96 });
  ptTag.position.set(0, 1.28, D * 0.3 + 0.02);
  root.add(ptTag);
  outline(primary, 0x9e7350, 0.22);
  // 一次套管（瓷套，向上引出）
  const bushing = shedStack(0.66, 5, 0.07, 0.15, M.porcelain());
  bushing.position.set(0, 1.66, 0);
  primary.add(bushing);
  // 套管顶部：导电杆 + 接线板 + 螺母垫片
  primary.add(cyl(0.085, 0.085, 0.12, M.silver(), [0, 2.3, 0]));
  primary.add(box(0.62, 0.055, 0.2, M.copperBright(), [0, 2.36, 0]));
  [-0.26, 0.26].forEach((x) => {
    primary.add(cyl(0.095, 0.095, 0.045, M.silver(), [x, 2.38, 0]));
    primary.add(cyl(0.128, 0.128, 0.018, M.silver(), [x, 2.41, 0]));
    primary.add(cyl(0.072, 0.072, 0.05, M.silver(), [x, 2.445, 0]));
  });
  root.add(part(primary, 'primary'));

  // —— 内部铁芯与一、二次绕组（剖视可见） ——
  const core = grp(0, 1.0, 0);
  const lam = mat(0x6f7984, { metalness: 0.9, roughness: 0.4 });
  core.add(box(0.42, 0.62, 0.34, lam, [0, 0, 0]));
  core.add(cyl(0.2, 0.2, 0.56, M.copper(), [0, 0, 0]));
  core.add(cyl(0.16, 0.16, 0.6, lam, [0, 0, 0]));
  core.add(cyl(0.225, 0.225, 0.05, M.copperBright(), [0, 0.26, 0]));
  core.add(cyl(0.225, 0.225, 0.05, M.copperBright(), [0, -0.26, 0]));
  core.add(box(0.52, 0.045, 0.42, lam, [0, 0.33, 0]));
  core.add(box(0.52, 0.045, 0.42, lam, [0, -0.33, 0]));
  outline(core, 0x88a8c0, 0.2);
  root.add(part(core, 'core'));

  // —— 二次接线端子盒（前侧） ——
  const secondary = grp(0, 0.72, D * 0.34);
  secondary.add(box(0.62, 0.44, 0.3, M.bakelite(), [0, 0, 0]));
  secondary.add(box(0.56, 0.1, 0.02, mat(0xd8dde3, { metalness: 0.2, roughness: 0.6 }), [0, 0.14, 0.16]));
  for (let i = 0; i < 3; i += 1) {
    [-1, 1].forEach((s) => {
      secondary.add(cyl(0.032, 0.032, 0.05, M.silver(), [s * 0.18, 0.1 - i * 0.13, 0.16], [Math.PI / 2, 0, 0]));
    });
  }
  root.add(part(secondary, 'secondary'));

  const flow = flowDots(5, 0x9d7bff);
  root.add(flow);

  const state = { on: true };
  const api = {
    root,
    hasToggle: true,
    toggleOff: '母线失压',
    toggleOn: '母线带电',
    setOn(on) {
      state.on = on;
    },
    update(t) {
      flow.visible = state.on;
      flow.userData.dots.forEach((d, i) => {
        const k = (t * 0.5 + i / flow.userData.dots.length) % 1;
        d.position.set(0, 1.4 + k * 1.0, 0);
        d.material.opacity = state.on ? 0.3 + 0.7 * Math.sin(k * Math.PI) : 0;
      });
      core.children.forEach((c) => {
        if (c.isMesh && c.material.emissive) {
          c.material.emissive.setHex(state.on ? 0x7c3aed : 0x000000);
          c.material.emissiveIntensity = state.on ? 0.18 : 0;
        }
      });
    },
  };
  api.setOn(true);
  return api;
}

/* ========================================================================== */
/*  6. 氧化锌避雷器                                                           */
/* ========================================================================== */
function buildArrester() {
  const root = grp();

  // 真实 Φ300 × 640mm：底座与伞裙外径都放大到 Φ1.12（=300mm 当量），
  // 于是 X = Z = 1.12 与总高 2.39 之比 = 0.469 : 1 : 0.469
  const base = grp();
  base.add(cyl(0.51, 0.56, 0.14, M.zinc(), [0, 0.07, 0]));
  for (let i = 0; i < 4; i += 1) {
    const a = Math.PI / 4 + (i / 4) * Math.PI * 2;
    base.add(cyl(0.05, 0.05, 0.05, M.silver(), [Math.cos(a) * 0.39, 0.16, Math.sin(a) * 0.39]));
    // 垫片 + 地脚安装孔
    base.add(cyl(0.062, 0.062, 0.014, M.silver(), [Math.cos(a) * 0.39, 0.192, Math.sin(a) * 0.39]));
    base.add(cyl(0.032, 0.032, 0.1, mat(0x1a1f26, { metalness: 0.2, roughness: 0.9 }), [Math.cos(a) * 0.46, 0.07, Math.sin(a) * 0.46]));
  }
  // 压力释放口：避雷器内部故障时的定向泄压通道
  base.add(cyl(0.075, 0.075, 0.03, mat(0x2b3138, { metalness: 0.4, roughness: 0.7 }), [0, 0.02, 0.52], [Math.PI / 2, 0, 0]));
  // 接地端子
  base.add(box(0.16, 0.045, 0.16, M.copper(), [0.5, 0.16, -0.34]));
  base.add(cyl(0.03, 0.03, 0.09, M.silver(), [0.5, 0.2, -0.34]));
  root.add(part(base, 'ground'));

  // 复合外套 / 瓷套（伞裙外径 Φ1.12）
  const housing = grp(0, 0.14, 0);
  housing.add(shedStack(2.0, 12, 0.24, 0.56, M.silicone()));
  housing.add(cyl(0.2, 0.24, 0.12, M.silicone(), [0, 0.02, 0]));
  outline(housing, 0x8fa3b5, 0.25);
  root.add(part(housing, 'housing'));

  // 复合外套上的型号铭牌
  const aTag = nameplate(0.5, 0.22, 'YH5WS-17', { w: 256, h: 112, font: 'bold 46px Arial, sans-serif' });
  aTag.position.set(0, 1.5, 0.58);
  root.add(aTag);

  // 氧化锌阀片组（内部，剖视可见）
  const element = grp(0, 1.14, 0);
  for (let i = 0; i < 16; i += 1) {
    element.add(cyl(0.19, 0.19, 0.1, mat(0x2b3038, { metalness: 0.6, roughness: 0.7 }), [0, -0.9 + i * 0.12, 0]));
  }
  element.add(cyl(0.21, 0.21, 0.06, M.silver(), [0, 1.02, 0]));
  element.add(cyl(0.21, 0.21, 0.06, M.silver(), [0, -1.02, 0]));
  root.add(part(element, 'element'));

  // 高压接线端子：导电板 + 两侧螺栓（带垫片与螺母）
  const terminal = grp(0, 2.2, 0);
  terminal.add(cyl(0.2, 0.22, 0.1, M.silver(), [0, 0, 0]));
  terminal.add(box(0.8, 0.06, 0.24, M.copperBright(), [0, 0.08, 0]));
  [-0.34, 0.34].forEach((x) => {
    terminal.add(cyl(0.05, 0.05, 0.1, M.silver(), [x, 0.14, 0]));
    terminal.add(cyl(0.075, 0.075, 0.016, M.silver(), [x, 0.196, 0]));
    terminal.add(cyl(0.045, 0.045, 0.04, M.silver(), [x, 0.222, 0]));
  });
  root.add(part(terminal, 'terminal'));

  // 接线端子旁的带电标识（高压危险的视觉提示）
  const warn = nameplate(0.2, 0.2, '⚡', { w: 96, h: 96, bg: '#e8b93c', fg: '#1a1f26', border: 'rgba(0,0,0,0.4)' });
  warn.position.set(-0.52, 2.2, 0);
  warn.rotation.y = -Math.PI / 2;
  root.add(warn);

  // 接地引下线 + 接地符号（图示附件：标记 aux 不参与主体尺寸）。
  // 原来的引下线与符号画在设备底面以下（y 到 −0.94），scene.js 按整体包围盒坐落时
  // 会把整台避雷器抬高悬空；现在改成从底座边缘水平引出的接地扁钢 + 贴地的接地符号，
  // 最低点 y = 0.04，不再超出设备底面。
  const groundMat = mat(0x9ab52f, { metalness: 0.4, roughness: 0.6 });
  const ground = grp();
  ground.add(box(0.3, 0.03, 0.03, groundMat, [0.72, 0.09, 0.3]));
  ground.add(groundSymbol(groundMat, [0.72, 0.17, 0.3]));
  // 雷击动作计数器：串在接地引下线里，避雷器每动作一次跳一个数
  ground.add(box(0.24, 0.17, 0.16, mat(0x2b3138, { metalness: 0.35, roughness: 0.6 }), [0.62, 0.32, 0]));
  ground.add(cyl(0.055, 0.055, 0.02, mat(0xd8dde3, { metalness: 0.2, roughness: 0.35 }), [0.62, 0.32, 0.09], [Math.PI / 2, 0, 0]));
  ground.add(cyl(0.02, 0.02, 0.18, M.copper(), [0.62, 0.16, 0]));
  ground.add(cyl(0.02, 0.02, 0.16, M.copper(), [0.62, 0.46, 0]));
  root.add(aux(part(ground, 'ground')));

  const state = { on: false };
  const api = {
    root,
    hasToggle: true,
    toggleOff: '正常运行',
    toggleOn: '过电压动作（泄放）',
    setOn(on) {
      state.on = on;
    },
    update(t) {
      const k = state.on ? 0.5 + 0.5 * Math.sin(t * 14) : 0;
      element.children.forEach((c) => {
        if (c.isMesh && c.material.emissive) {
          c.material.emissive.setHex(state.on ? 0x38bdf8 : 0x000000);
          c.material.emissiveIntensity = k * 1.1;
        }
      });
      housing.children.forEach((c) => {
        if (c.isMesh && c.material.emissive) {
          c.material.emissive.setHex(state.on ? 0x38bdf8 : 0x000000);
          c.material.emissiveIntensity = k * 0.25;
        }
      });
    },
  };
  api.setOn(false);
  return api;
}

/* ========================================================================== */
/*  7. 母线（三相汇流排）                                                     */
/* ========================================================================== */
function buildBusbar() {
  const root = grp();
  const bars = [];
  const sleeves = [];
  const dotGroups = [];

  // ===== 真实尺寸：宽 1000 × 高 620 × 深 80 mm =====
  // 三相矩形硬铜排 TMY-3×(100×10)：竖放、相间中心距 220mm，两端由支柱绝缘子支撑。
  // 深度只有 80mm —— 底架、绝缘子伞裙、母线夹全都压在这个厚度以内，
  // 这正是原来那个版本最深超到 147mm（+83%）的地方。
  const K = mmScale([1000, 620, 80], 3.0);
  const L = 1000 * K;
  const PITCH = 220 * K; // 相间中心距
  const BH = 100 * K; // 母排高（竖放时取长边竖直）
  const BT = 10 * K; // 母排厚
  const DMAX = 80 * K; // 允许的最大深度 = 声明深度
  const y0 = 0.2 + BH * 0.5;
  const yOf = (i) => y0 + i * PITCH;

  // —— 槽钢底架 + 支柱绝缘子 + 母线夹 ——
  const support = grp();
  [-1, 1].forEach((s) => {
    const x = s * L * 0.33;

    // 底架：翼板 + 立筋 + 四个地脚螺栓（原来只有一块光板）
    support.add(box(0.3, 0.05, DMAX, M.zinc(), [x, 0.025, 0]));
    support.add(box(0.09, 0.12, DMAX * 0.8, M.zinc(), [x, 0.11, 0]));
    [-1, 1].forEach((sx) => {
      [-1, 1].forEach((sz) => {
        support.add(cyl(0.02, 0.02, 0.028, M.steel(), [x + sx * 0.11, 0.064, sz * (DMAX / 2 - 0.035)]));
      });
    });

    [0, 1, 2].forEach((i) => {
      const yc = yOf(i);
      const topY = yc + BH * 0.5;
      const botY = yc - BH * 0.5;

      // 支柱绝缘子：伞裙外径也压在深度以内
      const post = postInsulator(yc - BH * 0.5 - 0.16, 3, 0.05, 0.108, M.porcelain());
      post.position.set(x, 0.17, 0);
      support.add(post);

      // 母线夹：上下夹板 + 两条贯穿螺栓（真实 MZJ 型母线夹就是这个样子）
      support.add(box(0.24, 0.034, DMAX * 0.62, M.zinc(), [x, topY + 0.017, 0]));
      support.add(box(0.2, 0.028, DMAX * 0.55, M.zinc(), [x, botY - 0.014, 0]));
      [-1, 1].forEach((sz) => {
        support.add(cyl(0.022, 0.022, BH + 0.14, M.silver(), [x, yc, sz * DMAX * 0.22]));
        support.add(cyl(0.04, 0.04, 0.02, M.silver(), [x, topY + 0.042, sz * DMAX * 0.22]));
        support.add(cyl(0.04, 0.04, 0.02, M.silver(), [x, botY - 0.03, sz * DMAX * 0.22]));
      });
    });
  });
  root.add(part(support, 'support'));

  // —— 三相母排：铜排本体 + 相色热缩套管 + 端部裸铜搭接段 ——
  // 真实铜排本色是紫铜，A/B/C 相靠热缩套管区分，端头留出裸铜做接触面。
  const barGroup = grp();
  [0, 1, 2].forEach((i) => {
    const y = yOf(i);

    const bar = chamferBox(L, BH, BT, BT * 0.4, M.copperBright(), [0, y, 0]);
    barGroup.add(bar);
    bars.push(bar);

    const sleeve = box(
      L * 0.66,
      BH + BT * 0.6,
      BT * 1.7,
      mat(PHASE_COLORS[i], {
        metalness: 0.08,
        roughness: 0.6,
        grain: 'grain',
        grainRepeat: 3,
        emissive: PHASE_COLORS[i],
        emissiveIntensity: 0,
      }),
      [0, y, 0]
    );
    barGroup.add(sleeve);
    sleeves.push(sleeve);

    // 端部搭接孔：每端两个 Φ12，穿透铜排厚度
    [-1, 1].forEach((sx) => {
      [-1, 1].forEach((sy) => {
        barGroup.add(
          cyl(6 * K, 6 * K, BT * 1.4, mat(0x14181d, { metalness: 0.2, roughness: 0.9 }),
            [sx * (L * 0.5 - 0.07), y + sy * BH * 0.26, 0], [Math.PI / 2, 0, 0])
        );
      });
    });

    const flow = flowDots(14, PHASE_COLORS[i]);
    root.add(flow);
    dotGroups.push({ flow, y });
  });
  root.add(part(barGroup, 'bar'));

  // —— 分支引下线与出线接线端子 ——
  const branch = grp();
  [0, 1, 2].forEach((i) => {
    const x = -PITCH * 0.5 + i * PITCH * 0.5;
    branch.add(box(BT * 1.7, yOf(i) - 0.22, DMAX * 0.3, mat(PHASE_COLORS[i], { metalness: 0.1, roughness: 0.62 }), [x, (yOf(i) + 0.22) / 2, 0]));
    branch.add(box(0.16, 0.05, DMAX * 0.42, M.copperBright(), [x, 0.19, 0]));
    branch.add(box(0.09, 0.2, DMAX * 0.34, mat(0xcfd3d8, { metalness: 0.1, roughness: 0.55, grain: 'grain' }), [x, 0.1, 0]));
    [-1, 1].forEach((sx) => {
      branch.add(cyl(0.016, 0.016, 0.03, M.silver(), [x + sx * 0.045, 0.2, 0]));
    });
  });
  root.add(part(branch, 'clamp'));

  const state = { on: true };
  const api = {
    root,
    hasToggle: true,
    toggleOff: '母线失电',
    toggleOn: '母线带电',
    setOn(on) {
      state.on = on;
    },
    update(t) {
      dotGroups.forEach(({ flow, y }) => {
        flow.visible = state.on;
        flow.userData.dots.forEach((d, i) => {
          const k = (t * 0.5 + i / flow.userData.dots.length) % 1;
          d.position.set(-L / 2 + k * L, y, 0);
          d.material.opacity = state.on ? 0.3 + 0.7 * Math.sin(k * Math.PI) : 0;
        });
      });
      const glow = state.on ? 0.22 + 0.12 * Math.sin(t * 3) : 0;
      sleeves.forEach((s) => {
        s.material.emissiveIntensity = glow;
      });
      bars.forEach((b) => {
        b.material.emissive.setHex(state.on ? 0x5a3210 : 0x000000);
        b.material.emissiveIntensity = glow * 0.5;
      });
    },
  };
  api.setOn(true);
  return api;
}

/* ========================================================================== */
/*  8. 并联电力电容器                                                         */
/* ========================================================================== */
function buildCapacitor() {
  const root = grp();

  const insulators = grp();
  [-1.1, 0, 1.1].forEach((x) => {
    insulators.add(postInsulator(0.32, 3, 0.11, 0.24, M.porcelain()).translateX(x));
  });
  root.add(part(insulators, 'insulator'));

  const rack = grp();
  const steel = mat(0x8e99a6, { metalness: 0.8, roughness: 0.45 });
  rack.add(box(2.9, 0.1, 1.2, steel, [0, 0.37, 0]));
  rack.add(box(0.1, 1.4, 0.1, steel, [-1.3, 1.05, -0.5]));
  rack.add(box(0.1, 1.4, 0.1, steel, [1.3, 1.05, -0.5]));
  rack.add(box(0.1, 1.4, 0.1, steel, [-1.3, 1.05, 0.5]));
  rack.add(box(0.1, 1.4, 0.1, steel, [1.3, 1.05, 0.5]));
  rack.add(box(2.9, 0.08, 0.1, steel, [0, 1.72, -0.5]));
  rack.add(box(2.9, 0.08, 0.1, steel, [0, 1.72, 0.5]));
  rack.add(box(2.9, 0.08, 0.1, steel, [0, 1.05, -0.5]));
  rack.add(box(2.9, 0.08, 0.1, steel, [0, 1.05, 0.5]));
  root.add(part(rack, 'rack'));

  // 电容器单元（立式圆罐）
  const cans = grp();
  const canMat = mat(0x5f6b78, { metalness: 0.6, roughness: 0.45 });
  [0.75, 1.35].forEach((y, layer) => {
    for (let i = 0; i < 3; i += 1) {
      const x = -0.85 + i * 0.85;
      const can = grp(x, y, layer === 0 ? -0.25 : 0.25);
      can.add(cyl(0.22, 0.22, 0.55, canMat));
      can.add(cyl(0.235, 0.235, 0.05, mat(0x8d99a6, { metalness: 0.7, roughness: 0.4 }), [0, 0.29, 0]));
      can.add(cyl(0.235, 0.235, 0.05, mat(0x8d99a6, { metalness: 0.7, roughness: 0.4 }), [0, -0.29, 0]));
      can.add(cyl(0.06, 0.06, 0.12, M.porcelain(), [0, 0.37, 0]));
      cans.add(can);
    }
  });
  root.add(part(cans, 'cans'));

  // 母线连接铜排 + 放电线圈
  const wiring = grp();
  wiring.add(box(2.6, 0.05, 0.14, M.copperBright(), [0, 1.72, -0.42]));
  wiring.add(box(2.6, 0.05, 0.14, M.copperBright(), [0, 1.72, 0.42]));
  const coil = grp(-1.15, 2.05, 0);
  coil.add(cyl(0.16, 0.16, 0.34, mat(0x3a4550, { metalness: 0.5, roughness: 0.55 })));
  for (let i = 0; i < 8; i += 1) coil.add(ring(0.165, 0.012, M.copper(), [0, -0.14 + i * 0.04, 0], [Math.PI / 2, 0, 0]));
  wiring.add(coil);
  root.add(part(wiring, 'discharge'));

  const state = { on: false };
  const api = {
    root,
    hasToggle: true,
    toggleOff: '电容器组退出',
    toggleOn: '电容器组投入',
    setOn(on) {
      state.on = on;
    },
    update(t) {
      const k = state.on ? 0.25 + 0.2 * Math.sin(t * 3.5) : 0;
      cans.children.forEach((can) => {
        can.children[0].material.emissive.setHex(state.on ? 0x2f9e6a : 0x000000);
        can.children[0].material.emissiveIntensity = k;
      });
      coil.children.forEach((c) => {
        if (c.isMesh && c.material.emissive) {
          c.material.emissive.setHex(state.on ? 0x2f9e6a : 0x000000);
          c.material.emissiveIntensity = k * 0.9;
        }
      });
    },
  };
  api.setOn(false);
  return api;
}

/* ========================================================================== */
/*  9. 高压开关柜（剖视）                                                     */
/* ========================================================================== */
function buildSwitchgear() {
  const root = grp();

  // ===== 真实尺寸：宽 800 × 高 2300 × 深 1500 mm =====
  // KYN28A-12 中置式铠装移开式开关柜。柜内自下而上、自后向前分为四个隔室：
  // 电缆室（后下）· 母线室（后上）· 手车室（前中）· 继电器仪表室（前上）
  const K = mmScale([800, 2300, 1500], 3.0);
  const W = 800 * K;
  const H = 2300 * K;
  const D = 1500 * K;
  const T = 0.032; // 柜体钢板厚度
  const zMid = -0.04; // 前后隔室分界
  const yBusFloor = 1500 * K; // 母线室底面（即电缆室顶面）
  const yTruckFloor = 950 * K; // 手车室底面
  const yPanelFloor = 1950 * K; // 仪表室底面（即手车室顶面）
  const hPanel = H - yPanelFloor; // 仪表室净高（约 350mm）
  const dzF = D / 2 - zMid; // 前隔室进深
  const dzR = zMid + D / 2; // 后隔室进深
  const xPh = [-0.28, 0, 0.28]; // 三相同心距 ≈215mm
  const shell = mat(0x59677a, { metalness: 0.55, roughness: 0.5 });
  const dark = mat(0x3d4854, { metalness: 0.5, roughness: 0.6 });
  const phaseMat = (i) => mat(PHASE_COLORS[i], { metalness: 0.85, roughness: 0.3 });
  const busY = [2.52, 2.72, 2.92]; // 三相主母线层高，相间距 ≈200mm
  const zBus = zMid - D / 2 + 0.24; // 主母线在母线室内的位置
  const ySH = 2.3; // 上静触头盒（母线侧）
  const ySL = 1.72; // 下静触头盒（电缆侧）

  // ---------- 1) 柜体：前面敞开，便于观察四个隔室 ----------
  const cabinet = grp();
  cabinet.add(box(W, T, D, dark, [0, T / 2, 0]));
  cabinet.add(box(W, T, D, shell, [0, H - T / 2, 0]));
  cabinet.add(box(T, H, D, shell, [-(W / 2 - T / 2), H / 2, 0]));
  cabinet.add(box(T, H, D, shell, [W / 2 - T / 2, H / 2, 0]));
  cabinet.add(box(W, H, T, shell, [0, H / 2, -(D / 2 - T / 2)]));
  // 柜顶压力释放通道与起吊孔
  cabinet.add(box(W - 0.3, 0.13, 0.3, dark, [0, H + 0.065, -(D / 2 - 0.28)]));
  cabinet.add(box(W - 0.36, 0.02, 0.24, mat(0x222832, { metalness: 0.3, roughness: 0.85 }), [0, H + 0.13, -(D / 2 - 0.28)]));
  [-W * 0.3, W * 0.3].forEach((x) => {
    cabinet.add(cyl(0.026, 0.026, 0.08, M.steel(), [x, H + 0.04, 0]));
  });
  // 侧面通风百叶
  for (let i = 0; i < 9; i += 1) {
    cabinet.add(box(0.016, 0.02, dzR * 0.5, mat(0x222832, { metalness: 0.3, roughness: 0.85 }), [W / 2 - 0.004, 0.55 + i * 0.055, zBus + 0.3]));
  }
  // 铭牌（型号 + 柜号）
  const plate = nameplate(0.34, 0.12, 'KYN28A-12', { font: 'bold 42px "PingFang SC", Arial, sans-serif' });
  plate.position.set(-W / 2 + 0.3, yPanelFloor + 0.19, D / 2 + 0.012);
  cabinet.add(plate);
  const plate2 = nameplate(0.3, 0.09, '馈线柜 01', { h: 72, bg: '#2b3138', fg: '#e7eaee', font: 'bold 34px "PingFang SC", Arial, sans-serif' });
  plate2.position.set(-W / 2 + 0.28, yTruckFloor + 0.72, D / 2 + 0.012);
  cabinet.add(plate2);
  root.add(part(cabinet, 'cabinet'));

  // ---------- 2) 隔室隔板（半透明，体现"铠装"分隔） ----------
  const partition = grp();
  const pm = M.alu({ shell: 0.08 }); // 柜内隔板：覆铝锌钢板，实体
  partition.add(box(W - 2 * T, H - 2 * T, 0.012, pm, [0, H / 2, zMid]));
  partition.add(box(W - 2 * T, 0.012, dzF, pm, [0, yPanelFloor, (D / 2 + zMid) / 2]));
  partition.add(box(W - 2 * T, 0.012, dzF, pm, [0, yTruckFloor, (D / 2 + zMid) / 2]));
  partition.add(box(W - 2 * T, 0.012, dzR, pm, [0, yBusFloor, (zMid - D / 2) / 2]));
  root.add(part(partition, 'cabinet'));

  // ---------- 3) 手车室：中置式真空断路器手车（可推进推出） ----------
  const truck = grp(0, 0, 0.42); // 试验位置；工作位置由 update 推入
  // 手车底盘与滚轮
  truck.add(box(W - 0.34, 0.1, dzF * 0.6, M.zinc(), [0, yTruckFloor + 0.06, 0]));
  [-1, 1].forEach((sx) => {
    [-1, 1].forEach((sz) => {
      truck.add(
        cyl(0.05, 0.05, 0.045, M.bakelite(), [sx * (W / 2 - 0.26), yTruckFloor + 0.03, sz * dzF * 0.22], [Math.PI / 2, 0, 0])
      );
    });
  });
  // 三极真空灭弧室（绝缘筒半透明，内部动静触头可见）
  xPh.forEach((x) => {
    const pole = grp(x, 0, 0);
    pole.add(postInsulator(0.46, 4, 0.07, 0.16, M.porcelain()).translateY(yTruckFloor + 0.11));
    pole.add(cyl(0.145, 0.145, 0.44, M.epoxy({ shell: 0.3 }), [0, yTruckFloor + 0.82, 0]));
    pole.add(ring(0.145, 0.018, M.silver(), [0, yTruckFloor + 1.04, 0], [Math.PI / 2, 0, 0]));
    pole.add(ring(0.145, 0.018, M.silver(), [0, yTruckFloor + 0.6, 0], [Math.PI / 2, 0, 0]));
    // 静触头（上）与动触头（下）
    pole.add(cyl(0.042, 0.042, 0.2, M.copper(), [0, yTruckFloor + 0.94, 0]));
    pole.add(cyl(0.066, 0.066, 0.045, M.silver(), [0, yTruckFloor + 0.82, 0]));
    pole.add(cyl(0.042, 0.042, 0.2, M.copperBright(), [0, yTruckFloor + 0.7, 0]));
    pole.add(cyl(0.062, 0.062, 0.045, M.silver(), [0, yTruckFloor + 0.82, 0]));
    // 上、下触臂（向后伸向静触头盒）
    pole.add(box(0.055, 0.055, dzF * 0.42, M.copper(), [0, yTruckFloor + 1.06, -dzF * 0.16]));
    pole.add(box(0.055, 0.055, dzF * 0.42, M.copper(), [0, yTruckFloor + 0.48, -dzF * 0.16]));
    pole.add(cyl(0.07, 0.07, 0.13, M.silver(), [0, yTruckFloor + 1.06, -dzF * 0.37], [Math.PI / 2, 0, 0]));
    pole.add(cyl(0.07, 0.07, 0.13, M.silver(), [0, yTruckFloor + 0.48, -dzF * 0.37], [Math.PI / 2, 0, 0]));
    // 灭弧室下端与下触臂之间的导电杆
    pole.add(box(0.05, yTruckFloor + 0.72 - (yTruckFloor + 0.5), 0.05, M.copper(), [0, yTruckFloor + 0.55, 0]));
    truck.add(pole);
  });
  // 手车面板：分合指示、操作孔、动作计数器
  truck.add(box(W - 0.4, 0.3, 0.03, mat(0x46515e, { metalness: 0.5, roughness: 0.5 }), [0, yTruckFloor + 0.16, dzF * 0.3]));
  truck.add(box(0.17, 0.1, 0.02, mat(C.green, { emissive: C.green, emissiveIntensity: 0.5 }), [-0.3, yTruckFloor + 0.2, dzF * 0.32]));
  truck.add(cyl(0.045, 0.045, 0.05, mat(0x2b3138, { metalness: 0.4, roughness: 0.6 }), [0, yTruckFloor + 0.2, dzF * 0.32], [Math.PI / 2, 0, 0]));
  truck.add(box(0.14, 0.09, 0.02, mat(0x1a2028, { emissive: 0xfacc15, emissiveIntensity: 0.5 }), [0.3, yTruckFloor + 0.2, dzF * 0.32]));
  root.add(part(truck, 'breaker_truck'));

  // ---------- 4) 母线室：三相主母线 + 分支母线 + 静触头盒 ----------
  const busRoom = grp();
  busY.forEach((y, i) => {
    // 主母线在母线室内沿柜宽贯通（不再伸出柜体：伸出段会把整体宽度撑到 1.54，超出声明 800mm）
    busRoom.add(box(W - 0.06, 0.05, 0.1, phaseMat(i), [0, y, zBus]));
    [-W * 0.3, W * 0.3].forEach((x) => {
      busRoom.add(box(0.16, 0.11, 0.13, M.zinc(), [x, y, zBus - 0.1]));
    });
    // 分支母线：由主母线引下至静触头盒
    busRoom.add(box(0.085, y - 2.45, 0.065, phaseMat(i), [xPh[i], (y + 2.45) / 2, zBus + 0.1]));
    busRoom.add(box(0.085, 0.05, Math.abs(zBus + 0.1 - (zMid - 0.1)), phaseMat(i), [xPh[i], 2.47, (zBus + 0.1 + zMid - 0.1) / 2]));
    // 上静触头盒（母线侧），穿透前后隔板、开口朝向手车室
    busRoom.add(box(0.2, 0.28, 0.24, M.epoxy(), [xPh[i], ySH, zMid - 0.1]));
    busRoom.add(box(0.125, 0.16, 0.05, M.silver(), [xPh[i], ySH, zMid + 0.02]));
  });
  // 母线支柱绝缘子
  [-W * 0.3, W * 0.3].forEach((x) => {
    const post = postInsulator(busY[2] - yBusFloor - 0.1, 5, 0.042, 0.1, M.porcelain());
    // 靠柜后壁太近会穿过柜体后壁（原来 z = zBus−0.19 → z 到 −1.07），收回到主母线后方
    post.position.set(x, yBusFloor, zBus - 0.05);
    busRoom.add(post);
  });
  root.add(part(busRoom, 'busbar_room'));

  // ---------- 5) 电缆室：下静触头盒 + 电流互感器 + 电缆 + 接地开关 ----------
  const cableRoom = grp();
  xPh.forEach((x) => {
    // 下静触头盒（电缆侧）
    cableRoom.add(box(0.2, 0.28, 0.24, M.epoxy(), [x, ySL, zMid - 0.1]));
    cableRoom.add(box(0.125, 0.16, 0.05, M.silver(), [x, ySL, zMid + 0.02]));
    // 引下导体
    cableRoom.add(box(0.065, ySL - 0.78, 0.065, M.copper(), [x, (ySL + 0.78) / 2, zMid - 0.1]));
    // 电流互感器（环形，套在引下导体上）
    cableRoom.add(ring(0.145, 0.06, M.epoxy(), [x, 1.16, zMid - 0.1], [Math.PI / 2, 0, 0]));
    cableRoom.add(ring(0.145, 0.045, mat(0x6a7480, { metalness: 0.9, roughness: 0.4 }), [x, 1.16, zMid - 0.1], [Math.PI / 2, 0, 0]));
    // 电缆终端（穿过柜底引出）
    cableRoom.add(box(0.15, 0.05, 0.15, M.copperBright(), [x, 0.78, zMid - 0.1]));
    cableRoom.add(cyl(0.085, 0.115, 0.66, mat(0x2f3843, { metalness: 0.3, roughness: 0.78 }), [x, 0.42, zMid - 0.1]));
  });
  // 接地开关（三相刀闸 + 接地母线）
  cableRoom.add(box(W - 0.3, 0.05, 0.055, mat(0x9ab52f, { metalness: 0.6, roughness: 0.45 }), [0, 0.26, zMid - 0.36]));
  xPh.forEach((x) => {
    cableRoom.add(box(0.045, 0.045, 0.28, mat(0x9ab52f, { metalness: 0.6, roughness: 0.45 }), [x, 0.26, zMid - 0.22]));
    cableRoom.add(box(0.045, 0.028, 0.2, M.silver(), [x, 0.58, zMid - 0.25], [0.75, 0, 0]));
  });
  // 零序电流互感器
  cableRoom.add(ring(0.24, 0.055, M.epoxy(), [0, 0.5, zMid - 0.1], [Math.PI / 2, 0, 0]));
  root.add(part(cableRoom, 'cable_room'));

  // ---------- 6) 继电器仪表室：微机保护测控装置 + 仪表 + 带电显示器 ----------
  const relayPanel = grp();
  const pz = D / 2 - 0.12; // 仪表室面板
  relayPanel.add(box(W - 0.28, hPanel - 0.06, 0.46, mat(0x657385, { metalness: 0.5, roughness: 0.5 }), [0, yPanelFloor + hPanel / 2, D / 2 - 0.31]));
  // 微机保护测控装置（4U 机箱，宽 483 × 高 177mm，约占面板 60%）
  relayPanel.add(box(0.56, 0.2, 0.24, mat(0x46515e, { metalness: 0.5, roughness: 0.5 }), [-W * 0.22, yPanelFloor + hPanel * 0.54, pz - 0.06]));
  const scr = mat(0x0b1a14, { metalness: 0.15, roughness: 0.25, emissive: 0x4ade80, emissiveIntensity: 0.7 });
  relayPanel.add(box(0.3, 0.12, 0.02, scr, [-W * 0.29, yPanelFloor + hPanel * 0.54, pz + 0.07]));
  for (let i = 0; i < 3; i += 1) {
    relayPanel.add(box(0.2 - i * 0.045, 0.014, 0.005, mat(0x4ade80, { metalness: 0, roughness: 0.4, emissive: 0x4ade80, emissiveIntensity: 1 }), [-W * 0.3 + i * 0.012, yPanelFloor + hPanel * 0.62 - i * 0.038, pz + 0.08]));
  }
  [C.green, C.yellow, C.red].forEach((c, i) => {
    relayPanel.add(cyl(0.021, 0.021, 0.018, mat(c, { metalness: 0.1, roughness: 0.3, emissive: c, emissiveIntensity: 0.9 }), [-W * 0.11, yPanelFloor + hPanel * 0.72 - i * 0.055, pz + 0.07], [Math.PI / 2, 0, 0]));
  });
  // 指针式仪表（96×96 方形盘面）
  relayPanel.add(box(0.125, 0.125, 0.028, mat(0xe9ecef, { metalness: 0.1, roughness: 0.5 }), [W * 0.05, yPanelFloor + hPanel * 0.58, pz + 0.05]));
  relayPanel.add(ring(0.042, 0.007, mat(0x2b3038), [W * 0.05, yPanelFloor + hPanel * 0.58, pz + 0.07], [0, 0, 0]));
  // 带电显示器与就地操作开关
  relayPanel.add(box(0.1, 0.055, 0.028, mat(0x2b3138, { metalness: 0.3, roughness: 0.7 }), [W * 0.2, yPanelFloor + hPanel * 0.7, pz + 0.05]));
  [C.green, C.yellow, C.red].forEach((c, i) => {
    relayPanel.add(cyl(0.015, 0.015, 0.018, mat(c, { metalness: 0.1, roughness: 0.3, emissive: c, emissiveIntensity: 0.9 }), [W * 0.175 + i * 0.033, yPanelFloor + hPanel * 0.7, pz + 0.07], [Math.PI / 2, 0, 0]));
  });
  relayPanel.add(cyl(0.045, 0.045, 0.045, mat(0x2b3138, { metalness: 0.4, roughness: 0.6 }), [W * 0.28, yPanelFloor + hPanel * 0.5, pz + 0.05], [Math.PI / 2, 0, 0]));
  root.add(part(relayPanel, 'relay_panel'));

  // ---------- 7) 前门 ----------
  // 真实中置柜是喷塑钢板门：观察窗 + 内嵌拉手 + 铰链 + 四角紧固螺钉
  const doorMat = M.cabinet({ shell: 0.07 });
  const door = box(W - 0.1, H - 0.08, 0.02, doorMat, [0, H / 2, D / 2 + 0.016]);
  // 钢化玻璃观察窗 + 不锈钢窗框
  door.add(box(W * 0.4, H * 0.235, 0.006, M.silver(), [0, H * 0.13, 0.012]));
  door.add(box(W * 0.37, H * 0.21, 0.012, M.glass({ opacity: 0.32 }), [0, H * 0.13, 0.015]));
  // 内嵌式拉手（门右侧）、上下两副铰链（门左侧）、四角紧固螺钉
  door.add(pullHandle(H * 0.1, M.silver(), [W * 0.33, -H * 0.12, 0.014]));
  [-1, 1].forEach((s) => {
    door.add(hinge(H * 0.075, M.zinc(), [-W * 0.43, s * H * 0.3, 0.012]));
  });
  const doorScrew = M.silver();
  [
    [-W * 0.44, H * 0.44],
    [W * 0.44, H * 0.44],
    [-W * 0.44, -H * 0.44],
    [W * 0.44, -H * 0.44],
  ].forEach(([sx, sy]) => {
    door.add(screw(W * 0.016, doorScrew, [sx, sy, 0.013]));
  });
  root.add(door);

  // 侧面与顶部的散热百叶（真实柜体侧面下部与顶部都开百叶）
  [-1, 1].forEach((s) => {
    root.add(
      louvers(D * 0.44, H * 0.1, 5, M.cabinetDark({ shell: 0.07 }), [s * (W / 2 + 0.004), H * 0.06, 0], [0, s * (Math.PI / 2), 0])
    );
  });
  root.add(
    louvers(W * 0.62, D * 0.3, 4, M.cabinetDark({ shell: 0.07 }), [0, H + 0.004, 0], [-Math.PI / 2, 0, 0])
  );
  [-1, 1].forEach((s) => {
    root.add(box(0.018, 0.08, 0.028, M.silver(), [s * (W / 2 - 0.09), yPanelFloor + 0.1, D / 2 + 0.028]));
    root.add(box(0.018, 0.08, 0.028, M.silver(), [s * (W / 2 - 0.09), yTruckFloor + 0.5, D / 2 + 0.028]));
  });

  const state = { on: false };
  let k = 0;
  const api = {
    root,
    hasToggle: true,
    toggleOff: '手车在试验位置',
    toggleOn: '手车在工作位置',
    setOn(on) {
      state.on = on;
    },
    update(t, on, dt) {
      k += ((state.on ? 1 : 0) - k) * Math.min(1, (dt || 0.016) * 2.2);
      truck.position.z = 0.42 - 0.62 * k; // 推入约 620mm，动触头插入静触头盒
      const blink = 0.4 + 0.6 * Math.abs(Math.sin(t * 2.5));
      scr.emissiveIntensity = state.on ? blink * 0.85 : 0.14;
    },
  };
  api.setOn(false);
  return api;
}

/* ========================================================================== */
/*  10. 电磁式中间继电器                                                      */
/* ========================================================================== */
function buildRelay() {
  const root = grp();
  const moving = [];

  // 外壳比例按真实样本 62×95×78mm 标定：以罩高为准，宽 0.74、深 0.94
  // （JZ7 剖视模型，罩内零件全部随之做 X×0.73 / Z×1.17 的坐标重排，圆件半径不变）
  const base = grp();
  base.add(box(0.74, 0.16, 0.93, M.bakelite(), [0, 0.08, 0]));
  base.add(box(0.69, 0.04, 0.84, mat(0x3a4048, { metalness: 0.2, roughness: 0.8 }), [0, 0.17, 0]));
  for (let i = 0; i < 4; i += 1) {
    for (let j = 0; j < 2; j += 1) {
      base.add(cyl(0.035, 0.035, 0.14, M.silver(), [0.25 - i * 0.16, 0.02, -0.28 + j * 0.56]));
    }
  }
  root.add(part(base, 'base'));

  // 线圈 + 铁芯
  const coil = grp(-0.146, 0.19, 0);
  coil.add(cyl(0.19, 0.19, 0.5, mat(0x8a5a2b, { metalness: 0.3, roughness: 0.7 }), [0, 0.25, 0]));
  for (let i = 0; i < 22; i += 1) {
    coil.add(ring(0.195, 0.016, M.copper(), [0, 0.03 + i * 0.021, 0], [Math.PI / 2, 0, 0]));
  }
  coil.add(cyl(0.1, 0.1, 0.72, mat(0x6f7984, { metalness: 0.9, roughness: 0.4 }), [0, 0.36, 0]));
  coil.add(box(0.25, 0.06, 0.4, mat(0x6f7984, { metalness: 0.9, roughness: 0.4 }), [0, 0.72, 0]));
  root.add(part(coil, 'coil'));

  // 衔铁（绕后侧铰点转动）
  const armature = grp(-0.146, 0.86, -0.35);
  armature.add(box(0.31, 0.05, 0.7, mat(0x7d8794, { metalness: 0.9, roughness: 0.35 }), [0, 0, 0.35]));
  armature.add(box(0.07, 0.12, 0.12, mat(0x7d8794, { metalness: 0.9, roughness: 0.35 }), [0, 0.06, 0.66]));
  root.add(part(armature, 'armature'));

  // 反力弹簧
  const spring = grp(0.18, 0.86, -0.21);
  for (let i = 0; i < 10; i += 1) {
    spring.add(ring(0.045, 0.01, M.silver(), [0, -i * 0.035, 0], [Math.PI / 2, 0, 0]));
  }
  root.add(part(spring, 'armature'));

  // 触点系统：4 组，桥接片随衔铁动作
  const contacts = grp();
  for (let i = 0; i < 4; i += 1) {
    const z = -0.28 + i * 0.19;
    const fixed = grp(0.25, 0.28, z);
    fixed.add(box(0.12, 0.03, 0.12, M.silver(), [0, 0, 0]));
    fixed.add(box(0.12, 0.03, 0.12, M.silver(), [0, 0.22, 0]));
    fixed.add(box(0.03, 0.24, 0.12, M.silver(), [0.06, 0.11, 0]));
    contacts.add(fixed);

    const bridge = grp(0.25, 0, z);
    bridge.add(box(0.04, 0.24, 0.14, M.copperBright(), [0, 0.11, 0]));
    bridge.add(box(0.09, 0.03, 0.14, M.silver(), [0, 0.22, 0]));
    bridge.add(cyl(0.02, 0.02, 0.22, M.silver(), [-0.04, 0.3, 0], [0, 0, Math.PI / 2]));
    bridge.userData.base = 0.06;
    contacts.add(bridge);
    moving.push(bridge);
  }
  root.add(part(contacts, 'contact'));

  // 透明外壳
  const cover = grp(0, 0.62, 0);
  cover.add(box(0.74, 0.94, 0.94, M.clear({ opacity: 0.09 })));
  outline(cover, 0x9fd8ff, 0.4);
  root.add(part(cover, 'cover'));

  const state = { on: false };
  let k = 0;
  const api = {
    root,
    hasToggle: true,
    toggleOff: '线圈失电（释放）',
    toggleOn: '线圈得电（吸合）',
    setOn(on) {
      state.on = on;
    },
    update(t, on, dt) {
      const target = state.on ? 1 : 0;
      k += (target - k) * Math.min(1, (dt || 0.016) * 14);
      // 罩体加深后衔铁的摆动幅度略收，避免吸合瞬间舌片挑出罩顶穿模
      armature.rotation.x = -0.22 * k;
      moving.forEach((b) => {
        b.position.y = b.userData.base + 0.15 * k;
      });
      coil.children.forEach((c) => {
        if (c.isMesh && c.material.emissive) {
          c.material.emissive.setHex(state.on ? 0xd97706 : 0x000000);
          c.material.emissiveIntensity = state.on ? 0.55 : 0;
        }
      });
    },
  };
  api.setOn(false);
  return api;
}

/* ========================================================================== */
/*  11. 时间继电器                                                           */
/* ========================================================================== */
function buildTimeRelay() {
  const root = grp();
  const moving = [];

  // 外壳比例按真实样本 68×100×82mm 标定：深高已对，仅把宽收窄到 0.72
  const base = grp();
  base.add(box(0.71, 0.16, 0.86, M.bakelite(), [0, 0.08, 0]));
  base.add(box(0.67, 0.04, 0.8, mat(0x3a4048, { metalness: 0.2, roughness: 0.8 }), [0, 0.17, 0]));
  root.add(part(base, 'base'));

  // 电子计时电路板
  const circuit = grp(-0.11, 0.2, 0);
  circuit.add(box(0.42, 0.03, 0.62, M.pcb(), [0, 0.22, 0]));
  circuit.add(cyl(0.07, 0.07, 0.14, mat(0x2b3038, { metalness: 0.3, roughness: 0.6 }), [-0.12, 0.3, 0.14]));
  circuit.add(cyl(0.06, 0.06, 0.05, mat(0x2b3038, { metalness: 0.3, roughness: 0.6 }), [0.01, 0.26, -0.14]));
  circuit.add(box(0.11, 0.05, 0.12, mat(0x1a1f26, { metalness: 0.3, roughness: 0.6 }), [0.14, 0.26, 0.16]));
  circuit.add(cyl(0.05, 0.05, 0.1, mat(0x9a6a2b, { metalness: 0.4, roughness: 0.6 }), [-0.03, 0.28, 0.24]));
  root.add(part(circuit, 'coil'));

  // 输出继电器
  const out = grp(0.22, 0.2, 0.16);
  out.add(cyl(0.11, 0.11, 0.28, mat(0x7a4a22, { metalness: 0.3, roughness: 0.7 }), [0, 0.18, 0]));
  out.add(box(0.18, 0.22, 0.2, M.clear({ opacity: 0.22 }), [0, 0.42, 0]));
  root.add(part(out, 'coil'));

  // 整定旋钮
  const dial = grp(-0.11, 0.55, -0.16);
  dial.add(cyl(0.19, 0.19, 0.09, mat(0x2f3843, { metalness: 0.3, roughness: 0.65 }), [0, 0, 0]));
  dial.add(cyl(0.21, 0.21, 0.03, mat(0x1a2028, { metalness: 0.3, roughness: 0.7 }), [0, 0.05, 0]));
  const knobMark = box(0.02, 0.02, 0.16, mat(0xe9ecef, { metalness: 0.2, roughness: 0.5 }), [0, 0.07, 0.08]);
  dial.add(knobMark);
  root.add(part(dial, 'dial'));

  // 延时触点
  const contacts = grp();
  for (let i = 0; i < 2; i += 1) {
    const z = 0.16 + i * 0.2;
    const fixed = grp(0.245, 0.3, z);
    fixed.add(box(0.11, 0.03, 0.1, M.silver(), [0, 0, 0]));
    fixed.add(box(0.11, 0.03, 0.1, M.silver(), [0, 0.24, 0]));
    contacts.add(fixed);
    const bridge = grp(0.245, 0, z);
    bridge.add(box(0.03, 0.26, 0.12, M.copperBright(), [0, 0.12, 0]));
    bridge.add(box(0.08, 0.03, 0.12, M.silver(), [0, 0.24, 0]));
    bridge.userData.base = 0.06;
    contacts.add(bridge);
    moving.push(bridge);
  }
  root.add(part(contacts, 'contact'));

  const cover = grp(0, 0.6, 0);
  cover.add(box(0.72, 0.92, 0.88, M.clear({ opacity: 0.09 })));
  outline(cover, 0x9fd8ff, 0.4);
  root.add(part(cover, 'cover'));

  const state = { on: false };
  let k = 0;
  let timer = 0;
  const api = {
    root,
    hasToggle: true,
    toggleOff: '计时复位',
    toggleOn: '通电延时计时中',
    setOn(on) {
      state.on = on;
      timer = 0;
    },
    update(t, on, dt) {
      const dtv = dt || 0.016;
      if (state.on) timer += dtv;
      const acted = state.on && timer > 1.6;
      const target = acted ? 1 : 0;
      k += (target - k) * Math.min(1, dtv * 12);
      moving.forEach((b) => {
        b.position.y = b.userData.base + 0.16 * k;
      });
      dial.rotation.y = state.on ? dial.rotation.y + dtv * 2.2 : dial.rotation.y;
      const glow = state.on ? (acted ? 0.6 : 0.5 + 0.5 * Math.sin(t * 8)) : 0;
      circuit.children.forEach((c) => {
        if (c.isMesh && c.material.emissive) {
          c.material.emissive.setHex(state.on ? 0xd97706 : 0x000000);
          c.material.emissiveIntensity = glow * 0.6;
        }
      });
    },
  };
  api.setOn(false);
  return api;
}

/* ========================================================================== */
/*  12. 控制按钮                                                             */
/* ========================================================================== */
function buildPushButton() {
  const root = grp();

  const base = grp();
  base.add(cyl(0.42, 0.42, 0.1, mat(0x3a424c, { metalness: 0.4, roughness: 0.6 }), [0, 0.05, 0]));
  base.add(cyl(0.34, 0.34, 0.44, mat(0x2b3138, { metalness: 0.3, roughness: 0.7 }), [0, 0.28, 0]));
  root.add(part(base, 'base'));

  // 触点机构（两侧叠装，桥形动触点可下移）
  const contacts = grp();
  const bridges = [];
  [-0.3, 0.3].forEach((z) => {
    const box1 = grp(0, 0.12, z);
    box1.add(box(0.5, 0.05, 0.22, M.bakelite(), [0, 0.06, 0]));
    box1.add(box(0.5, 0.05, 0.22, M.bakelite(), [0, 0.44, 0]));
    box1.add(box(0.06, 0.05, 0.16, M.silver(), [-0.16, 0.2, 0]));
    box1.add(box(0.06, 0.05, 0.16, M.silver(), [0.16, 0.2, 0]));
    box1.add(box(0.06, 0.05, 0.16, M.silver(), [-0.16, 0.3, 0]));
    box1.add(box(0.06, 0.05, 0.16, M.silver(), [0.16, 0.3, 0]));
    contacts.add(box1);
    const br = grp(0, 0.25, z);
    br.add(box(0.42, 0.03, 0.14, M.copperBright(), [0, 0, 0]));
    br.add(cyl(0.02, 0.02, 0.34, M.silver(), [0, 0.05, 0], [0, 0, Math.PI / 2]));
    br.userData.base = 0.25;
    contacts.add(br);
    bridges.push(br);
  });
  root.add(part(contacts, 'contact'));

  // 推杆
  const plunger = grp(0, 0.5, 0);
  plunger.add(cyl(0.055, 0.055, 0.5, mat(0x5a6470, { metalness: 0.6, roughness: 0.45 }), [0, 0.25, 0]));
  plunger.add(cyl(0.22, 0.22, 0.05, mat(0x3f4852, { metalness: 0.5, roughness: 0.5 }), [0, 0.48, 0]));
  // 按钮帽（可按下）
  const cap = grp(0, 0.98, 0);
  cap.add(cyl(0.24, 0.24, 0.2, mat(C.red, { metalness: 0.15, roughness: 0.4, emissive: C.red, emissiveIntensity: 0.12 }), [0, 0.1, 0]));
  cap.add(cyl(0.22, 0.26, 0.06, mat(0x8f2d2a, { metalness: 0.15, roughness: 0.5 }), [0, -0.03, 0]));
  cap.add(box(0.5, 0.05, 0.5, mat(0x3f4852, { metalness: 0.5, roughness: 0.5 }), [0, -0.09, 0]));
  plunger.add(cap);
  root.add(part(plunger, 'cap'));

  // 接线端子
  const terminals = grp();
  [-0.34, 0.34].forEach((z) => {
    [-0.3, 0.3].forEach((x) => {
      terminals.add(box(0.16, 0.12, 0.14, mat(0x2b3138, { metalness: 0.3, roughness: 0.7 }), [x, 0.12, z]));
      terminals.add(cyl(0.035, 0.035, 0.03, M.silver(), [x, 0.19, z]));
    });
  });
  root.add(part(terminals, 'terminal'));

  const state = { on: false };
  let k = 0;
  const api = {
    root,
    hasToggle: true,
    toggleOff: '未按下',
    toggleOn: '按下（触点动作）',
    setOn(on) {
      state.on = on;
    },
    update(t, on, dt) {
      const target = state.on ? 1 : 0;
      k += (target - k) * Math.min(1, (dt || 0.016) * 16);
      plunger.position.y = 0.5 - 0.16 * k;
      bridges.forEach((b) => {
        b.position.y = b.userData.base + 0.1 * k;
      });
      cap.children[0].material.emissiveIntensity = state.on ? 0.4 : 0.12;
    },
  };
  api.setOn(false);
  return api;
}

/* ========================================================================== */
/*  13. 指示灯                                                               */
/* ========================================================================== */
function buildIndicator() {
  const root = grp();

  // Φ22 安装孔、整体 Φ40 × 62mm 的圆形指示灯。
  // 前面是灯罩，中段是安装螺纹管 + 锁紧螺母 + 面板密封圈，
  // 后面是灯座与两个压线端子 —— 这几段缺一段就不像装在面板上的实物。
  const R = 0.3;

  // —— 灯座本体 + 安装螺纹管 + 锁紧螺母 + 密封圈 ——
  const socket = grp();
  socket.add(cyl(R, R, 0.12, mat(0x3a424c, { metalness: 0.4, roughness: 0.6 }), [0, 0.05, 0]));
  // 螺纹管：用一圈圈细环做出螺纹的视觉节奏
  for (let i = 0; i < 5; i += 1) {
    socket.add(cyl(R * 0.88, R * 0.88, 0.02, mat(0x4a5561, { metalness: 0.55, roughness: 0.42 }), [0, 0.13 + i * 0.034, 0]));
  }
  socket.add(cyl(R * 0.84, R * 0.84, 0.22, mat(0x3a424c, { metalness: 0.4, roughness: 0.6 }), [0, 0.21, 0]));
  // 锁紧螺母（六棱柱）+ 面板密封圈
  socket.add(cyl(R * 1.16, R * 1.16, 0.055, M.zinc(), [0, 0.34, 0], null, 6));
  socket.add(cyl(R * 1.1, R * 1.1, 0.016, mat(0x1a1d21, { metalness: 0.05, roughness: 0.85 }), [0, 0.378, 0]));
  // 后段收口
  socket.add(cyl(R * 0.7, R * 0.9, 0.18, mat(0x2b3138, { metalness: 0.3, roughness: 0.7 }), [0, 0.48, 0]));
  root.add(part(socket, 'socket'));

  // —— 灯芯（发光体在前，便于动画直接引用）与降压元件 ——
  const bulb = grp(0, 0.6, 0);
  bulb.add(cyl(0.12, 0.12, 0.18, mat(0xffd166, { metalness: 0.1, roughness: 0.3, emissive: 0xffd166, emissiveIntensity: 0 }), [0, 0.09, 0]));
  bulb.add(cyl(R * 0.52, R * 0.52, 0.022, mat(0x1d5f36, { metalness: 0.1, roughness: 0.6 }), [0, -0.02, 0]));
  root.add(part(bulb, 'bulb'));

  // 降压电阻（内部）
  const resistor = grp(0.2, 0.56, 0.06);
  resistor.add(box(0.13, 0.24, 0.13, mat(0x8a6a3a, { metalness: 0.2, roughness: 0.7 })));
  resistor.add(box(0.13, 0.04, 0.13, mat(0xc9a26a, { metalness: 0.2, roughness: 0.6 }), [0, 0.13, 0]));
  [-1, 1].forEach((s) => {
    resistor.add(cyl(0.012, 0.012, 0.08, M.silver(), [0, s * 0.16, 0]));
  });
  root.add(part(resistor, 'resistor'));

  // —— 灯罩：圆柱段 + 半球顶，三圈散光棱 ——
  const lensMat = mat(C.red, { metalness: 0.05, roughness: 0.15, transparent: true, opacity: 0.55, emissive: C.red, emissiveIntensity: 0 });
  const lens = grp(0, 0.62, 0);
  lens.add(cyl(0.28, 0.29, 0.24, lensMat, [0, 0.12, 0]));
  lens.add(ball(0.28, lensMat, [0, 0.24, 0]));
  [0.04, 0.12, 0.2].forEach((y) => {
    lens.add(ring(0.279, 0.006, lensMat, [0, y, 0], [Math.PI / 2, 0, 0]));
  });
  outline(lens, 0xff8f8f, 0.35);
  root.add(part(lens, 'lens'));

  // —— 两个压线端子（螺钉 + 垫片） ——
  const terms = grp();
  [-0.17, 0.17].forEach((x) => {
    terms.add(box(0.16, 0.14, 0.16, mat(0x232930, { metalness: 0.3, roughness: 0.7 }), [x, 0.08, 0.32]));
    terms.add(cyl(0.034, 0.034, 0.05, M.silver(), [x, 0.08, 0.4], [Math.PI / 2, 0, 0]));
    terms.add(cyl(0.052, 0.052, 0.018, M.silver(), [x, 0.08, 0.43], [Math.PI / 2, 0, 0]));
  });
  root.add(part(terms, 'socket'));

  const state = { on: true };
  const api = {
    root,
    hasToggle: true,
    toggleOff: '灯灭（分闸位置）',
    toggleOn: '灯亮（合闸位置）',
    setOn(on) {
      state.on = on;
    },
    update(t) {
      const target = state.on ? 1 : 0;
      lensMat.emissiveIntensity = target ? 1.1 : 0;
      lensMat.opacity = target ? 0.85 : 0.5;
      bulb.children[0].material.emissiveIntensity = target ? 2.4 : 0;
      bulb.children[0].material.emissive.setHex(state.on ? 0xff5555 : 0x554422);
    },
  };
  api.setOn(true);
  return api;
}

/* ========================================================================== */
/*  14. 熔断器                                                               */
/* ========================================================================== */
function buildFuse() {
  const root = grp();

  // ===== 真实尺寸：宽 54（3 × 18 模数）× 高 85 × 深 70 mm =====
  // 圆筒形熔断器（RT18 类）三极底座，卡装在 35mm DIN 导轨上，熔断体竖直插装
  const K = mmScale([54, 85, 70], 1.4);
  const W = 54 * K;
  const H = 85 * K;
  const D = 70 * K;
  const PITCH = 18 * K; // 单极模数
  const xPh = [-PITCH, 0, PITCH];
  const zBody = D * 0.3; // 熔断体轴线：位于底板前方，使总深度等于样本的 70mm

  // —— 35mm DIN 导轨与绝缘底板 ——
  const holder = grp();
  holder.add(box(W * 1.02, 0.065, 0.09, mat(0xa9b2bd, { metalness: 0.85, roughness: 0.35 }), [0, 0.07, -D * 0.46]));
  holder.add(box(W * 0.98, 0.045, 0.28, mat(0x8d99a6, { metalness: 0.8, roughness: 0.45 }), [0, 0.025, -D * 0.28]));
  holder.add(box(W * 0.98, 0.07, D * 0.82, mat(0xd8d9dc, { metalness: 0.05, roughness: 0.45, grain: 'grain' }), [0, 0.15, -D * 0.01]));
  // 三相触座（下）、上触座
  xPh.forEach((x) => {
    holder.add(box(PITCH * 0.76, 0.2, D * 0.34, mat(0xcfd3d8, { metalness: 0.1, roughness: 0.5, grain: 'grain' }), [x, 0.3, zBody]));
    holder.add(box(PITCH * 0.76, 0.2, D * 0.34, mat(0xcfd3d8, { metalness: 0.1, roughness: 0.5, grain: 'grain' }), [x, 1.22, zBody]));
    // 上下接线端子
    holder.add(box(PITCH * 0.7, 0.05, D * 0.3, M.copper(), [x, 0.19, zBody]));
    holder.add(cyl(0.031, 0.031, 0.05, M.silver(), [x, 0.24, zBody]));
    holder.add(box(PITCH * 0.7, 0.05, D * 0.3, M.copper(), [x, 1.34, zBody]));
    holder.add(cyl(0.031, 0.031, 0.05, M.silver(), [x, 1.29, zBody]));
  });
  root.add(part(holder, 'holder'));

  // —— 熔断体（半透明瓷管，竖直插装） ——
  // 熔管：真实熔断体是陶瓷管，不透明，看不到内部熔体
  const bodyMat = mat(0xe8e5da, { metalness: 0.05, roughness: 0.36, coat: 0.6, coatRoughness: 0.2, grain: 'glaze', grainRepeat: 2, shell: 0.45 });
  const body = grp();
  xPh.forEach((x) => {
    const tube = grp(x, 0.76, zBody);
    // 瓷管两端有滚边（装端帽的位置内收一圈），一次成型；
    // 原来的"圆柱 + 两端圆环"在管身上会留一道拼缝
    tube.add(lathe(
      [
        [0.1, -0.4], [0.1, -0.345], [0.086, -0.325], [0.086, -0.275], [0.1, -0.255],
        [0.1, 0.255], [0.086, 0.275], [0.086, 0.325], [0.1, 0.345], [0.1, 0.4],
      ],
      bodyMat
    ));
    tube.add(ring(0.1, 0.016, M.silver(), [0, 0.4, 0], [Math.PI / 2, 0, 0]));
    tube.add(ring(0.1, 0.016, M.silver(), [0, -0.4, 0], [Math.PI / 2, 0, 0]));
    outline(tube, 0xbfc7d1, 0.3);
    body.add(tube);
  });
  root.add(part(body, 'body'));

  // —— 端帽 ——
  const caps = grp();
  xPh.forEach((x) => {
    caps.add(cyl(0.108, 0.108, 0.08, mat(0xa9b2bd, { metalness: 0.85, roughness: 0.32 }), [x, 1.2, zBody]));
    caps.add(cyl(0.108, 0.108, 0.08, mat(0xa9b2bd, { metalness: 0.85, roughness: 0.32 }), [x, 0.32, zBody]));
  });
  root.add(part(caps, 'caps'));

  // —— 熔体（熔丝），熔断时变红并消失 ——
  const elementMat = mat(0xd9c07a, { metalness: 0.9, roughness: 0.3, emissive: 0x000000, emissiveIntensity: 0, transparent: true, opacity: 1 });
  const element = grp();
  xPh.forEach((x) => {
    for (let i = 0; i < 12; i += 1) {
      element.add(box(0.045, 0.02, 0.045, elementMat, [x + (i % 2 ? 0.028 : -0.028), 0.42 + i * 0.058, zBody]));
    }
  });
  root.add(part(element, 'element'));

  // —— 石英砂填料示意 ——
  const filler = grp();
  const fm = mat(0xcfd4d9, { metalness: 0.1, roughness: 0.95, transparent: true, opacity: 0.18 });
  xPh.forEach((x) => {
    for (let i = 0; i < 16; i += 1) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 0.062;
      filler.add(ball(0.016, fm, [x + Math.cos(a) * r, 0.42 + Math.random() * 0.68, zBody + Math.sin(a) * r], 6));
    }
  });
  root.add(part(filler, 'filler'));

  const state = { on: true };
  let k = 0;
  const api = {
    root,
    hasToggle: true,
    toggleOff: '故障熔断',
    toggleOn: '正常导通',
    setOn(on) {
      state.on = on;
      k = on ? 1 : 0;
    },
    update(t, on, dt) {
      const target = state.on ? 1 : 0;
      k += (target - k) * Math.min(1, (dt || 0.016) * 4);
      elementMat.opacity = Math.max(0, k);
      elementMat.emissive.setHex(state.on ? 0x000000 : 0xff3300);
      elementMat.emissiveIntensity = state.on ? 0 : 2.5 * (1 - k) + 0.6;
      element.children.forEach((c) => {
        c.visible = k > 0.05;
      });
      holder.children.forEach((c) => {
        if (c.isMesh && c.material.emissive) {
          c.material.emissive.setHex(state.on ? 0x2b6e8f : 0x000000);
          c.material.emissiveIntensity = state.on ? 0.2 : 0;
        }
      });
    },
  };
  api.setOn(true);
  return api;
}

/* ========================================================================== */
/*  15. 端子排                                                               */
/* ========================================================================== */
function buildTerminal() {
  const root = grp();

  // ===== 真实尺寸：宽 48（6 × 8mm 模数）× 高 60 × 深 66 mm =====
  // 6 位螺钉式接线端子排，卡装在 35mm DIN 导轨上，进深大于宽度
  const K = mmScale([48, 60, 66], 1.2);
  const W = 48 * K;
  const H = 60 * K;
  const D = 66 * K;
  const PITCH = W / 6;
  const xOf = (i) => (i - 2.5) * PITCH;

  // —— 35mm DIN 导轨（"帽形"剖面：顶板 + 两侧翻边） ——
  const railMat = mat(0xa9b2bd, { metalness: 0.85, roughness: 0.35 });
  const rail = grp();
  rail.add(box(W * 1.02, 0.055, 0.1, railMat, [0, 0.1, -D * 0.34]));
  [-1, 1].forEach((s) => {
    rail.add(box(W * 1.02, 0.075, 0.02, railMat, [0, 0.065, -D * 0.34 + s * 0.05]));
  });
  rail.add(box(W * 0.98, 0.045, 0.24, mat(0x8d99a6, { metalness: 0.8, roughness: 0.45 }), [0, 0.035, -D * 0.22]));
  root.add(part(rail, 'rail'));

  // —— 六个端子单元 ——
  // 真实端子的侧面是阶梯状：中间厚、上下收窄；底部一对卡脚咬住导轨；
  // 顶部留标记条平台，两侧是相邻端子之间的隔筋。
  // 按"一块方砖"做出来的端子，一眼就假。
  const blocks = grp();
  const colors = [0x808a96, 0x808a96, 0xd4a017, 0x808a96, 0x808a96, 0x808a96];
  const darkHole = mat(0x1a1f26, { metalness: 0.2, roughness: 0.9 });
  for (let i = 0; i < 6; i += 1) {
    const x = xOf(i);
    const b = grp(x, 0, 0);
    const shellMat = mat(colors[i], { metalness: 0.15, roughness: 0.75, grain: 'grain' });
    const bw = PITCH * 0.93;
    const bz = D * 0.02;

    // 主体 + 上下两级台阶
    b.add(box(bw, H * 0.62, D * 0.76, shellMat, [0, H * 0.58, bz]));
    b.add(box(bw * 0.94, H * 0.16, D * 0.62, shellMat, [0, H * 0.19, bz]));
    b.add(box(bw * 0.9, H * 0.13, D * 0.58, shellMat, [0, H * 0.95, bz]));
    // 两侧隔筋：相邻端子之间那道分界
    [-1, 1].forEach((s) => {
      b.add(box(bw * 0.06, H * 0.56, D * 0.5, shellMat, [s * bw * 0.47, H * 0.58, bz]));
    });
    // 导轨卡脚
    [-1, 1].forEach((s) => {
      b.add(box(bw * 0.16, 0.05, 0.16, mat(0x5a636e, { metalness: 0.5, roughness: 0.55 }), [s * bw * 0.3, 0.11, -D * 0.26]));
    });

    [H * 0.86, H * 0.28].forEach((y) => {
      // 压线框：剖视时能看见里面的铜件
      b.add(box(bw * 0.66, 0.11, D * 0.3, M.copper(), [0, y, D * 0.12]));
      // 压线螺钉 + 一字槽
      b.add(cyl(0.036, 0.036, 0.032, M.silver(), [0, y, D * 0.26], [Math.PI / 2, 0, 0]));
      b.add(box(PITCH * 0.5, 0.009, 0.015, mat(0x2b3138, { metalness: 0.3, roughness: 0.8 }), [0, y, D * 0.28]));
      // 导线入口：做成喇叭口，插线方向一眼可读
      b.add(cyl(0.032, 0.042, 0.05, darkHole, [0, y, D * 0.33], [Math.PI / 2, 0, 0]));
    });
    // 顶部桥接件插槽
    b.add(box(bw * 0.4, 0.045, 0.028, darkHole, [0, H * 0.78, D * 0.3]));
    blocks.add(b);
  }
  root.add(part(blocks, 'blocks'));

  // —— 标号条（回路号标识） ——
  const markers = grp();
  for (let i = 0; i < 6; i += 1) {
    const x = xOf(i);
    markers.add(box(PITCH * 0.82, H * 0.11, 0.012, mat(0xf5f7fa, { metalness: 0.05, roughness: 0.8 }), [x, H * 0.96, D * 0.4]));
    markers.add(box(PITCH * 0.55, H * 0.035, 0.004, mat(0x1a2028, { metalness: 0.1, roughness: 0.9 }), [x, H * 0.96, D * 0.41]));
  }
  root.add(part(markers, 'marker'));

  // —— 短接片与进出线导线 ——
  const wires = grp();
  const wireColors = [0xd4443f, 0xe9a23b, 0x2fa3b5, 0x2fa3b5, 0x2b6e8f, 0x2b6e8f];
  for (let i = 0; i < 6; i += 1) {
    const x = xOf(i);
    const wm = mat(wireColors[i], { metalness: 0.15, roughness: 0.75 });
    wires.add(cyl(0.026, 0.026, 0.16, wm, [x, H * 0.86, D * 0.44], [Math.PI / 2, 0, 0]));
    wires.add(cyl(0.026, 0.026, 0.16, wm, [x, H * 0.28, D * 0.44], [Math.PI / 2, 0, 0]));
  }
  // 短接片（桥接相邻端子，组成等电位组）
  [[0, 1], [3, 4]].forEach(([a, c]) => {
    const xa = xOf(a);
    const xc = xOf(c);
    [H * 0.86, H * 0.28].forEach((y) => {
      wires.add(box(xc - xa, 0.032, 0.045, mat(C.copperBright, { metalness: 0.9, roughness: 0.3 }), [(xa + xc) / 2, y, D * 0.3]));
    });
  });
  root.add(part(wires, 'screws'));

  const state = { on: true };
  const api = {
    root,
    hasToggle: true,
    toggleOff: '回路断开',
    toggleOn: '回路导通',
    setOn(on) {
      state.on = on;
    },
    update(t) {
      const k = state.on ? 0.2 + 0.15 * Math.sin(t * 3) : 0;
      wires.children.forEach((c) => {
        if (c.isMesh && c.material.emissive) {
          c.material.emissive.setHex(state.on ? 0x2b6e8f : 0x000000);
          c.material.emissiveIntensity = k;
        }
      });
      blocks.children.forEach((b) => {
        b.children.forEach((c) => {
          if (c.isMesh && c.material.color.getHex() === 0xd4a017) {
            c.material.emissive.setHex(state.on ? 0xd4a017 : 0x000000);
            c.material.emissiveIntensity = k * 0.4;
          }
        });
      });
    },
  };
  api.setOn(true);
  return api;
}

/* ========================================================================== */
/*  16. 指针式仪表                                                           */
/* ========================================================================== */
function buildMeter() {
  const root = grp();

  // ===== 真实尺寸：宽 96 × 高 96 × 深 85 mm =====
  // 96×96 方形盘面指针式仪表：盘面方形、表体向后凸出，刻度弧以转轴为圆心
  const K = mmScale([96, 96, 85], 1.3);
  const W = 96 * K;
  const H = 96 * K;
  const D = 85 * K;
  const yC = H / 2;
  const zFace = D / 2;
  const pivotY = H * 0.3; // 指针转轴高度
  const arcR = W * 0.38;

  // —— 表壳（方形盘面 + 后方表体） ——
  const kase = grp();
  kase.add(box(W * 0.95, H * 0.95, D * 0.84, mat(0x3f4854, { metalness: 0.4, roughness: 0.6, grain: 'grain', grainRepeat: 2 }), [0, yC, -D * 0.08]));
  kase.add(box(W, H, 0.075, mat(0x2b3138, { metalness: 0.4, roughness: 0.65 }), [0, yC, zFace - 0.038]));
  kase.add(box(W * 0.94, H * 0.94, 0.02, mat(0x222a33, { metalness: 0.4, roughness: 0.6 }), [0, yC, zFace - 0.002]));
  // 四角安装螺钉
  [-1, 1].forEach((sx) => {
    [-1, 1].forEach((sy) => {
      kase.add(cyl(0.03, 0.03, 0.02, M.silver(), [sx * W * 0.43, yC + sy * H * 0.43, zFace - 0.005], [Math.PI / 2, 0, 0]));
    });
  });
  root.add(part(kase, 'case'));

  // —— 表盘 ——
  const dial = grp(0, 0, zFace - 0.006);
  dial.add(box(W * 0.84, H * 0.84, 0.012, mat(0xf4f6f8, { metalness: 0.05, roughness: 0.7 }), [0, yC, 0]));
  // 刻度弧（红色过载区 + 黑色工作区）
  const redArc = ring(arcR + 0.022, 0.011, mat(C.red, { metalness: 0.1, roughness: 0.6 }), [0, pivotY, 0.008], [0, 0, 0], Math.PI * 0.16);
  redArc.rotation.z = Math.PI * 0.5;
  dial.add(redArc);
  const arc = ring(arcR, 0.008, mat(0x1a2028, { metalness: 0.1, roughness: 0.8 }), [0, pivotY, 0.008], [0, 0, 0], Math.PI * 0.72);
  arc.rotation.z = Math.PI * 0.14;
  dial.add(arc);
  for (let i = 0; i <= 10; i += 1) {
    const a = -Math.PI * 0.36 + (i / 10) * Math.PI * 0.72;
    const r = arcR - 0.035;
    const tick = box(0.011, i % 5 === 0 ? 0.062 : 0.036, 0.007, mat(0x1a2028, { metalness: 0.1, roughness: 0.8 }), [
      -Math.sin(a) * r,
      pivotY + Math.cos(a) * r,
      0.008,
    ]);
    tick.rotation.z = a;
    dial.add(tick);
  }
  // 型号文字区（示意）
  dial.add(box(0.28, 0.06, 0.005, mat(0x1a2028, { metalness: 0.1, roughness: 0.8 }), [0, H * 0.85, 0.009]));
  dial.add(box(0.36, 0.05, 0.005, mat(0x1a2028, { metalness: 0.1, roughness: 0.8 }), [0, H * 0.1, 0.009]));
  // 玻璃罩（注意：坐标相对 dial 组，需减去组的 z 偏移）
  const cover = box(W * 0.88, H * 0.88, 0.015, M.clear({ opacity: 0.1 }), [0, yC, 0.014]);
  dial.add(cover);
  root.add(part(dial, 'dial'));

  // —— 指针（绕转轴偏转） ——
  const needle = grp();
  const needleArm = grp(0, pivotY, zFace + 0.016);
  needleArm.add(box(0.016, arcR * 0.88, 0.008, mat(0xd4443f, { metalness: 0.2, roughness: 0.5 }), [0, arcR * 0.44, 0]));
  needleArm.add(cyl(0.034, 0.034, 0.014, mat(0x1a2028, { metalness: 0.3, roughness: 0.6 }), [0, 0, 0.004], [Math.PI / 2, 0, 0]));
  needleArm.add(box(0.026, 0.07, 0.008, mat(0xd4443f, { metalness: 0.2, roughness: 0.5 }), [0, -0.045, 0]));
  needle.add(needleArm);
  root.add(part(needle, 'needle'));

  // —— 测量机构（内部：线圈 + 永磁铁 + 游丝） ——
  const movement = grp(0, pivotY, -D * 0.08);
  movement.add(cyl(0.12, 0.12, 0.1, mat(0x8a5a2b, { metalness: 0.3, roughness: 0.7 }), [0, 0, 0], [Math.PI / 2, 0, 0]));
  for (let i = 0; i < 12; i += 1) {
    movement.add(ring(0.125, 0.011, M.copper(), [0, 0, -0.05 + i * 0.009], [0, 0, 0]));
  }
  movement.add(box(0.22, 0.22, 0.08, mat(0x6f7984, { metalness: 0.9, roughness: 0.4 }), [0, 0, 0.05]));
  root.add(part(movement, 'movement'));

  // —— 背面接线端子 ——
  const terms = grp();
  [-0.18, 0.18].forEach((x) => {
    [0.34, 0.66].forEach((ty) => {
      terms.add(cyl(0.042, 0.042, 0.06, M.silver(), [x, H * ty, -D / 2 - 0.02], [Math.PI / 2, 0, 0]));
      terms.add(box(0.1, 0.1, 0.02, mat(0x2b3138, { metalness: 0.3, roughness: 0.7 }), [x, H * ty, -D / 2 + 0.005]));
    });
  });
  root.add(part(terms, 'case'));

  const state = { on: true };
  const api = {
    root,
    hasToggle: true,
    toggleOff: '无信号（0）',
    toggleOn: '有信号（指针偏转）',
    setOn(on) {
      state.on = on;
    },
    update(t) {
      const load = state.on ? 0.5 + 0.32 * Math.sin(t * 0.9) + 0.08 * Math.sin(t * 5.3) : -0.02;
      const a = -Math.PI * 0.36 + load * Math.PI * 0.72;
      const k = 0.12;
      needleArm.userData.a = needleArm.userData.a === undefined ? a : needleArm.userData.a;
      needleArm.userData.a += (a - needleArm.userData.a) * k;
      needleArm.rotation.z = -needleArm.userData.a;
      movement.children.forEach((c) => {
        if (c.isMesh && c.material && c.material.emissive) {
          c.material.emissive.setHex(state.on ? 0x8b5cf6 : 0x000000);
          c.material.emissiveIntensity = state.on ? 0.2 : 0;
        }
      });
    },
  };
  api.setOn(true);
  return api;
}

/* ========================================================================== */
/*  17. 微机保护测控装置                                                      */
/* ========================================================================== */
function buildProtection() {
  const root = grp();

  // ===== 真实尺寸：宽 483 × 高 177 × 深 200 mm =====
  // 4U 19 英寸机箱微机保护测控装置，面板左屏右键、左侧一列状态灯
  const K = mmScale([483, 177, 200], 2.6);
  const W = 483 * K;
  const H = 177 * K;
  const D = 200 * K;
  const yB = 0.07; // 底部安装脚高度
  const yC = yB + H / 2;
  const zF = D / 2;

  // —— 机箱与前面板 ——
  const kase = grp();
  kase.add(box(W, H, D, mat(0x4a5563, { metalness: 0.5, roughness: 0.5, grain: 'grain', grainRepeat: 3 }), [0, yC, 0]));
  kase.add(box(W * 1.005, H * 1.012, 0.028, mat(0x3a434f, { metalness: 0.5, roughness: 0.55 }), [0, yC, zF]));
  // 底部安装脚
  [-1, 1].forEach((s) => {
    kase.add(box(0.12, yB, D * 0.82, mat(0x2f3843, { metalness: 0.4, roughness: 0.6 }), [s * (W / 2 - 0.18), yB / 2, 0]));
  });
  // 两侧散热孔
  for (let i = 0; i < 5; i += 1) {
    [1, -1].forEach((s) => {
      kase.add(box(0.016, 0.022, D * 0.46, mat(0x1e242c, { metalness: 0.3, roughness: 0.9 }), [s * (W / 2 + 0.008), yB + 0.16 + i * 0.15, -D * 0.08]));
    });
  }
  // 铭牌
  const plate = nameplate(0.5, 0.14, 'AM5SE-851', { w: 260, h: 76, font: 'bold 36px Arial, sans-serif' });
  plate.position.set(W * 0.3, yB + H * 0.16, zF + 0.03);
  kase.add(plate);
  root.add(part(kase, 'case'));

  // —— 液晶显示屏（面板左侧约 45%） ——
  const screenMat = mat(0x0c1a16, { metalness: 0.15, roughness: 0.22, emissive: 0x14532d, emissiveIntensity: 0.5 });
  const screen = grp(-W * 0.16, yB + H * 0.56, zF + 0.024);
  screen.add(box(W * 0.46, H * 0.62, 0.02, mat(0x222a33, { metalness: 0.4, roughness: 0.6 })));
  screen.add(box(W * 0.43, H * 0.55, 0.012, screenMat, [0, 0, 0.014]));
  const lines = [];
  for (let i = 0; i < 4; i += 1) {
    const l = box(W * (0.34 - i * 0.045), 0.018, 0.004, mat(0x4ade80, { metalness: 0, roughness: 0.4, emissive: 0x4ade80, emissiveIntensity: 1 }), [-W * 0.03 + i * 0.012, H * 0.18 - i * H * 0.12, 0.022]);
    lines.push(l);
    screen.add(l);
  }
  root.add(part(screen, 'screen'));

  // —— 操作按键（面板右侧 3×3） ——
  const keys = grp(W * 0.31, yB + H * 0.5, zF + 0.024);
  for (let i = 0; i < 9; i += 1) {
    const cx = (i % 3) - 1;
    const cy = Math.floor(i / 3) - 1;
    keys.add(box(W * 0.075, H * 0.17, 0.026, mat(0x8a95a3, { metalness: 0.3, roughness: 0.6 }), [cx * W * 0.095, -cy * H * 0.24, 0]));
    keys.add(box(W * 0.05, H * 0.1, 0.008, mat(0x6f7681, { metalness: 0.3, roughness: 0.7 }), [cx * W * 0.095, -cy * H * 0.24, 0.016]));
  }
  root.add(part(keys, 'keys'));

  // —— 状态指示灯（面板最左侧一列） ——
  const leds = grp(-W * 0.44, 0, zF + 0.024);
  const ledDefs = [
    { c: 0x4ade80, label: 0 },
    { c: 0xfacc15, label: 1 },
    { c: 0xef4444, label: 2 },
    { c: 0x38bdf8, label: 3 },
  ];
  const ledMeshes = [];
  ledDefs.forEach((d, i) => {
    const m = mat(d.c, { metalness: 0.1, roughness: 0.25, emissive: d.c, emissiveIntensity: 1 });
    leds.add(cyl(0.035, 0.035, 0.03, m, [0, yB + H * 0.78 - i * H * 0.19, 0.012], [Math.PI / 2, 0, 0]));
    ledMeshes.push(m);
  });
  root.add(part(leds, 'leds'));

  // —— 背面端子排（电流/电压输入、开入开出、电源与通信） ——
  const terminals = grp(0, 0, -zF + 0.08);
  for (let i = 0; i < 6; i += 1) {
    const b = grp(-W * 0.4 + i * W * 0.16, 0, 0);
    b.add(box(W * 0.135, H * 0.62, 0.16, mat(0x2f3843, { metalness: 0.2, roughness: 0.8 }), [0, yC, 0]));
    for (let j = 0; j < 3; j += 1) {
      b.add(cyl(0.026, 0.026, 0.035, M.silver(), [0, yC + H * 0.19 - j * H * 0.19, -0.09], [Math.PI / 2, 0, 0]));
    }
    terminals.add(b);
  }
  root.add(part(terminals, 'terminals'));

  const state = { on: true };
  const api = {
    root,
    hasToggle: true,
    toggleOff: '装置停运（压板退出）',
    toggleOn: '装置运行（保护投入）',
    setOn(on) {
      state.on = on;
    },
    update(t) {
      screenMat.emissiveIntensity = state.on ? 0.5 : 0.05;
      lines.forEach((l, i) => {
        l.visible = state.on;
        l.material.emissiveIntensity = state.on ? 0.5 + 0.5 * Math.abs(Math.sin(t * 2 + i * 0.8)) : 0;
      });
      ledMeshes.forEach((m, i) => {
        if (!state.on) {
          m.emissiveIntensity = 0.05;
          return;
        }
        if (i === 0) m.emissiveIntensity = 0.6 + 0.4 * Math.abs(Math.sin(t * 1.4));
        else if (i === 3) m.emissiveIntensity = 0.4 + 0.6 * Math.abs(Math.sin(t * 3.2));
        else m.emissiveIntensity = 0.25;
      });
    },
  };
  api.setOn(true);
  return api;
}

/* ========================================================================== */
/*  18. 万能式断路器（低压框架断路器）                                        */
/* ========================================================================== */
function buildLVBreaker() {
  const root = grp();
  const movers = [];

  // —— 抽屉座 ——（外形按真实样本 425×500×350mm 标定：X×0.94 略收、Z×1.28 加深）
  const drawer = grp();
  drawer.add(box(1.97, 0.42, 1.73, mat(0x46515e, { metalness: 0.5, roughness: 0.55 }), [0, 0.21, 0]));
  drawer.add(box(1.83, 0.08, 1.6, M.steel(), [0, 0.46, 0]));
  [-0.83, 0.83].forEach((x) => {
    drawer.add(box(0.08, 0.12, 1.47, M.silver(), [x, 0.56, 0]));
    [-0.64, 0.64].forEach((z) => {
      drawer.add(cyl(0.06, 0.06, 0.09, M.bakelite(), [x, 0.1, z], [Math.PI / 2, 0, 0]));
    });
  });
  root.add(part(drawer, 'drawer'));

  // —— 框架本体 ——
  const frame = grp();
  frame.add(box(1.86, 1.34, 1.56, mat(0x5a6675, { metalness: 0.55, roughness: 0.5 }), [0, 1.29, 0]));
  frame.add(box(1.88, 0.06, 1.59, M.steel(), [0, 1.98, 0]));
  frame.add(box(1.75, 1.3, 0.06, mat(0x39424e, { metalness: 0.5, roughness: 0.55 }), [0, 1.29, 0.81]));
  // 上、下接线端子
  [-0.58, 0, 0.58].forEach((x) => {
    frame.add(box(0.38, 0.09, 0.44, M.copperBright(), [x, 1.94, -0.46]));
    frame.add(box(0.38, 0.09, 0.44, M.copperBright(), [x, 0.66, -0.46]));
    frame.add(cyl(0.05, 0.05, 0.12, M.silver(), [x, 2.0, -0.46]));
    frame.add(cyl(0.05, 0.05, 0.12, M.silver(), [x, 0.6, -0.46]));
  });
  root.add(part(frame, 'frame'));

  // —— 灭弧室（半透明，内部动静触头可见） ——
  const chamber = grp();
  for (let i = 0; i < 3; i += 1) {
    const x = -0.58 + i * 0.58;
    const c = grp(x, 2.28, 0);
    c.add(box(0.43, 0.56, 0.9, M.porcelain({ shell: 0.26 }), [0, 0, 0]));
    outline(c, 0x9fd8ff, 0.4);
    // 灭弧栅片
    for (let j = 0; j < 6; j += 1) {
      c.add(box(0.38, 0.02, 0.77, M.steel(), [0, -0.2 + j * 0.05, -0.04]));
    }
    chamber.add(c);

    // 静触头
    const st = grp(x, 2.28, 0.2);
    st.add(box(0.15, 0.09, 0.26, M.silver(), [0, -0.1, 0]));
    st.add(cyl(0.05, 0.05, 0.24, M.copper(), [0, -0.24, 0]));
    chamber.add(st);
  }
  root.add(part(chamber, 'arc_chamber'));

  // —— 主触头（可动） ——
  const contacts = grp();
  for (let i = 0; i < 3; i += 1) {
    const x = -0.58 + i * 0.58;
    const mv = grp(x, 2.28, 0.2);
    mv.add(box(0.15, 0.09, 0.26, M.silver(), [0, -0.26, 0]));
    mv.add(cyl(0.05, 0.05, 0.3, M.copperBright(), [0, -0.44, 0]));
    mv.userData.baseY = -0.26;
    contacts.add(mv);
    movers.push(mv);
  }
  root.add(part(contacts, 'frame'));

  // —— 操动机构 ——
  const mech = grp(1.05, 1.29, 0);
  mech.add(box(0.28, 1.2, 1.41, mat(0x49535f, { metalness: 0.5, roughness: 0.55 })));
  const handle = grp(0, 0.1, 0.51);
  handle.add(cyl(0.045, 0.045, 0.55, M.silver(), [0, -0.2, 0]));
  handle.add(cyl(0.06, 0.06, 0.13, mat(0xc0392b, { metalness: 0.3, roughness: 0.5 }), [0, -0.46, 0], [0, 0, Math.PI / 2]));
  mech.add(handle);
  mech.add(box(0.24, 0.2, 0.08, mat(0x2b3138, { metalness: 0.3, roughness: 0.7 }), [0, -0.4, 0.72]));
  root.add(part(mech, 'mechanism'));

  // —— 智能控制器（脱扣器） ——
  const ctrl = grp(-0.39, 1.42, 0.84);
  const screenMat = mat(0x0b1a14, { metalness: 0.15, roughness: 0.25, emissive: 0x22c55e, emissiveIntensity: 0.5 });
  ctrl.add(box(0.83, 0.72, 0.06, mat(0x2b3138, { metalness: 0.3, roughness: 0.65 })));
  ctrl.add(box(0.62, 0.36, 0.04, screenMat, [0, 0.12, 0.05]));
  const digits = [];
  for (let i = 0; i < 3; i += 1) {
    const d = box(0.47 - i * 0.075, 0.04, 0.01, mat(0x4ade80, { metalness: 0, roughness: 0.4, emissive: 0x4ade80, emissiveIntensity: 1 }), [-0.056 + i * 0.028, 0.22 - i * 0.1, 0.07]);
    digits.push(d);
    ctrl.add(d);
  }
  for (let i = 0; i < 4; i += 1) {
    ctrl.add(box(0.13, 0.09, 0.04, mat(0x6b7684, { metalness: 0.3, roughness: 0.6 }), [-0.28 + i * 0.19, -0.26, 0.05]));
  }
  const ctrlLed = mat(C.green, { metalness: 0.1, roughness: 0.3, emissive: C.green, emissiveIntensity: 1 });
  ctrl.add(cyl(0.035, 0.035, 0.05, ctrlLed, [0.28, 0.3, 0.05], [Math.PI / 2, 0, 0]));
  root.add(part(ctrl, 'controller'));

  const state = { on: false };
  let k = 0;
  const api = {
    root,
    hasToggle: true,
    toggleOff: '分闸（断开）',
    toggleOn: '合闸（接通）',
    setOn(on) {
      state.on = on;
    },
    update(t, on, dt) {
      const dtv = dt || 0.016;
      k += ((state.on ? 1 : 0) - k) * Math.min(1, dtv * 9);
      movers.forEach((m) => {
        m.position.y = 2.28 + m.userData.baseY * (1 - k) + 0.07 * k;
      });
      handle.rotation.x = -0.5 + 0.9 * k;
      screenMat.emissiveIntensity = state.on ? 0.75 : 0.25;
      digits.forEach((d, i) => {
        d.material.emissiveIntensity = state.on ? 0.5 + 0.5 * Math.abs(Math.sin(t * 2 + i * 0.6)) : 0.12;
      });
      ctrlLed.emissiveIntensity = state.on ? 1 : 0.08;
      ctrlLed.emissive.setHex(state.on ? C.green : 0x555555);
    },
  };
  api.setOn(false);
  return api;
}

/* ========================================================================== */
/*  19. 塑壳断路器                                                            */
/* ========================================================================== */
function buildMCCB() {
  const root = grp();

  // 塑壳断路器外壳：阻燃热塑壳体，实体
  const kaseMat = mat(0xd3d7dc, { metalness: 0.08, roughness: 0.44, coat: 0.5, coatRoughness: 0.24, grain: 'grain', grainRepeat: 2, shell: 0.4 });

  // 外壳（半透明，便于观察内部脱扣机构）；外形按 250A 三极塑壳 107×165×86mm 标定
  // 加宽 ×1.32、加深 ×1.24，成为真实的"高瘦"三极壳体
  const kase = grp();
  kase.add(roundedBox(1.14, 1.5, 0.82, 0.08, kaseMat, [0, 0.83, 0]));
  outline(kase, 0xb9c2cc, 0.55);
  kase.add(box(1.19, 0.06, 0.87, mat(0xb9bfc6, { metalness: 0.2, roughness: 0.6 }), [0, 1.6, 0]));
  kase.add(box(1.19, 0.06, 0.87, mat(0xb9bfc6, { metalness: 0.2, roughness: 0.6 }), [0, 0.08, 0]));
  // 正面凹槽
  kase.add(box(0.66, 0.66, 0.03, mat(0xbcc2c9, { metalness: 0.15, roughness: 0.6, grain: 'grain', grainRepeat: 2 }), [0, 0.86, 0.42]));
  // 铭牌与整定值标识
  const plate = nameplate(0.54, 0.2, 'NSX250', { w: 300, h: 110, font: 'bold 48px Arial, sans-serif' });
  plate.position.set(0, 1.42, 0.436);
  kase.add(plate);
  const plate2 = nameplate(0.42, 0.14, 'In=250A  Ir=1.0', { w: 300, h: 100, bg: '#20262e', fg: '#cfd6de', font: 'bold 28px Arial, sans-serif' });
  plate2.position.set(0, 0.54, 0.436);
  kase.add(plate2);
  root.add(part(kase, 'case'));

  // 接线端子
  const terminals = grp();
  [-0.34, 0, 0.34].forEach((x) => {
    [1.66, 0.02].forEach((y) => {
      terminals.add(box(0.26, 0.08, 0.57, M.copperBright(), [x, y, -0.02]));
      terminals.add(cyl(0.045, 0.045, 0.07, M.silver(), [x, y + (y > 1 ? 0.06 : -0.06), 0.2]));
      terminals.add(cyl(0.045, 0.045, 0.07, M.silver(), [x, y + (y > 1 ? 0.06 : -0.06), -0.2]));
    });
  });
  root.add(part(terminals, 'terminals'));

  // 灭弧栅片
  const arc = grp(0, 1.36, 0);
  for (let i = 0; i < 8; i += 1) {
    arc.add(box(0.82, 0.018, 0.55, M.steel(), [0, -i * 0.035, 0]));
  }
  root.add(part(arc, 'arc'));

  // 脱扣机构：双金属片 + 电磁线圈
  const trip = grp();
  const bimetal = grp(-0.26, 0.72, 0);
  bimetal.add(box(0.07, 0.42, 0.12, mat(0xb08968, { metalness: 0.7, roughness: 0.4 }), [0, 0, 0]));
  bimetal.add(box(0.07, 0.42, 0.12, mat(0x8d99a6, { metalness: 0.85, roughness: 0.35 }), [0.04, 0, 0]));
  trip.add(bimetal);
  const coil = grp(0.29, 0.72, 0);
  coil.add(cyl(0.06, 0.06, 0.34, mat(0x6f7984, { metalness: 0.85, roughness: 0.4 }), [0, 0, 0]));
  for (let i = 0; i < 12; i += 1) {
    coil.add(ring(0.075, 0.012, M.copper(), [0, -0.14 + i * 0.025, 0], [Math.PI / 2, 0, 0]));
  }
  trip.add(coil);
  trip.add(box(0.53, 0.05, 0.37, mat(0x8d99a6, { metalness: 0.85, roughness: 0.35 }), [0, 0.44, 0]));
  root.add(part(trip, 'trip'));

  // 操作手柄
  const handle = grp(0, 1.16, 0.37);
  handle.add(box(0.29, 0.3, 0.15, mat(0x2b3138, { metalness: 0.3, roughness: 0.55 }), [0, 0.16, 0]));
  handle.add(cyl(0.07, 0.07, 0.34, mat(0x2b3138, { metalness: 0.3, roughness: 0.55 }), [0, 0, 0.06], [0, 0, Math.PI / 2]));
  root.add(part(handle, 'handle'));

  const state = { on: true };
  let k = 1;
  const api = {
    root,
    hasToggle: true,
    toggleOff: '分闸 OFF',
    toggleOn: '合闸 ON',
    setOn(on) {
      state.on = on;
    },
    update(t, on, dt) {
      k += ((state.on ? 1 : 0) - k) * Math.min(1, (dt || 0.016) * 12);
      handle.rotation.x = 0.62 - 1.24 * k;
      const heat = state.on ? 0.18 + 0.1 * Math.sin(t * 2.6) : 0;
      coil.children.forEach((c) => {
        if (c.isMesh && c.material.emissive) {
          c.material.emissive.setHex(state.on ? 0xd97706 : 0x000000);
          c.material.emissiveIntensity = heat;
        }
      });
    },
  };
  api.setOn(true);
  return api;
}

/* ========================================================================== */
/*  20. 双电源自动转换开关                                                    */
/* ========================================================================== */
function buildATS() {
  const root = grp();
  const blades = [];

  const base = grp();
  base.add(box(2.5, 0.18, 1.2, mat(0x46515e, { metalness: 0.5, roughness: 0.55 }), [0, 0.09, 0]));
  base.add(box(2.3, 0.06, 1.05, M.steel(), [0, 0.2, 0]));
  root.add(part(base, 'terminal'));

  // —— 两台开关本体（半透明可观察刀闸） ——
  [-0.78, 0.78].forEach((x, idx) => {
    const body = grp(x, 0, 0);
    body.add(box(0.86, 0.86, 0.96, M.plasticGrey({ shell: 0.2 }), [0, 0.72, 0]));
    outline(body, 0x9fd8ff, 0.35);
    body.add(box(0.9, 0.08, 1.0, mat(0x5a6675, { metalness: 0.5, roughness: 0.5 }), [0, 0.28, 0]));
    body.add(box(0.9, 0.08, 1.0, mat(0x5a6675, { metalness: 0.5, roughness: 0.5 }), [0, 1.16, 0]));

    // 静触头（上下各一）
    body.add(box(0.5, 0.07, 0.14, M.copperBright(), [0, 1.02, -0.22]));
    body.add(box(0.5, 0.07, 0.14, M.copperBright(), [0, 0.42, -0.22]));
    // 刀臂（绕上触头转动）
    const pivot = grp(0, 1.02, -0.22);
    pivot.add(box(0.07, 0.5, 0.09, M.copper(), [0, -0.28, 0]));
    pivot.add(box(0.12, 0.1, 0.18, M.copperBright(), [0, -0.5, 0]));
    pivot.userData.idx = idx;
    body.add(pivot);
    blades.push(pivot);

    // 进出线端子
    body.add(box(0.5, 0.06, 0.22, M.copperBright(), [0, 1.24, -0.24]));
    body.add(box(0.5, 0.06, 0.22, M.copperBright(), [0, 0.34, -0.24]));
    root.add(part(body, 'body'));
  });

  // —— 电机驱动机构 ——
  const motor = grp(0, 0.62, 0);
  motor.add(box(0.56, 0.7, 0.86, mat(0x5a6675, { metalness: 0.5, roughness: 0.5 })));
  motor.add(cyl(0.16, 0.16, 0.42, mat(0x39424e, { metalness: 0.6, roughness: 0.45 }), [0, 0, 0.5], [Math.PI / 2, 0, 0]));
  motor.add(cyl(0.05, 0.05, 0.2, M.silver(), [0, 0, 0.72], [Math.PI / 2, 0, 0]));
  for (let i = 0; i < 8; i += 1) {
    motor.add(box(0.5, 0.03, 0.03, mat(0x2b3138, { metalness: 0.4, roughness: 0.7 }), [0, -0.28 + i * 0.08, 0.44]));
  }
  root.add(part(motor, 'motor'));

  // —— 机械互锁连杆 ——
  const interlock = grp();
  const bar = box(1.7, 0.09, 0.1, mat(0xc0392b, { metalness: 0.6, roughness: 0.4 }), [0, 0.5, 0.34]);
  interlock.add(bar);
  interlock.add(box(0.12, 0.2, 0.12, M.steel(), [-0.8, 0.5, 0.34]));
  interlock.add(box(0.12, 0.2, 0.12, M.steel(), [0.8, 0.5, 0.34]));
  root.add(part(interlock, 'interlock'));

  // —— 控制器 ——
  const ctrl = grp(0, 1.44, 0);
  ctrl.add(box(1.5, 0.62, 0.9, mat(0x5a6675, { metalness: 0.5, roughness: 0.5 })));
  const cScreen = mat(0x0c1a16, { metalness: 0.15, roughness: 0.25, emissive: 0x22d3ee, emissiveIntensity: 0.6 });
  ctrl.add(box(0.66, 0.34, 0.03, cScreen, [-0.34, 0.04, 0.47]));
  const leds = [];
  const ledColors = [C.green, C.yellow, C.red, C.blue];
  ledColors.forEach((c, i) => {
    const m = mat(c, { metalness: 0.1, roughness: 0.3, emissive: c, emissiveIntensity: 0.8 });
    ctrl.add(cyl(0.05, 0.05, 0.05, m, [0.12 + i * 0.16, 0.16, 0.46], [Math.PI / 2, 0, 0]));
    leds.push(m);
  });
  for (let i = 0; i < 3; i += 1) {
    ctrl.add(box(0.16, 0.1, 0.04, mat(0x39424e, { metalness: 0.4, roughness: 0.6 }), [0.12 + i * 0.2, -0.12, 0.47]));
  }
  root.add(part(ctrl, 'controller'));

  // —— 常用/备用电源与负荷端子 ——
  const terminals = grp();
  [-0.78, 0.78].forEach((x) => {
    terminals.add(box(1.1, 0.08, 0.24, M.copperBright(), [x, 1.82, -0.3]));
    [-0.32, 0, 0.32].forEach((dz) => {
      terminals.add(cyl(0.05, 0.05, 0.12, M.silver(), [x + dz, 1.88, -0.3]));
    });
  });
  terminals.add(box(1.2, 0.08, 0.24, M.copperBright(), [0, 0.26, 0.5]));
  [-0.4, 0, 0.4].forEach((dx) => {
    terminals.add(cyl(0.05, 0.05, 0.12, M.silver(), [dx, 0.2, 0.5]));
  });
  root.add(part(terminals, 'terminal'));

  const state = { on: false }; // false = 常用电源供电，true = 备用电源供电
  const api = {
    root,
    hasToggle: true,
    toggleOff: '常用电源供电',
    toggleOn: '切换至备用电源',
    setOn(on) {
      state.on = on;
    },
    update(t, on, dt) {
      blades.forEach((b, i) => {
        const closed = state.on ? i === 1 : i === 0;
        const target = closed ? 0 : 0.92;
        b.userData.k = b.userData.k === undefined ? target : b.userData.k;
        b.userData.k += (target - b.userData.k) * Math.min(1, (dt || 0.016) * 6);
        b.rotation.x = b.userData.k;
      });
      bar.position.x = state.on ? 0.28 : -0.28;
      leds.forEach((m, i) => {
        const active = state.on ? i === 2 : i === 0;
        m.emissiveIntensity = active ? 0.7 + 0.3 * Math.abs(Math.sin(t * 3)) : 0.1;
      });
      cScreen.emissiveIntensity = 0.4 + 0.3 * Math.abs(Math.sin(t * 1.6));
    },
  };
  api.setOn(false);
  return api;
}

/* ========================================================================== */
/*  21. 浪涌保护器                                                            */
/* ========================================================================== */
function buildSPD() {
  const root = grp();
  const modules = [];
  const indicators = [];

  // ===== 真实尺寸：宽 72 × 高 90 × 深 70 mm =====
  // 4P 模数化电涌保护器，占 4 个 18mm 模数，卡装在 35mm DIN 导轨上
  const K = mmScale([72, 90, 70], 1.5);
  const W = 72 * K;
  const H = 90 * K;
  const D = 70 * K;
  const PITCH = 18 * K; // 单个模数宽度
  const yRail = 0.11; // 导轨顶面
  const cy = yRail + H / 2; // 模块中心高度
  const hh = H / 2;

  // —— 35mm DIN 导轨与卡座 ——
  const base = grp();
  base.add(box(W + 0.36, 0.07, 0.1, mat(0xa9b2bd, { metalness: 0.85, roughness: 0.35 }), [0, yRail - 0.035, -D * 0.38]));
  base.add(box(W + 0.24, 0.05, 0.34, mat(0x8d99a6, { metalness: 0.8, roughness: 0.45 }), [0, yRail - 0.11, -D * 0.2]));
  [-1, 1].forEach((s) => {
    base.add(box(0.07, 0.24, 0.1, mat(0xa9b2bd, { metalness: 0.85, roughness: 0.35 }), [s * (W / 2 + 0.14), yRail - 0.09, -D * 0.38]));
    base.add(box(0.26, 0.05, 0.26, mat(0x3a424c, { metalness: 0.4, roughness: 0.6 }), [s * (W / 2 + 0.14), yRail - 0.2, -D * 0.2]));
  });
  root.add(aux(part(base, 'terminal')));

  // —— 四个可插拔保护模块 ——
  // 浪涌保护器外壳：白色阻燃热塑壳体，实体
  const bodyMat = mat(0xe4e7ea, { metalness: 0.08, roughness: 0.42, coat: 0.5, coatRoughness: 0.24, grain: 'grain', grainRepeat: 2, shell: 0.34 });
  for (let n = 0; n < 4; n += 1) {
    const mod = grp((n - 1.5) * PITCH, cy, 0);

    // 模块化绝缘外壳（可整体插拔更换）
    const shell = grp();
    shell.add(roundedBox(PITCH * 0.94, H * 0.97, D * 0.98, 0.03, bodyMat, [0, 0, 0]));
    outline(shell, 0xc2cad3, 0.5);
    shell.add(box(PITCH * 0.96, H * 0.09, D * 0.99, mat(0xc0392b, { metalness: 0.15, roughness: 0.5 }), [0, hh * 0.92, 0]));
    shell.add(box(PITCH * 0.96, H * 0.09, D * 0.99, mat(0x39424e, { metalness: 0.4, roughness: 0.55 }), [0, -hh * 0.92, 0]));
    // 模块之间的绝缘隔板：四片模块并排时，这是相邻两片的分界
    shell.add(box(PITCH * 0.055, H * 0.88, D * 0.84, mat(0xc9ced6, { metalness: 0.1, roughness: 0.72 }), [PITCH * 0.47, 0, 0]));
    // 免工具插拔卡扣：顶部扳动的卡舌 + 卡口
    shell.add(box(PITCH * 0.3, H * 0.055, 0.022, mat(0x39424e, { metalness: 0.35, roughness: 0.6 }), [0, -H * 0.41, D * 0.42]));
    shell.add(box(PITCH * 0.22, H * 0.1, 0.02, mat(0x2b3138, { metalness: 0.3, roughness: 0.7 }), [0, -H * 0.35, D * 0.46]));
    // 上、下接线螺钉（带垫片）
    shell.add(cyl(0.028, 0.028, 0.06, M.silver(), [0, hh * 1.02, 0]));
    shell.add(cyl(0.042, 0.042, 0.012, M.silver(), [0, hh * 1.05, 0]));
    shell.add(cyl(0.028, 0.028, 0.06, M.silver(), [0, -hh * 1.02, 0]));
    shell.add(cyl(0.042, 0.042, 0.012, M.silver(), [0, -hh * 1.05, 0]));
    // 正面铭牌
    const plate = nameplate(PITCH * 0.8, H * 0.24, 'T2', { w: 128, h: 96, font: 'bold 52px Arial, sans-serif' });
    plate.position.set(0, -H * 0.18, D * 0.5 - 0.004);
    shell.add(plate);
    mod.add(part(shell, 'body'));

    // 内部氧化锌阀片组
    const elem = grp();
    for (let i = 0; i < 6; i += 1) {
      elem.add(cyl(H * 0.1, H * 0.1, H * 0.075, mat(0x2b3038, { metalness: 0.65, roughness: 0.65 }), [0, -H * 0.22 + i * H * 0.088, 0]));
    }
    mod.add(part(elem, 'element'));

    // 状态指示窗（绿=正常 / 红=已失效脱扣）
    const indMat = mat(C.green, { metalness: 0.1, roughness: 0.3, emissive: C.green, emissiveIntensity: 0.8 });
    const indGroup = grp();
    indGroup.add(box(PITCH * 0.45, H * 0.075, 0.012, indMat, [0, H * 0.3, D * 0.5]));
    mod.add(part(indGroup, 'indicator'));

    indicators.push(indMat);
    modules.push(mod);
    root.add(mod);
  }

  // —— SPD 专用的后备保护（上级熔断器，属外接附件） ——
  const prot = grp(0, cy + H * 0.78, -D * 0.12);
  const caseMat = mat(0xe8e5da, { metalness: 0.05, roughness: 0.45 });
  [0, 1, 2].forEach((i) => {
    const x = (i - 1) * 0.3;
    prot.add(cyl(0.072, 0.072, 0.34, caseMat, [x, 0, 0], [0, 0, Math.PI / 2]));
    [-0.19, 0.19].forEach((dx) => {
      prot.add(cyl(0.079, 0.079, 0.065, mat(0xa9b2bd, { metalness: 0.85, roughness: 0.35 }), [x + dx, 0, 0], [0, 0, Math.PI / 2]));
    });
  });
  root.add(aux(part(prot, 'protector')));

  const state = { on: true }; // on = 正常运行
  let k = 1;
  const api = {
    root,
    hasToggle: true,
    toggleOff: '阀片失效（已脱扣）',
    toggleOn: '正常运行',
    setOn(on) {
      state.on = on;
    },
    update(t, on, dt) {
      k += ((state.on ? 1 : 0) - k) * Math.min(1, (dt || 0.016) * 5);
      modules.forEach((m) => {
        m.position.y = cy + 0.14 * (1 - k); // 失效后模块弹出，便于识别更换
      });
      indicators.forEach((m) => {
        m.emissive.setHex(state.on ? C.green : C.red);
        m.emissiveIntensity = state.on ? 0.5 + 0.3 * Math.abs(Math.sin(t * 1.8)) : 1.1;
      });
    },
  };
  api.setOn(true);
  return api;
}

/* ========================================================================== */
/*  22. 交流接触器与热过载继电器                                              */
/* ========================================================================== */
function buildContactor() {
  const root = grp();
  const movers = [];

  // ===== 真实尺寸 =====
  // 接触器 TeSys LC1D40：宽 55 × 高 122 × 深 120 mm
  // 热过载继电器 LRD：宽 55 × 高 75 × 深 120 mm（卡装在接触器下方）
  // 辅助触点模块：高 26 mm（插装在接触器顶部）
  const TOTAL = 122 + 75 + 26;
  const K = mmScale([55, TOTAL, 120], 2.9);
  const W = 55 * K;
  const D = 120 * K;
  const Hc = 122 * K; // 接触器本体高
  const Hf = 75 * K; // 热继电器高
  const Ha = 26 * K; // 辅助模块高
  const yFR = Hf / 2;
  const yC = Hf + Hc / 2;
  const yAux = Hf + Hc + Ha / 2;
  const zPh = [-0.44, 0, 0.44]; // 三极沿深度方向排列（1L1/3L2/5L3）

  // —— 热过载继电器（FR，位于接触器下方） ——
  const thermal = grp(0, yFR, 0);
  thermal.add(box(W, Hf * 0.96, D * 0.92, mat(0xcfd3d8, { metalness: 0.1, roughness: 0.5 })));
  thermal.add(box(W * 0.92, Hf * 0.6, 0.03, mat(0x2b3138, { metalness: 0.3, roughness: 0.65 }), [0, 0, D * 0.46]));
  // 电流整定旋钮与复位按钮
  const dial = cyl(0.1, 0.1, 0.05, mat(0x3f4854, { metalness: 0.5, roughness: 0.5 }), [0, Hf * 0.1, D * 0.49], [Math.PI / 2, 0, 0]);
  thermal.add(dial);
  thermal.add(box(0.025, 0.018, 0.07, mat(0xf4f6f8, { metalness: 0.1, roughness: 0.5 }), [0, Hf * 0.1, D * 0.52]));
  thermal.add(cyl(0.045, 0.045, 0.05, mat(C.red, { metalness: 0.2, roughness: 0.5 }), [-W * 0.26, -Hf * 0.22, D * 0.5], [Math.PI / 2, 0, 0]));
  // 热元件主回路导体与接线端子
  zPh.forEach((z) => {
    thermal.add(box(W * 0.55, 0.05, 0.18, M.copper(), [0, Hf * 0.5, z]));
    thermal.add(box(W * 0.55, 0.05, 0.18, M.copper(), [0, -Hf * 0.5, z]));
    thermal.add(cyl(0.035, 0.035, 0.05, M.silver(), [-W * 0.16, Hf * 0.53, z]));
    thermal.add(cyl(0.035, 0.035, 0.05, M.silver(), [W * 0.16, Hf * 0.53, z]));
  });
  root.add(part(thermal, 'thermal'));

  // —— 接触器外壳（半透明，内部结构可见） ——
  const shell = grp();
  shell.add(box(W, Hc * 0.98, D, M.clear({ opacity: 0.14 }), [0, yC, 0]));
  outline(shell, 0x9fd8ff, 0.42);
  root.add(part(shell, 'contacts'));

  // —— 电磁系统：线圈 + 铁芯（位于本体后部） ——
  const coil = grp(0, 0, 0);
  coil.add(cyl(D * 0.16, D * 0.16, Hc * 0.3, mat(0x8a5a2b, { metalness: 0.3, roughness: 0.7 }), [0, yC - Hc * 0.22, -D * 0.3]));
  for (let i = 0; i < 16; i += 1) {
    coil.add(ring(D * 0.163, 0.012, M.copper(), [0, yC - Hc * 0.32 + i * Hc * 0.019, -D * 0.3], [Math.PI / 2, 0, 0]));
  }
  coil.add(cyl(D * 0.1, D * 0.1, Hc * 0.42, mat(0x6f7984, { metalness: 0.9, roughness: 0.4 }), [0, yC - Hc * 0.2, -D * 0.3]));
  coil.add(box(W * 0.7, 0.06, D * 0.4, mat(0x6f7984, { metalness: 0.9, roughness: 0.4 }), [0, yC - Hc * 0.02, -D * 0.3]));
  root.add(part(coil, 'coil'));

  // —— 衔铁与反力弹簧 ——
  const yArm = yC - Hc * 0.1;
  const armature = grp(0, yArm, -D * 0.3);
  armature.add(box(W * 0.7, 0.05, D * 0.36, mat(0x7d8794, { metalness: 0.9, roughness: 0.35 })));
  armature.add(cyl(0.02, 0.02, Hc * 0.2, M.silver(), [0, Hc * 0.1, 0]));
  armature.userData.baseY = yArm;
  root.add(part(armature, 'armature'));
  [-1, 1].forEach((s) => {
    for (let i = 0; i < 7; i += 1) {
      root.add(ring(0.028, 0.008, M.silver(), [s * W * 0.3, yC - Hc * 0.28 + i * Hc * 0.035, -D * 0.28], [Math.PI / 2, 0, 0]));
    }
  });

  // —— 主触头（三对）与灭弧罩 ——
  const contacts = grp();
  zPh.forEach((z) => {
    // 灭弧罩
    contacts.add(box(W * 0.42, Hc * 0.18, D * 0.2, M.silicone({ shell: 0.3 }), [0, yC + Hc * 0.34, z]));
    // 静触头
    contacts.add(box(W * 0.6, 0.035, D * 0.16, M.silver(), [0, yC + Hc * 0.28, z]));
    // 动触桥（线圈得电后向上闭合）
    const bridge = grp(0, yC + Hc * 0.18, z);
    bridge.add(box(W * 0.58, 0.045, D * 0.18, M.copperBright()));
    bridge.add(cyl(0.018, 0.018, Hc * 0.14, M.silver(), [0, -Hc * 0.07, 0]));
    bridge.userData.baseY = yC + Hc * 0.18;
    contacts.add(bridge);
    movers.push(bridge);
    // 上、下主回路接线端子（1L1/3L2/5L3 与 2T1/4T2/6T3）
    contacts.add(box(W * 0.72, 0.05, D * 0.14, M.copper(), [0, Hf + Hc * 0.97, z]));
    contacts.add(box(W * 0.72, 0.05, D * 0.14, M.copper(), [0, Hf + 0.02, z]));
    contacts.add(cyl(0.032, 0.032, 0.05, M.silver(), [-W * 0.22, Hf + Hc * 1.0, z]));
    contacts.add(cyl(0.032, 0.032, 0.05, M.silver(), [W * 0.22, Hf + Hc * 1.0, z]));
  });
  root.add(part(contacts, 'contacts'));

  // —— 线圈端子 A1 / A2（位于正面） ——
  root.add(cyl(0.035, 0.035, 0.045, M.silver(), [-W * 0.26, yC + Hc * 0.42, D * 0.5], [Math.PI / 2, 0, 0]));
  root.add(cyl(0.035, 0.035, 0.045, M.silver(), [W * 0.26, Hf + Hc * 0.1, D * 0.5], [Math.PI / 2, 0, 0]));
  // 铭牌
  const plate = nameplate(0.32, 0.13, 'LC1D40', { w: 260, h: 104, font: 'bold 46px Arial, sans-serif' });
  plate.position.set(0, yC + Hc * 0.16, D * 0.505);
  root.add(plate);

  // —— 顶部辅助触点模块 ——
  const aux = grp(0, yAux, 0);
  aux.add(box(W * 1.02, Ha * 0.94, D * 0.62, mat(0x39424e, { metalness: 0.4, roughness: 0.6 })));
  aux.add(box(W * 0.7, Ha * 0.5, 0.025, mat(0x2b3138, { metalness: 0.3, roughness: 0.7 }), [0, 0, D * 0.32]));
  [-0.22, 0, 0.22].forEach((dx) => {
    aux.add(cyl(0.028, 0.028, 0.05, M.silver(), [dx * W, 0, D * 0.34], [Math.PI / 2, 0, 0]));
  });
  root.add(part(aux, 'aux'));

  const state = { on: false };
  let k = 0;
  const api = {
    root,
    hasToggle: true,
    toggleOff: '线圈失电（主触头断开）',
    toggleOn: '线圈得电（主触头接通）',
    setOn(on) {
      state.on = on;
    },
    update(t, on, dt) {
      const dtv = dt || 0.016;
      k += ((state.on ? 1 : 0) - k) * Math.min(1, dtv * 14);
      // 衔铁被吸向铁芯（向下），动触桥被压向静触头（向上）
      armature.position.y = armature.userData.baseY - Hc * 0.09 * k;
      movers.forEach((b) => {
        b.position.y = b.userData.baseY + Hc * 0.09 * k;
      });
      const heat = state.on ? 0.55 : 0;
      coil.children.forEach((c) => {
        if (c.isMesh && c.material.emissive) {
          c.material.emissive.setHex(state.on ? 0xd97706 : 0x000000);
          c.material.emissiveIntensity = heat * (0.8 + 0.2 * Math.sin(t * 6));
        }
      });
    },
  };
  api.setOn(false);
  return api;
}

/* ========================================================================== */
/*  23. 串联电抗器与无功补偿装置                                              */
/* ========================================================================== */
function buildReactor() {
  const root = grp();
  const windings = [];

  // —— 电抗器本体 ——
  // 外形按真实样本 900×700×450mm 标定：X 不变，Y×1.22、Z×1.54
  // 线圈是回转体，只加高（×1.22）与加大半径，绝不非等比拉伸；铁芯随之适配
  const insulator = grp();
  insulator.add(box(1.9, 0.2, 1.54, M.zinc(), [-0.5, 0.1, 0]));
  [[-1.25, -0.54], [0.25, -0.54], [-1.25, 0.54], [0.25, 0.54]].forEach(([x, z]) => {
    insulator.add(postInsulator(0.34, 3, 0.07, 0.16, M.porcelain()).translateX(x).translateZ(z));
  });
  root.add(part(insulator, 'insulator'));

  const core = grp();
  const lam = mat(0x77828f, { metalness: 0.85, roughness: 0.42 });
  core.add(box(1.72, 0.22, 0.82, lam, [-0.5, 0.44, 0]));
  core.add(box(1.72, 0.22, 0.82, lam, [-0.5, 2.0, 0]));
  [-1.12, -0.5, 0.12].forEach((x) => {
    core.add(box(0.28, 1.34, 0.68, lam, [x, 1.22, 0]));
  });
  root.add(part(core, 'core'));

  const wind = grp();
  [-1.12, -0.5, 0.12].forEach((x) => {
    const w = grp(x, 1.22, 0);
    w.add(cyl(0.28, 0.28, 1.24, mat(0xa8622f, { metalness: 0.35, roughness: 0.6 })));
    for (let i = 0; i < 16; i += 1) {
      w.add(ring(0.285, 0.022, M.copper(), [0, -0.56 + i * 0.076, 0], [Math.PI / 2, 0, 0]));
    }
    wind.add(w);
    windings.push(w);
  });
  // 上下接线端子
  [-1.12, -0.5, 0.12].forEach((x) => {
    wind.add(box(0.34, 0.09, 0.4, M.copperBright(), [x, 2.27, 0]));
    wind.add(cyl(0.05, 0.05, 0.15, M.silver(), [x, 2.34, 0]));
    wind.add(box(0.34, 0.09, 0.4, M.copperBright(), [x, 0.2, 0]));
  });
  root.add(part(wind, 'winding'));

  // —— 无功补偿柜 ——
  const cabinet = grp(1.42, 0, 0);
  cabinet.add(box(1.0, 2.56, 1.54, mat(0x53616f, { metalness: 0.55, roughness: 0.5 }), [0, 1.28, 0]));
  cabinet.add(box(0.94, 2.32, 0.04, mat(0x3d4854, { metalness: 0.5, roughness: 0.55 }), [0, 1.28, 0.8]));
  cabinet.add(box(1.02, 0.07, 1.57, mat(0x39424e, { metalness: 0.5, roughness: 0.6 }), [0, 2.6, 0]));
  cabinet.add(box(0.5, 0.2, 0.02, mat(0xd8dde3, { metalness: 0.3, roughness: 0.6 }), [0, 1.71, 0.85]));
  root.add(part(cabinet, 'cabinet'));

  const ctrl = grp(1.42, 2.26, 0.82);
  const cScreen = mat(0x0b1a14, { metalness: 0.15, roughness: 0.25, emissive: 0x22c55e, emissiveIntensity: 0.5 });
  ctrl.add(box(0.6, 0.41, 0.03, mat(0x2b3138, { metalness: 0.3, roughness: 0.65 })));
  ctrl.add(box(0.42, 0.24, 0.02, cScreen, [0, 0.02, 0.05]));
  const cLeds = [];
  [C.green, C.yellow, C.red].forEach((c, i) => {
    const m = mat(c, { metalness: 0.1, roughness: 0.3, emissive: c, emissiveIntensity: 0.7 });
    ctrl.add(cyl(0.045, 0.045, 0.06, m, [-0.18 + i * 0.18, -0.24, 0.06], [Math.PI / 2, 0, 0]));
    cLeds.push(m);
  });
  root.add(part(ctrl, 'controller'));

  const state = { on: false };
  const api = {
    root,
    hasToggle: true,
    toggleOff: '补偿支路退出',
    toggleOn: '补偿支路投入',
    setOn(on) {
      state.on = on;
    },
    update(t) {
      const k = state.on ? 0.22 + 0.16 * Math.sin(t * 3.2) : 0;
      windings.forEach((w) => {
        w.children.forEach((c) => {
          if (c.isMesh && c.material.emissive && c.material.color.getHex() === C.copper) {
            c.material.emissive.setHex(state.on ? 0x2f9e6a : 0x000000);
            c.material.emissiveIntensity = k;
          }
        });
      });
      cScreen.emissiveIntensity = state.on ? 0.6 : 0.15;
      cLeds.forEach((m, i) => {
        m.emissiveIntensity = state.on && i === 0 ? 0.8 : 0.08;
        m.emissive.setHex(state.on && i === 0 ? C.green : (i === 0 ? 0x555555 : m.emissive.getHex()));
      });
    },
  };
  api.setOn(false);
  return api;
}

/* ========================================================================== */
/*  24. 剩余电流动作继电器                                                    */
/* ========================================================================== */
function buildRCD() {
  const root = grp();

  // ===== 真实尺寸：继电器本体 96×96×85mm + 零序互感器 Φ120mm，并排后 216×120×85mm =====
  // 比例尺 1.26/216：总包络 1.26 × 0.70 × 0.50。
  // 零序 CT 的窗口轴取 Z（穿心导体沿 Z 穿过），所以 Φ0.70 的圆环落在 XY 平面里，
  // 于是宽度(X)由底座法兰 1.26 决定、高度(Y)由 CT 外径 0.70 与本体高 0.56 共同决定、
  // 深度(Z)由底座 0.50 决定 —— 三项恰好等于真实比例。
  const base = grp();
  base.add(box(1.26, 0.14, 0.50, M.zinc(), [0, 0.07, 0]));
  base.add(box(1.1, 0.05, 0.44, M.steel(), [0, 0.16, 0]));
  root.add(part(base, 'terminal'));

  // —— 零序电流互感器（Φ0.70 环体，中心 y=0.35 → 跨 y 0~0.70） ——
  const ct = grp();
  ct.add(cyl(0.14, 0.16, 0.34, M.zinc(), [0, 0.31, 0], null, 20));
  const torus = ring(0.26, 0.09, mat(0x9c5b3f, { metalness: 0.12, roughness: 0.5 }), [0, 0.35, 0], undefined, Math.PI * 2);
  ct.add(torus);
  ct.add(ring(0.26, 0.08, mat(0x6a7480, { metalness: 0.9, roughness: 0.4 }), [0, 0.35, 0], undefined, Math.PI * 2));
  // 二次绕组：30 匝铜线绕在铁芯圆周上（半径 = 环中心圆半径 0.26，线长 = 环截面高 0.18）
  for (let i = 0; i < 30; i += 1) {
    const a = (i / 30) * Math.PI * 2;
    ct.add(cyl(0.028, 0.028, 0.18, M.copper(), [Math.cos(a) * 0.26, 0.35 + Math.sin(a) * 0.26, 0], null, 8));
  }
  root.add(part(ct, 'ct'));

  // —— 四根穿心导体（L1/L2/L3/N）沿 Z 穿过 CT 内孔（孔半径 0.17，导体收在 |x|≤0.135 内） ——
  const condColors = [C.yellow, C.green, C.red, 0x2f6fd0];
  const conds = grp();
  [-0.10, -0.033, 0.033, 0.10].forEach((x, i) => {
    conds.add(box(0.07, 0.07, 0.48, mat(condColors[i], { metalness: 0.8, roughness: 0.3 }), [x, 0.35, 0]));
  });
  root.add(part(conds, 'terminal'));

  // —— 继电器本体（96×96×85mm → 0.56×0.56×0.46，x 0.07~0.63） ——
  const body = grp(0.35, 0.42, 0);
  body.add(roundedBox(0.56, 0.56, 0.46, 0.05, mat(0x39424e, { metalness: 0.35, roughness: 0.6 }), [0, 0, 0]));
  const screenMat = mat(0x0b1a14, { metalness: 0.15, roughness: 0.25, emissive: 0x38bdf8, emissiveIntensity: 0.6 });
  body.add(box(0.34, 0.2, 0.03, screenMat, [0, 0.12, 0.235]));
  const alarmMat = mat(C.green, { metalness: 0.1, roughness: 0.3, emissive: C.green, emissiveIntensity: 0.8 });
  body.add(cyl(0.05, 0.05, 0.05, alarmMat, [-0.22, 0.12, 0.225], [Math.PI / 2, 0, 0]));
  body.add(cyl(0.045, 0.045, 0.05, mat(C.red, { metalness: 0.1, roughness: 0.3, emissive: C.red, emissiveIntensity: 0.55 }), [0.22, 0.12, 0.225], [Math.PI / 2, 0, 0]));
  root.add(part(body, 'body'));

  // 整定旋钮（贴在本体正面左下）
  const setting = grp(0.25, 0.26, 0.215);
  setting.add(cyl(0.11, 0.11, 0.07, mat(0x2b3138, { metalness: 0.35, roughness: 0.55 }), [0, 0, 0], [Math.PI / 2, 0, 0]));
  setting.add(box(0.03, 0.02, 0.02, mat(0xf4f6f8, { metalness: 0.1, roughness: 0.5 }), [0, 0, 0.02]));
  root.add(part(setting, 'setting'));

  // 试验按钮（贴在本体正面右下）
  const test = grp(0.47, 0.26, 0.215);
  test.add(cyl(0.06, 0.06, 0.06, mat(0xf0c419, { metalness: 0.2, roughness: 0.5 }), [0, 0, 0], [Math.PI / 2, 0, 0]));
  root.add(part(test, 'test'));

  const state = { on: false }; // on = 发生漏电并动作
  const api = {
    root,
    hasToggle: true,
    toggleOff: '正常（无剩余电流）',
    toggleOn: '漏电！动作跳闸',
    setOn(on) {
      state.on = on;
    },
    update(t) {
      const blink = 0.6 + 0.4 * Math.abs(Math.sin(t * 5));
      alarmMat.emissiveIntensity = state.on ? blink : 0.5;
      screenMat.emissiveIntensity = state.on ? 0.9 : 0.35;
      screenMat.emissive.setHex(state.on ? 0xef4444 : 0x38bdf8);
      conds.children.forEach((c, i) => {
        c.material.emissiveIntensity = state.on && i === 3 ? 0.9 : (state.on ? 0.35 + 0.2 * Math.sin(t * 3) : 0.22 + 0.12 * Math.sin(t * 2));
        c.material.emissive.setHex(state.on ? 0xef4444 : 0x2b6e8f);
      });
    },
  };
  api.setOn(false);
  return api;
}

/* ========================================================================== */
/*  25. 智能电动机保护器                                                      */
/* ========================================================================== */
function buildMotorProtector() {
  const root = grp();

  // ===== 真实尺寸：宽 100 × 高 90 × 深 70 mm =====
  // 导轨式智能电动机保护器（宽扁形），三相主回路水平穿过本体上的三个穿心孔
  const K = mmScale([100, 90, 70], 1.4);
  const W = 100 * K;
  const H = 90 * K;
  const D = 70 * K;
  const yRail = 0.1;
  const yC = yRail + H / 2;
  const xPh = [-0.35, 0, 0.35];
  const yHole = yC - H * 0.08;

  // —— DIN 导轨（附属件） ——
  const rail = grp();
  rail.add(box(W + 0.36, 0.065, 0.085, mat(0xa9b2bd, { metalness: 0.85, roughness: 0.35 }), [0, yRail - 0.033, -D * 0.4]));
  rail.add(box(W + 0.22, 0.045, 0.24, mat(0x8d99a6, { metalness: 0.8, roughness: 0.45 }), [0, yRail - 0.1, -D * 0.22]));
  root.add(aux(part(rail, 'comm')));

  // —— 保护器本体（宽扁的模数化外壳） ——
  const body = grp();
  body.add(roundedBox(W, H * 0.96, D * 0.94, 0.035, mat(0x39424e, { metalness: 0.4, roughness: 0.55, grain: 'grain', grainRepeat: 2 }), [0, yC, 0]));
  root.add(part(body, 'body'));

  // —— 三个穿心孔与内置互感器 ——
  const ct = grp();
  xPh.forEach((x) => {
    ct.add(cyl(0.1, 0.1, D * 1.02, mat(0x12161b, { metalness: 0.2, roughness: 0.9 }), [x, yHole, 0], [Math.PI / 2, 0, 0]));
    [D * 0.3, -D * 0.3].forEach((z) => {
      ct.add(ring(0.14, 0.022, mat(0x9c5b3f, { metalness: 0.12, roughness: 0.5 }), [x, yHole, z]));
    });
  });
  root.add(part(ct, 'ct'));

  // —— 主回路导体（附属件：示意穿心接线） ——
  const cond = grp();
  [C.phaseA, C.phaseB, C.phaseC].forEach((c, i) => {
    cond.add(cyl(0.05, 0.05, D * 2.2, mat(c, { metalness: 0.85, roughness: 0.3 }), [xPh[i], yHole, 0], [Math.PI / 2, 0, 0]));
  });
  root.add(aux(part(cond, 'ct')));

  // —— 显示屏 ——
  const display = grp(0, 0, D * 0.48);
  const screenMat = mat(0x0b1a14, { metalness: 0.15, roughness: 0.25, emissive: 0x4ade80, emissiveIntensity: 0.7 });
  display.add(box(W * 0.72, H * 0.28, 0.02, mat(0x1e242c, { metalness: 0.3, roughness: 0.7 }), [0, yC + H * 0.24, 0]));
  display.add(box(W * 0.66, H * 0.22, 0.012, screenMat, [0, yC + H * 0.24, 0.014]));
  const rows = [];
  for (let i = 0; i < 3; i += 1) {
    const r = box(W * (0.48 - i * 0.07), 0.02, 0.005, mat(0x4ade80, { metalness: 0, roughness: 0.4, emissive: 0x4ade80, emissiveIntensity: 1 }), [-W * 0.04 + i * W * 0.02, yC + H * 0.29 - i * H * 0.055, 0.022]);
    rows.push(r);
    display.add(r);
  }
  display.add(box(W * 0.07, H * 0.05, 0.006, mat(0xfacc15, { metalness: 0, roughness: 0.4, emissive: 0xfacc15, emissiveIntensity: 0.9 }), [W * 0.24, yC + H * 0.29, 0.022]));
  root.add(part(display, 'display'));

  // —— 按键 ——
  const keys = grp();
  for (let i = 0; i < 4; i += 1) {
    keys.add(box(W * 0.15, H * 0.1, 0.022, mat(0x8a95a3, { metalness: 0.3, roughness: 0.6 }), [-W * 0.18 + i * W * 0.12, yC + H * 0.05, D * 0.49]));
  }
  root.add(part(keys, 'display'));

  // —— 状态指示灯 ——
  const leds = grp();
  const ledMats = [];
  [C.green, C.yellow, C.red].forEach((c, i) => {
    const m = mat(c, { metalness: 0.1, roughness: 0.3, emissive: c, emissiveIntensity: 0.8 });
    leds.add(cyl(0.03, 0.03, 0.025, m, [-W * 0.2 + i * W * 0.14, yC - H * 0.24, D * 0.49], [Math.PI / 2, 0, 0]));
    ledMats.push(m);
  });
  root.add(part(leds, 'output'));

  // —— 输出继电器与接线端子（本体下方） ——
  const output = grp();
  [-W * 0.22, 0, W * 0.22].forEach((x) => {
    output.add(box(W * 0.16, H * 0.12, D * 0.24, mat(0x1f6b3a, { metalness: 0.25, roughness: 0.7 }), [x, yRail + H * 0.06, D * 0.22]));
    output.add(cyl(0.028, 0.028, 0.04, M.silver(), [x, yRail + H * 0.06, D * 0.35], [Math.PI / 2, 0, 0]));
    output.add(box(W * 0.16, H * 0.12, D * 0.24, mat(0x2f3843, { metalness: 0.25, roughness: 0.8 }), [x, yRail + H * 0.06, -D * 0.22]));
    output.add(cyl(0.028, 0.028, 0.04, M.silver(), [x, yRail + H * 0.06, -D * 0.35], [Math.PI / 2, 0, 0]));
  });
  root.add(part(output, 'output'));

  const state = { on: true }; // on = 正常运行
  const api = {
    root,
    hasToggle: true,
    toggleOff: '故障跳闸（断相/过载）',
    toggleOn: '电动机正常运行',
    setOn(on) {
      state.on = on;
    },
    update(t) {
      screenMat.emissiveIntensity = state.on ? 0.7 : 0.15;
      screenMat.emissive.setHex(state.on ? 0x4ade80 : 0xef4444);
      rows.forEach((r, i) => {
        r.visible = true;
        r.material.emissiveIntensity = state.on
          ? 0.5 + 0.5 * Math.abs(Math.sin(t * 2.4 + i * 1.1))
          : 0.8 * Math.abs(Math.sin(t * 6 + i));
      });
      ledMats.forEach((m, i) => {
        if (!state.on && i === 2) m.emissiveIntensity = 0.6 + 0.4 * Math.abs(Math.sin(t * 5));
        else if (!state.on) m.emissiveIntensity = 0.08;
        else m.emissiveIntensity = i === 0 ? 0.9 : 0.1;
      });
    },
  };
  api.setOn(true);
  return api;
}

/* ========================================================================== */
/*  26. 电气火灾监控探测器                                                    */
/* ========================================================================== */
function buildARCM() {
  const root = grp();

  // ===== 真实尺寸：宽 108（6 × 18 模数）× 高 90 × 深 70 mm =====
  // 导轨式剩余电流式电气火灾监控探测器；零序电流互感器与温度探头为外接附件
  const K = mmScale([108, 90, 70], 1.5);
  const W = 108 * K;
  const H = 90 * K;
  const D = 70 * K;
  const yRail = 0.1;
  const yC = yRail + H / 2;

  // —— DIN 导轨（附属件） ——
  const base = grp();
  base.add(box(W + 0.36, 0.065, 0.085, mat(0xa9b2bd, { metalness: 0.85, roughness: 0.35 }), [0, yRail - 0.033, -D * 0.4]));
  base.add(box(W + 0.22, 0.045, 0.24, mat(0x8d99a6, { metalness: 0.8, roughness: 0.45 }), [0, yRail - 0.1, -D * 0.22]));
  root.add(aux(part(base, 'terminal')));

  // —— 探测器本体（宽扁的模数化外壳） ——
  const body = grp();
  body.add(roundedBox(W, H * 0.96, D * 0.94, 0.035, mat(0x39424e, { metalness: 0.38, roughness: 0.58, grain: 'grain', grainRepeat: 2 }), [0, yC, 0]));
  root.add(part(body, 'body'));

  // —— 显示屏（上排剩余电流、下排温度） ——
  const scr = mat(0x0b1a14, { metalness: 0.15, roughness: 0.25, emissive: 0x38bdf8, emissiveIntensity: 0.6 });
  const display = grp(0, 0, D * 0.48);
  display.add(box(W * 0.76, H * 0.36, 0.02, mat(0x1e242c, { metalness: 0.3, roughness: 0.7 }), [W * 0.05, yC + H * 0.2, 0]));
  display.add(box(W * 0.7, H * 0.29, 0.012, scr, [W * 0.05, yC + H * 0.2, 0.014]));
  const lines = [];
  for (let i = 0; i < 2; i += 1) {
    const l = box(W * (0.52 - i * 0.1), 0.022, 0.005, mat(0x38bdf8, { metalness: 0, roughness: 0.4, emissive: 0x38bdf8, emissiveIntensity: 1 }), [W * 0.02 + i * W * 0.02, yC + H * 0.25 - i * H * 0.1, 0.022]);
    lines.push(l);
    display.add(l);
  }
  root.add(part(display, 'display'));

  // —— 声光报警器（面板左侧） ——
  const alarmMat = mat(C.red, { metalness: 0.15, roughness: 0.3, emissive: C.red, emissiveIntensity: 0.7, transparent: true, opacity: 0.75 });
  const alarm = grp(-W * 0.33, yC + H * 0.2, D * 0.44);
  alarm.add(cyl(0.072, 0.082, 0.075, alarmMat, [0, 0, 0.02], [Math.PI / 2, 0, 0]));
  alarm.add(ball(0.072, alarmMat, [0, 0, 0.055]));
  alarm.add(cyl(0.062, 0.062, 0.05, mat(0x22282f, { metalness: 0.4, roughness: 0.6 }), [0, 0, -0.02], [Math.PI / 2, 0, 0]));
  outline(alarm, 0xff9a9a, 0.3);
  root.add(part(alarm, 'alarm'));

  // —— 按键 ——
  const keys = grp(-W * 0.3, yC - H * 0.26, D * 0.48);
  for (let i = 0; i < 3; i += 1) {
    keys.add(box(W * 0.13, H * 0.12, 0.02, mat(0x8a95a3, { metalness: 0.3, roughness: 0.6 }), [i * W * 0.16, 0, 0]));
  }
  root.add(part(keys, 'display'));

  // —— 零序电流互感器（外接附件） ——
  const ct = grp();
  ct.add(ring(0.28, 0.085, mat(0x9c5b3f, { metalness: 0.12, roughness: 0.5 }), [1.5, yC, 0]));
  ct.add(ring(0.28, 0.07, mat(0x6a7480, { metalness: 0.9, roughness: 0.4 }), [1.5, yC, 0]));
  ct.add(box(0.2, 0.3, 0.14, mat(0x39424e, { metalness: 0.4, roughness: 0.6 }), [1.5, yC - 0.36, 0]));
  root.add(aux(part(ct, 'ct')));

  // —— 穿过互感器的带电导体（附属件） ——
  const conds = grp();
  [C.phaseA, C.phaseB, C.phaseC, C.neutral].forEach((c, i) => {
    conds.add(box(0.055, 0.055, D * 2.4, mat(c, { metalness: 0.8, roughness: 0.3 }), [1.5 + (-0.15 + i * 0.1), yC, 0]));
  });
  root.add(aux(part(conds, 'terminal')));

  // —— 温度传感器（贴附于母排搭接处，附属件） ——
  const temps = grp();
  const tempMat = mat(0xe4e7ea, { metalness: 0.1, roughness: 0.5 });
  [-0.24, 0, 0.24].forEach((dz) => {
    temps.add(box(0.12, 0.1, 0.1, tempMat, [1.5, yC - 0.46, dz]));
    temps.add(cyl(0.013, 0.013, 0.34, mat(0x8a95a3, { metalness: 0.3, roughness: 0.6 }), [1.5, yC - 0.46, dz - 0.2], [Math.PI / 2, 0, 0]));
  });
  root.add(aux(part(temps, 'terminal')));

  const state = { on: false }; // on = 报警
  const api = {
    root,
    hasToggle: true,
    toggleOff: '监测正常',
    toggleOn: '剩余电流/温度越限报警',
    setOn(on) {
      state.on = on;
    },
    update(t) {
      const blink = 0.7 + 0.3 * Math.abs(Math.sin(t * 6));
      alarmMat.emissiveIntensity = state.on ? blink * 1.2 : 0.06;
      alarmMat.opacity = state.on ? 0.9 : 0.5;
      alarmMat.emissive.setHex(state.on ? C.red : 0x555555);
      scr.emissiveIntensity = state.on ? 0.9 : 0.45;
      scr.emissive.setHex(state.on ? 0xef4444 : 0x38bdf8);
      lines.forEach((l, i) => {
        l.material.emissive.setHex(state.on ? 0xef4444 : 0x38bdf8);
        l.material.emissiveIntensity = 0.5 + 0.5 * Math.abs(Math.sin(t * 2 + i));
      });
      conds.children.forEach((c) => {
        c.material.emissive.setHex(state.on ? 0xef4444 : 0x2b6e8f);
        c.material.emissiveIntensity = state.on ? 0.5 + 0.3 * Math.sin(t * 4) : 0.2;
      });
    },
  };
  api.setOn(false);
  return api;
}

/* ========================================================================== */
/*  27. 网络电力仪表                                                          */
/* ========================================================================== */
function buildPowerMeter() {
  const root = grp();

  const stand = grp();
  stand.add(box(1.15, 0.1, 0.7, mat(0x2f3843, { metalness: 0.4, roughness: 0.6 }), [0, 0.05, 0]));
  stand.add(box(0.9, 0.08, 0.5, M.steel(), [0, 0.12, 0]));
  root.add(part(stand, 'power'));

  // 表壳（深度按 96×96×85mm 标定：前面板到后部端子盒总深 85，壳体后壁加深）
  const kase = grp();
  kase.add(box(1.0, 1.0, 0.56, mat(0x46515e, { metalness: 0.45, roughness: 0.55 }), [0, 0.68, 0]));
  kase.add(box(1.04, 1.04, 0.05, mat(0x39424e, { metalness: 0.45, roughness: 0.6 }), [0, 0.68, 0.22]));
  kase.add(box(0.86, 0.86, 0.03, mat(0x2b3138, { metalness: 0.3, roughness: 0.6 }), [0, 0.68, 0.25]));
  // 安装卡扣
  [-0.52, 0.52].forEach((x) => {
    kase.add(box(0.06, 0.2, 0.16, mat(0x39424e, { metalness: 0.4, roughness: 0.6 }), [x, 0.4, 0]));
  });
  kase.add(box(0.2, 0.06, 0.04, mat(0x1a2028, { metalness: 0.3, roughness: 0.7 }), [0.32, 0.68, 0.27]));
  root.add(part(kase, 'case'));

  // 显示屏
  const display = grp(0, 0.84, 0.27);
  const scr = mat(0x0a1410, { metalness: 0.15, roughness: 0.22, emissive: 0x22d3ee, emissiveIntensity: 0.65 });
  display.add(box(0.76, 0.44, 0.03, scr));
  const rows = [];
  for (let i = 0; i < 3; i += 1) {
    const r = box(0.56 - i * 0.08, 0.045, 0.01, mat(0x67e8f9, { metalness: 0, roughness: 0.35, emissive: 0x67e8f9, emissiveIntensity: 1 }), [-0.06 + i * 0.03, 0.13 - i * 0.13, 0.02]);
    rows.push(r);
    display.add(r);
  }
  display.add(box(0.1, 0.06, 0.01, mat(0xfacc15, { metalness: 0, roughness: 0.35, emissive: 0xfacc15, emissiveIntensity: 0.9 }), [0.28, 0.13, 0.02]));
  root.add(part(display, 'display'));

  // 按键
  const keys = grp(0, 0.4, 0.27);
  ['SET', '', '', ''].forEach((_, i) => {
    keys.add(box(0.16, 0.1, 0.03, mat(0x8a95a3, { metalness: 0.3, roughness: 0.6 }), [-0.3 + i * 0.2, 0, 0]));
    keys.add(cyl(0.03, 0.03, 0.02, M.silver(), [-0.3 + i * 0.2, 0.06, 0]));
  });
  root.add(part(keys, 'keys'));

  // 背面端子（电压/电流/通信）——后延至 z≈-0.71，使前面板到端子盒总深达 85mm
  const terms = grp(0, 0, -0.47);
  for (let i = 0; i < 4; i += 1) {
    terms.add(box(0.9, 0.14, 0.36, mat(0x2b3138, { metalness: 0.3, roughness: 0.7 }), [0, 0.28 + i * 0.22, 0]));
    [-0.32, -0.1, 0.12, 0.34].forEach((x) => {
      terms.add(cyl(0.035, 0.035, 0.07, M.silver(), [x, 0.28 + i * 0.22, -0.2], [Math.PI / 2, 0, 0]));
    });
  }
  const commMat = mat(C.green, { metalness: 0.1, roughness: 0.4, emissive: C.green, emissiveIntensity: 0.8 });
  terms.add(cyl(0.04, 0.04, 0.05, commMat, [0.3, 1.14, -0.2], [Math.PI / 2, 0, 0]));
  root.add(part(terms, 'terminal'));

  const state = { on: true };
  const api = {
    root,
    hasToggle: true,
    toggleOff: '仪表停用',
    toggleOn: '仪表运行（数据上传中）',
    setOn(on) {
      state.on = on;
    },
    update(t) {
      scr.emissiveIntensity = state.on ? 0.7 : 0.08;
      rows.forEach((r, i) => {
        r.visible = state.on;
        r.material.emissiveIntensity = 0.4 + 0.6 * Math.abs(Math.sin(t * 2 + i * 0.9));
      });
      commMat.emissiveIntensity = state.on ? 0.4 + 0.6 * Math.abs(Math.sin(t * 7)) : 0.05;
    },
  };
  api.setOn(true);
  return api;
}

/* ========================================================================== */
/*  28. 导轨式多回路电力仪表                                                  */
/* ========================================================================== */
function buildEnergyMeter() {
  const root = grp();
  const ringLeds = [];

  // DIN 导轨（外接附件，按视觉缩到表体下方，不计入主体口径）
  const rail = grp(-0.42, 0, 0);
  rail.add(box(1.1, 0.09, 0.14, mat(0xa9b2bd, { metalness: 0.85, roughness: 0.35 }), [0, 0.42, -0.4]));
  rail.add(box(1.0, 0.05, 0.4, mat(0x8d99a6, { metalness: 0.8, roughness: 0.4 }), [0, 0.36, -0.2]));
  [-0.42, 0.42].forEach((x) => {
    rail.add(box(0.1, 0.32, 0.14, mat(0xa9b2bd, { metalness: 0.85, roughness: 0.35 }), [x, 0.24, -0.4]));
    rail.add(box(0.42, 0.06, 0.3, mat(0x3a424c, { metalness: 0.4, roughness: 0.6 }), [x, 0.16, -0.2]));
  });
  root.add(aux(part(rail, 'terminal')));

  // 表体：导轨式单机外壳 72×90×70mm（占 4 个 18mm 模数）
  const body = grp();
  body.add(roundedBox(0.76, 0.95, 0.66, 0.05, mat(0xd3d7dc, { metalness: 0.1, roughness: 0.48 }), [-0.42, 0.88, 0]));
  body.add(box(0.72, 0.91, 0.05, mat(0xbcc2c9, { metalness: 0.15, roughness: 0.55 }), [-0.42, 0.88, 0.355]));
  // 散热格栅
  for (let i = 0; i < 12; i += 1) {
    body.add(box(0.46, 0.035, 0.02, mat(0x9aa1a8, { metalness: 0.2, roughness: 0.7 }), [-0.42, 0.5 + i * 0.045, 0.39]));
  }
  // 下端子
  for (let i = 0; i < 5; i += 1) {
    body.add(cyl(0.04, 0.04, 0.07, M.silver(), [-0.66 + i * 0.11, 0.46, 0.2]));
    body.add(cyl(0.04, 0.04, 0.07, M.silver(), [-0.66 + i * 0.11, 0.46, -0.2]));
  }
  root.add(part(body, 'body'));

  // 显示窗与按键
  const display = grp(-0.42, 1.17, 0.39);
  const scr = mat(0x0a1410, { metalness: 0.15, roughness: 0.22, emissive: 0x4ade80, emissiveIntensity: 0.65 });
  display.add(box(0.5, 0.3, 0.02, scr));
  const digits = [];
  for (let i = 0; i < 2; i += 1) {
    const d = box(0.36, 0.045, 0.01, mat(0x4ade80, { metalness: 0, roughness: 0.35, emissive: 0x4ade80, emissiveIntensity: 1 }), [-0.02, 0.055 - i * 0.11, 0.015]);
    digits.push(d);
    display.add(d);
  }
  for (let i = 0; i < 3; i += 1) {
    display.add(box(0.1, 0.06, 0.02, mat(0x8a95a3, { metalness: 0.3, roughness: 0.6 }), [-0.14 + i * 0.14, -0.21, 0.01]));
  }
  root.add(part(display, 'display'));

  // —— 四个外置开口式电流互感器（外接附件，不计入主体口径） ——
  const cts = grp();
  [-0.24, -0.02, 0.2, 0.42].forEach((dx, idx) => {
    const x = -0.42 + dx;
    const ring1 = ring(0.11, 0.045, mat(0x9c5b3f, { metalness: 0.12, roughness: 0.5 }), [x, 0.9, 0.66], [Math.PI / 2, 0, 0]);
    const ring2 = ring(0.11, 0.045, mat(0x9c5b3f, { metalness: 0.12, roughness: 0.5 }), [x, 0.9, 0.66], [Math.PI / 2, 0, 0], Math.PI * 1.82);
    ring2.rotation.y = Math.PI * 0.09;
    cts.add(ring1);
    cts.add(ring2);
    // 开口缝隙标识
    cts.add(box(0.05, 0.12, 0.05, mat(0x2b3038, { metalness: 0.3, roughness: 0.7 }), [x, 0.9, 0.66 + 0.11]));
    // 二次引出线
    cts.add(cyl(0.02, 0.02, 0.3, mat(0x2f3b46, { metalness: 0.2, roughness: 0.8 }), [x, 0.74, 0.66]));
    const led = mat(C.green, { metalness: 0.1, roughness: 0.3, emissive: C.green, emissiveIntensity: 0.7 });
    cts.add(cyl(0.03, 0.03, 0.03, led, [x, 1.05, 0.66], [Math.PI / 2, 0, 0]));
    ringLeds.push(led);
  });
  root.add(aux(part(cts, 'ct')));

  // 扩展接口（RJ45，外接通信模块，不计入主体口径）
  const expand = grp(-0.42, 1.4, -0.05);
  expand.add(box(0.3, 0.16, 0.3, mat(0x2b3138, { metalness: 0.35, roughness: 0.6 })));
  expand.add(box(0.2, 0.08, 0.04, mat(0x1a2028, { metalness: 0.3, roughness: 0.7 }), [0, -0.02, 0.16]));
  root.add(aux(part(expand, 'expand')));

  const state = { on: true };
  const api = {
    root,
    hasToggle: true,
    toggleOff: '停止计量',
    toggleOn: '多回路计量中',
    setOn(on) {
      state.on = on;
    },
    update(t) {
      scr.emissiveIntensity = state.on ? 0.65 : 0.08;
      digits.forEach((d, i) => {
        d.visible = state.on;
        d.material.emissiveIntensity = 0.4 + 0.6 * Math.abs(Math.sin(t * 2.6 + i * 1.4));
      });
      // 四个回路轮流高亮，示意分时轮询采样
      ringLeds.forEach((m, i) => {
        if (!state.on) {
          m.emissiveIntensity = 0.05;
          return;
        }
        const phase = (t * 2) % 4;
        m.emissiveIntensity = Math.abs(phase - i) < 0.5 ? 1.2 : 0.25;
      });
    },
  };
  api.setOn(true);
  return api;
}

/* ========================================================================== */
/*  29. 智能通信网关                                                          */
/* ========================================================================== */
function buildGateway() {
  const root = grp();
  const txLeds = [];
  const downPorts = [];

  // 安装底板
  const mount = grp();
  mount.add(box(1.8, 0.12, 1.1, mat(0x2f3843, { metalness: 0.45, roughness: 0.6 }), [0, 0.06, 0]));
  mount.add(box(1.6, 0.05, 0.95, M.steel(), [0, 0.14, 0]));
  root.add(part(mount, 'case'));

  // 机箱
  const kase = grp();
  kase.add(roundedBox(1.66, 0.62, 1.0, 0.06, mat(0x53616f, { metalness: 0.55, roughness: 0.5 }), [0, 0.98, 0]));
  kase.add(box(1.7, 0.66, 0.05, mat(0x3d4854, { metalness: 0.5, roughness: 0.55 }), [0, 0.98, 0.5]));
  // 侧面散热孔
  for (let i = 0; i < 8; i += 1) {
    kase.add(box(0.04, 0.28, 0.03, mat(0x1e242c, { metalness: 0.3, roughness: 0.9 }), [0.84, 0.98, -0.35 + i * 0.1]));
    kase.add(box(0.04, 0.28, 0.03, mat(0x1e242c, { metalness: 0.3, roughness: 0.9 }), [-0.84, 0.98, -0.35 + i * 0.1]));
  }
  // 4G 天线
  [-0.6, 0.6].forEach((x) => {
    const ant = grp(x, 1.28, -0.3);
    ant.add(cyl(0.05, 0.05, 0.12, M.zinc(), [0, 0.04, 0]));
    ant.add(cyl(0.03, 0.03, 0.5, mat(0x2b3038, { metalness: 0.3, roughness: 0.6 }), [0, 0.34, 0]));
  });
  root.add(part(kase, 'case'));

  // 前面板状态指示灯
  const leds = grp(0, 1.02, 0.53);
  leds.add(box(1.2, 0.24, 0.02, mat(0x2b3138, { metalness: 0.3, roughness: 0.7 }), [0, 0, 0]));
  const ledColors = [C.green, C.green, C.yellow, 0x38bdf8, 0x38bdf8, 0x38bdf8, 0x38bdf8, C.red];
  ledColors.forEach((c, i) => {
    const m = mat(c, { metalness: 0.1, roughness: 0.3, emissive: c, emissiveIntensity: 0.8 });
    leds.add(cyl(0.042, 0.042, 0.035, m, [-0.49 + (i % 4) * 0.16, 0.05 - Math.floor(i / 4) * 0.1, 0.02], [Math.PI / 2, 0, 0]));
    if (i >= 3) txLeds.push(m);
  });
  root.add(part(leds, 'cpu'));

  // 下行 RS485 接口（位于机箱背面）
  const down = grp();
  for (let i = 0; i < 5; i += 1) {
    const p = grp(-0.62 + i * 0.31, 0.98, -0.56);
    p.add(box(0.24, 0.2, 0.14, mat(0x1f6b3a, { metalness: 0.25, roughness: 0.65 })));
    [-0.06, 0.06].forEach((dx) => {
      p.add(cyl(0.03, 0.03, 0.08, M.silver(), [dx, 0, -0.1], [Math.PI / 2, 0, 0]));
    });
    down.add(p);
    downPorts.push(p);
  }
  root.add(part(down, 'down'));

  // 上行网络接口
  const up = grp();
  up.add(box(0.46, 0.36, 0.34, mat(0x2b3138, { metalness: 0.35, roughness: 0.6 }), [0.5, 0.98, -0.56]));
  [0, 0.2].forEach((dx) => {
    up.add(box(0.16, 0.14, 0.04, mat(0x1a2028, { metalness: 0.3, roughness: 0.7 }), [0.41 + dx, 1.02, -0.74]));
  });
  up.add(box(0.16, 0.06, 0.03, mat(0x4ade80, { metalness: 0, roughness: 0.4, emissive: 0x4ade80, emissiveIntensity: 0.9 }), [0.5, 0.8, -0.74]));
  root.add(part(up, 'up'));

  // 电源模块
  const power = grp();
  power.add(box(0.3, 0.38, 0.32, mat(0x39424e, { metalness: 0.4, roughness: 0.6 }), [-0.78, 0.98, -0.56]));
  power.add(cyl(0.045, 0.045, 0.06, M.silver(), [-0.78, 0.88, -0.74], [Math.PI / 2, 0, 0]));
  power.add(cyl(0.045, 0.045, 0.06, M.silver(), [-0.78, 1.08, -0.74], [Math.PI / 2, 0, 0]));
  root.add(part(power, 'power'));

  const state = { on: true };
  const api = {
    root,
    hasToggle: true,
    toggleOff: '通信中断',
    toggleOn: '数据上传中',
    setOn(on) {
      state.on = on;
    },
    update(t) {
      txLeds.forEach((m, i) => {
        if (!state.on) {
          m.emissiveIntensity = 0.05;
          return;
        }
        m.emissiveIntensity = Math.abs(Math.sin(t * 6 + i * 0.7)) > 0.5 ? 1.2 : 0.15;
      });
      downPorts.forEach((p, i) => {
        const active = state.on && Math.abs(((t * 1.6) % 5) - i) < 0.8;
        p.scale.setScalar(active ? 1.06 : 1);
      });
    },
  };
  api.setOn(true);
  return api;
}

/* ========================================================================== */
/*  30. 无线测温传感器                                                        */
/* ========================================================================== */
function buildTempSensor() {
  const root = grp();
  const waves = [];

  // 被测母线（三相铜排）
  const barGroup = grp();
  [C.yellow, C.green, C.red].forEach((c, i) => {
    const z = -0.55 + i * 0.55;
    barGroup.add(box(2.6, 0.1, 0.36, mat(c, { metalness: 0.85, roughness: 0.3 }), [0, 0.95, z]));
    barGroup.add(cyl(0.06, 0.06, 0.5, M.steel(), [-1.05, 0.68, z]));
    barGroup.add(cyl(0.06, 0.06, 0.5, M.steel(), [1.05, 0.68, z]));
  });
  barGroup.add(box(2.6, 0.1, 1.9, mat(0x8e99a6, { metalness: 0.8, roughness: 0.45 }), [0, 0.4, 0]));
  root.add(part(barGroup, 'probe'));

  // —— 表带式传感器（抱在中间相铜排上） ——
  const band = grp(0, 0.95, 0);
  band.add(ring(0.26, 0.045, mat(0x2b3038, { metalness: 0.35, roughness: 0.6 }), [0, 0, 0], [0, Math.PI / 2, 0]));
  band.add(ring(0.27, 0.03, mat(0x9ab52f, { metalness: 0.5, roughness: 0.4 }), [0, -0.001, 0], [0, Math.PI / 2, 0]));
  band.add(box(0.16, 0.36, 0.06, mat(0x39424e, { metalness: 0.4, roughness: 0.6 }), [0, 0.24, 0]));
  root.add(part(band, 'band'));

  // 传感器本体
  const body = grp(0, 1.34, 0);
  body.add(roundedBox(0.46, 0.34, 0.36, 0.05, mat(0x2b3138, { metalness: 0.35, roughness: 0.6 }), [0, 0, 0]));
  body.add(box(0.3, 0.12, 0.03, mat(0x0b1a14, { metalness: 0.15, roughness: 0.3, emissive: 0xfacc15, emissiveIntensity: 0.7 }), [0, 0.02, 0.19]));
  // 电源（电池仓）
  body.add(box(0.44, 0.1, 0.34, mat(0x1a2028, { metalness: 0.3, roughness: 0.7 }), [0, -0.1, 0]));
  root.add(part(body, 'body'));

  // 电源指示
  const powerMat = mat(C.green, { metalness: 0.1, roughness: 0.3, emissive: C.green, emissiveIntensity: 0.8 });
  root.add(part(cyl(0.035, 0.035, 0.03, powerMat, [0.14, 1.42, 0.19], [Math.PI / 2, 0, 0]), 'power'));

  // 无线信号（向上传播的小点）
  const waveMat = mat(0x6ee7ff, { metalness: 0, roughness: 0.2, emissive: 0x6ee7ff, emissiveIntensity: 1.4, transparent: true, opacity: 0.9 });
  for (let i = 0; i < 7; i += 1) {
    const d = ball(0.045, waveMat.clone());
    waves.push(d);
    root.add(d);
  }

  // —— 接收装置（AP） ——
  const ap = grp(0, 2.5, 0);
  ap.add(roundedBox(0.8, 0.3, 0.56, 0.05, mat(0x53616f, { metalness: 0.55, roughness: 0.5 }), [0, 0, 0]));
  ap.add(box(0.84, 0.34, 0.04, mat(0x3d4854, { metalness: 0.5, roughness: 0.55 }), [0, 0, 0.28]));
  [-0.26, 0.26].forEach((x) => {
    ap.add(cyl(0.04, 0.04, 0.42, mat(0x2b3038, { metalness: 0.3, roughness: 0.6 }), [x, 0.32, -0.2]));
    ap.add(ball(0.05, mat(0x8d99a6, { metalness: 0.7, roughness: 0.4 }), [x, 0.53, -0.2]));
  });
  const apLeds = [];
  [C.green, C.yellow, C.red, 0x38bdf8].forEach((c, i) => {
    const m = mat(c, { metalness: 0.1, roughness: 0.3, emissive: c, emissiveIntensity: 0.8 });
    ap.add(cyl(0.04, 0.04, 0.03, m, [-0.24 + i * 0.16, -0.04, 0.31], [Math.PI / 2, 0, 0]));
    apLeds.push(m);
  });
  root.add(part(ap, 'ap'));

  const state = { on: true };
  const api = {
    root,
    hasToggle: true,
    toggleOff: '传感器离线',
    toggleOn: '温度监测中',
    setOn(on) {
      state.on = on;
    },
    update(t) {
      waves.forEach((d, i) => {
        d.visible = state.on;
        const k = (t * 0.7 + i / waves.length) % 1;
        d.position.set(Math.sin(i * 1.7) * 0.14, 1.75 + k * 0.6, Math.cos(i * 1.7) * 0.1);
        d.material.opacity = state.on ? 0.15 + 0.85 * Math.sin(k * Math.PI) : 0;
      });
      powerMat.emissiveIntensity = state.on ? 0.4 + 0.6 * Math.abs(Math.sin(t * 1.4)) : 0.05;
      apLeds.forEach((m, i) => {
        if (!state.on) {
          m.emissiveIntensity = 0.05;
          return;
        }
        if (i === 0) m.emissiveIntensity = 0.9;
        else if (i === 3) m.emissiveIntensity = Math.abs(Math.sin(t * 4)) > 0.4 ? 1.2 : 0.1;
        else m.emissiveIntensity = 0.2;
      });
    },
  };
  api.setOn(true);
  return api;
}

/* ========================================================================== */
/*  31. 微型断路器（终端配电模数化元件）                                       */
/* ========================================================================== */
function buildMCB() {
  const root = grp();
  const handles = [];
  const bridges = [];

  // ===== 真实尺寸：3P 宽 54（3 × 18 模数）× 高 85 × 深 70 mm =====
  // 模数化终端电器，卡装在 35mm DIN 导轨上，是终端配电箱里用量最大的元件
  const K = mmScale([54, 85, 70], 1.4);
  const W = 54 * K;
  const H = 85 * K;
  const D = 70 * K;
  const PITCH = 18 * K; // 单极 18mm 模数
  const yRail = 0.1;
  const cy = yRail + H / 2;
  const hh = H / 2;

  // —— 35mm DIN 导轨与卡座 ——
  const rail = grp();
  rail.add(box(W + 0.46, 0.07, 0.1, mat(0xa9b2bd, { metalness: 0.85, roughness: 0.35 }), [0, yRail - 0.035, -D * 0.36]));
  rail.add(box(W + 0.3, 0.05, 0.32, mat(0x8d99a6, { metalness: 0.8, roughness: 0.45 }), [0, yRail - 0.11, -D * 0.18]));
  [-1, 1].forEach((s) => {
    rail.add(box(0.07, 0.22, 0.09, mat(0xa9b2bd, { metalness: 0.85, roughness: 0.35 }), [s * (W / 2 + 0.16), yRail - 0.09, -D * 0.36]));
    rail.add(box(0.3, 0.05, 0.24, mat(0x3a424c, { metalness: 0.4, roughness: 0.6 }), [s * (W / 2 + 0.16), yRail - 0.2, -D * 0.18]));
  });
  root.add(aux(part(rail, 'terminals')));

  // —— 三个极单元 ——
  // 微型断路器外壳：白色阻燃热塑壳体，实体
  const caseMat = mat(0xe4e7ea, { metalness: 0.08, roughness: 0.42, coat: 0.5, coatRoughness: 0.24, grain: 'grain', grainRepeat: 2, shell: 0.4 });
  for (let n = 0; n < 3; n += 1) {
    const x = (n - 1) * PITCH;
    const unit = grp(x, cy, 0);

    // 绝缘外壳（半透明，便于观察内部热磁脱扣机构）
    const shell = grp();
    shell.add(roundedBox(PITCH * 0.92, H * 0.98, D * 0.96, 0.02, caseMat, [0, 0, 0]));
    outline(shell, 0xc2cad3, 0.45);
    shell.add(box(PITCH * 0.94, 0.035, D * 0.98, mat(0xb9bfc6, { metalness: 0.2, roughness: 0.6 }), [0, hh * 0.99, 0]));
    shell.add(box(PITCH * 0.94, 0.035, D * 0.98, mat(0xb9bfc6, { metalness: 0.2, roughness: 0.6 }), [0, -hh * 0.99, 0]));
    // 正面铭牌（型号与额定电流标识）
    const plate = nameplate(PITCH * 0.8, H * 0.19, 'C16', { w: 128, h: 96, font: 'bold 54px Arial, sans-serif' });
    plate.position.set(0, -H * 0.03, D * 0.495);
    shell.add(plate);
    unit.add(part(shell, 'case'));

    // 上下接线端子（带压线螺钉与导线孔）
    const terms = grp();
    [1, -1].forEach((s) => {
      terms.add(box(PITCH * 0.8, H * 0.09, D * 0.5, M.copper(), [0, s * hh * 0.96, -D * 0.16]));
      terms.add(cyl(0.02, 0.02, 0.035, M.silver(), [0, s * hh * 0.9, D * 0.16]));
      terms.add(cyl(0.035, 0.035, 0.06, mat(0x1a2028, { metalness: 0.2, roughness: 0.9 }), [0, s * hh * 0.92, D * 0.24], [Math.PI / 2, 0, 0]));
    });
    unit.add(part(terms, 'terminals'));

    // 热磁脱扣机构：双金属片 + 电磁线圈
    const trip = grp();
    trip.add(box(PITCH * 0.16, H * 0.3, D * 0.1, mat(0xb08968, { metalness: 0.7, roughness: 0.42 }), [-PITCH * 0.18, -H * 0.08, 0]));
    trip.add(box(PITCH * 0.16, H * 0.3, D * 0.1, mat(0x8d99a6, { metalness: 0.88, roughness: 0.35 }), [-PITCH * 0.12, -H * 0.08, 0]));
    for (let i = 0; i < 8; i += 1) {
      trip.add(ring(PITCH * 0.2, 0.009, M.copper(), [PITCH * 0.16, H * 0.04 - i * H * 0.012, 0], [Math.PI / 2, 0, 0]));
    }
    trip.add(cyl(PITCH * 0.1, PITCH * 0.1, H * 0.12, mat(0x6f7984, { metalness: 0.9, roughness: 0.4 }), [PITCH * 0.16, H * 0.13, 0]));
    trip.add(box(PITCH * 0.5, 0.025, D * 0.3, mat(0x8d99a6, { metalness: 0.85, roughness: 0.35 }), [0, H * 0.01, 0]));
    unit.add(part(trip, 'trip'));

    // 触头与灭弧栅
    const arc = grp();
    arc.add(box(PITCH * 0.55, 0.03, D * 0.26, M.silver(), [0, H * 0.16, D * 0.04]));
    const bridge = grp(0, H * 0.1, D * 0.04);
    bridge.add(box(PITCH * 0.5, 0.035, D * 0.24, M.copperBright()));
    bridge.userData.baseY = H * 0.1;
    arc.add(bridge);
    bridges.push(bridge);
    for (let i = 0; i < 5; i += 1) {
      arc.add(box(PITCH * 0.6, 0.012, D * 0.1, M.steel(), [0, H * 0.24 + i * 0.028, -D * 0.12]));
    }
    unit.add(part(arc, 'arc'));

    // 操作手柄（拨动式，ON→OFF）
    const handle = grp(0, H * 0.36, D * 0.1);
    handle.add(box(PITCH * 0.34, H * 0.2, D * 0.14, mat(0x2b3138, { metalness: 0.3, roughness: 0.55 }), [0, H * 0.06, 0]));
    handle.add(box(PITCH * 0.4, H * 0.05, D * 0.16, mat(0x39424e, { metalness: 0.35, roughness: 0.6 }), [0, -H * 0.04, 0]));
    unit.add(part(handle, 'handle'));
    handles.push(handle);

    root.add(unit);
  }

  // 三极联动杆
  root.add(box(W * 0.96, 0.03, 0.05, mat(0x2b3138, { metalness: 0.3, roughness: 0.6 }), [0, cy + H * 0.5, D * 0.04]));

  const state = { on: true };
  let k = 1;
  const api = {
    root,
    hasToggle: true,
    toggleOff: '分闸 OFF',
    toggleOn: '合闸 ON',
    setOn(on) {
      state.on = on;
    },
    update(t, on, dt) {
      k += ((state.on ? 1 : 0) - k) * Math.min(1, (dt || 0.016) * 14);
      handles.forEach((h) => {
        h.rotation.x = 0.45 - 0.9 * k;
      });
      bridges.forEach((b) => {
        b.position.y = b.userData.baseY + H * 0.045 * k;
      });
      const heat = state.on ? 0.35 + 0.15 * Math.sin(t * 3) : 0;
      root.traverse((o) => {
        if (o.isMesh && o.userData.part === 'trip' && o.material.emissive && o.material.color.getHex() === C.copper) {
          o.material.emissive.setHex(state.on ? 0xd97706 : 0x000000);
          o.material.emissiveIntensity = heat;
        }
      });
    },
  };
  api.setOn(true);
  return api;
}

/* ========================================================================== */
/*  32. 复合开关（晶闸管 + 磁保持继电器）                                      */
/* ========================================================================== */
function buildCompositeSwitch() {
  const root = grp();
  const leds = [];

  // ===== 真实尺寸：宽 210 × 高 160 × 深 130 mm（三相一体） =====
  const K = mmScale([210, 160, 130], 1.9);
  const W = 210 * K;
  const H = 160 * K;
  const D = 130 * K;

  // —— 安装底板 ——
  const base = grp();
  base.add(box(W, 0.06, D, mat(0x4a5560, { metalness: 0.5, roughness: 0.55, grain: 'grain' }), [0, 0.03, 0]));
  [-1, 1].forEach((s) => {
    base.add(box(0.1, 0.05, D * 0.9, M.zinc(), [s * (W / 2 - 0.08), 0.07, 0]));
  });
  root.add(part(base, 'terminal'));

  // —— 散热器（后部铝翅片） ——
  const heatsink = grp();
  const finMat = M.alu();
  heatsink.add(box(W * 0.94, H * 0.82, 0.035, finMat, [0, H * 0.52, -D * 0.5 + 0.46]));
  for (let i = 0; i < 12; i += 1) {
    heatsink.add(box(W * 0.92, H * 0.78, 0.016, finMat, [0, H * 0.52, -D * 0.5 + 0.06 + i * 0.033]));
  }
  root.add(part(heatsink, 'heatsink'));

  // —— 晶闸管模块（三相，压装在散热器上） ——
  const thyristor = grp();
  [-1, 0, 1].forEach((n) => {
    const x = n * W * 0.3;
    thyristor.add(box(0.24, 0.26, 0.16, mat(0x2b3038, { metalness: 0.5, roughness: 0.5 }), [x, H * 0.66, -D * 0.5 + 0.54]));
    thyristor.add(box(0.26, 0.03, 0.18, M.copperBright(), [x, H * 0.79, -D * 0.5 + 0.54]));
    thyristor.add(box(0.05, 0.1, 0.05, M.silver(), [x, H * 0.83, -D * 0.5 + 0.54]));
  });
  root.add(part(thyristor, 'thyristor'));

  // —— 磁保持继电器（与晶闸管并联，承担长期电流） ——
  const relay = grp();
  relay.add(box(W * 0.86, H * 0.3, D * 0.34, M.bakelite(), [0, H * 0.3, D * 0.06]));
  [-1, 0, 1].forEach((n) => {
    const x = n * W * 0.28;
    relay.add(box(0.2, H * 0.24, 0.08, mat(0x8d99a6, { metalness: 0.85, roughness: 0.35 }), [x, H * 0.3, D * 0.24]));
    relay.add(cyl(0.045, 0.045, 0.1, M.copper(), [x, H * 0.3, -D * 0.1], [Math.PI / 2, 0, 0]));
  });
  root.add(part(relay, 'relay'));

  // —— 控制与检测单元（前面板） ——
  const ctrl = grp();
  ctrl.add(box(W * 0.9, H * 0.34, 0.035, mat(0x30353c, { metalness: 0.35, roughness: 0.6, grain: 'grain' }), [0, H * 0.8, D * 0.42]));
  const scr = mat(0x0b1a14, { metalness: 0.15, roughness: 0.25, emissive: 0x4ade80, emissiveIntensity: 0.7 });
  ctrl.add(box(W * 0.3, H * 0.16, 0.02, scr, [-W * 0.22, H * 0.8, D * 0.45]));
  [C.green, C.yellow, C.red].forEach((c, i) => {
    const m = mat(c, { metalness: 0.1, roughness: 0.3, emissive: c, emissiveIntensity: 0.85 });
    ctrl.add(cyl(0.035, 0.035, 0.03, m, [W * 0.06 + i * 0.13, H * 0.86, D * 0.45], [Math.PI / 2, 0, 0]));
    leds.push(m);
  });
  for (let i = 0; i < 3; i += 1) {
    ctrl.add(box(0.11, 0.07, 0.03, mat(0x6f7681, { metalness: 0.3, roughness: 0.6 }), [W * 0.06 + i * 0.13, H * 0.74, D * 0.45]));
  }
  root.add(part(ctrl, 'control'));

  // —— 上下接线端子 ——
  const terms = grp();
  [-1, 0, 1].forEach((n) => {
    const x = n * W * 0.3;
    terms.add(box(0.3, 0.07, 0.22, M.copperBright(), [x, H * 0.12, D * 0.3]));
    terms.add(cyl(0.035, 0.035, 0.06, M.silver(), [x, H * 0.16, D * 0.3]));
    terms.add(box(0.3, 0.07, 0.22, M.copper(), [x, H * 0.12, -D * 0.34]));
    terms.add(cyl(0.035, 0.035, 0.06, M.silver(), [x, H * 0.16, -D * 0.34]));
  });
  root.add(part(terms, 'terminal'));

  const plate = nameplate(0.66, 0.2, 'FK-60A', { w: 260, h: 92, font: 'bold 46px Arial, sans-serif' });
  plate.position.set(0, H * 0.86, D * 0.44);
  root.add(plate);

  const state = { on: false };
  let k = 0;
  const api = {
    root,
    hasToggle: true,
    toggleOff: '电容器已切除',
    toggleOn: '电容器已投入（过零无涌流）',
    setOn(on) {
      state.on = on;
    },
    update(t, on, dt) {
      k += ((state.on ? 1 : 0) - k) * Math.min(1, (dt || 0.016) * 7);
      // 晶闸管仅在投切瞬间发光，稳态由继电器承载
      const transient = state.on && k < 0.94;
      thyristor.children.forEach((c) => {
        if (c.isMesh && c.material.emissive) {
          c.material.emissive.setHex(transient ? 0xd97706 : 0x000000);
          c.material.emissiveIntensity = transient ? 0.85 : 0;
        }
      });
      scr.emissiveIntensity = state.on ? 0.7 : 0.15;
      leds.forEach((m, i) => {
        m.emissiveIntensity = state.on && i === 0 ? 0.9 : 0.08;
      });
    },
  };
  api.setOn(false);
  return api;
}

/* ========================================================================== */
/*  33. 变频器（交—直—交 电压型）                                              */
/* ========================================================================== */
function buildVFD() {
  const root = grp();

  // ===== 真实尺寸：宽 260 × 高 460 × 深 230 mm（22kW 壁挂式通用变频器） =====
  const K = mmScale([260, 460, 230], 3.0);
  const W = 260 * K;
  const H = 460 * K;
  const D = 230 * K;

  // —— 机箱（半透明，内部功率器件可见） ——
  const shell = grp();
  shell.add(box(W, H, D, mat(0x6f7681, { metalness: 0.45, roughness: 0.48, coat: 0.4, coatRoughness: 0.3, grain: 'grain', grainRepeat: 3, shell: 0.26 }), [0, H / 2, 0]));
  outline(shell, 0x9fb4c9, 0.4);
  root.add(part(shell, 'terminal'));

  // —— 安装底板与侧散热窗 ——
  const chassis = grp();
  chassis.add(box(W * 1.02, H * 1.01, 0.04, M.zinc(), [0, H / 2, -D / 2 - 0.02]));
  [-1, 1].forEach((s) => {
    for (let i = 0; i < 10; i += 1) {
      chassis.add(box(0.03, 0.035, D * 0.5, mat(0x1e242c, { metalness: 0.3, roughness: 0.9 }), [s * (W / 2 - 0.01), H * 0.2 + i * 0.07, -D * 0.15]));
    }
  });
  root.add(part(chassis, 'heatsink'));

// —— 前面板：离心风机格栅（变频器散热的进气口） ——
const fanGrille = grp(0, H * 0.15, D / 2 + 0.008);
fanGrille.add(ring(W * 0.19, W * 0.014, M.zinc()));
for (let i = 0; i < 8; i += 1) {
  const a = (i / 8) * Math.PI * 2;
  fanGrille.add(
    box(W * 0.33, W * 0.011, W * 0.009, M.zinc(), [Math.cos(a) * W * 0.095, Math.sin(a) * W * 0.095, 0], [0, 0, a])
  );
}
fanGrille.add(cyl(W * 0.05, W * 0.05, W * 0.012, M.zinc(), [0, 0, 0], [Math.PI / 2, 0, 0]));
root.add(part(fanGrille, 'terminal'));

  // —— 散热器（后部铝翅片，IGBT 的散热通路） ——
  const heatsink = grp();
  heatsink.add(box(W * 0.96, H * 0.62, 0.035, M.alu(), [0, H * 0.52, -D * 0.5 + 0.3]));
  for (let i = 0; i < 22; i += 1) {
    heatsink.add(box(W * 0.94, H * 0.6, 0.012, M.alu(), [0, H * 0.52, -D * 0.5 + 0.05 + i * 0.022]));
  }
  root.add(part(heatsink, 'heatsink'));

  // —— 整流单元 ——
  const rectifier = grp();
  rectifier.add(box(W * 0.74, H * 0.16, 0.34, mat(0x2b3038, { metalness: 0.5, roughness: 0.5 }), [0, H * 0.2, -D * 0.16]));
  rectifier.add(cyl(0.06, 0.06, W * 0.62, M.silver(), [0, H * 0.2, -D * 0.02], [0, 0, Math.PI / 2]));
  root.add(part(rectifier, 'rectifier'));

  // —— 直流母线电容组（变频器的标志性部件） ——
  const dcBus = grp();
  for (let i = 0; i < 4; i += 1) {
    const x = (i - 1.5) * W * 0.19;
    dcBus.add(cyl(0.14, 0.14, H * 0.2, mat(0x1f2429, { metalness: 0.5, roughness: 0.45 }), [x, H * 0.42, -D * 0.14]));
    dcBus.add(cyl(0.145, 0.145, 0.03, M.silver(), [x, H * 0.52, -D * 0.14]));
    dcBus.add(cyl(0.145, 0.145, 0.03, M.silver(), [x, H * 0.32, -D * 0.14]));
  }
  dcBus.add(box(W * 0.84, 0.03, 0.22, M.copperBright(), [0, H * 0.54, -D * 0.14]));
  dcBus.add(box(W * 0.84, 0.03, 0.22, M.copper(), [0, H * 0.3, -D * 0.14]));
  root.add(part(dcBus, 'dc_bus'));

  // —— 逆变单元（IGBT 模块） ——
  const inverter = grp();
  inverter.add(box(W * 0.74, H * 0.16, 0.3, mat(0x2b3038, { metalness: 0.5, roughness: 0.5 }), [0, H * 0.68, -D * 0.18]));
  inverter.add(box(W * 0.7, 0.04, 0.2, M.copperBright(), [0, H * 0.76, -D * 0.18]));
  for (let i = 0; i < 3; i += 1) {
    inverter.add(cyl(0.05, 0.05, W * 0.6, M.silver(), [(i - 1) * W * 0.26, H * 0.68, -D * 0.02], [0, 0, Math.PI / 2]));
  }
  root.add(part(inverter, 'inverter'));

  // —— 冷却风机 ——
  const fan = grp(0, H * 0.1, D * 0.2);
  [0, 1].forEach((i) => {
    const f = grp((i - 0.5) * W * 0.5, 0, 0);
    f.add(cyl(H * 0.07, H * 0.07, 0.05, mat(0x1e242c, { metalness: 0.3, roughness: 0.85 }), [0, 0, 0], [Math.PI / 2, 0, 0]));
    for (let j = 0; j < 7; j += 1) {
      const a = (j / 7) * Math.PI * 2;
      f.add(box(H * 0.06, 0.02, 0.02, mat(0x3a424c, { metalness: 0.4, roughness: 0.7 }), [Math.cos(a) * H * 0.035, Math.sin(a) * H * 0.035, 0.03], [0, 0, a]));
    }
    fan.add(f);
  });
  root.add(part(fan, 'heatsink'));

  // —— 前面板：操作面板 ——
  const panel = grp();
  panel.add(box(W * 0.96, H * 0.98, 0.03, mat(0x39424e, { metalness: 0.4, roughness: 0.55, grain: 'grain', grainRepeat: 2 }), [0, H / 2, D / 2 + 0.015]));
  root.add(part(panel, 'control'));

  const ctrl = grp(0, 0, 0);
  const scr = mat(0x0b1a14, { metalness: 0.15, roughness: 0.22, emissive: 0x38bdf8, emissiveIntensity: 0.8 });
  ctrl.add(box(W * 0.52, H * 0.13, 0.02, scr, [0, H * 0.84, D / 2 + 0.035]));
  for (let i = 0; i < 2; i += 1) {
    ctrl.add(box(W * 0.4, 0.022, 0.008, mat(0x7dd3fc, { metalness: 0, roughness: 0.4, emissive: 0x7dd3fc, emissiveIntensity: 1 }), [-W * 0.04, H * 0.87 - i * H * 0.035, D / 2 + 0.046]));
  }
  // 按键与调速旋钮
  for (let i = 0; i < 6; i += 1) {
    const cx = (i % 3) - 1;
    const cy = Math.floor(i / 3);
    ctrl.add(box(W * 0.13, H * 0.04, 0.025, mat(0x6f7681, { metalness: 0.3, roughness: 0.6 }), [cx * W * 0.19, H * 0.7 - cy * H * 0.06, D / 2 + 0.035]));
  }
  ctrl.add(cyl(0.1, 0.1, 0.05, mat(0x2b3038, { metalness: 0.35, roughness: 0.55 }), [0, H * 0.56, D / 2 + 0.045], [Math.PI / 2, 0, 0]));
  ctrl.add(box(0.03, 0.09, 0.02, mat(0xe7eaee, { metalness: 0.1, roughness: 0.5 }), [0, H * 0.59, D / 2 + 0.06]));
  root.add(part(ctrl, 'control'));

  // —— 主回路端子（下 R/S/T 输入、上 U/V/W 输出） ——
  const terms = grp();
  [-1, 0, 1].forEach((n) => {
    const x = n * W * 0.28;
    terms.add(box(W * 0.2, 0.07, 0.2, M.copper(), [x, H * 0.05, D * 0.22]));
    terms.add(cyl(0.035, 0.035, 0.06, M.silver(), [x, H * 0.09, D * 0.22]));
    terms.add(box(W * 0.2, 0.07, 0.2, M.copperBright(), [x, H * 0.95, D * 0.22]));
    terms.add(cyl(0.035, 0.035, 0.06, M.silver(), [x, H * 0.91, D * 0.22]));
  });
  root.add(part(terms, 'terminal'));

  const plate = nameplate(0.62, 0.18, '22kW / 45A', { w: 280, h: 90, bg: '#20262e', fg: '#cfd6de', font: 'bold 38px Arial, sans-serif' });
  plate.position.set(0, H * 0.48, D / 2 + 0.035);
  root.add(plate);

  const state = { on: true };
  const api = {
    root,
    hasToggle: true,
    toggleOff: '停机（输出封锁）',
    toggleOn: '运行（变频输出中）',
    setOn(on) {
      state.on = on;
    },
    update(t) {
      const run = state.on;
      scr.emissiveIntensity = run ? 0.85 : 0.1;
      scr.emissive.setHex(run ? 0x38bdf8 : 0x555555);
      // 直流母线电容的充放电脉动
      dcBus.children.forEach((c, i) => {
        if (c.isMesh && c.material.emissive) {
          c.material.emissive.setHex(run ? 0xf59e0b : 0x000000);
          c.material.emissiveIntensity = run ? 0.16 + 0.1 * Math.sin(t * 8 + i) : 0;
        }
      });
      // IGBT 开关节奏感
      inverter.children.forEach((c, i) => {
        if (c.isMesh && c.material.emissive) {
          c.material.emissive.setHex(run ? 0x38bdf8 : 0x000000);
          c.material.emissiveIntensity = run ? 0.2 + 0.2 * Math.abs(Math.sin(t * 6 + i * 1.2)) : 0;
        }
      });
      fan.rotation.y = t * (run ? 6 : 0.6);
    },
  };
  api.setOn(true);
  return api;
}

/* ========================================================================== */
/*  34. 软起动器（反并联晶闸管调压）                                           */
/* ========================================================================== */
function buildSoftStarter() {
  const root = grp();

  // ===== 真实尺寸：宽 220 × 高 380 × 深 200 mm（75kW 壁挂式） =====
  const K = mmScale([220, 380, 200], 2.8);
  const W = 220 * K;
  const H = 380 * K;
  const D = 200 * K;

  // —— 机箱（半透明，内部晶闸管与旁路接触器可见） ——
  const shell = grp();
  shell.add(box(W, H, D, mat(0x6f7681, { metalness: 0.45, roughness: 0.48, coat: 0.4, coatRoughness: 0.3, grain: 'grain', grainRepeat: 3, shell: 0.24 }), [0, H / 2, 0]));
  outline(shell, 0x9fb4c9, 0.4);
  root.add(part(shell, 'terminal'));

  // —— 安装底板与散热器 ——
  const heatsink = grp();
  heatsink.add(box(W * 1.02, H * 1.01, 0.04, M.zinc(), [0, H / 2, -D / 2 - 0.02]));
  heatsink.add(box(W * 0.95, H * 0.66, 0.035, M.alu(), [0, H * 0.42, -D * 0.5 + 0.26]));
  for (let i = 0; i < 20; i += 1) {
    heatsink.add(box(W * 0.93, H * 0.64, 0.012, M.alu(), [0, H * 0.42, -D * 0.5 + 0.04 + i * 0.021]));
  }
  root.add(part(heatsink, 'heatsink'));

  // —— 反并联晶闸管组（三相，每相一对） ——
  const thyristor = grp();
  [-1, 0, 1].forEach((n) => {
    const x = n * W * 0.3;
    for (let p = 0; p < 2; p += 1) {
      thyristor.add(box(0.22, 0.3, 0.16, mat(0x2b3038, { metalness: 0.5, roughness: 0.5 }), [x - 0.13 + p * 0.26, H * 0.5, -D * 0.5 + 0.34]));
      thyristor.add(box(0.24, 0.03, 0.18, M.copperBright(), [x - 0.13 + p * 0.26, H * 0.66, -D * 0.5 + 0.34]));
    }
    thyristor.add(box(W * 0.24, 0.05, 0.1, M.copper(), [x, H * 0.34, -D * 0.5 + 0.34]));
  });
  root.add(part(thyristor, 'thyristor'));

  // —— 旁路接触器（起动后短接晶闸管） ——
  const bypass = grp();
  bypass.add(box(W * 0.8, H * 0.2, D * 0.42, mat(0x39424e, { metalness: 0.4, roughness: 0.6 }), [0, H * 0.26, D * 0.06]));
  [-1, 0, 1].forEach((n) => {
    bypass.add(box(W * 0.2, H * 0.13, 0.06, M.silver(), [n * W * 0.26, H * 0.26, D * 0.26]));
    bypass.add(cyl(0.04, 0.04, 0.08, M.copper(), [n * W * 0.26, H * 0.26, -D * 0.1], [Math.PI / 2, 0, 0]));
  });
  bypass.add(cyl(D * 0.09, D * 0.09, 0.14, mat(0x8a5a2b, { metalness: 0.3, roughness: 0.7 }), [0, H * 0.26, D * 0.02]));
  root.add(part(bypass, 'bypass'));

  // —— 控制面板 ——
  const control = grp();
  control.add(box(W * 0.94, H * 0.2, 0.03, mat(0x30353c, { metalness: 0.35, roughness: 0.6, grain: 'grain' }), [0, H * 0.84, D / 2 + 0.015]));
  const scr = mat(0x0b1a14, { metalness: 0.15, roughness: 0.25, emissive: 0x4ade80, emissiveIntensity: 0.75 });
  control.add(box(W * 0.4, H * 0.1, 0.02, scr, [-W * 0.2, H * 0.85, D / 2 + 0.035]));
  [C.green, C.yellow, C.red].forEach((c, i) => {
    control.add(cyl(0.032, 0.032, 0.028, mat(c, { metalness: 0.1, roughness: 0.3, emissive: c, emissiveIntensity: 0.85 }), [W * 0.12 + i * 0.11, H * 0.88, D / 2 + 0.035], [Math.PI / 2, 0, 0]));
  });
  for (let i = 0; i < 4; i += 1) {
    control.add(box(0.1, 0.06, 0.025, mat(0x6f7681, { metalness: 0.3, roughness: 0.6 }), [W * 0.12 + i * 0.11, H * 0.8, D / 2 + 0.035]));
  }
  root.add(part(control, 'control'));

  // —— 主回路端子 ——
  const terms = grp();
  [-1, 0, 1].forEach((n) => {
    const x = n * W * 0.28;
    terms.add(box(W * 0.2, 0.07, 0.2, M.copper(), [x, H * 0.04, D * 0.24]));
    terms.add(cyl(0.035, 0.035, 0.06, M.silver(), [x, H * 0.08, D * 0.24]));
    terms.add(box(W * 0.2, 0.07, 0.2, M.copperBright(), [x, H * 0.96, D * 0.24]));
    terms.add(cyl(0.035, 0.035, 0.06, M.silver(), [x, H * 0.92, D * 0.24]));
  });
  root.add(part(terms, 'terminal'));

  const plate = nameplate(0.56, 0.17, '75kW / 150A', { w: 280, h: 90, bg: '#20262e', fg: '#cfd6de', font: 'bold 38px Arial, sans-serif' });
  plate.position.set(0, H * 0.62, D / 2 + 0.035);
  root.add(plate);

  const state = { on: false };
  let k = 0;
  const api = {
    root,
    hasToggle: true,
    toggleOff: '停机（晶闸管封锁）',
    toggleOn: '起动运行（已旁路）',
    setOn(on) {
      state.on = on;
      if (!on) k = 0;
    },
    update(t, on, dt) {
      k += ((state.on ? 1 : 0) - k) * Math.min(1, (dt || 0.016) * 1.6);
      // 起动过程中晶闸管发光（导通角渐大 → 亮度渐增），达到 0.75 后旁路接触器投入
      const starting = state.on && k < 0.75;
      const level = Math.min(1, k / 0.75);
      thyristor.children.forEach((c) => {
        if (c.isMesh && c.material.emissive) {
          c.material.emissive.setHex(starting ? 0xd97706 : 0x000000);
          c.material.emissiveIntensity = starting ? 0.3 + 0.7 * level : 0;
        }
      });
      bypass.children.forEach((c) => {
        if (c.isMesh && c.material.emissive) {
          c.material.emissive.setHex(state.on ? 0x2fae6a : 0x000000);
          c.material.emissiveIntensity = state.on && !starting ? 0.35 : 0;
        }
      });
      scr.emissiveIntensity = state.on ? 0.8 : 0.12;
      scr.emissive.setHex(state.on ? 0x4ade80 : 0x555555);
    },
  };
  api.setOn(false);
  return api;
}

/* ========================================================================== */
/*  注册表                                                                    */
/* ========================================================================== */
const BUILDERS = {
  transformer: buildTransformer,
  breaker: buildBreaker,
  disconnector: buildDisconnector,
  ct: buildCT,
  pt: buildPT,
  arrester: buildArrester,
  busbar: buildBusbar,
  capacitor: buildCapacitor,
  switchgear: buildSwitchgear,
  relay: buildRelay,
  time_relay: buildTimeRelay,
  push_button: buildPushButton,
  indicator: buildIndicator,
  fuse: buildFuse,
  terminal: buildTerminal,
  meter: buildMeter,
  protection: buildProtection,
  // 低压配电电器与电气安全 / 电能管理类
  lv_breaker: buildLVBreaker,
  mccb: buildMCCB,
  ats: buildATS,
  spd: buildSPD,
  contactor: buildContactor,
  reactor: buildReactor,
  rcd: buildRCD,
  motor_protector: buildMotorProtector,
  arcm: buildARCM,
  power_meter: buildPowerMeter,
  energy_meter: buildEnergyMeter,
  gateway: buildGateway,
  temp_sensor: buildTempSensor,
  mcb: buildMCB,
  composite_switch: buildCompositeSwitch,
  vfd: buildVFD,
  soft_starter: buildSoftStarter,
};

/**
 * 构建指定元件的三维模型。
 * @param {string} id 元件 id，与 data/components.json 中的 id 对应
 * @returns 模型 API 对象
 */
export function buildModel(id) {
  const builder = BUILDERS[id] || BUILDERS.breaker;
  const api = builder();
  api.id = id;
  return api;
}

export const MODEL_IDS = Object.keys(BUILDERS);
export { C as COLORS, PHASE_COLORS };
