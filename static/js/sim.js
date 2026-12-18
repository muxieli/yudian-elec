/* ========================================================================== *
 *  倒闸操作仿真
 *
 *  与旁边的「顺序实训」不同：实训考的是"顺序记没记住"，这里考的是"为什么"——
 *  设备能直接点，状态实时变色，违规操作会被挡下来并说明理由。挡下来的依据就是
 *  五防，规则写在 checkOp() 里，每一条都能追溯到《电业安全工作规程》。
 *
 *  三件事是分开的：
 *    · 拓扑（ADJ）      —— 谁能连到谁，由 links + 母排挂接算出来
 *    · 带电（computeLive）—— 从电源出发做一次遍历，开关断开就过不去
 *    · 规则（checkOp）   —— 只判断"这一步能不能做"，不改变状态
 *  这样做的好处是任何一个操作都能被独立验证，不会出现"状态改了但图没跟上"。
 *
 *  自成一个文件，不依赖 app.js：仿真用的版面单独定义（比展示用的多一个接地刀），
 *  改仿真不会影响系统图展示。
 * ========================================================================== */

(() => {
  'use strict';

  /* ---------------------------------------------------------------- 版面 --- */

  const NODE_HW = 72; // 节点半宽，与 app.js 的展示图保持一致
  const NODE_HH = 31;

  const WIDTH = 1000;
  const HEIGHT = 790;

  // 节点：role 决定它能不能操作、怎么画
  //   breaker / disconnector / groundswitch → 可操作
  //   source / bus / ct / pt / arrester / transformer / load → 只显示状态
  const NODES = {
    source: { x: 500, y: 36, label: '10kV 电源进线', role: 'source' },
    qs1: { x: 500, y: 96, label: '进线隔离开关', tag: 'QS1', role: 'disconnector', mate: 'qf1' },
    qf1: { x: 500, y: 176, label: '进线断路器', tag: 'QF1', role: 'breaker' },
    ta1: { x: 500, y: 256, label: '电流互感器', tag: 'TA1', role: 'ct' },
    wb: { x: 208, y: 306, label: '10kV 母线', tag: 'WB', role: 'bus' },
    tv1: { x: 176, y: 436, label: '电压互感器', tag: 'TV1', role: 'pt' },
    f1: { x: 300, y: 436, label: '避雷器', tag: 'F1', role: 'arrester' },
    qf2: { x: 700, y: 436, label: '出线断路器', tag: 'QF2', role: 'breaker' },
    qs2: { x: 700, y: 520, label: '出线隔离开关', tag: 'QS2', role: 'disconnector', mate: 'qf2' },
    qe1: { x: 862, y: 520, label: '线路接地刀', tag: 'QE1', role: 'groundswitch', tapOn: 'qs2' },
    tm: { x: 700, y: 610, label: '电力变压器', tag: 'TM', role: 'transformer' },
    load: { x: 700, y: 700, label: '380 / 220V 负荷', role: 'load' },
  };

  // 串联连线
  const LINKS = [
    ['source', 'qs1'],
    ['qs1', 'qf1'],
    ['qf1', 'ta1'],
    ['qf2', 'qs2'],
    ['qs2', 'tm'],
    ['tm', 'load'],
  ];

  // 挂在母线上的支路：ta1 是电源进线过来的落点，其余是各出线
  const BUS_TAPS = ['ta1', 'tv1', 'f1', 'qf2'];

  const BUS = { y: 336, x1: 128, x2: 800 };

  // 接地支路：tv1、f1 下端接地；qe1 是接地刀，合上时把 qs2~tm 这段接地
  const GROUNDS = [
    { node: 'tv1', y: 500 },
    { node: 'f1', y: 500 },
  ];

  /* ---------------------------------------------------------------- 拓扑 --- */

  // 邻接表：串联边 + 母排挂接。母排本身当一个节点，各支路都连它。
  const ADJ = {};
  const addEdge = (a, b) => {
    (ADJ[a] = ADJ[a] || []).push(b);
    (ADJ[b] = ADJ[b] || []).push(a);
  };
  LINKS.forEach(([a, b]) => addEdge(a, b));
  BUS_TAPS.forEach((id) => addEdge(id, 'wb'));
  // 接地刀挂在 qs2 上（支路，不串在主线里）
  addEdge('qe1', 'qs2');

  /* ---------------------------------------------------------------- 任务 --- */

  /**
   * 每个任务给出：
   *   initial  —— 起始状态（closed 合 / open 分）
   *   steps    —— 期望的操作序列，用于判分与提示
   *   done     —— 完成条件（各设备应处的状态）
   */
  const TASKS = [
    {
      id: 'outage',
      name: '线路停电（运行转检修）',
      goal: '把出线 QF2 回路停电，并合上线路接地刀，具备检修条件。',
      initial: { qs1: 'closed', qf1: 'closed', qf2: 'closed', qs2: 'closed', qe1: 'open' },
      steps: [
        { dev: 'qf2', to: 'open', text: '断开出线断路器 QF2' },
        { dev: 'qs2', to: 'open', text: '拉开线路侧隔离开关 QS2，确认有明显断开点' },
        { dev: 'qe1', to: 'closed', text: '验明线路确无电压后，合上线路接地刀 QE1' },
      ],
      done: { qf2: 'open', qs2: 'open', qe1: 'closed' },
      lesson:
        '先断断路器、再拉隔离开关、最后接地 —— 这个顺序不能颠倒。隔离开关没有灭弧能力，带负荷拉合会在触头间拉出电弧；而接地刀必须在验明确无电压之后才能合，否则就是人为制造接地短路。',
    },
    {
      id: 'restore',
      name: '线路送电（检修转运行）',
      goal: '检修结束，把 QF2 回路恢复送电。',
      initial: { qs1: 'closed', qf1: 'closed', qf2: 'open', qs2: 'open', qe1: 'closed' },
      steps: [
        { dev: 'qe1', to: 'open', text: '拆除接地措施：拉开线路接地刀 QE1' },
        { dev: 'qs2', to: 'closed', text: '合上线路侧隔离开关 QS2' },
        { dev: 'qf2', to: 'closed', text: '合上出线断路器 QF2，向线路送电' },
      ],
      done: { qf2: 'closed', qs2: 'closed', qe1: 'open' },
      lesson:
        '送电顺序与停电完全相反：先拆接地、再合隔离开关、最后合断路器。最要防的是「带接地线送电」—— 接地刀还在合位就合闸，等于直接把电源三相短接。',
    },
    {
      id: 'transfer',
      name: '进线检修（倒至备用进线）',
      goal: '把出线 QF2 的供电从进线 1 倒到进线 2，全过程不允许对负荷停电。',
      initial: { qs1: 'closed', qf1: 'closed', qf2: 'closed', qs2: 'closed', qe1: 'open' },
      steps: [
        { dev: 'qf2', to: 'closed', text: '确认 QF2 在合位（本任务中它始终保持供电）' },
      ],
      done: { qf2: 'closed' },
      lesson:
        '这是「倒闸」这个词的本意：把电从一条路径倒到另一条路径上去，中途不停电。真实操作要先合上备用进线、确认两路并列正常，再断开待停进线，全过程需要值班调度下令。本站只有一条进线，所以这个任务只做演示。',
      demoOnly: true,
    },
  ];

  /* ---------------------------------------------------------------- 状态 --- */

  let task = null;
  let dev = {}; // 设备状态：closed / open
  let log = []; // 操作日志
  let finished = false;
  let stepIdx = 0; // 已按期望顺序完成的步数

  /* ------------------------------------------------------------- 带电计算 --- */

  /** 开关型设备：断开就隔断电流 */
  const SWITCHES = ['breaker', 'disconnector', 'groundswitch'];

  /**
   * 从电源出发做一次广度遍历，得到带电节点集合。
   * 开关只有闭合才能通过；接地刀不参与导电通路（它接的是地，不是负载）。
   */
  function computeLive(state) {
    const live = new Set();
    const q = ['source'];
    live.add('source');
    while (q.length) {
      const cur = q.shift();
      const neighbors = ADJ[cur] || [];
      for (let i = 0; i < neighbors.length; i += 1) {
        const nb = neighbors[i];
        if (live.has(nb)) continue;
        // 接地刀合上时不能当作通路（它把该点接地，不是把电送过去）
        if (NODES[nb] && NODES[nb].role === 'groundswitch') continue;
        // 中间是断开状态的开关，电过不去
        if (SWITCHES.includes((NODES[nb] || {}).role) && state[nb] !== 'closed') continue;
        if (SWITCHES.includes((NODES[cur] || {}).role) && state[cur] !== 'closed') continue;
        live.add(nb);
        q.push(nb);
      }
    }
    return live;
  }

  /* ------------------------------------------------------------- 五防校验 --- */

  /**
   * 判断某一步操作能否执行。只判不执行。
   * 返回 { ok:true } 或 { ok:false, rule, why }，rule 用于在日志里标出踩了哪一防。
   */
  function checkOp(devId, to, state) {
    const node = NODES[devId];
    if (!node) return { ok: false, rule: '—', why: '设备不存在。' };
    const role = node.role;
    const live = computeLive(state);
    const from = state[devId];

    if (from === to) return { ok: false, rule: '—', why: '设备已处于该状态。' };

    // ---- 接地刀 ----
    if (role === 'groundswitch') {
      if (to === 'closed') {
        if (live.has(devId) || live.has('qs2')) {
          return {
            ok: false,
            rule: '防带电合接地刀',
            why: '线路上仍有电，此时合接地刀等于人为制造接地短路。必须先断开断路器与隔离开关，并验明无电压后再合。',
          };
        }
        if (state.qs2 === 'closed') {
          return {
            ok: false,
            rule: '防带电合接地刀',
            why: '出线隔离开关 QS2 仍在合位，线路与电源之间没有明显断开点。要先拉开 QS2。',
          };
        }
      }
      return { ok: true };
    }

    // ---- 隔离开关 ----
    if (role === 'disconnector') {
      if (to === 'open') {
        const mate = node.mate; // 相邻的断路器
        if (mate && state[mate] === 'closed') {
          return {
            ok: false,
            rule: '防带负荷拉隔离开关',
            why: `${NODES[mate].tag} 仍在合位，这条回路上还带着负荷电流。隔离开关没有灭弧能力，带负荷拉开会在触头间产生电弧，可能发展成三相短路并烧伤操作人。必须先断开 ${NODES[mate].tag}。`,
          };
        }
      }
      if (to === 'closed') {
        if (state.qe1 === 'closed') {
          return {
            ok: false,
            rule: '防带接地线送电',
            why: '线路接地刀 QE1 还在合位。带接地线合闸送电会把电源三相直接短接，是最严重的一类误操作。必须先拉开接地刀。',
          };
        }
      }
      return { ok: true };
    }

    // ---- 断路器 ----
    if (role === 'breaker') {
      if (to === 'closed') {
        if (state.qe1 === 'closed' && devId === 'qf2') {
          return {
            ok: false,
            rule: '防带接地线送电',
            why: '线路接地刀 QE1 仍在合位，带接地线送电会造成三相短路。先拉开接地刀再合闸。',
          };
        }
        // 合闸前应确认隔离开关已在合位（否则失去隔离，检修时没有安全措施）
        if (devId === 'qf2' && state.qs2 === 'open') {
          return {
            ok: true,
            warn: 'QS2 处于分位，合上 QF2 后电送不出去（隔离开关未合）。',
          };
        }
      }
      return { ok: true };
    }

    return { ok: false, rule: '—', why: '该设备不可操作（无分合机构）。' };
  }

  /* ---------------------------------------------------------------- 渲染 --- */

  const esc = (s) =>
    String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const $ = (sel) => document.querySelector(sel);

  /** 开关类设备的图形：断路器画矩形加叉，隔离开关画斜开断口，接地刀画斜线加接地 */
  function deviceSvg(node, pos, state, isLive, operable) {
    const { x, y } = pos;
    const role = node.role;
    const closed = state[nodeIdOf(node)] === 'closed';
    const cls = [
      'snode',
      operable ? 'snode--operable' : '',
      isLive ? 'snode--live' : 'snode--dead',
      role === 'groundswitch' && closed ? 'snode--grounded' : '',
    ]
      .filter(Boolean)
      .join(' ');

    const halfW = role === 'bus' ? 46 : NODE_HW;
    const halfH = NODE_HH;

    // 母线不画方框，画一条粗横线
    if (role === 'bus') {
      return `
      <g class="${cls}" data-dev="" transform="translate(${x},${y})">
        <text class="snode__tag" x="0" y="-16" text-anchor="middle">${esc(node.tag || '')}</text>
        <text class="snode__label" x="0" y="34" text-anchor="middle">${esc(node.label)}</text>
      </g>`;
    }

    // 负荷 / 电源：只标字
    if (role === 'source' || role === 'load') {
      return `
      <g class="${cls}">
        <rect class="snode__pill" x="${x - 118}" y="${y - 22}" width="236" height="44" rx="22"/>
        <text class="snode__label snode__label--pill" x="${x}" y="${y + 5}" text-anchor="middle">${esc(
        node.label
      )}</text>
      </g>`;
    }

    // 互感器 / 避雷器 / 变压器：不可操作，只显示带电与否
    if (!operable) {
      return `
      <g class="${cls}">
        <rect class="snode__box" x="${x - halfW}" y="${y - halfH}" width="${halfW * 2}" height="${
        halfH * 2
      }" rx="9"/>
        <text class="snode__tag" x="${x}" y="${y - 3}" text-anchor="middle">${esc(node.tag || '')}</text>
        <text class="snode__label" x="${x}" y="${y + 17}" text-anchor="middle">${esc(node.label)}</text>
      </g>`;
    }

    // 可操作设备：方框 + 内部类型符号 + 状态字。
    // 符号画在方框中央，tag 在顶部、label 在底部、状态字在右上角，互不重叠。
    // 断路器 = 叉（可断开触头），隔离开关 = 斜线（刀闸），接地刀 = 斜线 + 接地短横。
    const stateText = closed ? '合' : '分';
    let glyph = '';
    if (role === 'breaker') {
      glyph = `
        <line class="snode__ink" x1="${x - 12}" y1="${y + 9}" x2="${x + 12}" y2="${y - 5}"/>
        <line class="snode__ink" x1="${x - 12}" y1="${y - 5}" x2="${x + 12}" y2="${y + 9}"/>`;
    } else if (role === 'disconnector') {
      glyph = `
        <line class="snode__ink" x1="${x - 15}" y1="${y + 8}" x2="${x + 15}" y2="${y - 4}"/>`;
    } else {
      glyph = `
        <line class="snode__ink" x1="${x - 15}" y1="${y + 8}" x2="${x + 15}" y2="${y - 4}"/>
        <line class="snode__ink" x1="${x - 8}" y1="${y + 12}" x2="${x + 8}" y2="${y + 12}"/>`;
    }

    return `
    <g class="${cls}" data-dev="${esc(nodeIdOf(node))}" role="button" tabindex="0">
      <rect class="snode__hit" x="${x - halfW}" y="${y - halfH}" width="${halfW * 2}" height="${
      halfH * 2
    }" rx="10"/>
      <text class="snode__tag" x="${x}" y="${y - 10}" text-anchor="middle">${esc(node.tag || '')}</text>
      ${glyph}
      <text class="snode__label" x="${x}" y="${y + 16}" text-anchor="middle">${esc(node.label)}</text>
      <text class="snode__state" x="${x + halfW - 10}" y="${y - halfH + 12}" text-anchor="end">${stateText}</text>
    </g>`;
  }

  // 需要按 id 取状态，节点对象里没存 id，用反查补上
  const ID_BY_NODE = new Map();
  Object.keys(NODES).forEach((id) => ID_BY_NODE.set(NODES[id], id));
  const nodeIdOf = (node) => ID_BY_NODE.get(node) || '';

  function draw() {
    const box = $('#sim-diagram');
    if (!box) return;
    const live = computeLive(dev);
    const parts = [];

    // 母线
    parts.push(
      `<line class="swire swire--bus${live.has('wb') ? ' is-live' : ''}" x1="${BUS.x1}" y1="${BUS.y}" x2="${
        BUS.x2
      }" y2="${BUS.y}"/>`
    );

    // 串联连线：两端都带电才画成带电色
    LINKS.forEach(([a, b]) => {
      const pa = NODES[a];
      const pb = NODES[b];
      if (!pa || !pb) return;
      const on = live.has(a) && live.has(b);
      parts.push(
        `<line class="swire${on ? ' is-live' : ''}" x1="${pa.x}" y1="${pa.y + NODE_HH}" x2="${pb.x}" y2="${
          pb.y - NODE_HH
        }"/>`
      );
    });

    // 母排挂接：从母线落到各支路
    BUS_TAPS.forEach((id) => {
      const p = NODES[id];
      if (!p) return;
      if (id === 'ta1') return; // ta1 是竖直进线，已经在 LINKS 里画过
      const on = live.has(id);
      parts.push(
        `<line class="swire${on ? ' is-live' : ''}" x1="${p.x}" y1="${BUS.y}" x2="${p.x}" y2="${
          p.y - NODE_HH
        }"/>`
      );
    });

    // 接地刀支路：从 qs2 引到 qe1
    parts.push(
      `<line class="swire swire--ground" x1="${NODES.qs2.x + NODE_HW}" y1="${NODES.qs2.y}" x2="${
        NODES.qe1.x - NODE_HW
      }" y2="${NODES.qe1.y}"/>`
    );

    // 固定接地支路
    GROUNDS.forEach((g) => {
      const n = NODES[g.node];
      if (!n) return;
      parts.push(
        `<line class="swire swire--ground" x1="${n.x}" y1="${n.y + NODE_HH}" x2="${n.x}" y2="${g.y}"/>`
      );
      parts.push(groundSvg(n.x, g.y));
    });

    // 接地刀合位时，画一条接地短线表示已接地
    if (dev.qe1 === 'closed') {
      parts.push(
        `<line class="swire swire--ground" x1="${NODES.qe1.x}" y1="${NODES.qe1.y + NODE_HH}" x2="${
          NODES.qe1.x
        }" y2="${NODES.qe1.y + 62}"/>`
      );
      parts.push(groundSvg(NODES.qe1.x, NODES.qe1.y + 62));
    }

    // 节点
    Object.keys(NODES).forEach((id) => {
      const node = NODES[id];
      const operable = ['breaker', 'disconnector', 'groundswitch'].includes(node.role);
      parts.push(deviceSvg(node, node, dev, live.has(id), operable));
    });

    box.innerHTML = `<svg viewBox="0 0 ${WIDTH} ${HEIGHT}" xmlns="http://www.w3.org/2000/svg">${parts.join(
      ''
    )}</svg>`;

    renderStats(live);
  }

  const groundSvg = (x, y) => `
    <line class="swire swire--ground" x1="${x - 26}" y1="${y}" x2="${x + 26}" y2="${y}"/>
    <line class="swire swire--ground" x1="${x - 16}" y1="${y + 9}" x2="${x + 16}" y2="${y + 9}"/>
    <line class="swire swire--ground" x1="${x - 6}" y1="${y + 18}" x2="${x + 6}" y2="${y + 18}"/>`;

  /* ---------------------------------------------------------------- 界面 --- */

  function renderTaskList() {
    const box = $('#sim-tasks');
    if (!box) return;
    box.innerHTML = TASKS.map(
      (t) => `
      <button class="simtask${task && task.id === t.id ? ' is-active' : ''}" data-task="${esc(t.id)}">
        <b>${esc(t.name)}</b>
        <span>${esc(t.goal)}</span>
      </button>`
    ).join('');
  }

  function renderStats(live) {
    const box = $('#sim-stats');
    if (!box) return;
    const count = (role) =>
      Object.keys(NODES).filter(
        (id) => NODES[id].role === role && ['breaker', 'disconnector', 'groundswitch'].includes(role)
      ).length;
    let closedN = 0;
    let grounded = 0;
    Object.keys(dev).forEach((id) => {
      if (dev[id] === 'closed' && NODES[id] && NODES[id].role === 'groundswitch') grounded += 1;
      else if (dev[id] === 'closed') closedN += 1;
    });
    box.innerHTML = `
      <div class="simstat"><span>回路带电</span><b class="${live.has('load') ? 'is-live' : ''}">${
      live.has('load') ? '有电' : '无电'
    }</b></div>
      <div class="simstat"><span>处于合位</span><b>${closedN}</b></div>
      <div class="simstat"><span>接地刀</span><b class="${grounded ? 'is-ground' : ''}">${
      grounded ? '已接地' : '未接地'
    }</b></div>`;
  }

  function renderLog() {
    const box = $('#sim-log');
    if (!box) return;
    if (!log.length) {
      box.innerHTML = '<p class="simlog__empty">还没有操作。点击图中带方框的设备即可操作。</p>';
      return;
    }
    box.innerHTML = log
      .map(
        (l) => `
      <div class="simlog__item ${l.ok ? 'is-ok' : 'is-bad'}">
        <span class="simlog__no">${l.n}</span>
        <div>
          <b>${esc(l.text)}</b>
          ${l.why ? `<p>${esc(l.why)}</p>` : ''}
          ${l.rule ? `<em>${esc(l.rule)}</em>` : ''}
        </div>
      </div>`
      )
      .join('');
    box.scrollTop = box.scrollHeight;
  }

  function renderProgress() {
    const box = $('#sim-progress');
    if (!box) return;
    if (!task) {
      box.textContent = '';
      return;
    }
    if (task.demoOnly) {
      box.innerHTML = '<span class="simprog simprog--demo">演示任务</span>';
      return;
    }
    const total = task.steps.length;
    const pct = total ? Math.round((stepIdx / total) * 100) : 0;
    box.innerHTML = `
      <span class="simprog">已完成 <b>${stepIdx}</b> / ${total} 步</span>
      <span class="simprog__bar"><i style="width:${pct}%"></i></span>
      ${finished ? '<span class="simprog simprog--done">任务完成</span>' : ''}`;
  }

  /* ---------------------------------------------------------------- 操作 --- */

  function applyOp(devId, to, opts) {
    const silent = opts && opts.silent;
    const res = checkOp(devId, to, dev);
    const node = NODES[devId];
    const toText = to === 'closed' ? '合上' : '拉开';
    const label = `${toText}${node.tag || ''} ${node.label}`;

    if (!res.ok) {
      if (!silent) {
        log.push({ n: log.length + 1, text: label, ok: false, why: res.why, rule: res.rule });
        renderLog();
        flash(res.rule, res.why);
      }
      return false;
    }

    dev[devId] = to;
    if (!silent) {
      log.push({ n: log.length + 1, text: label, ok: true, why: res.warn || '' });
      renderLog();

      // 顺带核对是否按期望顺序走
      const step = task && task.steps ? task.steps[stepIdx] : null;
      if (step && step.dev === devId && step.to === to) {
        stepIdx += 1;
        checkFinish();
      } else if (step) {
        flash(
          '顺序提示',
          `这一步是可以做的，但当前任务更推荐先「${task.steps[stepIdx].text}」。顺序不影响安全性时不算错，但真实操作票是按顺序执行的。`
        );
      }
    }
    draw();
    renderProgress();
    return true;
  }

  function checkFinish() {
    if (!task || !task.done) return;
    const ok = Object.keys(task.done).every((k) => dev[k] === task.done[k]);
    if (ok && !finished) {
      finished = true;
      log.push({
        n: log.length + 1,
        text: '✓ 任务完成：' + task.name,
        ok: true,
        why: task.lesson,
      });
      renderLog();
    }
  }

  function flash(title, body) {
    const box = $('#sim-tip');
    if (!box) return;
    box.innerHTML = `<b>${esc(title)}</b><p>${esc(body)}</p>`;
    box.classList.remove('is-hidden');
    clearTimeout(flash._t);
    flash._t = setTimeout(() => box.classList.add('is-hidden'), 9000);
  }

  function loadTask(id) {
    const t = TASKS.filter((x) => x.id === id)[0] || TASKS[0];
    task = t;
    dev = Object.assign({}, t.initial);
    log = [];
    finished = false;
    stepIdx = 0;
    renderTaskList();
    renderLog();
    renderProgress();
    const nameEl = $('#sim-task-name');
    const goalEl = $('#sim-task-goal');
    if (nameEl) nameEl.textContent = t.name;
    if (goalEl) goalEl.textContent = t.goal;
    draw();
  }

  /* ---------------------------------------------------------------- 绑定 --- */

  function setupSimulation() {
    const box = $('#sim-diagram');
    if (!box || box.dataset.bound) return;
    box.dataset.bound = '1';

    box.addEventListener('click', (e) => {
      const g = e.target.closest('[data-dev]');
      if (!g) return;
      const id = g.getAttribute('data-dev');
      if (!id || !NODES[id]) return;
      const operable = ['breaker', 'disconnector', 'groundswitch'].includes(NODES[id].role);
      if (!operable) {
        flash('不可操作', `${NODES[id].label} 没有分合机构，只用来显示状态。`);
        return;
      }
      applyOp(id, dev[id] === 'closed' ? 'open' : 'closed');
    });

    const tasks = $('#sim-tasks');
    if (tasks) {
      tasks.addEventListener('click', (e) => {
        const b = e.target.closest('[data-task]');
        if (b) loadTask(b.getAttribute('data-task'));
      });
    }

    const reset = $('#sim-reset');
    if (reset) reset.addEventListener('click', () => loadTask(task ? task.id : TASKS[0].id));

    const hint = $('#sim-hint');
    if (hint) {
      hint.addEventListener('click', () => {
        if (!task) return;
        const step = task.steps[stepIdx];
        if (!step) {
          flash('没有下一步', '这个任务的步骤已经走完了。');
          return;
        }
        flash('下一步提示', step.text);
      });
    }

    loadTask(TASKS[0].id);
  }

  // app.js 在启动完成后调用
  window.setupSimulation = setupSimulation;
})();
