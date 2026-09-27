/**
 * scene.js —— three.js 三维视口管理器
 *
 * 负责：渲染器 / 相机 / 光照 / 环境反射 / 展示台 / 模型装载与卸载 /
 *       结构高亮（剖视虚化）/ 拾取 / 每帧动画。
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { buildModel, textTexture, setStyle as setModelStyle, externalMaterial } from './models.js';

const HIGHLIGHT = 0x3b82f6;

/* -------------------------------------------------------------------------- *
 *  全局真实比例
 *
 *  之前每个元件都被独立缩放到 3.2 单位 —— 2300mm 的高压开关柜和 85mm 的
 *  微型断路器在屏幕上一模一样大，相对大小完全丢失。
 *
 *  现在所有元件共用同一个「毫米 → 场景单位」系数 MM：
 *  最大的元件（2600mm 电容器成套装置）占 3.2 单位，其余按真实尺寸等比缩小。
 *  62mm 的控制按钮就是 3.2 × 62/2600 = 0.076 单位 —— 和电容器相差 42 倍。
 *  相机自动取景保证任何量级都能看清，展台与标尺随尺寸一起调整。
 * -------------------------------------------------------------------------- */
const TARGET_UNITS = 3.2;
const REF_MAX_MM = 2600;
const MM = TARGET_UNITS / REF_MAX_MM; // 场景单位 / 毫米

/**
 * 最大元件的等效半径（包围球）。
 * 灯位、阴影相机视锥、台面饰圈这些都按「元件半径 / REF_RADIUS」等比缩放，
 * 最大元件时比例为 1，参数与手工调好的原值一致。
 */
const REF_RADIUS = TARGET_UNITS / 2;

/** 把任意尺寸吸附到「1 / 2 / 5 × 10ⁿ」的整齐长度，用于网格与标尺刻度 */
function niceMm(x) {
  if (!(x > 0)) return 100;
  const e = Math.pow(10, Math.floor(Math.log10(x)));
  const m = x / e;
  const step = m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10;
  return step * e;
}

/** 标尺长度阶梯（mm） */
const RULER_LADDER = [50, 100, 200, 500, 1000, 2000, 3000, 5000];

/**
 * 渲染风格。
 *
 * cad  —— SolidWorks「带边线着色」效果：低金属度、高粗糙度、无清漆，
 *          每个零件描一圈深色边线，靠分色 + 边线辨认结构。
 * real —— 写实产品摄影效果：拉丝金属、清漆层、镜面高光溢出。
 */
const STYLE_TWEAKS = {
  cad: {
    rimScale: 0.22,
    warmRimScale: 0.08,
    fillScale: 0.9,
    bloomScale: 0.12,
    edge: { color: 0x27313d, opacity: 0.5, threshold: 24 },
  },
  real: {
    rimScale: 1,
    warmRimScale: 1,
    fillScale: 1,
    bloomScale: 1,
    edge: null,
  },
};

/**
 * 主题配色表。
 *
 * 「白底面板 + 黑底视口」会显得割裂，所以三维视口的背景幕布、雾、展台、
 * 网格、接触阴影与布光强度全部随主题切换；金属件的环境反射也换成
 * 亮调影棚，否则高反射的铜排、镀锌件在白底上会发黑。
 */
const THEMES = {
  light: {
    backdrop: ['#ffffff', '#fbfcfe', '#eff3f9', '#e5eaf2'],
    fog: { color: 0xeff3f9, near: 12, far: 38 },
    exposure: 1.0,
    // 阈值必须 ≥1.0：白底幕布自身就是 1.0 亮度，阈值设低了整个背景会发雾。
    // 定在 1.0 之后，只有真正超出色域的镜面高光（抛光金属、银触点）会溢光，
    // 恰好是产品摄影里那层"亮而不糊"的光泽。
    bloom: { strength: 0.3, radius: 0.5, threshold: 1.0 },
    ruler: { rod: 0x4a5b6e, fg: '#2a3646' },
    // 环境贴图：亮调影棚（上白下灰），保证金属反射不发黑
    env: ['#ffffff', '#eef4fb', '#ccd7e4', '#a3b0c0', '#6f7a89'],
    horizonAlpha: 0.2,
    softbox: [
      [240, 66, 210, 80, '255,255,255', 0.95],
      [628, 48, 250, 64, '232,242,255', 0.85],
      [886, 96, 150, 56, '255,244,226', 0.6],
    ],
    stripAlpha: 0.92,
    floor: { shadow: 0.3 },
    platform: { color: 0xe8eef6, metalness: 0.22, roughness: 0.5, envMapIntensity: 1.2 },
    bevel: 0xb2bfd0,
    halo: 0x0b7fb5,
    haloOpacity: 0.3,
    grid: { major: 0xc2cddb, minor: 0xdfe6ef, opacity: 0.5 },
    shadow: { tint: '46, 68, 96', stops: [0.42, 0.2, 0.07], opacity: 0.5 },
    hemi: { sky: 0xffffff, ground: 0xdae4f0, intensity: 1.05 },
    key: 2.3,
    fill: 0.8,
    rim: 0.5,
    warmRim: 0.28,
    bottom: { color: 0x86a9d6, intensity: 3.6 },
  },
  dark: {
    backdrop: ['#1b2534', '#0f1721', '#080d14', '#04070a'],
    fog: { color: 0x0a0f16, near: 9, far: 32 },
    exposure: 1.06,
    bloom: { strength: 0.5, radius: 0.58, threshold: 0.74 },
    ruler: { rod: 0x8fa6bd, fg: '#c8d6e5' },
    env: ['#f2f7fd', '#c2d2e6', '#6a7b90', '#39434e', '#11161c'],
    horizonAlpha: 0.3,
    softbox: [
      [240, 66, 210, 80, '255,255,255', 0.95],
      [628, 48, 250, 64, '224,238,255', 0.8],
      [886, 96, 150, 56, '255,238,212', 0.5],
    ],
    stripAlpha: 0.8,
    floor: { shadow: 0.36 },
    platform: { color: 0x0e131a, metalness: 0.55, roughness: 0.32, envMapIntensity: 1.3 },
    bevel: 0x2d3a49,
    halo: 0x4cc9f0,
    haloOpacity: 0.45,
    grid: { major: 0x33486a, minor: 0x1b2634, opacity: 0.5 },
    shadow: { tint: '0, 0, 0', stops: [0.78, 0.4, 0.13], opacity: 0.6 },
    hemi: { sky: 0xc6dbf5, ground: 0x0a0f16, intensity: 0.5 },
    key: 2.6,
    fill: 0.9,
    rim: 0.95,
    warmRim: 0.5,
    bottom: { color: 0x2f6fd0, intensity: 5.5 },
  },
};

function themeOf(mode) {
  return THEMES[mode] || THEMES.light;
}

/**
 * 用画布生成全景环境贴图，让金属与瓷件有真实的反射与高光带。
 * 布置方式模拟摄影棚：顶部三组柔光箱 + 地平线冷色反射 + 地面，
 * 这样金属件会呈现出连续的明暗过渡，而不是死板的单色高光。
 */
function createEnvironment(renderer, mode) {
  const W = 1024;
  const H = 512;
  const th = themeOf(mode);
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0.0, th.env[0]);
  grad.addColorStop(0.32, th.env[1]);
  grad.addColorStop(0.5, th.env[2]);
  grad.addColorStop(0.57, th.env[3]);
  grad.addColorStop(1.0, th.env[4]);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // 顶部柔光箱
  const softbox = (cx, cy, rx, ry, rgb, alpha) => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    ctx.translate(-cx, -cy);
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rx);
    g.addColorStop(0, `rgba(${rgb},${alpha})`);
    g.addColorStop(0.5, `rgba(${rgb},${alpha * 0.3})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(cx - rx, cy - rx, rx * 2, rx * 2);
    ctx.restore();
  };
  th.softbox.forEach((args) => softbox(...args));

  // —— 竖向长条灯：产品摄影的"招牌"反射 ——
  // 抛光的铜排、瓷套、镀锌件上那两条平行的竖直高光带就是这么来的。
  // 没有它们，金属件只有一团漫反射，怎么看都像塑料。
  const strip = (cx, w, h, rgb, alpha) => {
    const g2 = ctx.createLinearGradient(cx - w / 2, 0, cx + w / 2, 0);
    g2.addColorStop(0, `rgba(${rgb},0)`);
    g2.addColorStop(0.5, `rgba(${rgb},${alpha})`);
    g2.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = g2;
    ctx.fillRect(cx - w / 2, 0, w, h);
  };
  strip(W * 0.2, W * 0.075, H * 0.44, '255,255,255', th.stripAlpha);
  strip(W * 0.8, W * 0.075, H * 0.44, '255,255,255', th.stripAlpha * 0.85);
  // 地平线附近一条窄亮带，让金属下缘也有一条反光
  strip(W * 0.5, W * 0.62, H * 0.5, '255,255,255', th.stripAlpha * 0.22);

  // 地平线附近的冷色反射，模拟厂房环境
  const horizon = ctx.createLinearGradient(0, H * 0.43, 0, H * 0.62);
  horizon.addColorStop(0, 'rgba(140,180,225,0)');
  horizon.addColorStop(0.5, `rgba(118,164,214,${th.horizonAlpha})`);
  horizon.addColorStop(1, 'rgba(140,180,225,0)');
  ctx.fillStyle = horizon;
  ctx.fillRect(0, H * 0.43, W, H * 0.19);

  const texture = new THREE.CanvasTexture(canvas);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.SRGBColorSpace;

  const pmrem = new THREE.PMREMGenerator(renderer);
  const envMap = pmrem.fromEquirectangular(texture).texture;
  texture.dispose();
  pmrem.dispose();
  return envMap;
}

/** 背景幕布：竖向渐变，替代单调纯色 */
function createBackdrop(mode) {
  const stops = themeOf(mode).backdrop;
  const cv = document.createElement('canvas');
  cv.width = 8;
  cv.height = 512;
  const ctx = cv.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0.0, stops[0]);
  g.addColorStop(0.4, stops[1]);
  g.addColorStop(0.75, stops[2]);
  g.addColorStop(1.0, stops[3]);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 8, 512);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** 递归释放一棵子树的几何体与材质（全局共享的材质交给它的所有者） */
function disposeTree(root) {
  root.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    mats.forEach((m) => {
      if (m.userData && m.userData.shared) return;
      if (m.map && m.map.isCanvasTexture) m.map.dispose();
      m.dispose();
    });
  });
}

/**
 * 判断一个外部模型是否「没有材质信息」，需要套兜底材质。
 *
 * `tools/step2gltf.py` 转出来的整机通体只有一个 default 材质：
 * 无任何贴图、颜色中性偏亮（0.72/0.74/0.78），浏览器里就是一块灰橡皮泥。
 * 判定刻意保守，因为误判的代价不对称 —— 多换一个不该换的模型，只是难看一点；
 * 把人家烘好的贴图抹掉，那个模型就废了。所以要求「整机共用一个材质」
 * 这个 CAD 导出才有的特征，再叠加无贴图 + 中性色的双重条件。
 */
function isMaterialless(root) {
  const mats = new Set();
  let meshes = 0;
  root.traverse((o) => {
    if (!o.isMesh) return;
    meshes += 1;
    const list = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    list.forEach((m) => mats.add(m));
  });
  // 多材质 = 模型自带分色与贴图，一律原样保留
  if (!meshes || mats.size !== 1) return false;

  const m = [...mats][0];
  if (!m) return true;
  if (m.map || m.normalMap || m.roughnessMap || m.emissiveMap || m.aoMap) return false;
  if (!m.color) return true;
  const hsl = { h: 0, s: 0, l: 0 };
  // 必须显式取 sRGB：Color 内部存的是线性值，按默认的工作色彩空间取 HSL，
  // 明度会整体偏暗（0.72 的灰读出来只有 0.18），判定就永远是"不是灰"。
  m.color.getHSL(hsl, THREE.SRGBColorSpace);
  return hsl.s < 0.2 && hsl.l > 0.35;
}

export class Viewer {
  constructor(canvas) {
    this.canvas = canvas;
    this.model = null;
    this.toggleState = false;
    this.partId = null;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.themeName = 'light';
    this.styleName = 'real';
    this.gridVisible = true;
    /** 剖视：默认关闭，模型是结实的实体（与实物一致） */
    this.xray = false;
    /** 元件真实外形尺寸表 id -> [宽, 高, 深] mm，由 app.js 注入 */
    this.sizes = new Map();
    /** 3D 模型模板表 id -> 构建器名，新增元件借此复用现成模型，由 app.js 注入 */
    this.modelTemplates = new Map();

    /**
     * 模型来源，两套模型各有各的用处，谁也替代不了谁：
     *   procedural —— 程序化原理模型：零件语义完整，能结构高亮、局部剖视、
     *                 做分合闸动画，是讲结构用的；
     *   real       —— static/models/<id>.glb 里的厂商 CAD 模型：外形与尺寸真实，
     *                 是建立实物认知用的，但通常整机只有一个实体，没有零件语义。
     * 默认走原理模型（保住教学功能），用户在工具栏手动切到实物模型，
     * 选择记在 localStorage 里。
     */
    let savedSource = null;
    try {
      savedSource = localStorage.getItem('viewer.modelSource');
    } catch (err) {
      savedSource = null;
    }
    this.modelSource = savedSource === 'real' ? 'real' : 'procedural';
    /** 当前元件有没有可用的实物模型（load 时探测 static/models/<id>.glb） */
    this.realAvailable = false;

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 200);
    this.camera.position.set(4.6, 3.6, 6.2);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.075;
    // 缩放范围不能写死 —— 见 focusCamera()：每次装载元件时按取景距离重算
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.target.set(0, 1.15, 0);
    this.controls.autoRotateSpeed = 1.1;

    this._setupComposer();
    this.applyTheme(document.documentElement.dataset.theme || 'light');

    this.clock = new THREE.Clock();
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();

    this._onResize = this.resize.bind(this);
    window.addEventListener('resize', this._onResize);
    this.resize();

    this._animate = this._animate.bind(this);
    this._raf = requestAnimationFrame(this._animate);
  }

  /* ------------------------------------------------------------------ */
  /**
   * 搭建后期处理链路：渲染 → 泛光 → 输出。
   *
   * 之前指示灯、液晶屏、带电导体的自发光只是"亮色像素"，不会真的发光；
   * 加上泛光后高亮部分会向外溢出一层光晕，画面立刻有"摄影棚拍产品"的质感。
   *
   * 两个关键点：
   *   1. 渲染目标用 HalfFloat + samples:4，走后期链路仍然保留硬件 MSAA；
   *   2. 末尾必须挂 OutputPass —— 渲染到 RenderTarget 时 three 会跳过色调映射
   *      与 sRGB 转换，需要它补上，否则画面会发灰发暗。
   */
  _setupComposer() {
    try {
      const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
      const rt = new THREE.WebGLRenderTarget(size.x, size.y, {
        type: THREE.HalfFloatType,
        samples: 4,
      });
      const composer = new EffectComposer(this.renderer, rt);
      composer.addPass(new RenderPass(this.scene, this.camera));
      const bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.4, 0.5, 0.8);
      composer.addPass(bloom);
      composer.addPass(new OutputPass());
      this.composer = composer;
      this.bloomPass = bloom;
    } catch (err) {
      // 环境不支持时退回直接渲染，宁可不泛光也不能黑屏
      this.composer = null;
      this.bloomPass = null;
    }
  }

  /**
   * 应用主题：重建背景幕布、雾、环境反射、展台与布光。
   * 白底与黑底不能共用同一套参数——金属在白底上需要亮调影棚才不发黑，
   * 落影在白底上也要从纯黑改成灰蓝，否则糊成一团。
   */
  applyTheme(mode) {
    const name = mode === 'dark' ? 'dark' : 'light';
    const th = themeOf(name);
    const tw = STYLE_TWEAKS[this.styleName] || STYLE_TWEAKS.cad;
    this.themeName = name;

    this.scene.background = createBackdrop(name);
    this.scene.fog = new THREE.Fog(th.fog.color, th.fog.near, th.fog.far);
    if (this.scene.environment) this.scene.environment.dispose();
    this.scene.environment = createEnvironment(this.renderer, name);
    this.renderer.toneMappingExposure = th.exposure;
    if (this.bloomPass) {
      this.bloomPass.strength = th.bloom.strength * tw.bloomScale;
      this.bloomPass.radius = th.bloom.radius;
      this.bloomPass.threshold = th.bloom.threshold;
    }

    const drop = (obj) => {
      if (!obj) return;
      this.scene.remove(obj);
      disposeTree(obj);
    };
    this.platform = null;
    drop(this.stageGroup);
    drop(this.lightGroup);
    drop(this.grid);
    drop(this.contactShadow);
    drop(this.ruler);
    this.grid = null;
    this.ruler = null;

    this._buildStage(th);
    this._buildLights(th, tw);

    // 重新装载一次，刷新接触阴影尺寸、相机构图与材质
    if (this.model && this.model.id) {
      this.load(this.model.id).catch(() => {});
    } else {
      const d = new THREE.Vector3(TARGET_UNITS, TARGET_UNITS, TARGET_UNITS);
      this.stageRadius = REF_RADIUS;
      this._fitStage(d, REF_MAX_MM);
      this._updateRuler(REF_MAX_MM, d);
      this.contactShadow.scale.set(TARGET_UNITS, TARGET_UNITS, 1);
      this.contactShadow.position.y = REF_RADIUS * 0.0056;
    }
  }

  /**
   * 切换渲染风格：cad（SolidWorks 带边线着色）/ real（写实产品摄影）。
   * 材质参数在建模期生效，所以要让模型重新构建一次。
   */
  setStyle(mode) {
    const name = mode === 'real' ? 'real' : 'cad';
    if (this.styleName === name) return;
    this.styleName = name;
    setModelStyle(name);
    this.applyTheme(this.themeName);
  }

  /** 注入元件真实外形尺寸表（id -> [宽, 高, 深] mm），用于全局真实比例 */
  setSizes(map) {
    this.sizes = map instanceof Map ? map : new Map(Object.entries(map || {}));
  }

  /**
   * 注入 3D 模型模板表（id -> 构建器名）。
   *
   * 新增元件没有专属的模型构建器，数据里用 model 字段指定复用哪一个现成的
   * （例如新加一个"智能型塑壳断路器"，model: "mccb"）。不填就走默认模型。
   */
  setModelTemplates(map) {
    this.modelTemplates = map instanceof Map ? map : new Map(Object.entries(map || {}));
  }



  _buildStage(th) {
    const g = new THREE.Group();
    this.stageGroup = g;
    this.scene.add(g);

    // —— 哑光展台台面 ——
    // 原先这里是 Reflector 镜面，设备倒影虽然好看，但会把元件的下半部分
    // 搅成一团虚影，看结构（尤其是底面端子、瓷套根部）时反而碍事。改成
    // 一块亚光工程台面：只留环境反射的柔和灰度过渡，配下面的接触阴影，
    // 既托得住元件又不产生第二份影像。
    const platform = new THREE.Mesh(
      new THREE.CircleGeometry(6.4, 96),
      new THREE.MeshStandardMaterial({
        color: th.platform.color,
        metalness: th.platform.metalness,
        roughness: th.platform.roughness,
        envMapIntensity: th.platform.envMapIntensity,
      })
    );
    platform.rotation.x = -Math.PI / 2;
    platform.position.y = -0.002;
    g.add(platform);
    this.platform = platform;

    // 承接主光投影。ShadowMaterial 只在真正有阴影的地方着色，其余全透明，
    // 所以既能保留方向光的真实投影（这是"落地"感的来源），又不会盖住台面。
    const shadowCatcher = new THREE.Mesh(
      new THREE.CircleGeometry(6.4, 96),
      new THREE.ShadowMaterial({ opacity: th.floor.shadow })
    );
    shadowCatcher.rotation.x = -Math.PI / 2;
    shadowCatcher.position.y = 0.002;
    shadowCatcher.receiveShadow = true;
    g.add(shadowCatcher);

    // 台面外缘金属饰圈
    const bevel = new THREE.Mesh(
      new THREE.TorusGeometry(6.42, 0.03, 10, 128),
      new THREE.MeshStandardMaterial({ color: th.bevel, metalness: 0.9, roughness: 0.24 })
    );
    bevel.rotation.x = Math.PI / 2;
    bevel.position.y = 0.004;
    g.add(bevel);

    // 台面内圈装饰环
    this.halo = new THREE.Mesh(
      new THREE.TorusGeometry(4.42, 0.009, 8, 128),
      new THREE.MeshBasicMaterial({ color: th.halo, transparent: true, opacity: th.haloOpacity })
    );
    this.halo.rotation.x = Math.PI / 2;
    this.halo.position.y = 0.014;
    g.add(this.halo);

    // 网格与接触阴影直接挂在场景上，不放进 stageGroup：
    // 它们要按元件真实尺寸单独定尺寸，不能跟着展台的缩放一起走
    this.grid = null; // 由 _fitStage() 按元件尺寸重建

    this.contactShadow = this._createContactShadow(th);
    this.scene.add(this.contactShadow);

    // 模型容器（只建一次）
    if (!this.holder) {
      this.holder = new THREE.Group();
      this.scene.add(this.holder);
    }
  }

  _createContactShadow(th) {
    const cv = document.createElement('canvas');
    cv.width = 256;
    cv.height = 256;
    const ctx = cv.getContext('2d');
    const tint = th.shadow.tint;
    const s = th.shadow.stops;
    const grad = ctx.createRadialGradient(128, 128, 6, 128, 128, 126);
    grad.addColorStop(0, `rgba(${tint},${s[0]})`);
    grad.addColorStop(0.38, `rgba(${tint},${s[1]})`);
    grad.addColorStop(0.68, `rgba(${tint},${s[2]})`);
    grad.addColorStop(1, `rgba(${tint},0)`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: th.shadow.opacity })
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0.009;
    mesh.renderOrder = -1;
    return mesh;
  }

  _buildLights(th, tw) {
    const g = new THREE.Group();
    this.lightGroup = g;
    this.scene.add(g);

    // 环境光（天空/地面双色，决定暗部色调）
    g.add(new THREE.HemisphereLight(th.hemi.sky, th.hemi.ground, th.hemi.intensity));

    // 主光（暖白，负责造型与投影）
    const key = new THREE.DirectionalLight(0xfff5e8, th.key);
    key.position.set(6, 9, 5.5);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 32;
    key.shadow.camera.left = -7;
    key.shadow.camera.right = 7;
    key.shadow.camera.top = 8;
    key.shadow.camera.bottom = -3;
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.018;
    g.add(key);
    this.keyLight = key;

    // 补光（冷色，压暗部、补细节）
    const fill = new THREE.DirectionalLight(0x9cc4ff, th.fill * tw.fillScale);
    fill.position.set(-6, 4.5, -3.5);
    g.add(fill);

    // 轮廓光（青色，勾出设备边缘）—— CAD 风格下大幅压低，避免彩色边缘光
    const rim = new THREE.DirectionalLight(0x6fe3ff, th.rim * tw.rimScale);
    rim.position.set(-3, 3.4, -7.5);
    g.add(rim);

    // 反向暖轮廓光，增加层次
    const warmRim = new THREE.DirectionalLight(0xffc98a, th.warmRim * tw.warmRimScale);
    warmRim.position.set(5.5, 2.2, -6);
    g.add(warmRim);

    // 台面反射光（位置与强度按元件尺寸缩放，见 _fitLights）
    const bottom = new THREE.PointLight(th.bottom.color, th.bottom.intensity, 9, 2);
    bottom.position.set(0, 0.6, 2.6);
    g.add(bottom);
    this.bottomLight = bottom;

    this._fitLights(this.stageRadius || REF_RADIUS);
  }

  /**
   * 灯位、阴影相机视锥随元件尺寸等比缩放。
   *
   * 全局真实比例下元件跨 42 倍（2600mm ↔ 62mm）。这些参数如果写死：一盏
   * 点光源永远吊在 2.6 单位外，对 62mm 的继电器等于没开灯；阴影相机的
   * ±7 单位视锥摊到 2048 的阴影图上，模型只占十几个像素，接触阴影糊成一团。
   * 所以统一按「元件半径 / 最大元件半径」缩放，s = 1 时与原参数完全一致。
   */
  _fitLights(radius) {
    const s = Math.max(radius, 1e-4) / REF_RADIUS;
    const th = themeOf(this.themeName);

    if (this.keyLight) {
      const key = this.keyLight;
      key.position.set(6 * s, 9 * s, 5.5 * s);
      key.shadow.camera.near = 1 * s;
      key.shadow.camera.far = 32 * s;
      key.shadow.camera.left = -7 * s;
      key.shadow.camera.right = 7 * s;
      key.shadow.camera.top = 8 * s;
      key.shadow.camera.bottom = -3 * s;
      key.shadow.camera.updateProjectionMatrix();
      // 法线偏移要与阴影图的像素尺寸同量级，否则小元件会漏光、大元件会悬浮
      key.shadow.normalBias = 0.018 * s;
    }

    if (this.bottomLight) {
      this.bottomLight.position.set(0, 0.6 * s, 2.6 * s);
      this.bottomLight.distance = 9 * s;
      // 衰减是平方反比：距离缩 s 倍，强度要按 s² 补偿才维持同样的照度
      this.bottomLight.intensity = th.bottom.intensity * s * s;
    }
  }

  /* ------------------------------------------------------------------ */
  /**
   * 计算「设备主体」的包围盒：
   * 排除描边线、铭牌贴片（decor）与导轨/支架等附属件（aux），
   * 这样归一化尺寸和取景都只跟着主体走，不会因为一根长导轨而整体缩小。
   */
  _measureBox(root) {
    const box = new THREE.Box3();
    const tmp = new THREE.Box3();
    let hit = false;
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      if (!o.isMesh || o.userData.decor) return;
      for (let p = o; p; p = p.parent) {
        if (p.userData && p.userData.aux) return;
      }
      box.union(tmp.setFromObject(o));
      hit = true;
    });
    return hit ? box : new THREE.Box3().setFromObject(root);
  }

  resize() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const w = Math.max(1, parent.clientWidth);
    const h = Math.max(1, parent.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    // EffectComposer 内部会乘上 pixelRatio，这里传 CSS 像素即可
    if (this.composer) this.composer.setSize(w, h);
  }

  /**
   * 展台与网格随元件真实尺寸调整。
   *
   * 真实比例下元件从 62mm 到 2600mm 跨 42 倍，固定尺寸的展台要么把小元件
   * 衬托成一粒灰尘，要么把大元件挤出画面。网格单元取「整齐的真实长度」，
   * 并把格距回传给 HUD —— 这样网格本身就是一把可读的比例尺。
   */
  _fitStage(size, realMaxMm) {
    const footUnits = Math.max(size.x, size.z, 1e-6);
    const footMm = footUnits / MM;
    const ref = Math.max(size.x, size.y, size.z, 1e-6);

    // 展台半径取元件最大占地的 2.2 倍。整体（含 Y 向）等比缩放：
    // 台面是 y≈0 的平面，缩 Y 不改变台面高度，但装饰环的粗细、离台面的
    // 高度都会跟着元件尺寸走 —— 小元件上不会再出现一圈粗得离谱的亮环。
    const k = (footUnits * 2.2) / 5.4;
    this.stageGroup.scale.set(k, k, k);

    // 网格：单元格约每 6 格跨过元件一次
    const cellMm = niceMm(footMm / 6);
    const divisions = 24;
    const extentUnits = cellMm * divisions * MM;

    if (this.grid) {
      this.scene.remove(this.grid);
      disposeTree(this.grid);
    }
    const th = themeOf(this.themeName);
    this.grid = new THREE.GridHelper(extentUnits, divisions, th.grid.major, th.grid.minor);
    // 网格平面压到元件高度的千分之二，小元件上不会像一块板子插在器件中间
    this.grid.position.y = ref * 0.002;
    this.grid.material.transparent = true;
    this.grid.material.opacity = th.grid.opacity;
    this.grid.visible = this.gridVisible;
    this.scene.add(this.grid);

    this.gridCellMm = cellMm;
    this.realMaxMm = realMaxMm || 0;
  }

  /**
   * 场景内参照标尺。
   *
   * 固定长度的标尺在 42 倍的跨度上没有意义（不是比元件长一大截，就是短得看不见），
   * 所以按「不超过元件最大尺寸」的整齐长度阶梯选一根，并把实际长度写在标尺顶部，
   * 相当于一张地图比例尺 —— 一眼就能读出元件的绝对大小。
   */
  _updateRuler(realMaxMm, size) {
    if (this.ruler) {
      this.scene.remove(this.ruler);
      disposeTree(this.ruler);
    }
    const g = new THREE.Group();
    this.ruler = g;
    this.scene.add(g);

    let lenMm = RULER_LADDER[0];
    RULER_LADDER.forEach((v) => {
      if (v <= realMaxMm * 1.05 && v > lenMm) lenMm = v;
    });
    const L = lenMm * MM;
    if (!(L > 0)) return;

    const th = themeOf(this.themeName);
    const rodMaterial = new THREE.MeshBasicMaterial({
      color: th.ruler.rod,
      transparent: true,
      opacity: 0.85,
    });
    const ref = Math.max(size.y, size.x, 1e-6);
    const rodW = Math.max(ref * 0.008, L * 0.014);
    const x = size.x / 2 + ref * 0.2 + rodW * 3;

    // 立杆
    const rod = new THREE.Mesh(new THREE.BoxGeometry(rodW, L, rodW), rodMaterial);
    rod.position.set(x, L / 2, 0);
    g.add(rod);

    // 主刻度：0 / 20 / 40 / 60 / 80 / 100 %
    const tickW = Math.max(ref * 0.05, L * 0.1);
    for (let i = 0; i <= 5; i += 1) {
      const t = new THREE.Mesh(new THREE.BoxGeometry(tickW, rodW, rodW), rodMaterial);
      t.position.set(x + tickW / 2, (L * i) / 5, 0);
      g.add(t);
    }

    // 长度标签（Sprite：始终正对相机）
    // 高度取「标尺的 20%」与「元件高度的 6%」中的小者：前者保证 50mm 的小标尺
    // 也读得清，后者防止 2m 的标尺把字号顶到和变压器一样大、压住模型
    const tex = textTexture(lenMm >= 1000 ? `${lenMm / 1000} m` : `${lenMm} mm`, {
      w: 256,
      h: 96,
      bg: 'rgba(0,0,0,0)',
      border: 'rgba(0,0,0,0)',
      fg: th.ruler.fg,
      font: 'bold 50px "PingFang SC", "Microsoft YaHei", Arial, sans-serif',
    });
    if (tex) {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false })
      );
      const lh = Math.min(L * 0.2, ref * 0.06);
      sprite.scale.set((lh * 256) / 96, lh, 1);
      sprite.position.set(x, L + lh * 0.8, 0);
      sprite.renderOrder = 4;
      g.add(sprite);
    }
  }

  /**
   * SolidWorks 风格的「带边线着色」：给每个零件描一圈深色边线。
   *
   * 这是 CAD 渲染最标志性的特征 —— 结构关系靠边线而不是靠光影来表达，
   * 任何光照条件下轮廓都清晰，也最接近工程图纸的观感。
   *
   * 边线材质按 part 分组共享（一个元件只有 5~8 个部位）：既省下大量 draw call，
   * 又保证结构高亮时同一部位的边线能一起虚化。
   */
  _addEdges(root) {
    const tw = STYLE_TWEAKS.cad.edge;
    const byPart = new Map();
    const targets = [];

    root.traverse((o) => {
      if (!o.isMesh || !o.geometry || o.userData.decor) return;
      const pos = o.geometry.attributes.position;
      const tris = o.geometry.index ? o.geometry.index.count / 3 : pos ? pos.count / 3 : 0;
      // 面数过多的零件跳过建边，避免装载时卡顿
      if (tris > 6000) return;
      targets.push(o);
    });

    targets.forEach((o) => {
      const part = o.userData.part || '_';
      if (!byPart.has(part)) {
        byPart.set(
          part,
          new THREE.LineBasicMaterial({ color: tw.color, transparent: true, opacity: tw.opacity })
        );
      }
      const line = new THREE.LineSegments(
        new THREE.EdgesGeometry(o.geometry, tw.threshold),
        byPart.get(part)
      );
      line.userData.decor = true;
      line.userData.part = o.userData.part;
      line.userData.baseOpacity = tw.opacity;
      line.renderOrder = 3;
      o.add(line);
    });
  }

  /**
   * 优先加载 `static/models/<id>.glb` 里的真实模型，没有就退回程序化模型。
   *
   * 这才是"模型效果不好"的正解：three.js 不是瓶颈，几何体来源才是。
   * 丢进来一个从真实 CAD 导出的 glTF，渲染质量立刻是另一个量级，
   * 而全局比例、取景、结构联动、剖视这些代码一行都不用改。
   */
  async _buildOrFetch(id) {
    const url = `/static/models/${id}.glb`;
    let exists = false;
    try {
      exists = (await fetch(url, { method: 'HEAD' })).ok;
    } catch (err) {
      exists = false;
    }
    // 有没有实物模型要单独记下来：它决定工具栏上那颗切换按钮能不能按
    this.realAvailable = exists;

    // 新增元件没有专属构建器，用数据里指定的模板复用现成模型；
    // 复用模板时元件身份仍按真实 id 走（尺寸表、默认状态都按 id 查）
    const template = this.modelTemplates.get(id) || id;
    const buildFallback = () => {
      const api = buildModel(template);
      api.id = id;
      return api;
    };
    if (!exists || this.modelSource !== 'real') return buildFallback();

    try {
      const gltf = await new Promise((resolve, reject) => {
        new GLTFLoader().load(url, resolve, undefined, reject);
      });
      return this._apiFromGltf(id, gltf.scene, gltf.animations);
    } catch (err) {
      // 模型损坏也不能白屏，退回程序化模型
      console.warn(`[viewer] ${id}.glb 加载失败，改用程序化模型`, err);
      this.realAvailable = false;
      return buildFallback();
    }
  }

  /**
   * 切换模型来源：原理模型 ⇄ 实物模型（重建当前元件）。
   *
   * 不做「替换」而做「切换」，是因为两套模型回答的是两个不同的问题：
   * 外形像不像真机，和内部结构是怎么工作的。厂商 CAD 模型能答前者，
   * 程序化模型能答后者（结构高亮、局部剖视、分合闸动画都依赖零件语义）。
   * 没有实物模型时切换不生效，状态也不会被改脏。
   */
  async setModelSource(src) {
    const next = src === 'real' ? 'real' : 'procedural';
    if (next === this.modelSource) return false;
    this.modelSource = next;
    try {
      localStorage.setItem('viewer.modelSource', this.modelSource);
    } catch (err) {
      // 隐私模式下写不了，不影响功能
    }
    const id = this.model && this.model.id;
    if (!id) return true;
    await this.load(id);
    // 目标元件没有实物模型时退回原理模型，别让状态与实际渲染的东西不一致
    if (this.modelSource === 'real' && !this.realAvailable) {
      this.modelSource = 'procedural';
      try {
        localStorage.setItem('viewer.modelSource', this.modelSource);
      } catch (err) {
        // 同上
      }
      return false;
    }
    return true;
  }

  /**
   * 把外部 glTF 包装成和程序化模型一致的接口。
   *
   * 结构部位靠节点名识别：导出 glTF 时把节点按 structure[].part 命名
   * （如 pole / chamber / contacts），就能直接接上"结构组成"面板的联动。
   * 找不到命名节点就一路向上找第一个有名字的父节点。
   */
  _apiFromGltf(id, scene, animations = []) {
    const root = new THREE.Group();
    root.add(scene);
    const parts = new Set();

    // 只给「没有材质信息」的模型套兜底材质（见 models.js 的 externalMaterial）：
    // CAD 转出的整机是中性灰、无贴图的，不换就是一块灰橡皮泥；而自带 PBR 材质
    // 与贴图的模型必须原样保留 —— 无条件替换等于把它的贴图、金属度、自发光
    // 全部丢掉，再精细的模型也会被抹成一块塑料。
    if (isMaterialless(scene)) {
      const fallback = externalMaterial(id);
      scene.traverse((o) => {
        if (o.isMesh) o.material = fallback;
      });
    }

    scene.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.receiveShadow = true;

      const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      mats.forEach((m) => {
        if (m.userData.base) return;
        m.userData.base = {
          color: m.color ? m.color.getHex() : 0xcccccc,
          opacity: m.opacity,
          transparent: m.transparent,
          emissive: m.emissive ? m.emissive.getHex() : 0x000000,
          emissiveIntensity: m.emissiveIntensity === undefined ? 1 : m.emissiveIntensity,
          depthWrite: m.depthWrite,
        };
        // 外部模型默认按半透明外壳处理不了，标记出来便于排查
        if (m.transparent && m.opacity < 1) m.userData.shell = true;
        if (m.userData.shell) m.userData.xrayOpacity = m.opacity;
      });

      let p = o;
      let key = '';
      while (p && !key) {
        key = (p.name || '').trim().toLowerCase();
        p = p.parent;
      }
      if (key) {
        o.userData.part = key;
        parts.add(key);
      }
    });

    // glTF 里若带动画片段，就用第一条当作"运行 / 停运"的切换动作，
    // 这样真实模型也能保留分合闸之类的动态演示
    let mixer = null;
    let action = null;
    if (animations.length) {
      mixer = new THREE.AnimationMixer(scene);
      action = mixer.clipAction(animations[0]);
      action.loop = THREE.LoopOnce;
      action.clampWhenFinished = true;
    }

    return {
      root,
      id,
      hasToggle: !!action,
      toggleOn: '运行',
      toggleOff: '停运',
      setOn(on) {
        if (!action) return;
        const dur = action.getClip().duration;
        action.reset();
        action.paused = false;
        action.timeScale = on ? 1 : -1;
        if (!on) action.time = dur;
        action.play();
      },
      update(t, on, dt) {
        if (mixer) mixer.update(dt || 0.016);
      },
      external: true,
      parts: [...parts],
    };
  }

  /* ------------------------------------------------------------------ */
  /** 装载元件模型（异步：可能要去取外部 glTF） */
  async load(id) {
    this.disposeModel();
    const api = await this._buildOrFetch(id);
    this.model = api;
    this.holder.add(api.root);

    // 缩放以「设备主体」为准（导轨、外接互感器等附件不参与），
    // 但落位与取景用「整体包围盒」，保证附件也完整入画。
    // —— 全局真实比例 ——
    // 所有元件共用同一个「毫米 → 场景单位」系数 MM，相对大小才是真的：
    // 2600mm 的电容器成套装置占 0.076 单位的控制按钮的 42 倍。
    // 之前是各自缩放到 3.2 单位，2300mm 开关柜和 85mm 微型断路器一样大。
    const body = this._measureBox(api.root);
    const bodySize = body.getSize(new THREE.Vector3());
    const modelMax = Math.max(bodySize.x, bodySize.y, bodySize.z) || 1;
    const real = this.sizes.get(id);
    const realMax = real ? Math.max(real[0], real[1], real[2]) : 0;
    api.root.scale.setScalar(realMax > 0 ? (MM * realMax) / modelMax : TARGET_UNITS / modelMax);

    const box2 = new THREE.Box3().setFromObject(api.root);
    const center = box2.getCenter(new THREE.Vector3());
    api.root.position.x -= center.x;
    api.root.position.z -= center.z;
    api.root.position.y -= box2.min.y;

    api.root.traverse((o) => {
      if (!o.isMesh) return;
      o.receiveShadow = true;
      // 铭牌等贴片不投影，避免平面自阴影产生条纹
      o.castShadow = !o.userData.decor;
    });

    const size = box2.getSize(new THREE.Vector3());
    // 展台、网格、标尺、灯光随真实尺寸调整，任何量级下都有合适的工作台
    this.stageRadius = Math.max(size.x, size.y, size.z) * 0.5;
    this._fitStage(size, realMax);
    this._updateRuler(realMax || modelMax / MM, size);
    this._fitLights(this.stageRadius);

    // 接触阴影按模型实际占地缩放，贴地高度同比例（否则小元件会被阴影片切到）
    const r = Math.max(size.x, size.z) * 1.5;
    this.contactShadow.scale.set(r, r, 1);
    this.contactShadow.position.y = this.stageRadius * 0.0056;

    // SolidWorks 风格：给每个零件描深色边线（外部模型面数高，跳过）
    if (this.styleName === 'cad' && !api.external) this._addEdges(api.root);

    this.toggleState = api.hasToggle ? this._defaultState(api) : false;
    if (api.setOn) api.setOn(this.toggleState);
    this.partId = null;
    // 应用当前的剖视状态（默认实体，与实物一致）
    this.setFocus(null);
    this.focusCamera();
    return api;
  }

  _defaultState(api) {
    // 大部分模型默认处于“分闸 / 停运 / 未动作”，带电与运行类模型默认投入
    const energized = [
      'transformer', 'ct', 'pt', 'busbar', 'indicator', 'fuse', 'terminal', 'meter', 'protection',
      'mccb', 'spd', 'motor_protector', 'power_meter', 'energy_meter', 'gateway', 'temp_sensor', 'mcb',
      'vfd',
    ];
    return energized.includes(api.id);
  }

  disposeModel() {
    if (!this.model) return;
    const root = this.model.root;
    this.holder.remove(root);
    root.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        // 外部模型的兜底材质是全局共享的（models.js 的 externalMaterial），
        // 不能跟着单个模型一起释放，否则下次装载这个元件就只剩一张空材质
        mats.forEach((m) => {
          if (!m.userData || !m.userData.shared) m.dispose();
        });
      }
    });
    this.model = null;
  }

  /* ------------------------------------------------------------------ */
  focusCamera() {
    if (!this.model) return;
    // 用整体包围盒取景，使导轨、外接互感器等附件也完整可见
    const box = new THREE.Box3().setFromObject(this.model.root);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());

    // 按包围球 + 横竖视场角求取景距离：任何长宽比都能完整入画，且不会过小。
    // 这里不能有固定下限 —— 全局真实比例下 62mm 的继电器只有 0.076 单位，
    // 任何「至少 0.8 单位」「至少 2.4 单位」的地板值都会把它拍成一粒灰点。
    const vFov = THREE.MathUtils.degToRad(this.camera.fov);
    const hFov = 2 * Math.atan(Math.tan(vFov / 2) * Math.max(this.camera.aspect, 0.35));
    const radius = Math.max(size.length() * 0.5, 1e-4);
    // 1.35 的余量：包围球本身比本体大一圈，HUD 又压在画布上下沿，
    // 留够之后元件本体大约占画面高度的七成，既看清细节又不顶到浮层
    const dist = Math.max(radius / Math.sin(vFov / 2), radius / Math.sin(hFov / 2)) * 1.35;

    // OrbitControls 会把相机距离夹在 [minDistance, maxDistance] 里。
    // 写死的「最近 2.4 单位」等于给取景加了个 2.4 的地板 —— 62mm 的继电器
    // 需要 0.32 个单位，被顶回 2.4 之后又是一粒灰点，所以这里跟着元件尺寸走。
    this.controls.minDistance = dist * 0.15;
    this.controls.maxDistance = dist * 6;

    const dir = new THREE.Vector3(0.52, 0.4, 0.76).normalize();
    this.controls.target.copy(center);
    this.camera.position.copy(center).addScaledVector(dir, dist);
    this.camera.near = Math.max(dist * 0.02, 1e-4);
    this.camera.far = dist * 14 + Math.max(radius * 8, 0.5);
    this.camera.updateProjectionMatrix();
    this.controls.update();
  }

  setAutoRotate(on) {
    this.controls.autoRotate = !!on;
  }

  setGrid(on) {
    this.gridVisible = !!on;
    if (this.grid) this.grid.visible = this.gridVisible;
  }

  /**
   * 剖视：把「外壳」材质变透明，露出内部结构。
   *
   * 默认关闭 —— 模型是结实的实体，从外面看不出内部，和实物一致。
   * 只有需要讲解内部构造时才打开；或者直接点模型里的某个零件，
   * setFocus() 会局部剖视（外壳自动让路），不必整体剖开。
   */
  setXray(on) {
    this.xray = !!on;
    if (!this.model) return;
    this.partId = null;
    this.setFocus(null);
  }

  /** 对单个材质应用剖视状态（外壳材质带 userData.shell） */
  _applyXrayTo(m) {
    const b = m.userData.base;
    if (this.xray) {
      m.transparent = true;
      m.opacity = m.userData.xrayOpacity;
      m.depthWrite = false;
    } else {
      m.transparent = b.transparent;
      m.opacity = b.opacity;
      m.depthWrite = b.depthWrite;
    }
    m.needsUpdate = true;
  }

  setToggle(on) {
    this.toggleState = !!on;
    if (this.model && this.model.setOn) this.model.setOn(this.toggleState);
  }

  /* ------------------------------------------------------------------ */
  /** 结构高亮：目标部件保持原色并加蓝色自发光，其余部件虚化形成剖视效果 */
  setFocus(partId) {
    this.partId = partId;
    if (!this.model) return;

    // 外部导入的整机常常只导出一个实体（分件数 1），而知识面板里的结构 id
    // （pole / chamber / contacts…）在模型里根本不存在。这种情况下若照常虚化，
    // 屏幕上就是"整个元件淡到几乎看不见、什么都不高亮"—— 比不高亮更糟。
    // 所以先确认目标真的存在，不存在就整体保持实体外观。
    let hasTarget = false;
    if (partId) {
      this.model.root.traverse((o) => {
        if (o.isMesh && o.userData.part === partId) hasTarget = true;
      });
    }
    const isolate = !!partId && hasTarget;

    this.model.root.traverse((o) => {
      if (o.isMesh && o.material && o.material.userData && o.material.userData.base) {
        const b = o.material.userData.base;
        const isTarget = isolate && o.userData.part === partId;
        const isShell = !!o.material.userData.shell;
        if (!isolate) {
          // 还原到实体外观，再叠加当前的剖视状态
          o.material.color.setHex(b.color);
          o.material.opacity = b.opacity;
          o.material.transparent = b.transparent;
          o.material.emissive.setHex(b.emissive);
          o.material.emissiveIntensity = b.emissiveIntensity;
          o.material.depthWrite = b.depthWrite;
          if (isShell) this._applyXrayTo(o.material);
        } else if (isTarget) {
          // 聚焦到外壳本身时保持剖视，否则它会把内部零件整个挡住
          if (isShell) {
            o.material.transparent = true;
            o.material.opacity = o.material.userData.xrayOpacity;
            o.material.depthWrite = false;
          } else {
            o.material.transparent = b.transparent;
            o.material.opacity = b.opacity;
            o.material.depthWrite = b.depthWrite;
          }
          o.material.emissive.setHex(HIGHLIGHT);
          o.material.emissiveIntensity = 0.6;
        } else {
          o.material.transparent = true;
          o.material.opacity = 0.07;
          o.material.depthWrite = false;
          o.material.emissive.setHex(0x000000);
          o.material.emissiveIntensity = 0;
        }
        o.material.needsUpdate = true;
      } else if (o.isLineSegments && o.userData.decor) {
        // 边线材质按 part 共享，虚化时同一部位的线会一起淡出
        const baseOpacity = o.userData.baseOpacity === undefined ? 0.5 : o.userData.baseOpacity;
        o.material.transparent = true;
        o.material.opacity = isolate ? (o.userData.part === partId ? 0.95 : 0.04) : baseOpacity;
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /** 屏幕坐标拾取部件 id，用于点击模型反查结构说明 */
  pickPart(clientX, clientY) {
    if (!this.model) return null;
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObject(this.model.root, true);
    for (const hit of hits) {
      if (hit.object.isMesh && hit.object.userData.part) return hit.object.userData.part;
    }
    return null;
  }

  /* ------------------------------------------------------------------ */
  _animate() {
    this._raf = requestAnimationFrame(this._animate);
    const dt = Math.min(0.05, this.clock.getDelta());
    this.elapsed = (this.elapsed || 0) + dt;
    const t = this.elapsed;

    if (this.model && this.model.update) {
      this.model.update(t, this.toggleState, dt);
    }
    this.controls.update();
    // 有后期链路就走 composer（含泛光 + 色调映射输出），否则直接渲染
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    cancelAnimationFrame(this._raf);
    window.removeEventListener('resize', this._onResize);
    this.disposeModel();
    if (this.stageGroup) disposeTree(this.stageGroup);
    if (this.lightGroup) disposeTree(this.lightGroup);
    if (this.scene.environment) this.scene.environment.dispose();
    if (this.composer) this.composer.dispose();
    this.controls.dispose();
    this.renderer.dispose();
  }
}
