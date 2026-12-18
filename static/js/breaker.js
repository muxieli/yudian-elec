/* ========================================================================== *
 *  断路器分合闸仿真
 *
 *  与旁边的倒闸仿真（考"操作顺序"）不同，这里考的是"断路器本身怎么动作"：
 *    · 合闸 —— 合闸线圈得电，已储能的合闸弹簧释能，动触头快速闭合；
 *    · 分闸 —— 分闸线圈（或保护出口）动作，锁扣脱开，触头分离、拉弧、熄弧；
 *    · 跳闸 —— 过流保护动作，断路器自行断开，并进入"未复归"闭锁。
 *
 *  三条刻意保留的规则，是现场最容易出事的地方：
 *    1. 弹簧未储能就合不上闸 —— 弹簧机构没有能量就带不动触头；
 *    2. 保护跳闸后不复归就合不上闸 —— 防止把电送到还没排除的故障上；
 *    3. 接地刀闸在合位时严禁合闸 —— 五防之一，等于把电源直接短路到地。
 *
 *  违规操作不静默失败，而是把原因讲清楚：教学要的就是这一步的"为什么"。
 *
 *  自成一个文件，不依赖 app.js —— 与 sim.js 同样的做法：用普通 script 先于
 *  module 执行，保证 app.js 启动时 window.setupBreakerSim 已经就位。
 * ========================================================================== */

(() => {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const ENT = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ENT[c]);

  /* ------------------------------------------------------------ 状态 --- */

  const st = {
    qf: 'open', // open | closed
    spring: true, // 合闸弹簧已储能
    qe: 'open', // 线路接地刀闸 open | closed
    fault: false, // 线路存在短路故障
    tripped: false, // 保护跳闸闭锁（需复归）
    arc: false, // 触头电弧（分闸 / 跳闸瞬间）
  };

  const INIT = { qf: 'open', spring: true, qe: 'open', fault: false, tripped: false, arc: false };

  let log = [];
  let seq = 0;
  let anim = null; // 'close' | 'open' —— 触发一次触头滑动动画
  let arcTimer = null;

  const isClosed = () => st.qf === 'closed';

  /* ------------------------------------------------------------ 版面 --- */

  const W = 1000;
  const H = 604;

  const Y = 78; // 主回路水平线
  const XS = { src: 96, qs: 268, qf: 470, ta: 664, load: 880 };

  // 剖视外壳
  const BOX = { x: 258, y: 214, w: 484, h: 352 };

  // 触头：静触头固定；动触头画在"分位"，合闸时整组左移 CONTACT_GAP 贴住静触头
  const GAP = 34;
  const CY = 376; // 触头中心线
  const FIX_X = 356; // 静触头左端
  const FIX_W = 46;
  const MOV_W = 46;
  const MOV_X0 = FIX_X + FIX_W + GAP; // 动触头分位左端 = 436

  /* ------------------------------------------------------------ 规则 --- */

  /**
   * 只判断"这一步能不能做"，不改状态 —— 与 sim.js 的 checkOp 同一套思路：
   * 判断与执行分开，任何一步都能被单独验证，不会出现"状态改了但图没跟上"。
   */
  function checkOp(kind) {
    if (kind === 'close') {
      if (st.tripped)
        return {
          ok: false,
          reason:
            '断路器已由保护动作跳闸，合闸回路被闭锁。必须先复归，并查明跳闸原因、排除故障后再送电 —— 否则等于把电送到故障点上。',
        };
      if (isClosed())
        return {
          ok: false,
          reason:
            '断路器已在合位。控制回路装有防跳继电器，合闸脉冲不会重复作用于合闸线圈，避免断路器反复"跳跃"合闸。',
        };
      if (!st.spring)
        return {
          ok: false,
          reason:
            '合闸弹簧未储能。弹簧操动机构靠弹簧释能带动触头闭合 —— 触头闭合速度与人的操作力无关，没有储能就带不动。',
        };
      if (st.qe === 'closed')
        return {
          ok: false,
          reason: '线路接地刀闸在合位，严禁带接地线合闸（五防之一）。此时合闸等于把电源经接地刀直接短路。',
        };
      return { ok: true };
    }

    if (kind === 'open') {
      if (!isClosed()) return { ok: false, reason: '断路器已在分位，无需分闸。' };
      return { ok: true };
    }

    if (kind === 'charge') {
      if (st.spring) return { ok: false, reason: '合闸弹簧已储能，无需重复储能。' };
      return { ok: true };
    }

    if (kind === 'release') {
      if (!st.tripped) return { ok: false, reason: '断路器没有跳闸闭锁，不需要复归。' };
      return { ok: true };
    }

    if (kind === 'fault') {
      if (st.fault) return { ok: false, reason: '线路故障尚未排除，先排除故障再演练。' };
      return { ok: true };
    }

    if (kind === 'clear') {
      if (!st.fault) return { ok: false, reason: '线路没有故障。' };
      return { ok: true };
    }

    if (kind === 'earth') {
      if (isClosed())
        return { ok: false, reason: '断路器在合位，线路带电，严禁带电合接地刀闸（五防）。必须先分闸。' };
      return { ok: true };
    }

    return { ok: true };
  }

  /* ---------------------------------------------------------- 执行 --- */

  function pushLog(title, text, bad) {
    seq += 1;
    log.push({ no: seq, title, text, bad: !!bad });
    renderLog();
  }

  function applyOp(kind) {
    const chk = checkOp(kind);
    if (!chk.ok) {
      pushLog('操作被拒绝', chk.reason, true);
      renderAll();
      return;
    }

    if (kind === 'close') {
      st.qf = 'closed';
      st.spring = false; // 合闸把弹簧的能量用掉了
      anim = 'close';
      if (st.fault) {
        // 合闸于故障：过流保护瞬时动作跳闸
        st.qf = 'open';
        st.tripped = true;
        st.arc = true;
        anim = 'open';
        pushLog(
          '合闸于故障，保护跳闸',
          '触头刚闭合就遇到短路电流，过流保护瞬时动作 → 分闸线圈得电 → 触头分离并拉弧。断路器跳闸后进入"未复归"闭锁，合闸回路被断开。',
          true
        );
        scheduleArc();
      } else {
        pushLog(
          '合闸成功',
          '合闸线圈得电 → 锁扣脱开 → 合闸弹簧释能 → 动触头快速闭合，主回路接通，负荷带电。合闸后弹簧能量已释放，再次合闸前需要重新储能。',
          false
        );
      }
    } else if (kind === 'open') {
      st.qf = 'open';
      st.arc = true;
      anim = 'open';
      scheduleArc();
      pushLog(
        '分闸成功',
        '分闸线圈得电 → 锁扣脱开 → 触头在分闸弹簧作用下分离。触头分离的瞬间，接触电阻骤增、间隙被击穿，产生电弧；电弧进入灭弧室后被栅片分割冷却，在电流过零时熄灭。',
        false
      );
    } else if (kind === 'charge') {
      st.spring = true;
      pushLog(
        '弹簧已储能',
        '储能电机带动棘轮把合闸弹簧压缩到储能位置，由锁扣保持住。此时合闸回路才具备动作条件。',
        false
      );
    } else if (kind === 'release') {
      st.tripped = false;
      pushLog(
        '已复归',
        '跳闸指示与闭锁解除，合闸回路恢复。注意：复归只解除闭锁，不消除故障本身 —— 故障没排除就合闸，还会再跳。',
        false
      );
    } else if (kind === 'fault') {
      st.fault = true;
      if (isClosed()) {
        st.qf = 'open';
        st.tripped = true;
        st.arc = true;
        anim = 'open';
        scheduleArc();
        pushLog(
          '线路短路，保护动作跳闸',
          '短路电流远大于额定电流，过流保护按整定值瞬时动作 → 断路器跳闸。这就是断路器最核心的职责：在毫秒级切断故障电流。',
          true
        );
      } else {
        pushLog(
          '线路已设置短路故障',
          '故障已存在但断路器在分位，回路没有电流，保护不会动作。此时如果合闸，会立刻合闸于故障并被跳开 —— 可以试一下。',
          false
        );
      }
    } else if (kind === 'clear') {
      st.fault = false;
      pushLog('故障已排除', '线路恢复正常。若断路器处于跳闸闭锁状态，还需复归后才能合闸。', false);
    } else if (kind === 'earth') {
      st.qe = st.qe === 'closed' ? 'open' : 'closed';
      pushLog(
        st.qe === 'closed' ? '合上接地刀闸' : '拉开接地刀闸',
        st.qe === 'closed'
          ? '线路已三相短路接地并锁定，具备检修条件。此时断路器严禁合闸（五防闭锁）。'
          : '接地刀闸已拉开，线路具备送电条件（若断路器未处于跳闸闭锁且弹簧已储能）。',
        false
      );
    } else if (kind === 'reset') {
      Object.assign(st, INIT);
      log = [];
      seq = 0;
      anim = null;
    }

    renderAll();
  }

  // 电弧只出现一小会儿：拉弧 → 熄弧，之后重绘把它去掉
  function scheduleArc() {
    clearTimeout(arcTimer);
    arcTimer = setTimeout(() => {
      st.arc = false;
      renderAll();
    }, 700);
  }

  /* ---------------------------------------------------------- 绘图 --- */

  const wire = (x1, y1, x2, y2, live) =>
    `<line class="swire${live ? ' is-live' : ''}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;

  const label = (x, y, text, cls) =>
    `<text class="${cls || 'bk-t'}" x="${x}" y="${y}" text-anchor="middle">${esc(text)}</text>`;

  // 主回路：电源 → 隔离开关 → 断路器 → 电流互感器 → 负荷
  function mainCircuit() {
    const p = [];
    const downstream = isClosed(); // 断路器下游是否带电

    // 导线分段：断路器上游始终带电，下游只有合闸后才带电
    p.push(wire(XS.src + 22, Y, XS.qs - 26, Y, true));
    p.push(wire(XS.qs + 26, Y, XS.qf - 32, Y, true));
    p.push(wire(XS.qf + 32, Y, XS.ta - 20, Y, downstream));
    p.push(wire(XS.ta + 20, Y, XS.load - 24, Y, downstream));

    // 电源
    p.push(`<circle class="bk-dev" cx="${XS.src}" cy="${Y}" r="22"/>`);
    p.push(`<path class="bk-glyph" d="M${XS.src - 11} ${Y} q5.5 -9 11 0 t11 0" />`);
    p.push(label(XS.src, Y + 48, '电源 10kV'));

    // 隔离开关 QS（固定合位，只作陪衬）
    p.push(`<g class="bk-node"><line class="bk-glyph" x1="${XS.qs - 24}" y1="${Y}" x2="${XS.qs + 24}" y2="${Y}"/>`);
    p.push(`<line class="bk-glyph" x1="${XS.qs - 20}" y1="${Y - 2}" x2="${XS.qs + 16}" y2="${Y - 26}"/></g>`);
    p.push(`<circle class="bk-pin" cx="${XS.qs - 20}" cy="${Y}" r="3"/>`);
    p.push(`<circle class="bk-pin" cx="${XS.qs + 20}" cy="${Y}" r="3"/>`);
    p.push(label(XS.qs, Y + 48, 'QS 隔离开关'));

    // 断路器 QF：合闸时方框内接通，分闸时断开
    const on = isClosed();
    p.push(
      `<rect class="bk-qf${on ? ' is-on' : ''}" x="${XS.qf - 30}" y="${Y - 17}" width="60" height="34" rx="4"/>`
    );
    p.push(
      on
        ? `<line class="bk-qf-bar" x1="${XS.qf}" y1="${Y - 17}" x2="${XS.qf}" y2="${Y + 17}"/>`
        : `<line class="bk-qf-bar" x1="${XS.qf - 14}" y1="${Y + 12}" x2="${XS.qf + 12}" y2="${Y - 13}"/>`
    );
    p.push(label(XS.qf, Y + 48, 'QF 断路器'));

    // 电流互感器 TA
    p.push(`<circle class="bk-dev" cx="${XS.ta}" cy="${Y}" r="20"/>`);
    p.push(`<line class="bk-glyph" x1="${XS.ta - 9}" y1="${Y}" x2="${XS.ta + 9}" y2="${Y}"/>`);
    p.push(label(XS.ta, Y + 48, 'TA 电流互感器'));

    // 负荷
    p.push(
      `<rect class="bk-dev${downstream ? ' is-live' : ''}" x="${XS.load - 22}" y="${Y - 16}" width="44" height="32" rx="3"/>`
    );
    p.push(`<path class="bk-glyph" d="M${XS.load - 30} ${Y + 26} v10 h60 v-10"/>`);
    p.push(label(XS.load, Y + 52, downstream ? '负荷（带电）' : '负荷（失电）'));

    // 接地刀闸（挂在线路侧）
    const eg = st.qe === 'closed';
    p.push(
      `<line class="swire swire--ground" x1="${XS.load - 22}" y1="${Y + 16}" x2="${XS.load - 90}" y2="${Y + 16}"/>`
    );
    p.push(
      `<line class="swire swire--ground" x1="${XS.load - 90}" y1="${Y + 16}" x2="${XS.load - 90}" y2="${Y + 60}"/>`
    );
    p.push(
      eg
        ? `<line class="bk-qf-bar" x1="${XS.load - 90}" y1="${Y + 16}" x2="${XS.load - 90}" y2="${Y + 58}"/>`
        : `<line class="bk-qf-bar" x1="${XS.load - 84}" y1="${Y + 56}" x2="${XS.load - 96}" y2="${Y + 20}"/>`
    );
    p.push(
      `<line class="swire swire--ground" x1="${XS.load - 114}" y1="${Y + 60}" x2="${XS.load - 66}" y2="${Y + 60}"/>`
    );
    p.push(
      `<line class="swire swire--ground" x1="${XS.load - 104}" y1="${Y + 69}" x2="${XS.load - 76}" y2="${Y + 69}"/>`
    );
    p.push(label(XS.load - 90, Y + 90, eg ? 'QE 接地刀（合）' : 'QE 接地刀（分）'));

    return p.join('');
  }

  // 灭弧室栅片
  function arcChute() {
    const p = [];
    p.push(
      `<rect class="bk-chute" x="330" y="252" width="240" height="76" rx="5"/>`
    );
    for (let i = 0; i < 7; i += 1) {
      const x = 348 + i * 30;
      p.push(`<line class="bk-plate" x1="${x}" y1="262" x2="${x}" y2="318"/>`);
    }
    p.push(label(450, 244, '灭弧室（栅片分割电弧）', 'bk-t bk-t--dim'));
    return p.join('');
  }

  // 触头系统：静触头固定，动触头整组可平移（合闸动画作用在 .bk-mov 上）
  function contacts() {
    const p = [];
    const shift = isClosed() ? -GAP : 0;
    const animCls = anim === 'close' ? ' bk-anim-close' : anim === 'open' ? ' bk-anim-open' : '';

    // 静触头（接电源侧引线，向上进灭弧室）
    p.push(`<rect class="bk-contact" x="${FIX_X}" y="${CY - 9}" width="${FIX_W}" height="18" rx="3"/>`);
    p.push(`<line class="swire" x1="${FIX_X + 8}" y1="${CY}" x2="${FIX_X + 8}" y2="${BOX.y + 18}"/>`);
    p.push(label(FIX_X + 22, CY + 42, '静触头', 'bk-t bk-t--dim'));

    // 动触头（分位基准在 MOV_X0，合闸时左移 GAP 贴住静触头）
    p.push(
      `<g class="bk-mov${animCls}" style="transform:translateX(${shift}px)">`
    );
    p.push(`<rect class="bk-contact is-mov" x="${MOV_X0}" y="${CY - 9}" width="${MOV_W}" height="18" rx="3"/>`);
    // 触头连杆：动触头 → 操动机构
    p.push(`<line class="bk-rod" x1="${MOV_X0 + MOV_W - 8}" y1="${CY + 9}" x2="${MOV_X0 + MOV_W - 8}" y2="446"/>`);
    p.push(label(MOV_X0 + 24, CY + 42, '动触头', 'bk-t bk-t--dim'));
    p.push('</g>');

    // 触头间隙里的电弧
    if (st.arc) {
      const x1 = FIX_X + FIX_W;
      const x2 = x1 + GAP;
      const pts = [];
      for (let i = 0; i <= 6; i += 1) {
        const t = i / 6;
        pts.push(`${(x1 + (x2 - x1) * t).toFixed(1)},${(CY + (i % 2 ? -9 : 9)).toFixed(1)}`);
      }
      p.push(`<polyline class="bkarc" points="${pts.join(' ')}"/>`);
    }

    return p.join('');
  }

  // 操动机构：合闸线圈、分闸线圈、储能弹簧
  function mechanism() {
    const p = [];
    p.push(`<rect class="bk-mech" x="404" y="446" width="196" height="72" rx="6"/>`);
    p.push(`<rect class="bk-coil" x="418" y="462" width="72" height="40" rx="4"/>`);
    p.push(label(454, 458, '合闸线圈', 'bk-t bk-t--dim'));
    p.push(`<rect class="bk-coil" x="514" y="462" width="72" height="40" rx="4"/>`);
    p.push(label(550, 458, '分闸线圈', 'bk-t bk-t--dim'));

    // 储能弹簧：储能时压缩（圈密），释能后伸展（圈疏）
    const y0 = 534;
    const step = st.spring ? 11 : 17;
    const amp = st.spring ? 7 : 11;
    const pts = [];
    for (let i = 0; i <= 10; i += 1) {
      pts.push(`${(430 + i * step).toFixed(1)},${(y0 + (i % 2 ? -amp : amp)).toFixed(1)}`);
    }
    p.push(`<polyline class="bk-spring${st.spring ? ' is-charged' : ''}" points="${pts.join(' ')}"/>`);
    p.push(label(540, y0 + 6, st.spring ? '合闸弹簧：已储能' : '合闸弹簧：已释能', 'bk-t bk-t--dim'));

    return p.join('');
  }

  function draw() {
    const box = $('#bk-diagram');
    if (!box) return;

    const parts = [];
    parts.push(`<text class="bk-t bk-t--head" x="${W / 2}" y="34" text-anchor="middle">主回路单线图</text>`);
    parts.push(mainCircuit());

    // 剖视外壳与标题
    parts.push(
      `<text class="bk-t bk-t--head" x="${W / 2}" y="196" text-anchor="middle">断路器本体结构（剖视）</text>`
    );
    parts.push(`<rect class="bk-box" x="${BOX.x}" y="${BOX.y}" width="${BOX.w}" height="${BOX.h}" rx="12"/>`);
    parts.push(arcChute());
    parts.push(contacts());
    parts.push(mechanism());

    // 剖视图里的引线：进出线端子
    parts.push(`<line class="swire" x1="${BOX.x}" y1="${BOX.y + 18}" x2="${BOX.x + 42}" y2="${BOX.y + 18}"/>`);
    parts.push(label(BOX.x + 4, BOX.y + 12, '进线', 'bk-t bk-t--dim'));

    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">${parts.join('')}</svg>`;
    anim = null; // 动画只播一次，重绘后不再带 anim 类
  }

  /* ---------------------------------------------------------- 面板 --- */

  const OPS = [
    { kind: 'close', name: '合闸', hint: '合闸线圈得电，弹簧释能带动触头闭合' },
    { kind: 'open', name: '分闸', hint: '分闸线圈得电，触头分离并熄弧' },
    { kind: 'charge', name: '弹簧储能', hint: '储能电机压缩合闸弹簧并锁住' },
    { kind: 'release', name: '复归', hint: '解除保护跳闸闭锁' },
    { kind: 'fault', name: '模拟短路故障', hint: '线路短路，保护应立即动作' },
    { kind: 'clear', name: '排除故障', hint: '故障处理完毕，线路恢复' },
    { kind: 'earth', name: '接地刀闸分 / 合', hint: '检修时装设或拆除接地线' },
    { kind: 'reset', name: '复位全部', hint: '回到初始状态' },
  ];

  function renderOps() {
    const box = $('#bk-ops');
    if (!box) return;
    box.innerHTML = OPS.map(
      (o) => `
      <button class="bkops__btn" type="button" data-op="${o.kind}">
        <b>${esc(o.name)}</b>
        <span>${esc(o.hint)}</span>
      </button>`
    ).join('');
  }

  const led = (on, cls) => `<i class="bkled ${on ? `is-on ${cls}` : ''}"></i>`;

  function renderState() {
    const box = $('#bk-state');
    if (!box) return;

    const rows = [
      ['断路器位置', isClosed() ? '合闸（接通）' : '分闸（断开）', isClosed(), isClosed() ? 'is-red' : 'is-green'],
      ['合闸弹簧', st.spring ? '已储能' : '已释能', st.spring, 'is-amber'],
      ['保护闭锁', st.tripped ? '跳闸未复归' : '正常', st.tripped, 'is-red'],
      ['接地刀闸', st.qe === 'closed' ? '合位（已接地）' : '分位', st.qe === 'closed', 'is-amber'],
      ['线路故障', st.fault ? '短路故障存在' : '正常', st.fault, 'is-red'],
    ];

    const note = explain();

    box.innerHTML = `
      <div class="bkstat">
        ${rows
          .map(
            ([k, v, on, cls]) =>
              `<div class="bkstat__row"><span>${led(on, cls)}${esc(k)}</span><b>${esc(v)}</b></div>`
          )
          .join('')}
      </div>
      <div class="bknote"><h4>现在发生了什么</h4><p>${esc(note)}</p></div>`;
  }

  // 按当前状态讲原理 —— 学生看灯之外，最需要的是这句话
  function explain() {
    if (st.tripped)
      return '断路器被保护跳开，处于"未复归"状态，合闸回路已被闭锁。这是有意的：不查明并排除故障就不许再送电。先点「排除故障」，再点「复归」，然后「弹簧储能」，最后才能「合闸」。';
    if (!isClosed() && st.qe === 'closed')
      return '接地刀闸在合位，线路已三相接地。此时合闸会造成带接地线合闸的恶性事故，五防闭锁会挡住这一步。检修完毕应先拉开接地刀闸。';
    if (!isClosed() && !st.spring)
      return '断路器在分位，但合闸弹簧已释能（上次合闸用掉了）。弹簧机构必须先储能才能合闸 —— 这是弹簧操动机构与手动机构最大的区别。';
    if (!isClosed() && st.fault)
      return '断路器在分位，线路上预置了短路故障。因为回路没有电流，保护不会动作。试着合闸看看：触头一闭合就会合闸于故障，被保护瞬时跳开。';
    if (!isClosed())
      return '断路器在分位，主回路断开，负荷失电，合闸弹簧已储能 —— 合闸条件具备。点「合闸」：合闸线圈得电，锁扣脱开，弹簧释能，动触头快速闭合。';
    return '断路器在合位，主回路接通，负荷带电。合闸回路此时被防跳继电器闭锁，重复合闸不会再次动作。点「分闸」或「模拟短路故障」看它怎么断开。';
  }

  function renderLog() {
    const box = $('#bk-log');
    if (!box) return;
    if (!log.length) {
      box.innerHTML = '<p class="simlog__empty">还没有操作。点左侧按钮开始。</p>';
      return;
    }
    box.innerHTML = log
      .slice()
      .reverse()
      .map(
        (l) => `
      <div class="simlog__item${l.bad ? ' is-bad' : ' is-ok'}">
        <span class="simlog__no">${l.no}</span>
        <div><b>${esc(l.title)}</b><p>${esc(l.text)}</p></div>
      </div>`
      )
      .join('');
  }

  function renderStats() {
    const box = $('#bk-stats');
    if (!box) return;
    box.innerHTML = `
      <div class="simstat"><span>断路器</span><b class="${isClosed() ? 'is-live' : ''}">${
      isClosed() ? '合闸' : '分闸'
    }</b></div>
      <div class="simstat"><span>负荷</span><b class="${isClosed() ? 'is-live' : ''}">${
      isClosed() ? '带电' : '失电'
    }</b></div>
      <div class="simstat"><span>合闸弹簧</span><b>${st.spring ? '已储能' : '已释能'}</b></div>
      <div class="simstat"><span>保护</span><b class="${st.tripped ? 'is-live' : ''}">${
      st.tripped ? '跳闸未复归' : '正常'
    }</b></div>`;
  }

  function renderAll() {
    draw();
    renderState();
    renderStats();
  }

  /* ---------------------------------------------------------- 绑定 --- */

  function setupBreakerSim() {
    const ops = $('#bk-ops');
    if (!ops || ops.dataset.bound) return;
    ops.dataset.bound = '1';

    renderOps();
    renderAll();
    renderLog();

    ops.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-op]');
      if (!btn) return;
      applyOp(btn.getAttribute('data-op'));
    });
  }

  window.setupBreakerSim = setupBreakerSim;
})();
