/**
 * app.js —— 教学系统前端主控制器
 *
 * 四个模块：
 *   1. 元件实物图（元件库 + 实物照片 + 知识面板）
 *   2. 一次系统图（可点击跳转到元件实物图）
 *   3. 倒闸操作实训（顺序判断）
 *   4. 知识自测（选择题 + 解析）
 */

/* ========================================================================== */
/*  工具                                                                      */
/* ========================================================================== */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const esc = (s) =>
  String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const symbolInner = (svg) =>
  String(svg || '').replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');

const shuffle = (arr) => {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

/* -------------------------------------------------------------------------- *
 *  静态部署模式
 *
 *  同一个页面有两种跑法，共用这一份 app.js：
 *    · 本地 Flask 版 —— 页面由 server.py 渲染，接口也由它提供，元件可增删改；
 *    · 静态部署版   —— 没有后端（Cloudflare Pages / 对象存储），下面这层在浏览器里
 *                      就地把同一批接口复刻出来，只能读。
 *  靠 index.html 注入的 window.__ELEC_STATIC__ 区分，不维护第二个分支：
 *  接口名、查询参数、返回结构都严格对齐 server.py，页面代码无须知情。
 *
 *  数据来自与 index.html 同级的 data/ 目录（构建脚本复制过去的），五个文件合计
 *  400 KB 出头，各请求一次后缓存在内存里，之后的检索与抽题都在本地完成。
 * -------------------------------------------------------------------------- */
const STATIC_MODE = !!window.__ELEC_STATIC__;
const STATIC_DATA = 'data/';

const staticCache = new Map();

function staticJson(name) {
  if (!staticCache.has(name)) {
    staticCache.set(
      name,
      fetch(STATIC_DATA + name).then((res) => {
        if (!res.ok) throw new Error(`数据文件 ${name} 加载失败（HTTP ${res.status}）`);
        return res.json();
      })
    );
  }
  return staticCache.get(name);
}

/** 与 server.py 的 search_blob() 一致：检索覆盖名称、英文、符号、定位、原理与结构名 */
function staticSearchBlob(item) {
  return [
    item.name,
    item.en,
    item.textSymbol,
    item.tagline,
    item.summary,
    item.principle,
    (item.structure || []).map((s) => s.name).join(' '),
  ]
    .join(' ')
    .toLowerCase();
}

/** 与 server.py 的 brief() 一致：列表接口只回精简字段 + 前端检索文本 */
function staticBrief(item) {
  return {
    id: item.id,
    name: item.name,
    en: item.en,
    category: item.category,
    textSymbol: item.textSymbol,
    tagline: item.tagline,
    accent: item.accent || '#4cc9f0',
    symbol: item.symbol,
    sizeMm: item.sizeMm,
    model: item.model,
    kw: staticSearchBlob(item),
  };
}

/** 与 server.py 的 /api/quiz 一致：随机抽题，并把每题的选项顺序打乱 */
function staticQuiz(all, count) {
  const bank = (all && all.questions) || [];
  const n = Math.max(1, Math.min(count, 60));
  return shuffle(bank)
    .slice(0, Math.min(n, bank.length))
    .map((q) => {
      const correct = q.options[q.answer];
      const options = shuffle(q.options);
      return Object.assign({}, q, { options, answer: options.indexOf(correct) });
    });
}

/** 在浏览器里复刻 server.py 的全部只读接口 */
async function staticApi(path) {
  const url = new URL(path, window.location.href);
  const route = url.pathname;
  const q = (url.searchParams.get('q') || '').trim().toLowerCase();
  const category = (url.searchParams.get('category') || '').trim().toLowerCase();

  if (route === '/api/meta') {
    const payload = await staticJson('components.json');
    // 与后端一致：顶层凡是 xxxDiagram 结尾的都算一张图纸，新增图纸不必改代码
    const diagrams = Object.keys(payload)
      .filter((k) => k.endsWith('Diagram') && payload[k] && typeof payload[k] === 'object')
      .map((k) => payload[k]);
    return {
      meta: payload.meta,
      categories: payload.categories,
      diagrams,
      primaryDiagram: payload.primaryDiagram,
      total: payload.components.length,
    };
  }

  if (route === '/api/components') {
    const payload = await staticJson('components.json');
    const valid = payload.categories.map((c) => c.id);
    let items = payload.components;
    if (valid.includes(category)) items = items.filter((i) => i.category === category);
    if (q) items = items.filter((i) => staticSearchBlob(i).includes(q));
    return { count: items.length, items: items.map(staticBrief) };
  }

  if (route.startsWith('/api/components/')) {
    const id = decodeURIComponent(route.slice('/api/components/'.length));
    const payload = await staticJson('components.json');
    const item = payload.components.find((i) => i.id === id);
    if (!item) throw new Error(`元件不存在：${id}`);
    return item;
  }

  if (route === '/api/categories') {
    const payload = await staticJson('components.json');
    const counts = {};
    payload.components.forEach((c) => {
      counts[c.category] = (counts[c.category] || 0) + 1;
    });
    return {
      categories: payload.categories.map((c) =>
        Object.assign({}, c, { count: counts[c.id] || 0 })
      ),
    };
  }

  if (route === '/api/search') {
    const payload = await staticJson('components.json');
    const items = q
      ? payload.components.filter((i) => staticSearchBlob(i).includes(q))
      : [];
    return { count: items.length, items: items.map(staticBrief) };
  }

  if (route === '/api/quiz') {
    const n = parseInt(url.searchParams.get('n'), 10);
    const picked = staticQuiz(await staticJson('quiz.json'), Number.isFinite(n) ? n : 8);
    return { count: picked.length, questions: picked };
  }
  if (route === '/api/quiz/all') return staticJson('quiz.json');

  if (route === '/api/operations') return staticJson('operations.json');
  if (route === '/api/sponsors') return staticJson('sponsors.json');
  if (route === '/api/selection') return staticJson('selection.json');
  if (route === '/api/health') {
    const payload = await staticJson('components.json');
    return { status: 'ok', components: payload.components.length };
  }

  throw new Error(`静态部署版没有这个接口：${route}`);
}

/**
 * 发布信息栏这类接口由 Cloudflare Pages Function 提供，和静态托管挂在同一个域名下，
 * 所以即使跑在"静态模式"里也必须走网络 —— 不能落进浏览器本地的数据层。
 */
const isEdgeApi = (path) => path.startsWith('/api/jobs');

async function api(path) {
  if (STATIC_MODE && !isEdgeApi(path)) return staticApi(path);
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path} → HTTP ${res.status}`);
  return res.json();
}

/** 与 api() 对应，用于写操作（POST / PUT / DELETE）；把服务端的错误信息透出来 */
async function apiSend(path, method, body) {
  if (STATIC_MODE && !isEdgeApi(path)) {
    // 元件的增删改要有后端落盘，静态站没有；招聘投稿走 Pages Function，放行
    throw new Error('静态部署版是只读的：请在本地运行 python server.py 增删改元件，改完重新发布');
  }
  const res = await fetch(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || data.error || `HTTP ${res.status}`);
  return data;
}

/* ========================================================================== */
/*  全局状态                                                                  */
/* ========================================================================== */
const state = {
  meta: null,
  list: [],
  byId: new Map(),
  details: new Map(),
  category: 'all',
  keyword: '',
  current: null,
  /** 选型计算的经验数据（data/selection.json），启动时加载 */
  selection: null,
  /** 赞助商与广告位（data/sponsors.json），启动时加载 */
  sponsors: null,
};

/* ========================================================================== */
/*  视图切换                                                                  */
/* ========================================================================== */
function activateView(name) {
  $$('.view').forEach((v) => v.classList.toggle('is-active', v.id === `view-${name}`));
  $$('.tab').forEach((t) => t.classList.toggle('is-active', t.dataset.view === name));
  // 元件库的实物图按视口尺寸换算显示大小，切回来时必须重排一次
  if (name === 'lab') requestAnimationFrame(() => layoutPhoto());
}

function setupTabs() {
  $('#tabs').addEventListener('click', (e) => {
    // 下拉里的二级项：切视图 + 切二级状态
    const item = e.target.closest('.tabmenu__item');
    if (item) {
      activateView(item.dataset.view);
      if (item.dataset.diagramGroup) setDiagramGroup(item.dataset.diagramGroup);
      if (item.dataset.exp) activateExperiment(item.dataset.exp);
      if (item.dataset.tool) activateTool(item.dataset.tool);
      closeMenus();
      return;
    }
    // 一级 tab
    const btn = e.target.closest('.tab');
    if (btn) {
      activateView(btn.dataset.view);
      const menu = btn.closest('.tabmenu');
      if (menu) {
        const wasOpen = menu.classList.contains('is-open');
        closeMenus();
        if (!wasOpen) menu.classList.add('is-open');
      }
    }
  });
}

/* 下拉菜单：桌面端悬停展开，移出收起；点菜单外空白收起 */
function setupTabMenus() {
  $$('.tabmenu').forEach((menu) => {
    menu.addEventListener('mouseenter', () => menu.classList.add('is-open'));
    menu.addEventListener('mouseleave', () => menu.classList.remove('is-open'));
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.tabmenu')) closeMenus();
  });
}

function closeMenus() {
  $$('.tabmenu').forEach((m) => m.classList.remove('is-open'));
}

/**
 * 电气实验室：切换实验项目。
 *
 * 已上线的实验各有自己的容器，登记表就是下面这张表 —— 新实验做完在这里加一行，
 * 其余没上线的自动落到占位页，不用再改判断逻辑。
 */
const EXP_VIEWS = {
  ops: '#lab-body',
  breaker: '#lab-breaker',
};

function activateExperiment(exp) {
  const ph = $('#lab-placeholder');
  const live = EXP_VIEWS[exp] || '';
  Object.keys(EXP_VIEWS).forEach((key) => {
    const el = $(EXP_VIEWS[key]);
    if (el) el.classList.toggle('is-hidden', key !== exp);
  });
  if (ph) ph.classList.toggle('is-hidden', !!live);
  $$('#lab-tabs .dtool').forEach((b) => b.classList.toggle('is-active', b.dataset.exp === exp));
}

/* 工程工具：切换工具（选型计算已上线，其余为规划中占位） */
function activateTool(tool) {
  const isSelect = tool === 'select';
  const body = $('#tool-body');
  const ph = $('#tool-placeholder');
  if (body) body.classList.toggle('is-hidden', !isSelect);
  if (ph) ph.classList.toggle('is-hidden', isSelect);
  $$('#tool-tabs .dtool').forEach((b) => b.classList.toggle('is-active', b.dataset.tool === tool));
}

/* 次级导航：实验 / 工具内部导航，以及页脚、右上角的视图入口 */
function setupSecondaryNav() {
  const labTabs = $('#lab-tabs');
  if (labTabs)
    labTabs.addEventListener('click', (e) => {
      const btn = e.target.closest('.dtool');
      if (btn && btn.dataset.exp) activateExperiment(btn.dataset.exp);
    });

  const toolTabs = $('#tool-tabs');
  if (toolTabs)
    toolTabs.addEventListener('click', (e) => {
      const btn = e.target.closest('.dtool');
      if (btn && btn.dataset.tool) activateTool(btn.dataset.tool);
    });

  $$('.footer__link, .admin-entry').forEach((el) => {
    el.addEventListener('click', () => {
      if (el.dataset.view) activateView(el.dataset.view);
    });
  });
}

/**
 * 顶栏站名：点一下回到首页（元件图鉴）。
 *
 * 绝大多数站点都是点 logo / 站名回首页，这里把这个预期补上。
 * 除了切视图，还要顺手复位搜索词 —— 搜索框在顶栏、全局可见，输入关键字时
 * 会自动切到元件库并过滤列表；点站名时不清掉，回到首页看到的仍是被过滤过的
 * 列表，"回首页"就不成立。
 *
 * 键盘可达：容器带 role="button" 与 tabindex="0"，这里处理 Enter / 空格。
 */
function setupBrandHome() {
  const brand = $('.brand');
  if (!brand) return;

  const goHome = () => {
    activateView('lab');
    const input = $('#search');
    if (input && input.value) {
      input.value = '';
      state.keyword = '';
      renderList();
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  brand.addEventListener('click', goHome);
  brand.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      goHome();
    }
  });
}

/* ========================================================================== */
/*  元件库列表                                                                */
/* ========================================================================== */
function renderFilters(categories) {
  const box = $('#category-filters');
  const defs = [{ id: 'all', name: '全部', short: '全部' }, ...categories];
  box.innerHTML = defs
    .map(
      (c) =>
        `<button class="filter${c.id === state.category ? ' is-active' : ''}" data-cat="${esc(c.id)}"
                 title="${esc(c.name)}">${esc(c.short || c.name)}</button>`
    )
    .join('');
  box.addEventListener('click', (e) => {
    const btn = e.target.closest('.filter');
    if (!btn) return;
    state.category = btn.dataset.cat;
    $$('.filter', box).forEach((f) => f.classList.toggle('is-active', f === btn));
    renderList();
  });
}

function cardHtml(item) {
  const cat = state.meta.categories.find((c) => c.id === item.category);
  return `
    <div class="card${state.current && state.current.id === item.id ? ' is-active' : ''}"
         data-id="${esc(item.id)}" style="--card-accent:${esc(item.accent)}">
      <div class="card__symbol">
        <svg class="svg-symbol" viewBox="0 0 120 120">${symbolInner(item.symbol)}</svg>
      </div>
      <div class="card__body">
        <div class="card__name">${esc(item.name)}</div>
        <div class="card__sub">${esc(item.tagline)}</div>
      </div>
      <div class="card__right">
        <span class="card__tag">${esc(item.textSymbol)}</span>
        ${cat ? `<span class="card__cat" style="--c:${esc(cat.color)}">${esc(cat.short)}</span>` : ''}
      </div>
    </div>`;
}

function renderList() {
  const box = $('#complist');
  const kw = state.keyword.trim().toLowerCase();

  let items = state.list.filter((i) => state.category === 'all' || i.category === state.category);
  if (kw) {
    // 用服务端下发的同一份检索文本（名称/英文/符号/定位/原理/结构名称），
    // 保证页面上的过滤结果与 /api/components?q= 完全一致
    items = items.filter((i) => (i.kw || '').includes(kw));
  }

  $('#count-label').textContent = String(items.length);

  if (!items.length) {
    box.innerHTML = `<div class="list-empty">没有匹配的元件<br>试试「QF」「互感器」「过载」「导轨」</div>`;
    return;
  }

  // 始终按「高压 / 低压 / 二次」分组，明确电压等级边界
  const groups = state.meta.categories.map((c) => ({
    cat: c,
    items: items.filter((i) => i.category === c.id),
  }));
  box.innerHTML = groups
    .filter((g) => g.items.length)
    .map(
      (g) =>
        `<div class="list-group">
           <span class="list-group__dot" style="background:${esc(g.cat.color)}"></span>
           <span class="list-group__name">${esc(g.cat.name)}</span>
           <span class="list-group__num">${g.items.length}</span>
         </div>` + g.items.map(cardHtml).join('')
    )
    .join('');
}

function setupSearch() {
  const input = $('#search');
  let timer = null;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      state.keyword = input.value;
      // 搜索框在页眉（全局可见），但结果只出现在元件库列表里：
      // 一旦输入关键字就自动切回元件库视图，否则在其它页签下搜索"看起来没反应"
      if (state.keyword.trim()) activateView('lab');
      renderList();
    }, 140);
  });
}

/* ========================================================================== */
/*  元件库                                                                    */
/* ========================================================================== */

/**
 * 元件库：列表点击 → 选中元件 → 显示实物照片与教学要点。
 *
 * 这里原本是一个 three.js 视口，元件模型由 models.js 程序化拼装（34 个构建器、
 * 600 多个图元）。那套模型是简化示意：形体经不起近看，容易被当成真机长相。
 * 现在只保留实物照片 —— 照片不会撒谎，也不需要在"像不像"上继续投入。
 */
function setupLab() {
  const stage = $('.stage');
  if (window.ResizeObserver) {
    // 实物图的大小是按视口尺寸换算成像素的，窗口一变就必须重排
    new ResizeObserver(() => layoutPhoto()).observe(stage);
  }

  $('#complist').addEventListener('click', (e) => {
    const card = e.target.closest('.card');
    // 手机上列表在图下方，点完之后图在上方视野外，所以要带回视野
    if (card) selectComponent(card.dataset.id, true);
  });
}

/* -------------------------------------------------------------------------- *
 *  实物图：统一占视口可用区的三分之二
 *
 *  所有元件一律按同一个占比显示：34 张图在同一列里并列出现，构图一致才不会
 *  显得忽大忽小。元件的真实大小改由 HUD 的「外形尺寸」与这里的说明文字给出，
 *  不靠画面上的大小去暗示 —— 画面上的大小是排版尺度，不是尺寸信息。
 * -------------------------------------------------------------------------- */
/**
 * 照片占可用区的比例。0.78 是"饱满但不顶着边框"的值：
 * 再小（原来的 2/3）桌面舞台上会显得空，再大就贴边了。
 */
const PHOTO_FILL = 0.78;

/** 按视口尺寸 + 图片原始尺寸换算出像素宽高（固定占可用区的 2/3） */
function layoutPhoto() {
  const img = $('#photo');
  const stage = $('.stage');
  if (!img || !stage) return;
  // 没有图（占位提示显示中）时不用算
  if (img.classList.contains('is-hidden')) return;
  const nw = img.naturalWidth;
  const nh = img.naturalHeight;
  if (!nw || !nh) return;
  // 手机上舞台就是整幅宽度、四周没有别的栏，照片占得更满才看得清
  const narrow = stage.clientWidth < 700;
  const availW = stage.clientWidth * (narrow ? 0.94 : 0.84);
  const availH = stage.clientHeight * (narrow ? 0.92 : 0.82);
  const k = Math.min(availW / nw, availH / nh) * (narrow ? 0.95 : PHOTO_FILL);
  img.style.width = `${Math.max(1, Math.round(nw * k))}px`;
  img.style.height = `${Math.max(1, Math.round(nh * k))}px`;
}

/** 说明这张实物图的真实外形尺寸（图片本身按统一占比显示，不带大小暗示） */
function updatePhotoNote(id) {
  const note = $('#photo-note');
  if (!note) return;
  const item = (state.list || []).find((i) => i.id === id);
  const sz = item && item.sizeMm;
  note.textContent = sz ? `实物照片 · 真实外形 ${sz[0]} × ${sz[1]} × ${sz[2]} mm` : '';
}

/**
 * 探测并载入当前元件的实物图。
 *
 * 实物图现在是元件库唯一的主视图，所以找不到图不能让视口空着 ——
 * 显示 .photo-empty 占位，并直接写明把照片放到哪里就能生效。
 */
async function loadPhoto(id) {
  const img = $('#photo');
  const empty = $('#photo-empty');
  if (!img || !id) return;

  // 实物图可能是 jpg（压缩后的正式素材）也可能是 png（历史文件），
  // 依次探测，取第一个存在的。
  let found = null;
  for (const ext of ['jpg', 'png']) {
    const url = `/static/images/${id}.${ext}`;
    try {
      const r = await fetch(url, { method: 'HEAD' });
      if (r.ok) {
        found = url;
        break;
      }
    } catch (err) {
      // 这个扩展名不存在，继续试下一个
    }
  }

  if (found) {
    img.src = found;
    // 等解码完再排版：naturalWidth / naturalHeight 这时才代表图片本身的比例
    try {
      await img.decode();
    } catch (err) {
      // 解码失败就沿用当前尺寸，不阻断后续流程
    }
    img.classList.remove('is-hidden');
    if (empty) empty.classList.add('is-hidden');
  } else {
    img.removeAttribute('src');
    img.style.width = '';
    img.style.height = '';
    img.classList.add('is-hidden');
    if (empty) empty.classList.remove('is-hidden');
  }
  layoutPhoto();
  updatePhotoNote(id);
}

/* ========================================================================== */
/*  知识面板                                                                  */
/* ========================================================================== */
function renderInfo(d) {
  const cat = state.meta.categories.find((c) => c.id === d.category) || { name: '' };
  const accent = d.accent || '#4cc9f0';

  const relatedItems = (d.related || [])
    .map((id) => state.byId.get(id))
    .filter(Boolean)
    .map((r) => `<button class="rel" data-id="${esc(r.id)}">${esc(r.name)}</button>`)
    .join('');

  // 供应商联系方式：同一元件可能既有品牌厂家又有授权代理，一并列出。
  // 电话做成可点复制，复用与页脚同一套 data-copy 机制。
  const suppliers = (d.suppliers || [])
    .filter((s) => s && (s.name || s.phone))
    .map(
      (s) => `
        <div class="supplier">
          <div class="supplier__head">
            <b>${esc(s.name || '—')}</b>
            ${s.role ? `<span class="supplier__role">${esc(s.role)}</span>` : ''}
          </div>
          ${s.person ? `<div class="supplier__row"><span class="k">联系人</span><span>${esc(s.person)}</span></div>` : ''}
          ${
            s.phone
              ? `<div class="supplier__row"><span class="k">电话</span><button class="supplier__tel" type="button" data-copy="${esc(s.phone)}" title="点击复制号码">${esc(s.phone)}</button></div>`
              : ''
          }
          ${s.note ? `<p class="supplier__note">${esc(s.note)}</p>` : ''}
        </div>`
    )
    .join('');

  $('#infopanel').innerHTML = `
    <div class="info" style="--accent:${esc(accent)}">
      <header class="info__head" style="--accent-soft:${esc(accent)}22">
        <button class="info__qr" type="button" title="生成这个元件的二维码，扫开直达页面">二维码</button>
        <div class="info__cat">${esc(cat.name)} · ${esc(d.nature || '')} · 文字符号 ${esc(d.textSymbol)}</div>
        <h2>${esc(d.name)}</h2>
        <p class="info__en">${esc(d.en)}</p>
        <p class="info__tagline">${esc(d.tagline)}</p>
        ${
          d.dims
            ? `<div class="info__dims"><span class="info__dims-k">外形尺寸</span><span class="info__dims-v">${esc(
                d.dims
              )}</span></div>`
            : ''
        }
      </header>

      <section class="info__block">
        <h3>功能定位</h3>
        <p>${esc(d.summary)}</p>
      </section>

      <section class="info__block">
        <h3>图形符号 <span>${esc(d.graphicSymbol)}</span></h3>
        <div class="symbol-box">
          <svg class="svg-symbol" viewBox="0 0 120 120">${symbolInner(d.symbol)}</svg>
          <div class="symbol-meta">
            <div class="k">文字符号</div>
            <div class="v">${esc(d.textSymbol)}</div>
          </div>
        </div>
        <p class="symbol-note">${esc(d.symbolNote)}</p>
      </section>

      <section class="info__block">
        <h3>工作原理</h3>
        <p>${esc(d.principle)}</p>
      </section>

      <section class="info__block">
        <h3>主要作用</h3>
        <ul>${d.functions.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
      </section>

      <section class="info__block">
        <h3>结构组成 <span>按功能划分的主要部位</span></h3>
        <div class="struct">
          ${d.structure
            .map(
              (s) => `
            <div class="struct__item" data-part="${esc(s.part)}">
              <div class="struct__name">${esc(s.name)}</div>
              <div class="struct__desc">${esc(s.desc)}</div>
            </div>`
            )
            .join('')}
        </div>
      </section>

      <section class="info__block">
        <h3>技术参数</h3>
        <table class="params">
          ${d.params.map((p) => `<tr><td>${esc(p.k)}</td><td>${esc(p.v)}</td></tr>`).join('')}
        </table>
      </section>

      ${
        d.standards && d.standards.length
          ? `<section class="info__block">
               <h3>相关标准规范 <span>选型、设计与试验依据</span></h3>
               <ul class="standards">
                 ${d.standards.map((s) => `<li>${esc(s)}</li>`).join('')}
               </ul>
             </section>`
          : ''
      }

      <section class="info__block info__block--warn">
        <h3>运行注意事项</h3>
        <ul>${d.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
      </section>

      ${
        relatedItems
          ? `<section class="info__block">
               <h3>关联元件</h3>
               <div class="chips">${relatedItems}</div>
             </section>`
          : ''
      }

      ${
        suppliers
          ? `<section class="info__block">
               <h3>供应商联系 <span>选型、询价与售后</span></h3>
               <div class="suppliers">${suppliers}</div>
             </section>`
          : ''
      }
    </div>`;

  // 关联元件跳转（跳过去要能看见新元件的图，见 revealStage）
  $$('.rel', $('#infopanel')).forEach((el) => {
    el.addEventListener('click', () => selectComponent(el.dataset.id, true));
  });

  // 二维码：把这个元件的直达地址生成出来，贴设备上或发给客户
  const qrBtn = $('.info__qr', $('#infopanel'));
  if (qrBtn) {
    qrBtn.addEventListener('click', () => {
      showQr(d.name, `${shareBase()}#${d.id}`);
    });
  }

  // 供应商电话的一键复制
  bindCopyButtons($('#infopanel'));

  $('#infopanel').scrollTop = 0;
}

function updateHud(d) {
  $('#hud-name').textContent = d.name;
  $('#hud-symbol').textContent = d.textSymbol;
  $('#hud-dot').style.background = d.accent || '#4cc9f0';
  $('#hud-dot').style.boxShadow = `0 0 10px ${d.accent || '#4cc9f0'}`;

  // 真实外形尺寸：实物图正是按这个尺寸等比显示的（见 layoutPhoto）
  const sz = d.sizeMm;
  $('#hud-size').textContent = sz ? `${sz[0]} × ${sz[1]} × ${sz[2]} mm` : '—';
}

/**
 * 手机上把实物图带回视野。
 *
 * 手机端整页是一条长滚动（实物图 → 元件列表 → 知识面板），用户从系统图或
 * 知识面板底部的"关联元件"跳过来时，人还停在上一个元件的滚动位置，
 * 新元件的图在上方，看不见。桌面是三栏各自滚动，不需要这一步。
 */
function revealStage() {
  if (window.innerWidth > 640) return;
  const stage = $('.stage');
  if (!stage) return;
  const bar = document.querySelector('.topbar');
  const offset = (bar ? bar.offsetHeight : 0) + 8;
  const r = stage.getBoundingClientRect();
  // 图已经完整在视野里就不动 —— 连续翻看几个元件时页面不该一直跳
  if (r.top >= offset && r.bottom <= window.innerHeight) return;
  window.scrollTo({ top: Math.max(0, window.scrollY + r.top - offset), behavior: 'smooth' });
}

/**
 * 选中元件并渲染。
 *
 * reveal 为真时会把实物图带回视野 —— 用在"从别处跳过来"的入口（系统图节点、
 * 关联元件、自测解析）。从左侧列表点选不传：用户手就在列表上，不该被挪走，
 * 否则连续翻看几个元件时页面会一直跳。
 */
async function selectComponent(id, reveal) {
  if (!id) return;
  try {
    if (!state.details.has(id)) {
      state.details.set(id, await api(`/api/components/${id}`));
    }
    const d = state.details.get(id);
    state.current = d;

    activateView('lab');
    updateHud(d);
    await loadPhoto(id);
    renderInfo(d);
    $$('.card').forEach((c) => c.classList.toggle('is-active', c.dataset.id === id));
    // 地址栏跟着走：/#mcb 这样的链接可以直接发给别人，也是二维码扫出来的目标。
    // 用 replaceState 而不是改 location.hash —— 后者会再触发一次 hashchange。
    const hash = `#${id}`;
    if (location.hash !== hash) history.replaceState(null, '', hash);
    if (reveal) revealStage();
  } catch (err) {
    console.error(err);
  }
}

/* ========================================================================== */
/*  一次系统图                                                                */
/* ========================================================================== */
const NODE_HW = 72; // 节点半宽
const NODE_HH = 31; // 节点半高

let currentDiagram = 0;
let diagramGroup = 'primary'; // 认识系统图当前分组：一次（primary）/ 二次（secondary）

/** 两张系统图的版面坐标（节点 id 与数据文件中的 nodes[].id 对应） */
const DIAGRAM_LAYOUTS = {
  hv: {
    width: 1000,
    height: 764,
    bus: { y: 332, x1: 150, x2: 862 },
    nodes: {
      source: { x: 500, y: 36, kind: 'source' },
      qs1: { x: 500, y: 96 },
      qf1: { x: 500, y: 176 },
      ta1: { x: 500, y: 256 },
      wb: { x: 216, y: 308, kind: 'bus' },
      tv1: { x: 208, y: 432 },
      f1: { x: 320, y: 432 },
      qf2: { x: 700, y: 432 },
      qs2: { x: 700, y: 516 },
      tm: { x: 700, y: 602 },
      load: { x: 700, y: 688, kind: 'load' },
    },
    links: [
      ['source', 'qs1'],
      ['qs1', 'qf1'],
      ['qf1', 'ta1'],
      ['qf2', 'qs2'],
      ['qs2', 'tm'],
      ['tm', 'load'],
    ],
    busTaps: ['ta1', 'tv1', 'f1', 'qf2'],
    grounds: [
      { node: 'tv1', y: 500 },
      { node: 'f1', y: 500 },
    ],
    groundTie: { y: 500, from: 'tv1', to: 'f1' },
    texts: [
      { x: 616, y: 112, text: '进线回路' },
      { x: 616, y: 240, text: '计量与保护取样' },
      { x: 424, y: 424, text: '电压互感器 · 避雷器（PT 柜配置）' },
      { x: 762, y: 448, text: '出线回路' },
    ],
  },
  lv: {
    width: 1400,
    height: 890,
    bus: { y: 296, x1: 118, x2: 1342 },
    nodes: {
      tm: { x: 730, y: 46, kind: 'source' },
      qf1: { x: 730, y: 138 },
      ta1: { x: 730, y: 224 },
      wb: { x: 192, y: 268, kind: 'bus' },
      // 母线直挂支路
      f1: { x: 150, y: 384 },
      fk1: { x: 315, y: 384 },
      l1: { x: 315, y: 486 },
      c1: { x: 315, y: 588 },
      ats1: { x: 480, y: 384 },
      load_e: { x: 480, y: 512, kind: 'load' },
      // 六类出线
      qf2: { x: 645, y: 384 },
      vfd1: { x: 645, y: 486 },
      m1: { x: 645, y: 588, kind: 'load' },
      qf3: { x: 810, y: 384 },
      ss1: { x: 810, y: 486 },
      m2: { x: 810, y: 588, kind: 'load' },
      qf4: { x: 975, y: 384 },
      km1: { x: 975, y: 486 },
      m3: { x: 975, y: 588, kind: 'load' },
      qf5: { x: 1140, y: 384 },
      kd1: { x: 1140, y: 486 },
      load_l: { x: 1140, y: 588, kind: 'load' },
      qf6: { x: 1305, y: 384 },
      mcb1: { x: 1305, y: 486 },
      load_t: { x: 1305, y: 588, kind: 'load' },
      // 二次监测层
      arcm1: { x: 250, y: 690 },
      pm1: { x: 460, y: 690 },
      em1: { x: 670, y: 690 },
      ts1: { x: 880, y: 690 },
      gw1: { x: 1090, y: 690 },
      host: { x: 670, y: 828, kind: 'load' },
    },
    links: [
      ['tm', 'qf1'],
      ['qf1', 'ta1'],
      ['fk1', 'l1'],
      ['l1', 'c1'],
      ['ats1', 'load_e'],
      ['qf2', 'vfd1'],
      ['vfd1', 'm1'],
      ['qf3', 'ss1'],
      ['ss1', 'm2'],
      ['qf4', 'km1'],
      ['km1', 'm3'],
      ['qf5', 'kd1'],
      ['kd1', 'load_l'],
      ['qf6', 'mcb1'],
      ['mcb1', 'load_t'],
    ],
    busTaps: ['ta1', 'f1', 'fk1', 'ats1', 'qf2', 'qf3', 'qf4', 'qf5', 'qf6'],
    grounds: [
      { node: 'f1', y: 468 },
      { node: 'c1', y: 672 },
    ],
    commBus: {
      y: 750,
      x1: 180,
      x2: 1180,
      taps: ['arcm1', 'pm1', 'em1', 'ts1', 'gw1', 'host'],
      label: { x: 680, y: 786, text: 'RS485 通信总线（Modbus-RTU）' },
    },
    texts: [
      { x: 838, y: 100, text: '变压器低压侧进线与计量' },
      { x: 152, y: 350, text: '防雷 · 无功补偿' },
      { x: 520, y: 350, text: '双电源 · 电动机传动 · 配电出线' },
      { x: 250, y: 654, text: '二次监测设备（挂接于通信总线）' },
    ],
  },
  // 断路器控制回路（二次原理图）：控制小母线横置，合闸与分闸两条支路从它引下
  control: {
    width: 1000,
    height: 700,
    bus: { y: 176, x1: 380, x2: 720 },
    nodes: {
      source: { x: 550, y: 46, kind: 'source' },
      fu: { x: 550, y: 120 },
      sb1: { x: 380, y: 262 },
      qf: { x: 380, y: 352 },
      yc: { x: 380, y: 442 },
      hg: { x: 380, y: 532 },
      sb2: { x: 720, y: 262 },
      k: { x: 720, y: 352 },
      yt: { x: 720, y: 442 },
      hr: { x: 720, y: 532 },
    },
    links: [
      ['source', 'fu'],
      ['sb1', 'qf'],
      ['qf', 'yc'],
      ['yc', 'hg'],
      ['sb2', 'k'],
      ['k', 'yt'],
      ['yt', 'hr'],
    ],
    busTaps: ['fu', 'sb1', 'sb2'],
    grounds: [
      { node: 'hg', y: 622 },
      { node: 'hr', y: 622 },
    ],
    groundTie: { y: 622, from: 'hg', to: 'hr' },
    texts: [
      { x: 566, y: 74, text: '控制小母线（DC 220V）' },
      { x: 252, y: 218, text: '合闸回路' },
      { x: 746, y: 218, text: '分闸回路' },
      { x: 332, y: 596, text: '位置信号' },
    ],
  },
  // 低压配电箱（末端配电）：单母线放射式，最右一路 SPD 并接后接地
  box: {
    width: 1200,
    height: 620,
    bus: { y: 272, x1: 190, x2: 1010 },
    nodes: {
      src: { x: 600, y: 46, kind: 'source' },
      pm1: { x: 600, y: 128 },
      qf_main: { x: 600, y: 208 },
      qf1: { x: 190, y: 372 },
      qf2: { x: 395, y: 372 },
      qf3: { x: 600, y: 372 },
      qf4: { x: 805, y: 372 },
      spd1: { x: 1010, y: 372 },
      load1: { x: 190, y: 512, kind: 'load' },
      load2: { x: 395, y: 512, kind: 'load' },
      load3: { x: 600, y: 512, kind: 'load' },
      load4: { x: 805, y: 512, kind: 'load' },
    },
    links: [
      ['src', 'pm1'],
      ['pm1', 'qf_main'],
      ['qf1', 'load1'],
      ['qf2', 'load2'],
      ['qf3', 'load3'],
      ['qf4', 'load4'],
    ],
    busTaps: ['qf_main', 'qf1', 'qf2', 'qf3', 'qf4', 'spd1'],
    grounds: [{ node: 'spd1', y: 500 }],
    texts: [
      { x: 616, y: 74, text: '进线（自层配电箱）' },
      { x: 224, y: 336, text: '照明' },
      { x: 429, y: 336, text: '插座' },
      { x: 634, y: 336, text: '卫浴（漏电保护）' },
      { x: 839, y: 336, text: '空调' },
      { x: 1028, y: 336, text: 'SPD' },
    ],
  },
};

function diagramNodeSvg(node, pos) {
  const item = node.component ? state.byId.get(node.component) : null;
  const kind = node.kind || 'device';
  const { x, y } = pos;

  if (kind === 'source' || kind === 'load') {
    return `
      <g class="dnode" data-component="${esc(node.component || '')}">
        <rect class="dsource" x="${x - NODE_HW}" y="${y - 24}" width="${NODE_HW * 2}" height="48" rx="9"
              ${kind === 'source' ? 'stroke-dasharray="7 5"' : ''}/>
        <text class="dnode__label" x="${x}" y="${y + 5}" text-anchor="middle">${esc(node.label)}</text>
      </g>`;
  }

  if (kind === 'bus') {
    return `
      <g class="dnode" data-component="${esc(node.component || '')}" data-tag="${esc(node.tag || '')}">
        <rect class="dnode__box" x="${x - NODE_HW}" y="${y - 22}" width="${NODE_HW * 2}" height="44" rx="9"
              style="fill:rgba(255,176,102,0.09);stroke:#c2854a"/>
        <text class="dnode__tag" x="${x - 58}" y="${y - 2}">${esc(node.tag || '')}</text>
        <text class="dnode__label" x="${x - 58}" y="${y + 14}">${esc(node.label)}</text>
      </g>`;
  }

  return `
    <g class="dnode" data-component="${esc(node.component || '')}" data-tag="${esc(node.tag || '')}">
      <rect class="dnode__box" x="${x - NODE_HW}" y="${y - NODE_HH}" width="${NODE_HW * 2}" height="${
        NODE_HH * 2
      }" rx="9"/>
      ${
        item
          ? `<svg class="dsym" x="${x - 58}" y="${y - 18}" width="36" height="36" viewBox="0 0 120 120">${symbolInner(
              item.symbol
            )}</svg>`
          : ''
      }
      <text class="dnode__tag" x="${x - 34}" y="${y - 4}">${esc(node.tag || '')}</text>
      <text class="dnode__label" x="${x - 34}" y="${y + 14}">${esc(node.label)}</text>
    </g>`;
}

/** 标准接地符号（三条递减横线） */
const groundSvg = (x, y) => `
  <line class="dwire dwire--ground" x1="${x - 26}" y1="${y}" x2="${x + 26}" y2="${y}"/>
  <line class="dwire dwire--ground" x1="${x - 16}" y1="${y + 9}" x2="${x + 16}" y2="${y + 9}"/>
  <line class="dwire dwire--ground" x1="${x - 6}" y1="${y + 18}" x2="${x + 6}" y2="${y + 18}"/>`;

function renderDiagramTabs() {
  const diagrams = state.meta.diagrams || [];
  const box = $('#diagram-tabs');

  // 高亮当前「一次 / 二次」分组
  const groups = $('#diagram-groups');
  if (groups) {
    $$('.dtool', groups).forEach((b) =>
      b.classList.toggle('is-active', b.dataset.diagramGroup === diagramGroup)
    );
    if (!groups.dataset.bound) {
      groups.dataset.bound = '1';
      groups.addEventListener('click', (e) => {
        const btn = e.target.closest('.dtool');
        if (btn && btn.dataset.diagramGroup) setDiagramGroup(btn.dataset.diagramGroup);
      });
    }
  }

  // 只渲染当前分组下的图纸
  const list = diagrams.filter((d) => (d.group || 'primary') === diagramGroup);
  if (!list.length) {
    box.innerHTML = '';
    return;
  }
  box.innerHTML = list
    .map((d) => {
      const i = diagrams.indexOf(d);
      return `<button class="dtool${i === currentDiagram ? ' is-active' : ''}" data-index="${i}">${esc(
        d.name || d.title
      )}</button>`;
    })
    .join('');
  if (!box.dataset.bound) {
    box.dataset.bound = '1';
    box.addEventListener('click', (e) => {
      const btn = e.target.closest('.dtool');
      if (!btn) return;
      currentDiagram = Number(btn.dataset.index);
      $$('.dtool', box).forEach((b) => b.classList.toggle('is-active', b === btn));
      drawDiagram();
    });
  }
}

/** 切换「一次 / 二次」分组，并把当前图纸定位到该组第一张 */
function setDiagramGroup(g) {
  diagramGroup = g;
  const diagrams = state.meta.diagrams || [];
  const list = diagrams.filter((d) => (d.group || 'primary') === g);
  if (list.length) currentDiagram = diagrams.indexOf(list[0]);
  renderDiagramTabs();
  drawDiagram();
}

/** 依据版面配置绘制当前系统图 */
function drawDiagram() {
  const diagrams = state.meta.diagrams || [];
  const dg = diagrams[currentDiagram];
  if (!dg) return;
  const L = DIAGRAM_LAYOUTS[dg.id] || DIAGRAM_LAYOUTS.hv;
  const at = (id) => L.nodes[id];
  const halfH = (n) => (n.kind === 'source' || n.kind === 'load' ? 24 : NODE_HH);
  const line = (x1, y1, x2, y2, cls = 'dwire') =>
    `<line class="${cls}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;

  $('#diagram-title').textContent = dg.title;
  $('#diagram-desc').textContent = dg.desc;

  const parts = [];

  // 1) 主回路纵向连线
  (L.links || []).forEach(([a, b]) => {
    const na = at(a);
    const nb = at(b);
    if (!na || !nb) return;
    const upper = na.y <= nb.y ? na : nb;
    const lower = na.y <= nb.y ? nb : na;
    parts.push(line(upper.x, upper.y + halfH(upper), lower.x, lower.y - halfH(lower)));
  });

  // 2) 母线及其引下线
  if (L.bus) {
    parts.push(line(L.bus.x1, L.bus.y, L.bus.x2, L.bus.y, 'dwire dwire--bus'));
    (L.busTaps || []).forEach((id) => {
      const n = at(id);
      if (!n) return;
      const h = halfH(n);
      parts.push(
        n.y < L.bus.y ? line(n.x, n.y + h, n.x, L.bus.y) : line(n.x, L.bus.y, n.x, n.y - h)
      );
    });
  }

  // 3) 接地支路
  (L.grounds || []).forEach((g) => {
    const n = at(g.node);
    if (!n) return;
    parts.push(line(n.x, n.y + halfH(n), n.x, g.y, 'dwire dwire--ground'));
    parts.push(groundSvg(n.x, g.y));
  });
  if (L.groundTie) {
    const a = at(L.groundTie.from);
    const b = at(L.groundTie.to);
    if (a && b) {
      parts.push(line(a.x - 26, L.groundTie.y, b.x + 26, L.groundTie.y, 'dwire dwire--ground'));
    }
  }

  // 4) 二次通信总线（虚线）
  if (L.commBus) {
    const cb = L.commBus;
    parts.push(line(cb.x1, cb.y, cb.x2, cb.y, 'dwire dwire--comm'));
    (cb.taps || []).forEach((id) => {
      const n = at(id);
      if (!n) return;
      const h = halfH(n);
      parts.push(
        n.y < cb.y ? line(n.x, n.y + h, n.x, cb.y, 'dwire dwire--comm') : line(n.x, cb.y, n.x, n.y - h, 'dwire dwire--comm')
      );
    });
    if (cb.label) {
      parts.push(
        `<text class="dline-label" x="${cb.label.x}" y="${cb.label.y}" text-anchor="middle">${esc(
          cb.label.text
        )}</text>`
      );
    }
  }

  // 5) 区段标注
  (L.texts || []).forEach((t) => {
    parts.push(`<text class="dline-label" x="${t.x}" y="${t.y}">${esc(t.text)}</text>`);
  });

  // 6) 元件节点
  dg.nodes.forEach((node) => {
    const pos = at(node.id);
    if (pos) parts.push(diagramNodeSvg(node, pos));
  });

  const box = $('#diagram');
  box.innerHTML = `<svg viewBox="0 0 ${L.width} ${L.height}" xmlns="http://www.w3.org/2000/svg">${parts.join(
    ''
  )}</svg>`;

  if (!box.dataset.bound) {
    box.dataset.bound = '1';
    box.addEventListener('click', (e) => {
      const node = e.target.closest('.dnode');
      // 从系统图跳到元件，手机上要把实物图带回视野
      if (node && node.dataset.component) selectComponent(node.dataset.component, true);
    });
  }
}

/* ========================================================================== */
/*  倒闸操作实训                                                              */
/* ========================================================================== */
const ops = {
  data: null,
  taskIndex: 0,
  picked: [],
  poolOrder: [],
  failed: false,
  done: false,
};

async function setupOps() {
  ops.data = await api('/api/operations');
  $('#ops-desc').textContent = ops.data.desc;

  $('#ops-tasks').innerHTML = ops.data.tasks
    .map(
      (t, i) =>
        `<button class="ops__task${i === 0 ? ' is-active' : ''}" data-index="${i}">
           ${esc(t.name)}<small>共 ${t.steps.length} 步</small>
         </button>`
    )
    .join('');

  $('#ops-tasks').addEventListener('click', (e) => {
    const btn = e.target.closest('.ops__task');
    if (!btn) return;
    $$('.ops__task').forEach((b) => b.classList.toggle('is-active', b === btn));
    ops.taskIndex = Number(btn.dataset.index);
    startOpsTask();
  });

  $('#ops-reset').addEventListener('click', startOpsTask);
  $('#ops-hint-btn').addEventListener('click', () => {
    $('#ops-hint').classList.toggle('is-hidden');
  });

  $('#ops-rules').innerHTML = ops.data.rules.map((r) => `<li>${esc(r)}</li>`).join('');
  startOpsTask();
}

/**
 * 两种练法的切换。
 *
 * 分成两个模式而不是互相替换，是因为它们考的东西不一样：
 *   图上仿真 —— 考「为什么」：设备能直接点、状态实时变、违规被挡下来说清理由；
 *   顺序实训 —— 考「记没记住」：从打乱的步骤里按正确顺序挑出来。
 * 建议的用法是先仿真把原理弄明白，再用实训巩固顺序。
 */
function setupOpsModes() {
  const box = $('#ops-modes');
  const sim = $('#ops-sim');
  const drill = $('#ops-drill');
  if (!box || !sim || !drill) return;

  box.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-opsmode]');
    if (!btn) return;
    const mode = btn.getAttribute('data-opsmode');
    $$('.opsmode').forEach((b) => b.classList.toggle('is-active', b === btn));
    sim.classList.toggle('is-hidden', mode !== 'sim');
    drill.classList.toggle('is-hidden', mode !== 'drill');
  });
}

function startOpsTask() {
  const task = ops.data.tasks[ops.taskIndex];
  ops.picked = [];
  ops.failed = false;
  ops.done = false;
  ops.poolOrder = shuffle(task.steps);

  $('#ops-task-name').textContent = task.name;
  $('#ops-task-goal').textContent = task.goal;
  $('#ops-hint').textContent = task.hint;
  $('#ops-hint').classList.add('is-hidden');
  $('#ops-msg').innerHTML = '';

  $('#ops-pool').innerHTML = ops.poolOrder
    .map((s) => `<button class="op-chip" data-step="${esc(s.id)}">${esc(s.text)}</button>`)
    .join('');
  $('#ops-steps').innerHTML = '';
  $('#ops-count').textContent = `已选 0 / ${task.steps.length}`;

  $$('.op-chip', $('#ops-pool')).forEach((chip) => {
    chip.addEventListener('click', () => pickStep(chip.dataset.step));
  });
}

function pickStep(stepId) {
  const task = ops.data.tasks[ops.taskIndex];
  if (ops.failed || ops.done) return;

  const expect = task.steps[ops.picked.length];
  const step = task.steps.find((s) => s.id === stepId);
  const isRight = expect && expect.id === stepId;

  ops.picked.push(stepId);
  const no = ops.picked.length;
  const li = document.createElement('li');
  li.className = `op-step ${isRight ? 'is-ok' : 'is-bad'}`;
  li.innerHTML = `
    <span class="op-step__no">${no}</span>
    <div class="op-step__text">
      ${esc(step.text)}
      <div class="op-step__tip">${isRight ? esc(step.tip) : `正确做法应为：${esc(expect ? expect.text : '已完成')}`}</div>
    </div>`;
  $('#ops-steps').appendChild(li);

  const chip = $(`.op-chip[data-step="${stepId}"]`);
  if (chip) {
    chip.disabled = true;
    chip.style.opacity = isRight ? '0.3' : '0.16';
  }

  $('#ops-count').textContent = `已选 ${ops.picked.length} / ${task.steps.length}`;

  if (!isRight) {
    ops.failed = true;
    $('#ops-msg').innerHTML = `<span style="color:#f87171">操作顺序有误。</span>
      倒闸操作必须严格按顺序执行，请点击「重新开始」再来一次。`;
    return;
  }

  if (ops.picked.length === task.steps.length) {
    ops.done = true;
    $('#ops-msg').innerHTML = `<span style="color:#34d399">操作完成！</span>
      该操作的顺序完全正确，符合《电业安全工作规程》的要求。`;
  }
}

/* ========================================================================== */
/*  知识自测                                                                  */
/* ========================================================================== */
const quiz = { questions: [], answers: [], submitted: false };

const OPT_KEYS = ['A', 'B', 'C', 'D', 'E', 'F'];

async function loadQuiz() {
  const data = await api('/api/quiz?n=10');
  quiz.questions = data.questions;
  quiz.answers = new Array(data.questions.length).fill(-1);
  quiz.submitted = false;
  renderQuiz();
}

function renderQuiz() {
  $('#quiz-result').classList.add('is-hidden');
  $('#quiz-list').innerHTML = quiz.questions
    .map(
      (q, qi) => `
    <article class="quiz__item" data-index="${qi}">
      <div class="quiz__q">
        <span class="quiz__no">${qi + 1}</span>
        <span>${esc(q.question)}</span>
      </div>
      <div class="quiz__opts">
        ${q.options
          .map(
            (o, oi) => `
          <label class="opt" data-opt="${oi}">
            <input type="radio" name="q${qi}" value="${oi}">
            <span class="opt__key">${OPT_KEYS[oi]}</span>
            <span class="opt__text">${esc(o)}</span>
          </label>`
          )
          .join('')}
      </div>
      <div class="quiz__exp is-hidden"></div>
    </article>`
    )
    .join('');

  $$('.quiz__item').forEach((item) => {
    item.addEventListener('click', (e) => {
      if (quiz.submitted) return;
      const opt = e.target.closest('.opt');
      if (!opt) return;
      const qi = Number(item.dataset.index);
      const oi = Number(opt.dataset.opt);
      quiz.answers[qi] = oi;
      $$('.opt', item).forEach((o) => o.classList.toggle('is-picked', o === opt));
    });
  });
}

function submitQuiz() {
  const answered = quiz.answers.filter((a) => a >= 0).length;
  if (answered === 0) {
    $('#quiz-result').classList.remove('is-hidden');
    $('#quiz-result').innerHTML = '<span class="muted">还没有作答，请先选择答案。</span>';
    return;
  }

  quiz.submitted = true;
  let right = 0;

  quiz.questions.forEach((q, qi) => {
    const item = $(`.quiz__item[data-index="${qi}"]`);
    const picked = quiz.answers[qi];
    if (picked === q.answer) right += 1;

    $$('.opt', item).forEach((o, oi) => {
      o.classList.remove('is-picked');
      o.classList.add('is-disabled');
      if (oi === q.answer) o.classList.add('is-right');
      else if (oi === picked) o.classList.add('is-wrong');
    });

    const exp = $('.quiz__exp', item);
    exp.classList.remove('is-hidden');
    const ok = picked === q.answer;
    exp.innerHTML = `<b>${ok ? '回答正确' : '回答错误'}</b>　正确答案：${OPT_KEYS[q.answer]}　
      解析：${esc(q.explanation)}`;
    if (q.component && state.byId.has(q.component)) {
      const c = state.byId.get(q.component);
      exp.innerHTML += `　<button class="rel" data-id="${esc(c.id)}" style="margin-left:6px">查看「${esc(
        c.name
      )}」实物图</button>`;
    }
  });

  const total = quiz.questions.length;
  const score = Math.round((right / total) * 100);
  const level =
    score >= 90 ? '优秀，一二次元件的知识掌握得很扎实！'
      : score >= 75 ? '良好，个别概念再巩固一下就更好。'
        : score >= 60 ? '及格，建议重点复习错题涉及的知识点。'
          : '需要加强，请回到元件实物图模块重新学习对应元件。';

  const result = $('#quiz-result');
  result.classList.remove('is-hidden');
  result.innerHTML = `
    <div class="score">${score}<small> 分</small></div>
    <div>
      <div style="font-size:15px;font-weight:600">答对 ${right} / ${total} 题</div>
      <div class="muted" style="font-size:13px;margin-top:4px">${level}</div>
    </div>`;
  result.scrollIntoView({ behavior: 'smooth', block: 'start' });

  $$('.rel', result).forEach((el) =>
    el.addEventListener('click', () => selectComponent(el.dataset.id, true))
  );
  $$('.quiz__exp .rel').forEach((el) =>
    el.addEventListener('click', () => selectComponent(el.dataset.id, true))
  );
}

function setupQuiz() {
  $('#quiz-submit').addEventListener('click', submitQuiz);
  $('#quiz-restart').addEventListener('click', loadQuiz);
  loadQuiz();
}

/* ========================================================================== */
/*  页脚：联系方式一键复制                                                    */
/* ========================================================================== */
/**
 * 给容器内所有带 data-copy 的按钮绑一键复制。
 *
 * 页脚的技术咨询与信息面板里的供应商电话共用这一套：优先用 Clipboard API，
 * 在 http 等非安全上下文里退回 execCommand —— 本地起服务直接打开也能复制。
 * data-copyBound 标记用来避免重复绑定：切换元件时信息面板会被整体重建。
 */
function bindCopyButtons(root = document) {
  $$('[data-copy]', root).forEach((btn) => {
    if (btn.dataset.copyBound) return;
    btn.dataset.copyBound = '1';

    const text = btn.dataset.copy;
    const original = btn.textContent;

    btn.addEventListener('click', async () => {
      let ok = false;
      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(text);
          ok = true;
        }
      } catch (err) {
        ok = false;
      }
      if (!ok) {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try {
          ok = document.execCommand('copy');
        } catch (err) {
          ok = false;
        }
        document.body.removeChild(ta);
      }
      btn.classList.add('is-copied');
      btn.textContent = ok ? `已复制 ${text}` : text;
      setTimeout(() => {
        btn.classList.remove('is-copied');
        btn.textContent = original;
      }, 1600);
    });
  });
}

function setupFooter() {
  bindCopyButtons(document);
}

/**
 * 页脚访问量。
 *
 * 数字来自 Pages Function `/api/visit`（Cloudflare KV 计数）：visitors 是独立访客，
 * total 是总访问次数。本地 Flask 版没有这个接口，取不到就保持隐藏 ——
 * 页脚少一行字，也好过让用户看到一个报错。
 */
async function setupVisitStat() {
  const el = $('#footer-stat');
  if (!el) return;
  try {
    const res = await fetch('/api/visit', { cache: 'no-store' });
    if (!res.ok) return;
    const d = await res.json();
    if (!d || !d.visitors) return;
    const n = (v) => Number(v || 0).toLocaleString();
    el.innerHTML = `累计访问 <b>${n(d.visitors)}</b> 人 · 共 ${n(d.total)} 次`;
    el.classList.remove('is-hidden');
  } catch (err) {
    /* 本地版没有这个接口，静默跳过 */
  }
}

/* -------------------------------------------------------------------------- *
 *  站点信息（标题 / 副标题 / 联系方式）
 *
 *  这些值在 data/components.json 的 meta 里，页面里留的是兜底文本，启动后由这里填。
 *  之所以不写成模板变量，是为了让同一份 index.html 既能被 Flask 渲染、也能当纯静态
 *  文件直接部署 —— 静态托管上没有模板引擎可用。
 * -------------------------------------------------------------------------- */
function applyMeta(meta) {
  const m = meta || {};
  const title = m.title || document.title;
  const sub = m.subtitle || '';
  const setText = (sel, text) => {
    const el = $(sel);
    if (el) el.textContent = text || '';
  };

  if (m.title) document.title = title;
  setText('#brand-title', title);
  setText('#brand-subtitle', sub);
  setText('#footer-org', title);

  const contact = m.contact || {};
  setText('#footer-name', contact.name);

  // 对外只留 QQ 与邮箱：手机号公开后骚扰电话多，改成先加 QQ 再对接
  const qq = $('#footer-qq');
  if (qq) {
    qq.textContent = contact.qq ? `qq:${contact.qq}` : '';
    qq.dataset.copy = contact.qq || '';
    qq.classList.toggle('is-hidden', !contact.qq);
  }
  const mail = $('#footer-email');
  if (mail) {
    mail.textContent = contact.email || '';
    mail.dataset.copy = contact.email || '';
    mail.classList.toggle('is-hidden', !contact.email);
  }

  const desc = $('#doc-desc');
  if (desc) desc.setAttribute('content', m.description || sub || title);

  const kw = $('#doc-keywords');
  if (kw) kw.setAttribute('content', m.keywords || '');
}

/**
 * 静态部署版是只读的（没有后端可以落盘），元件管理入口直接收起来 ——
 * 免得点进去填完表单才发现存不下来。
 */
function hideAdminEntry() {
  const el = $('.admin-entry');
  if (el) el.classList.add('is-hidden');
}

/* ========================================================================== */
/*  主题切换（浅色 / 深色）                                                   */
/*  只改 <html data-theme>，配色由 CSS 变量接管。                             */
/* ========================================================================== */
const THEME_KEY = 'elec-theme';

function currentTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

function applyTheme(mode) {
  const name = mode === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = name;
  try {
    localStorage.setItem(THEME_KEY, name);
  } catch (err) {
    /* 隐私模式下 localStorage 不可用，忽略即可 */
  }
  const label = $('#theme-label');
  if (label) label.textContent = name === 'dark' ? '浅色' : '深色';
}

function setupTheme() {
  // 用已保存的主题覆盖 DOM，并同步按钮文案
  applyTheme(currentTheme());
  const btn = $('#theme-toggle');
  if (!btn) return;
  btn.addEventListener('click', () => {
    applyTheme(currentTheme() === 'dark' ? 'light' : 'dark');
  });
}

/* ========================================================================== */
/*  启动                                                                      */
/* ========================================================================== */
/* ========================================================================== */
/*  元件管理（增 / 删 / 改 / 查）                                             */
/*                                                                            */
/*  后端接口本来就齐（POST / PUT / DELETE /api/components…），缺的只是前端入口。 */
/*  这里刻意不做花哨的所见即所得：元件对象的字段太多（作用、结构、参数、标准…）， */
/*  全用表单硬编会随数据结构演进不断失配，所以分两档处理：                        */
/*   · 结构字段（id / 名称 / 分类 / 文字符号 / 定位 / 尺寸…）用输入框；           */
/*   · 复合字段（作用、注意事项、标准、参数、结构组成）用「每行一条」的文本约定；  */
/*   · 图形符号的 SVG 直接给文本框，原样入库。                                   */
/* ========================================================================== */

/** 把文本按行拆成数组，顺带去掉空行 */
const splitLines = (s) =>
  String(s || '')
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean);

/** 表单字段定义；wide 的字段占满整行 */
const ADMIN_FIELDS = [
  { k: 'id', label: '元件 id', hint: '英文小写 + 下划线，创建后不可修改' },
  { k: 'name', label: '中文名称' },
  { k: 'category', label: '所属分类', type: 'select' },
  { k: 'textSymbol', label: '文字符号', hint: '如 QF、TA、KM' },
  { k: 'en', label: '英文名称' },
  { k: 'tagline', label: '一句话定位' },
  { k: 'graphicSymbol', label: '图形符号说明' },
  { k: 'accent', label: '主题色', hint: '如 #4cc9f0' },
  { k: 'sizeMm', label: '外形尺寸 宽,高,深（mm）', hint: '实物图按它等比缩放，务必填准' },
  { k: 'model', label: '复用模型 id', hint: '可留空' },
  { k: 'summary', label: '功能定位', wide: true, rows: 3 },
  { k: 'principle', label: '工作原理', wide: true, rows: 4 },
  { k: 'symbolNote', label: '图形符号说明（长）', wide: true, rows: 3 },
  { k: 'symbol', label: '图形符号 SVG', wide: true, rows: 4, hint: '完整 <svg>…</svg>，原样入库' },
  { k: 'functions', label: '主要作用（每行一条）', wide: true, rows: 4 },
  { k: 'notes', label: '运行注意事项（每行一条）', wide: true, rows: 4 },
  { k: 'standards', label: '相关标准（每行一条）', wide: true, rows: 3 },
  { k: 'params', label: '技术参数（每行：名称|取值）', wide: true, rows: 4 },
  { k: 'structure', label: '结构组成（每行：部位id|名称|说明）', wide: true, rows: 4, hint: '部位 id 用于结构标注' },
  { k: 'related', label: '关联元件（逗号分隔的元件 id）', wide: true },
  {
    k: 'suppliers',
    label: '供应商联系（每行：名称|角色|联系人|电话|备注）',
    wide: true,
    rows: 4,
    hint: '会显示在信息面板底部，电话可点击复制。角色如「品牌厂家」「授权代理」',
  },
];

/** 当前正在编辑的元件 id；null 表示「新增」模式 */
let adminEditing = null;

function adminMsg(text, kind) {
  const box = $('#admin-msg');
  if (!box) return;
  box.textContent = text || '';
  box.classList.toggle('is-hidden', !text);
  box.classList.toggle('is-ok', kind === 'ok');
  box.classList.toggle('is-err', kind === 'err');
}

/** 元件对象 → 表单值（数组类字段按「每行一条」展开） */
function adminValue(item, key) {
  const v = item ? item[key] : undefined;
  if (v == null) return '';
  if (Array.isArray(v)) {
    if (key === 'sizeMm') return v.join(',');
    if (key === 'params') return v.map((p) => `${p.k}|${p.v}`).join('\n');
    if (key === 'structure') return v.map((s) => `${s.part}|${s.name}|${s.desc}`).join('\n');
    if (key === 'suppliers')
      return v.map((s) => [s.name, s.role, s.person, s.phone, s.note].map((x) => x || '').join('|')).join('\n');
    if (key === 'related') return v.join(', ');
    return v.join('\n');
  }
  return String(v);
}

/** 表单值 → 元件对象字段；外形尺寸格式不对时返回 NaN 让调用方报错 */
function adminParse(key, raw) {
  const s = String(raw || '').trim();
  if (key === 'sizeMm') {
    if (!s) return undefined;
    const n = s.split(/[,，\s]+/).map(Number);
    if (n.length !== 3 || n.some((x) => !Number.isFinite(x) || x <= 0)) return NaN;
    return n;
  }
  if (key === 'params') {
    return splitLines(s).map((line) => {
      const [k, v] = line.split('|');
      return { k: (k || '').trim(), v: (v || '').trim() };
    });
  }
  if (key === 'structure') {
    return splitLines(s).map((line) => {
      const [part, name, desc] = line.split('|');
      return { part: (part || '').trim(), name: (name || '').trim(), desc: (desc || '').trim() };
    });
  }
  if (key === 'suppliers') {
    return splitLines(s).map((line) => {
      const [name, role, person, phone, note] = line.split('|');
      return {
        name: (name || '').trim(),
        role: (role || '').trim(),
        person: (person || '').trim(),
        phone: (phone || '').trim(),
        note: (note || '').trim(),
      };
    });
  }
  if (key === 'related') {
    return s ? s.split(/[,，\s]+/).map((x) => x.trim()).filter(Boolean) : [];
  }
  if (['functions', 'notes', 'standards'].includes(key)) return splitLines(s);
  return s;
}

function adminCategoryOptions(current) {
  const cats = (state.meta && state.meta.categories) || [];
  return cats
    .map((c) => `<option value="${esc(c.id)}"${c.id === current ? ' selected' : ''}>${esc(c.name)}</option>`)
    .join('');
}

/** 渲染表单；item 为 null 时是「新增」模式 */
function adminRenderForm(item) {
  const box = $('#admin-form');
  if (!box) return;
  adminEditing = item ? item.id : null;

  const required = ['id', 'name', 'category', 'textSymbol', 'tagline'];
  const fields = ADMIN_FIELDS.map((f) => {
    const val = adminValue(item, f.k);
    const cls = `admin__field${f.wide ? ' admin__field--wide' : ''}`;
    const star = required.includes(f.k) ? ' <i>*</i>' : '';
    const hint = f.hint ? `<small>${esc(f.hint)}</small>` : '';
    let input;
    if (f.type === 'select') {
      input = `<select data-k="${f.k}">${adminCategoryOptions(val)}</select>`;
    } else if (f.wide) {
      input = `<textarea data-k="${f.k}" rows="${f.rows || 3}">${esc(val)}</textarea>`;
    } else {
      // 编辑既有元件时 id 不可改：它是实物图文件、关联元件与图纸节点的对应键
      const ro = f.k === 'id' && item ? ' disabled' : '';
      input = `<input data-k="${f.k}" value="${esc(val)}"${ro}>`;
    }
    return `<div class="${cls}"><label>${esc(f.label)}${star}</label>${input}${hint}</div>`;
  }).join('');

  box.innerHTML = `
    <div class="admin__grid">${fields}</div>
    <div class="admin__actions">
      <button class="tool tool--primary" id="admin-save">${item ? '保存修改' : '创建元件'}</button>
      ${item ? '<button class="tool tool--danger" id="admin-del">删除此元件</button>' : ''}
    </div>`;

  $('#admin-save').addEventListener('click', adminSave);
  const del = $('#admin-del');
  if (del) del.addEventListener('click', adminDelete);
  renderAdminList();
}

/** 收集表单并校验；失败时抛出（调用方 catch 后直接返回，不必再提示） */
function adminCollect() {
  const out = {};
  $$('[data-k]', $('#admin-form')).forEach((el) => {
    const parsed = adminParse(el.dataset.k, el.value);
    if (Number.isNaN(parsed)) {
      adminMsg('外形尺寸要填三个数字，例如 54,85,70', 'err');
      throw new Error('bad-sizeMm');
    }
    out[el.dataset.k] = parsed;
  });
  const missing = ['id', 'name', 'category', 'textSymbol', 'tagline'].filter((k) => !String(out[k] || '').trim());
  if (missing.length) {
    adminMsg(`还缺必填项：${missing.join('、')}`, 'err');
    throw new Error('missing-fields');
  }
  if (!/^[a-z0-9_]+$/.test(out.id)) {
    adminMsg('元件 id 只能用小写字母、数字和下划线', 'err');
    throw new Error('bad-id');
  }
  return out;
}

async function adminSave() {
  let payload;
  try {
    payload = adminCollect();
  } catch (err) {
    return; // adminCollect 已经给出具体提示
  }
  try {
    if (adminEditing) {
      await apiSend(`/api/components/${adminEditing}`, 'PUT', payload);
      adminMsg(`已保存「${payload.name}」的修改`, 'ok');
    } else {
      await apiSend('/api/components', 'POST', payload);
      adminMsg(`已创建「${payload.name}」`, 'ok');
    }
    await adminSyncData();
    state.details.set(payload.id, await api(`/api/components/${payload.id}`));
    adminRenderForm(state.details.get(payload.id));
  } catch (err) {
    adminMsg(`保存失败：${err.message}`, 'err');
  }
}

async function adminDelete() {
  if (!adminEditing) return;
  const item = state.byId.get(adminEditing);
  const name = item ? item.name : adminEditing;
  // eslint-disable-next-line no-alert
  if (!window.confirm(`确定删除「${name}」吗？\n\n只会从数据里摘掉，static/images 与 models 里的文件保留。`)) return;
  try {
    await apiSend(`/api/components/${adminEditing}`, 'DELETE');
    adminMsg(`已删除「${name}」`, 'ok');
    await adminSyncData();
    adminRenderForm(null);
  } catch (err) {
    adminMsg(`删除失败：${err.message}`, 'err');
  }
}

/** 写操作之后整体刷新前端数据：元件库、图纸跳转、自测都跟着更新 */
async function adminSyncData() {
  const list = await api('/api/components');
  state.list = list.items;
  state.byId.clear();
  state.list.forEach((i) => state.byId.set(i.id, i));
  state.details.clear();
  renderFilters(state.meta.categories);
  renderList();
}

function renderAdminList() {
  const box = $('#admin-list');
  if (!box) return;
  box.innerHTML = state.list
    .map(
      (i) => `<div class="admin__item${i.id === adminEditing ? ' is-active' : ''}" data-id="${esc(i.id)}">
        <b>${esc(i.name)}</b><span>${esc(i.id)}</span>
      </div>`
    )
    .join('');
}

/**
 * 元件管理 = 数据文件的写入口，刻意只做「列表 + 表单」两件事：
 * data/components.json 是唯一事实来源，页面只是它的一个视图，不做本地草稿态。
 */
function setupAdmin() {
  renderAdminList();
  $('#admin-new').addEventListener('click', () => {
    adminMsg('');
    adminRenderForm(null);
  });
  $('#admin-reload').addEventListener('click', () => {
    adminMsg('');
    const cur = adminEditing && state.details.get(adminEditing);
    adminRenderForm(cur || null);
  });
  $('#admin-list').addEventListener('click', async (e) => {
    const row = e.target.closest('.admin__item');
    if (!row) return;
    const id = row.dataset.id;
    try {
      if (!state.details.has(id)) state.details.set(id, await api(`/api/components/${id}`));
      adminMsg('');
      adminRenderForm(state.details.get(id));
    } catch (err) {
      adminMsg(`读取失败：${err.message}`, 'err');
    }
  });
  adminRenderForm(null);
}

/* ========================================================================== */
/*  选型计算：从「认识元件」跨到「会做选型」                                   */
/*                                                                            */
/*  链路：计算电流 → 断路器 → 电缆截面 → 电流互感器变比 →（动力负荷）接触器。   */
/*  每一步都摊开公式与选取依据，而不是只丢一个答案 —— 教学系统的价值在于让人     */
/*  看懂「为什么是这个数」，而不是替人做决定。                                   */
/* ========================================================================== */

/** 从升序档位表里取「刚好够」的那一档 */
function pickRating(list, value) {
  return list.find((r) => r >= value) || null;
}

function calcBlock(index, title, body) {
  return `<div class="calc__block"><h4><em>${index}</em>${esc(title)}</h4>${body}</div>`;
}

function runSelection() {
  const S = state.selection;
  const box = $('#calc-result');
  if (!S || !box) return;

  const type = S.loadTypes.find((t) => t.id === $('#calc-type').value) || S.loadTypes[0];
  const volt = S.voltages.find((v) => v.id === $('#calc-voltage').value) || S.voltages[0];
  const P = parseFloat($('#calc-power').value);
  const cosPhi = parseFloat($('#calc-cosphi').value);
  const kx = parseFloat($('#calc-kx').value);

  if (!(P > 0) || !(cosPhi > 0 && cosPhi <= 1) || !(kx > 0 && kx <= 1)) {
    box.innerHTML =
      '<div class="calc__block"><p class="calc__warn">功率要填正数，功率因数与需用系数都要在 0~1 之间。</p></div>';
    return;
  }

  // ---------- ① 计算电流 ----------
  const Pjs = P * kx;
  const root3 = Math.sqrt(3);
  const Ijs = volt.phases === 3
    ? (Pjs * 1000) / (root3 * volt.u * cosPhi)
    : (Pjs * 1000) / (volt.u * cosPhi);
  const denom = volt.phases === 3
    ? `√3 × U × cosφ = 1.732 × ${volt.u} × ${cosPhi}`
    : `U × cosφ = ${volt.u} × ${cosPhi}`;
  const denomVal = volt.phases === 3 ? root3 * volt.u * cosPhi : volt.u * cosPhi;

  const blocks = [];
  blocks.push(calcBlock(1, '计算电流 Ijs', `
    <p class="calc__formula">Pjs = P × Kx = ${P} × ${kx} = ${Pjs.toFixed(2)} kW</p>
    <p class="calc__formula">Ijs = Pjs × 1000 ÷ (${denom}) = ${(Pjs * 1000).toFixed(0)} ÷ ${denomVal.toFixed(1)} = <b>${Ijs.toFixed(1)} A</b></p>
    <p class="calc__why">需用系数 Kx 反映的是「这组负荷不会同时满载」。把所有铭牌功率直接相加会把开关和电缆选大一大截，长期轻载既不经济，计量也不准。</p>`));

  // ---------- ② 断路器 ----------
  const In = pickRating(S.breakerRatings, Ijs);
  const setCurrent = Ijs * S.rules.breakerMargin;
  let breakerBody;
  if (In) {
    const over = setCurrent > In;
    breakerBody = `
      <p class="calc__pick">选 <b>${In} A</b><span>≥ 计算电流 ${Ijs.toFixed(1)} A 的最小标准档</span></p>
      <p class="calc__formula">整定电流 Ir = ${S.rules.breakerMargin} × Ijs = ${setCurrent.toFixed(1)} A ${over ? '<span class="calc__warn">超出该档脱扣器可调范围，需上调一档</span>' : `≤ ${In} A <span class="calc__ok">✓</span>`}</p>
      <p class="calc__why">额定电流必须 <b>≥ 计算电流</b>，否则正常负荷就会跳闸；但它同时不能超过电缆载流量（见第 ③ 步）——用两头夹住，才是合格的配合。</p>`;
  } else {
    breakerBody = '<p class="calc__warn">计算电流已超出常规低压断路器档位（4000A），应考虑用母排或拆成多个回路供电。</p>';
  }
  blocks.push(calcBlock(2, '断路器额定电流', breakerBody));

  // ---------- ③ 电缆截面 ----------
  // 关键：电缆不能只按「载流量 ≥ 计算电流」选。断路器额定电流本身就比计算电流高
  // 一档，电缆若只卡在计算电流上，就会出现「断路器还没跳、电缆已经过热」的失效配合。
  // 正确的关系是三段依次递增：计算电流 ≤ 断路器额定 ≤ 电缆载流量。
  const ampacities = S.cables.map((c) => c.ampacity);
  const cableNeed = In ? Math.max(Ijs, In) : Ijs;
  const picked = pickRating(ampacities, cableNeed);
  const cableRow = picked ? S.cables.find((c) => c.ampacity === picked) : null;
  let cableBody;
  if (cableRow) {
    const drivenByBreaker = In && In > Ijs;
    cableBody = `
      <p class="calc__pick">选 <b>${cableRow.section} mm²</b><span>载流量 ${cableRow.ampacity} A ≥ ${drivenByBreaker ? `断路器额定 ${In}` : `计算电流 ${Ijs.toFixed(1)}`} A</span></p>
      <p class="calc__formula">配合关系：Ijs ${Ijs.toFixed(1)} A ≤ 断路器 ${In || '—'} A ≤ 电缆载流量 ${cableRow.ampacity} A <span class="calc__ok">✓</span></p>
      <p class="calc__why">三段必须依次递增：计算电流最小、断路器居中、电缆载流量最大。这样过载时断路器一定先动作，电缆不会被烧在断路器前面。${esc(S.cableModel.name)}，${esc(S.cableModel.condition)}。${esc(S.cableModel.note)}</p>`;
  } else {
    cableBody = '<p class="calc__warn">超出本表截面范围，应改用多根电缆并联或母线槽供电。</p>';
  }
  blocks.push(calcBlock(3, '电缆截面', cableBody));

  // ---------- ④ 电流互感器 ----------
  const ctNeed = Ijs / S.rules.ctLoadRatio;
  const ctPick = pickRating(S.ctRatios.map((c) => c.primary), ctNeed);
  const ctRow = ctPick ? S.ctRatios.find((c) => c.primary === ctPick) : null;
  let ctBody;
  if (ctRow) {
    const loadRatio = (Ijs / ctRow.primary) * 100;
    const ratioOk = loadRatio >= 40 && loadRatio <= 80;
    ctBody = `
      <p class="calc__pick">选 <b>${ctRow.primary}/${ctRow.secondary} A</b><span>一次额定 ≥ Ijs ÷ ${S.rules.ctLoadRatio} = ${ctNeed.toFixed(1)} A</span></p>
      <p class="calc__formula">实际负载率 = Ijs ÷ 一次额定 = ${Ijs.toFixed(1)} ÷ ${ctRow.primary} = <b>${loadRatio.toFixed(0)}%</b> ${ratioOk ? '<span class="calc__ok">✓ 落在可用区间</span>' : `<span class="calc__warn">${loadRatio < 40 ? '偏低，小电流时计量误差会放大' : '偏高，应再大一档'}</span>`}</p>
      <p class="calc__why">互感器长期工作在额定的 50%~75% 最准，可用范围大致 40%~80%：选小了会过载，误差变大甚至发热；选大了在小负荷时二次电流只剩几十毫安，仪表根本读不准。用于电费结算的还要选 0.5S 级并配检定合格的互感器。</p>`;
  } else {
    ctBody = '<p class="calc__warn">超出常用变比范围，应改用二次额定 1A 的规格或更高变比。</p>';
  }
  blocks.push(calcBlock(4, '电流互感器变比', ctBody));

  // ---------- ⑤ 接触器（只有动力类负荷需要） ----------
  if (type.needContact) {
    blocks.push(calcBlock(5, '接触器主触头', `
      <p class="calc__pick">按 <b>AC-3 工作制</b><span>主触头额定电流 ≥ 计算电流</span></p>
      <p class="calc__formula">所需 Ie ≥ Ijs = ${Ijs.toFixed(1)} A</p>
      <p class="calc__why">AC-3 是鼠笼电动机的典型工作制，接触器样本上标注的就是这个电流。注意样本给的 AC-3 电流远小于 AC-1，照 AC-1 选会明显偏小。电容器负荷还要苛刻一层，必须选带抑制涌流触头的电容器专用接触器。</p>`));
  }

  box.innerHTML = `
    <div class="calc__block">
      <h4><em>i</em>选型前提</h4>
      <p class="calc__pick">${esc(type.name)} · ${esc(volt.name)} · ${P} kW · cosφ ${cosPhi} · Kx ${kx}</p>
      <p class="calc__why">${esc(type.note)}</p>
    </div>
    ${blocks.join('')}
    <div class="calc__block">
      <h4><em>!</em>还缺三道验算</h4>
      <p class="calc__why">
        <b>1. 短路分断能力</b>——断路器额定分断能力必须 ≥ 安装处的预期短路电流，否则短路时会炸；<br>
        <b>2. 电压损失</b>——线路较长（100m 以上）时，按载流量选出的截面往往偏小，要按 ΔU% ≤ 5% 反算并取大者；<br>
        <b>3. 上下级配合</b>——上级整定要大于下级，且时间上留级差，否则一处短路会越级跳闸，扩大停电范围。<br>
        这三项需要短路电流计算与整定曲线，本页数据尚未覆盖。
      </p>
    </div>`;
}

function setupCalc() {
  const S = state.selection;
  if (!S) return;

  $('#calc-type').innerHTML = S.loadTypes
    .map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`)
    .join('');
  $('#calc-voltage').innerHTML = S.voltages
    .map((v) => `<option value="${esc(v.id)}">${esc(v.name)}</option>`)
    .join('');

  const src = $('#calc-source');
  if (src) src.textContent = S.meta.disclaimer;

  // 换负荷类型时带出该类负荷的经验值，仍可手改
  const syncType = () => {
    const t = S.loadTypes.find((x) => x.id === $('#calc-type').value);
    if (!t) return;
    const note = $('#calc-type-note');
    if (note) note.textContent = t.note;
    $('#calc-cosphi').value = t.cosPhi;
    $('#calc-kx').value = t.kx;
  };
  $('#calc-type').addEventListener('change', syncType);
  syncType();

  $('#calc-run').addEventListener('click', runSelection);
  runSelection();
}

/* ========================================================================== */
/*  二维码与分享                                                              */
/*                                                                            */
/*  静态站没有后端路由，所以"直达某个元件"靠地址栏的 #<元件id> 实现（见          */
/*  selectComponent 写 hash、boot 读 hash），二维码指向的就是这个地址。          */
/*  二维码在浏览器里现算（static/vendor/qrcode.js），不依赖任何在线服务。        */
/* ========================================================================== */

/** 他人可访问的站点地址（本地开发时是 127.0.0.1，分享意义不大） */
function shareBase() {
  return location.origin + location.pathname;
}

/** 生成二维码 SVG 填进容器；库没加载出来就退化成一句提示，不让页面炸掉 */
function renderQr(container, text) {
  if (!container) return;
  if (typeof window.qrcode !== 'function') {
    container.innerHTML = '<p class="muted">二维码组件未加载</p>';
    return;
  }
  try {
    const qr = window.qrcode(0, 'M'); // 0 = 自动选版本；M = 中等纠错，码面不过密
    qr.addData(text);
    qr.make();
    container.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  } catch (err) {
    container.innerHTML = '<p class="muted">二维码生成失败</p>';
  }
}

let qrCurrentUrl = '';

function showQr(title, url) {
  const modal = $('#qr-modal');
  if (!modal) return;
  qrCurrentUrl = url;
  const t = $('#qr-title');
  const u = $('#qr-url');
  if (t) t.textContent = title;
  if (u) u.textContent = url;
  renderQr($('#qr-code'), url);
  modal.classList.remove('is-hidden');
}

function hideQr() {
  const modal = $('#qr-modal');
  if (modal) modal.classList.add('is-hidden');
}

function setupQr() {
  const modal = $('#qr-modal');
  if (!modal) return;

  const close = $('#qr-close');
  if (close) close.addEventListener('click', hideQr);
  // 点遮罩关闭，点内容区不关
  modal.addEventListener('click', (e) => {
    if (e.target === modal) hideQr();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal.classList.contains('is-hidden')) hideQr();
  });

  const copy = $('#qr-copy');
  if (copy) {
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(qrCurrentUrl);
        copy.textContent = '已复制';
        setTimeout(() => {
          copy.textContent = '复制链接';
        }, 1400);
      } catch (err) {
        // http 环境下剪贴板不可用，提示手动复制
        copy.textContent = '请手动复制上方地址';
      }
    });
  }
}

/**
 * 手工改地址栏、或扫码进来（页面已在后台）时，跟着 hash 切换元件。
 * 与 selectComponent 里写 hash 的分工：那边是"选了元件 → 更新地址"，
 * 这里是"地址变了 → 切换元件"，两边都不会互相触发。
 */
function setupHashRoute() {
  window.addEventListener('hashchange', () => {
    const id = decodeURIComponent(location.hash.replace(/^#\/?/, '')).trim();
    if (!id || !state.byId.has(id)) return;
    if (state.current && state.current.id === id) return;
    selectComponent(id, true);
  });
}

/* ========================================================================== */
/*  发布信息栏                                                                */
/*                                                                            */
/*  和元件库那种"数据躺在 JSON 里"不同：这里是别人投的稿，必须走后端接口 ——     */
/*  线上是 Cloudflare Pages Function + D1，本地是 server.py + sqlite，两边同构。 */
/*  三条约定（前后端一致）：                                                    */
/*    1. 任何人都可匿名发布，提交即 approved 立即展示（先发后删）；              */
/*    2. 公开列表只拿"已展示且未过期"的，被下架或删除的立即消失；                */
/*    3. 联系方式选填，填了就对外显示，留空即完全匿名。                          */
/* ========================================================================== */

const JOB_KEY_STORE = 'elec-job-key';

const jobState = {
  category: 'all',
  items: [],
  categories: [],
  status: 'approved',
  adminItems: [],
};

/**
 * 站点对外的联系方式（QQ / 邮箱），来自 data/components.json 的 meta.contact。
 *
 * 发布信息栏不强制留联系方式：发布者愿意公开就显示在自己的卡片上；留空时对外
 * 只有一个联络入口，就是工作室 —— 既不让匿名发布者被骚扰，也留个兜底渠道。
 */
function publicContact() {
  return ((state.meta && state.meta.meta) || {}).contact || {};
}

/** 展示期还剩几天（用于卡片与审核台） */
function daysLeft(expireAt) {
  if (!expireAt) return null;
  const ms = new Date(expireAt).getTime() - Date.now();
  return Math.max(0, Math.ceil(ms / 86400000));
}

function jobCardHtml(j) {
  const left = daysLeft(j.expire_at);
  const published = (j.created_at || '').slice(0, 10);
  const contact = publicContact();
  return `
    <article class="job">
      <div class="job__head">
        <h3 class="job__title">${esc(j.title)}</h3>
        ${j.salary ? `<span class="job__salary">${esc(j.salary)}</span>` : ''}
      </div>
      <div class="job__meta">
        <span>${esc(j.company || '匿名')}</span>
        ${j.city ? `<span>${esc(j.city)}</span>` : ''}
        ${j.category ? `<span>${esc(j.category)}</span>` : ''}
        ${j.headcount ? `<span>${esc(j.headcount)}</span>` : ''}
      </div>
      <p class="job__desc">${esc(j.description)}</p>
      <div class="job__foot">
        <span>${esc(published)} 发布</span>
        ${
          left === null
            ? ''
            : `<span class="job__days${left <= 5 ? ' is-soon' : ''}">剩 ${left} 天</span>`
        }
        <span class="spacer"></span>
        ${
          j.contact
            ? `<button class="job__contact" type="button" data-copy="${esc(j.contact)}"
                       title="点击复制联系方式">联系发布者：${esc(j.contact)}</button>`
            : contact.qq
              ? `<button class="job__contact" type="button" data-copy="${esc(contact.qq)}"
                         title="点击复制 QQ 号">匿名发布 · 联系工作室 QQ ${esc(contact.qq)}</button>`
              : '<span>匿名发布 · 请联系工作室获取详情</span>'
        }
      </div>
    </article>`;
}

function renderJobs() {
  const box = $('#jobs-list');
  if (!box) return;
  const cat = jobState.category;
  const items = cat === 'all' ? jobState.items : jobState.items.filter((j) => j.category === cat);
  if (!items.length) {
    box.innerHTML = `<div class="jobs__empty">
      暂时没有${cat === 'all' ? '' : esc(cat) + '类'}信息<br>
      有要招的人、要卖的设备、要找的合作？点右上角「发布信息」，发完立即显示。</div>`;
    return;
  }
  box.innerHTML = items.map(jobCardHtml).join('');
  bindCopyButtons(box);
}

function renderJobFilters() {
  const box = $('#jobs-filters');
  if (!box) return;
  const defs = [
    { id: 'all', name: '全部' },
    ...jobState.categories.map((c) => ({ id: c, name: c })),
  ];
  box.innerHTML = defs
    .map(
      (c) => `<button class="filter${c.id === jobState.category ? ' is-active' : ''}"
                       data-cat="${esc(c.id)}">${esc(c.name)}</button>`
    )
    .join('');

  // 投稿表单的分类下拉也在这里填 —— 分类是随列表接口一起回来的，
  // 在初始化那一步填会赶在数据到达之前，结果是个空下拉。
  const sel = $('#job-category');
  if (sel && !sel.options.length && jobState.categories.length) {
    sel.innerHTML = jobState.categories
      .map((c) => `<option value="${esc(c)}">${esc(c)}</option>`)
      .join('');
  }
}

async function loadJobs() {
  try {
    const data = await api('/api/jobs');
    jobState.items = data.items || [];
    if (Array.isArray(data.categories) && data.categories.length) {
      jobState.categories = data.categories;
    }
    const note = $('#jobs-note');
    if (note) note.textContent = jobState.items.length ? `共 ${jobState.items.length} 条。` : '';
  } catch (err) {
    jobState.items = [];
  }
  renderJobFilters();
  renderJobs();
}

/* ------------------------------ 投稿 ------------------------------ */

function jobMsg(text, kind) {
  const box = $('#job-msg');
  if (!box) return;
  box.textContent = text || '';
  box.className = `jobform__msg${text ? ` is-${kind || 'ok'}` : ' is-hidden'}`;
}

async function submitJob(event) {
  event.preventDefault();
  const form = $('#job-form');
  const btn = $('#job-submit');
  if (!form || !btn) return;

  const payload = {};
  new FormData(form).forEach((v, k) => {
    payload[k] = v;
  });

  btn.disabled = true;
  jobMsg('正在提交…', 'ok');
  try {
    await apiSend('/api/jobs', 'POST', payload);
    jobMsg('发布成功，已显示在列表中', 'ok');
    form.reset();
    // 先发后删：提交即公开，立刻刷新列表，发布者能马上看到自己那条
    await loadJobs();
  } catch (err) {
    jobMsg(err.message || '提交失败，请稍后再试', 'err');
  } finally {
    btn.disabled = false;
  }
}

/* ------------------------------ 审核台 ------------------------------ */

function jobAdminMsg(text, kind) {
  const box = $('#jobadmin-msg');
  if (!box) return;
  box.textContent = text || '';
  box.className = `jobform__msg${text ? ` is-${kind || 'ok'}` : ' is-hidden'}`;
}

const JOB_STATUS_LABEL = { pending: '已下架', approved: '已展示', rejected: '已拒绝' };

function jobAdminItemHtml(j) {
  const label = JOB_STATUS_LABEL[j.status] || j.status;
  const period = j.expire_at
    ? `展示期：${esc((j.publish_at || '').slice(0, 10))} → ${esc(j.expire_at.slice(0, 10))}`
    : '';
  return `
    <div class="jobadmin__item" data-status="${esc(j.status)}" data-id="${j.id}">
      <div class="jobadmin__head">
        <b>${esc(j.title)}</b>
        <span class="jobadmin__tag">${esc(label)}</span>
        ${j.city ? `<span class="jobadmin__tag">${esc(j.city)}</span>` : ''}
        ${j.category ? `<span class="jobadmin__tag">${esc(j.category)}</span>` : ''}
      </div>
      <div class="jobadmin__meta">
        单位：${esc(j.company || '（匿名）')}　发布：${esc(
          (j.created_at || '').slice(0, 16).replace('T', ' ')
        )}
        <br>联系方式：<em>${esc(j.contact || '（未留，完全匿名）')}</em>
        ${period ? `<br>${period}` : ''}
      </div>
      <div class="jobadmin__desc">${esc(j.description)}</div>
      <div class="jobadmin__ops">
        ${
          j.status === 'approved'
            ? '<button class="tool" data-act="pending" type="button">下架</button>'
            : '<button class="tool tool--primary" data-act="approve" type="button">恢复展示</button>'
        }
        <label>展示</label>
        <input type="number" min="1" max="180" value="30" data-days>
        <label>天</label>
        <span class="spacer"></span>
        <button class="tool tool--danger" data-act="delete" type="button">删除</button>
      </div>
    </div>`;
}

function renderJobAdminList() {
  const box = $('#jobadmin-list');
  if (!box) return;
  if (!jobState.adminItems.length) {
    box.innerHTML = '<div class="jobs__empty">这个状态下没有投稿。</div>';
    return;
  }
  box.innerHTML = jobState.adminItems.map(jobAdminItemHtml).join('');
}

function renderJobAdminTabs() {
  const box = $('#jobadmin-tabs');
  if (!box) return;
  const defs = [
    { id: 'approved', name: '已展示' },
    { id: 'pending', name: '已下架' },
    { id: 'rejected', name: '已拒绝' },
  ];
  box.innerHTML = defs
    .map(
      (d) => `<button class="filter${d.id === jobState.status ? ' is-active' : ''}"
                      data-status="${d.id}">${d.name}</button>`
    )
    .join('');
}

/** 拉取管理端数据；密钥不对时返回 false，由调用方决定怎么提示 */
async function loadJobAdmin() {
  const key = localStorage.getItem(JOB_KEY_STORE) || '';
  try {
    const res = await fetch(`/api/jobs-admin?status=${encodeURIComponent(jobState.status)}`, {
      headers: { 'x-admin-key': key },
      cache: 'no-store',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || `HTTP ${res.status}`);
    jobState.adminItems = data.items || [];
    renderJobAdminTabs();
    renderJobAdminList();
    return true;
  } catch (err) {
    jobAdminMsg(err.message, 'err');
    return false;
  }
}

async function jobAdminAction(id, action, extra) {
  const key = localStorage.getItem(JOB_KEY_STORE) || '';
  try {
    const res = await fetch('/api/jobs-admin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-key': key },
      body: JSON.stringify(Object.assign({ id, action }, extra || {})),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || `HTTP ${res.status}`);
    jobAdminMsg('');
    await loadJobAdmin();
    await loadJobs(); // 审核结果影响前台列表，一起刷新
  } catch (err) {
    jobAdminMsg(err.message, 'err');
  }
}

/* ------------------------------ 初始化 ------------------------------ */

function setupJobs() {
  // 说明条上的工作室联系方式（QQ / 邮箱），数据在 meta.contact 里
  const pc = publicContact();
  const qqBtn = $('#jobs-qq');
  if (qqBtn) {
    qqBtn.textContent = pc.qq ? `QQ ${pc.qq}` : 'QQ';
    qqBtn.dataset.copy = pc.qq || '';
    qqBtn.classList.toggle('is-hidden', !pc.qq);
  }
  const mailBtn = $('#jobs-email');
  if (mailBtn) {
    mailBtn.textContent = pc.email || '邮箱';
    mailBtn.dataset.copy = pc.email || '';
    mailBtn.classList.toggle('is-hidden', !pc.email);
  }

  const filters = $('#jobs-filters');
  if (filters) {
    filters.addEventListener('click', (e) => {
      const btn = e.target.closest('.filter');
      if (!btn) return;
      jobState.category = btn.dataset.cat;
      $$('.filter', filters).forEach((f) => f.classList.toggle('is-active', f === btn));
      renderJobs();
    });
  }

  const postBtn = $('#jobs-post-btn');
  if (postBtn) {
    postBtn.addEventListener('click', () => {
      const form = $('#job-form');
      if (form) form.reset();
      jobMsg('');
      const modal = $('#job-modal');
      if (modal) modal.classList.remove('is-hidden');
    });
  }
  const closeBtn = $('#job-close');
  if (closeBtn) {
    closeBtn.addEventListener('click', () => $('#job-modal').classList.add('is-hidden'));
  }
  const form = $('#job-form');
  if (form) form.addEventListener('submit', submitJob);

  // 审核台
  const adminBtn = $('#jobs-admin-btn');
  if (adminBtn) {
    adminBtn.addEventListener('click', async () => {
      jobAdminMsg('');
      $('#jobadmin-modal').classList.remove('is-hidden');
      if (localStorage.getItem(JOB_KEY_STORE)) {
        if (await loadJobAdmin()) showJobAdminBody();
      }
    });
  }
  const adminClose = $('#jobadmin-close');
  if (adminClose) {
    adminClose.addEventListener('click', () => $('#jobadmin-modal').classList.add('is-hidden'));
  }
  const enter = $('#jobadmin-enter');
  if (enter) {
    enter.addEventListener('click', async () => {
      const input = $('#jobadmin-key');
      const key = (input && input.value.trim()) || '';
      if (!key) {
        jobAdminMsg('请先填管理密钥', 'err');
        return;
      }
      localStorage.setItem(JOB_KEY_STORE, key);
      if (input) input.value = '';
      if (await loadJobAdmin()) showJobAdminBody();
      else localStorage.removeItem(JOB_KEY_STORE);
    });
  }
  const adminTabs = $('#jobadmin-tabs');
  if (adminTabs) {
    adminTabs.addEventListener('click', async (e) => {
      const btn = e.target.closest('.filter');
      if (!btn) return;
      jobState.status = btn.dataset.status;
      await loadJobAdmin();
    });
  }
  const adminList = $('#jobadmin-list');
  if (adminList) {
    adminList.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      const item = e.target.closest('.jobadmin__item');
      if (!item) return;
      const id = Number(item.dataset.id);
      const action = btn.dataset.act;
      if (action === 'delete' && !window.confirm('确定删除这条投稿吗？删了就找不回来了。')) return;
      const daysInput = item.querySelector('[data-days]');
      const extra = action === 'approve' ? { days: Number(daysInput && daysInput.value) || 30 } : {};
      jobAdminAction(id, action, extra);
    });
  }

  // 点遮罩关闭两个弹层
  ['#job-modal', '#jobadmin-modal'].forEach((sel) => {
    const modal = $(sel);
    if (modal) {
      modal.addEventListener('click', (e) => {
        if (e.target === modal) modal.classList.add('is-hidden');
      });
    }
  });

  loadJobs();
}

function showJobAdminBody() {
  const login = $('#jobadmin-login');
  const body = $('#jobadmin-body');
  if (login) login.classList.add('is-hidden');
  if (body) body.classList.remove('is-hidden');
}

/* ========================================================================== */
/*  赞助与支持（独立模块）                                                     */
/*                                                                            */
/*  内容来自 data/sponsors.json，集中在这一页展示，不去动其他模块的布局。        */
/*  sponsors → 赞助单位卡片墙；ads → 广告位（填了 image 出图，没填就是占位框）。  */
/*  两个区块都是「空则不占位」：条目为空或 enabled 为 false 时整块隐藏。          */
/* ========================================================================== */

function renderSponsorWall(el, cfg) {
  if (!el) return;
  const items =
    cfg && cfg.enabled !== false && Array.isArray(cfg.items)
      ? cfg.items.filter((i) => i && i.name)
      : [];
  if (!items.length) {
    el.classList.add('is-hidden');
    el.innerHTML = '';
    return;
  }
  el.classList.remove('is-hidden');
  el.innerHTML = items
    .map(
      (i) => `
      <div class="sponsor-card" style="--accent:${esc(i.accent || '#4cc9f0')}">
        <div class="sponsor-card__logo">
          ${i.image ? `<img src="${esc(i.image)}" alt="${esc(i.name)}">` : 'LOGO 位'}
        </div>
        <h4>${esc(i.name)}</h4>
        <p class="sponsor-card__slogan">${esc(i.slogan || '')}</p>
        ${
          i.phone
            ? `<div class="sponsor-card__row"><span class="k">电话</span><button class="sponsor-card__tel" type="button" data-copy="${esc(i.phone)}" title="点击复制号码">${esc(i.phone)}</button></div>`
            : ''
        }
        ${i.url ? `<div class="sponsor-card__row"><span class="k">网址</span><span>${esc(i.url)}</span></div>` : ''}
      </div>`
    )
    .join('');
  bindCopyButtons(el);
}

function renderAdWall(el, cfg) {
  if (!el) return;
  const items =
    cfg && cfg.enabled !== false && Array.isArray(cfg.items)
      ? cfg.items.filter((i) => i && (i.image || i.size || i.note))
      : [];
  if (!items.length) {
    el.classList.add('is-hidden');
    el.innerHTML = '';
    return;
  }
  el.classList.remove('is-hidden');
  el.innerHTML = items
    .map((i) =>
      i.image
        ? `<div class="ad-slot"><img src="${esc(i.image)}" alt="${esc(i.name || '广告位')}"></div>`
        : `<div class="ad-slot"><b>广告位</b>${i.size ? `<span>${esc(i.size)}</span>` : ''}${i.note ? `<span>${esc(i.note)}</span>` : ''}</div>`
    )
    .join('');
}

/**
 * 工作室简介：赞助单位之后的一块「关于我们」。
 *
 * 名称、简介、服务范围、合作品牌、保密承诺与联系方式全部来自
 * data/sponsors.json 的 studio —— 改文案不用碰代码，和赞助位同一套维护方式。
 */
function renderStudio(el, cfg) {
  if (!el) return;
  const s = cfg && cfg.enabled !== false ? cfg : null;
  if (!s || !s.name) {
    el.classList.add('is-hidden');
    el.innerHTML = '';
    return;
  }
  el.classList.remove('is-hidden');

  const chips = (list, cls) =>
    (Array.isArray(list) ? list : [])
      .filter(Boolean)
      .map((t) => `<span class="${cls}">${esc(t)}</span>`)
      .join('');

  const c = s.contact || {};
  const row = (label, value, copy) => {
    if (!value) return '';
    const inner = copy
      ? `<button class="studio__val studio__val--copy" type="button" data-copy="${esc(copy)}"
                 title="点击复制">${esc(value)}</button>`
      : `<span class="studio__val">${esc(value)}</span>`;
    return `<div class="studio__row"><span class="studio__k">${esc(label)}</span>${inner}</div>`;
  };

  el.innerHTML = `
    <header class="studio__head">
      <div class="studio__title">
        <h3>${esc(s.name)}</h3>
        ${s.en ? `<span class="studio__en">${esc(s.en)}</span>` : ''}
      </div>
      ${s.tagline ? `<p class="studio__tagline">${esc(s.tagline)}</p>` : ''}
    </header>
    ${s.intro ? `<p class="studio__intro">${esc(s.intro)}</p>` : ''}
    ${
      Array.isArray(s.services) && s.services.length
        ? `<div class="studio__block">
             <h4>服务范围</h4>
             <div class="studio__chips">${chips(s.services, 'studio__chip')}</div>
           </div>`
        : ''
    }
    ${
      Array.isArray(s.brands) && s.brands.length
        ? `<div class="studio__block">
             <h4>常打交道的品牌与平台</h4>
             <div class="studio__chips">${chips(s.brands, 'studio__chip studio__chip--soft')}</div>
           </div>`
        : ''
    }
    ${s.promise ? `<p class="studio__promise">${esc(s.promise)}</p>` : ''}
    <div class="studio__contact">
      ${row('联系人', c.name, '')}
      ${row('QQ', c.qq, c.qq)}
      ${row('邮箱', c.email, c.email)}
      ${row('地址', c.address, '')}
    </div>
    <div class="studio__qr">
      <div class="studio__qr-code" id="studio-qr"></div>
      <div class="studio__qr-text">
        <b>扫码打开本站</b>
        手机浏览器可「添加到主屏幕」，像 App 一样打开；首页往下滑就是元件库，
        点开设备能看到实物照片与选型要点。
      </div>
    </div>`;
  bindCopyButtons(el);
  renderQr($('#studio-qr'), shareBase());
}

/* -------------------------------------------------------------------------- *
 * 赞赏支持
 *
 * 内容来自 data/sponsors.json 的 donate。文案顺序是刻意排的：
 *   先讲清「哪些是免费的」→ 再写「钱花在哪三件事上」→ 最后才是收款码。
 * 顺序反了就成了伸手要钱，没人愿意给；说清用途反而更容易收到。
 * 收款码直接铺在页面里，扫码即付，不让读者再跳转或注册账号。
 * -------------------------------------------------------------------------- */
function renderDonate(el, cfg) {
  if (!el) return;
  const d = cfg && cfg.enabled !== false ? cfg : null;
  const items = d && Array.isArray(d.items) ? d.items.filter((i) => i && i.image) : [];
  if (!d || !items.length) {
    el.classList.add('is-hidden');
    return;
  }
  el.classList.remove('is-hidden');

  const uses =
    Array.isArray(d.uses) && d.uses.length
      ? `<ul class="donate__uses">${d.uses.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>`
      : '';

  el.innerHTML = `
    <div class="donate__text">
      <h3>${esc(d.title || '赞赏支持')}</h3>
      ${d.lead ? `<p class="donate__lead">${esc(d.lead)}</p>` : ''}
      ${uses}
      ${d.note ? `<p class="donate__note">${esc(d.note)}</p>` : ''}
      ${d.free ? `<p class="donate__free">${esc(d.free)}</p>` : ''}
    </div>
    <div class="donate__codes">
      ${items
        .map(
          (i) => `
      <figure class="donate__code" style="--accent:${esc(i.accent || '#c9a227')}">
        <img src="${esc(i.image)}" alt="${esc(i.name || '赞赏码')} 二维码">
        <figcaption>
          <b>${esc(i.name || '')}</b>
          ${i.tip ? `<span>${esc(i.tip)}</span>` : ''}
        </figcaption>
      </figure>`
        )
        .join('')}
    </div>`;
}

/**
 * 页脚「赞赏支持」按钮 + 弹层。
 * 与「赞助支持」页里的 renderDonate 用同一份数据（data/sponsors.json 的 donate），
 * 改文案/收款码只改 JSON，两处一起变。
 * 弹层只放「一句话 + 收款码 + 说明」，不铺长文，避免喧宾夺主。
 */
function renderDonateModal(cfg) {
  const body = $('#donate-body');
  const btn = $('#footer-donate');
  const d = cfg && cfg.enabled !== false ? cfg : null;
  const items = d && Array.isArray(d.items) ? d.items.filter((i) => i && i.image) : [];
  const has = !!(d && items.length);
  if (btn) btn.classList.toggle('is-hidden', !has);
  if (!body) return;
  if (!has) {
    body.innerHTML = '';
    return;
  }
  body.innerHTML = `
    <h3 class="qr-modal__title">${esc(d.title || '赞赏支持')}</h3>
    ${d.lead ? `<p class="donate-modal__lead">${esc(d.lead)}</p>` : ''}
    <div class="donate__codes">
      ${items
        .map(
          (i) => `
      <figure class="donate__code" style="--accent:${esc(i.accent || '#c9a227')}">
        <img src="${esc(i.image)}" alt="${esc(i.name || '赞赏码')} 二维码">
        <figcaption>
          <b>${esc(i.name || '')}</b>
          ${i.tip ? `<span>${esc(i.tip)}</span>` : ''}
        </figcaption>
      </figure>`
        )
        .join('')}
    </div>
    ${d.note ? `<p class="donate-modal__note">${esc(d.note)}</p>` : ''}`;
}

function showDonate() {
  const modal = $('#donate-modal');
  if (modal) modal.classList.remove('is-hidden');
}

function hideDonate() {
  const modal = $('#donate-modal');
  if (modal) modal.classList.add('is-hidden');
}

function setupDonateModal() {
  const modal = $('#donate-modal');
  if (!modal) return;
  const close = $('#donate-close');
  if (close) close.addEventListener('click', hideDonate);
  // 点遮罩关闭，点内容区不关
  modal.addEventListener('click', (e) => {
    if (e.target === modal) hideDonate();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modal.classList.contains('is-hidden')) hideDonate();
  });
  const btn = $('#footer-donate');
  if (btn) btn.addEventListener('click', showDonate);
}

function setupSponsors() {
  const S = state.sponsors || {};
  renderSponsorWall($('#sponsor-wall'), S.sponsors);
  renderAdWall($('#ad-wall'), S.ads);
  renderStudio($('#studio'), S.studio);
  renderDonate($('#donate'), S.donate);
  renderDonateModal(S.donate);
  setupDonateModal();
  const note = $('#sponsor-note');
  if (note && S.meta && S.meta.purpose) note.textContent = S.meta.purpose;
}

async function boot() {
  try {
    state.meta = await api('/api/meta');
    applyMeta(state.meta.meta);
    const list = await api('/api/components');
    state.list = list.items;
    state.list.forEach((i) => state.byId.set(i.id, i));

    renderFilters(state.meta.categories);
    renderList();
    setupFooter();
    setupVisitStat();
    setupQr();
    setupLab();
    setupTheme();
    setupTabs();
    setupTabMenus();
    setupSecondaryNav();
    setupBrandHome();
    setupSearch();
    setupHashRoute();
    renderDiagramTabs();
    drawDiagram();
    await setupOps();
    // 倒闸仿真：逻辑全在 static/js/sim.js（普通 script，先于本 module 执行）
    if (typeof window.setupSimulation === 'function') window.setupSimulation();
    // 断路器分合闸仿真：逻辑全在 static/js/breaker.js（同上，普通 script）
    if (typeof window.setupBreakerSim === 'function') window.setupBreakerSim();
    setupOpsModes();
    state.selection = await api('/api/selection');
    state.sponsors = await api('/api/sponsors');
    setupSponsors();
    setupJobs();
    setupQuiz();
    setupCalc();
    setupAdmin();
    // 静态部署版没有后端，写操作无处落盘，管理入口收起来
    if (STATIC_MODE) hideAdminEntry();

    // 允许用 /#mcb 这样的链接直接打开指定元件（二维码扫出来的就是这个地址）；
    // 没指定、或 id 对不上时，回到第一个元件
    if (state.list.length) {
      const want = decodeURIComponent(location.hash.replace(/^#\/?/, '')).trim();
      const target = state.list.some((i) => i.id === want) ? want : state.list[0].id;
      await selectComponent(target);
    }
  } catch (err) {
    console.error(err);
    const hint = STATIC_MODE
      ? '请确认 data/ 目录与页面一起上传了。'
      : '请确认 Python 服务已启动。';
    $('#infopanel').innerHTML = `<div class="empty"><p>数据加载失败：${esc(err.message)}<br>${hint}</p></div>`;
  } finally {
    setTimeout(() => $('#boot').classList.add('is-hidden'), 260);
  }
}

document.addEventListener('DOMContentLoaded', boot);
