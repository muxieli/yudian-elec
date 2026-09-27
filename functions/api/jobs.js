/* 招聘信息栏 —— 公开接口（Cloudflare Pages Function + D1）
 *
 * 设计上刻意不做用户账号：
 *   投稿一律先落成 pending，由工作室人工核实后再放行；
 *   投稿人必须留一个手机号（secret_phone），但它只给管理端看，
 *   任何公开接口都不返回 —— 这是"匿名发布"与"出了问题能追到人"的折中。
 *
 * 两个接口：
 *   GET  /api/jobs   公开列表：只给"已通过且未过期"的
 *   POST /api/jobs   投稿：校验 → 限流 → 写入 pending
 */

// 供求信息的类型。用两字短标签，筛选按钮才排得整齐；
// "其他"兜底，避免投稿人选不到合适的分类就放弃。
const CATEGORIES = ['招聘', '求职', '供应', '求购', '合作', '二手', '其他'];

/** 同一个 IP 每小时最多投几条 —— 没有这道闸，开放表单几天后就会被灌满 */
const RATE_LIMIT_PER_HOUR = 3;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });

const nowIso = () => new Date().toISOString();

const clean = (v, max = 500) => String(v == null ? '' : v).trim().slice(0, max);

export async function onRequestGet({ env }) {
  try {
    // 刻意不给 contact（发布者的对外联系方式）：访客一律经工作室对接，
    // 既避免发布者被骚扰，也避免有人对着一条未核实的信息直接打款。
    // secret_phone 从来就不出现在这里，现在 contact 也一样。
    const rows = await env.JOBS_DB.prepare(
      `SELECT id, title, company, city, category, salary, headcount, description,
              publish_at, expire_at, created_at
         FROM jobs
        WHERE status = 'approved' AND (expire_at IS NULL OR expire_at > ?1)
        ORDER BY created_at DESC
        LIMIT 100`
    )
      .bind(nowIso())
      .all();
    const items = rows.results || [];
    return json({ count: items.length, items, categories: CATEGORIES });
  } catch (err) {
    // 数据库没绑好时返回空列表而不是 500：页面上少几条招聘，比整页报错好
    return json({ count: 0, items: [], categories: CATEGORIES, error: String(err) });
  }
}

export async function onRequestPost({ request, env }) {
  let body;
  try {
    body = await request.json();
  } catch (err) {
    return json({ error: 'bad_request', message: '提交内容格式不对' }, 400);
  }

  // 蜜罐：表单里这个字段对人是隐藏的，机器人会老老实实填上
  if (clean(body.website, 60)) {
    return json({ ok: true, id: 0 }); // 假装成功，别让机器人知道被拦了
  }

  const title = clean(body.title, 60);
  const description = clean(body.description, 2000);
  const secretPhone = clean(body.secretPhone, 20);
  const category = CATEGORIES.includes(clean(body.category, 10)) ? clean(body.category, 10) : '其他';

  if (title.length < 2) return json({ error: 'invalid', message: '职位名称太短' }, 400);
  if (description.length < 10) return json({ error: 'invalid', message: '岗位要求请写详细一点（至少 10 个字）' }, 400);
  if (!/^1[3-9]\d{9}$/.test(secretPhone)) {
    return json({ error: 'invalid', message: '请填一个 11 位的手机号（仅工作室可见）' }, 400);
  }

  const ip = request.headers.get('cf-connecting-ip') || '';
  const hourAgo = new Date(Date.now() - 3600 * 1000).toISOString();

  try {
    const hit = await env.JOBS_DB.prepare(
      'SELECT COUNT(*) AS n FROM jobs WHERE ip = ?1 AND created_at > ?2'
    )
      .bind(ip, hourAgo)
      .first();
    if (hit && hit.n >= RATE_LIMIT_PER_HOUR) {
      return json({ error: 'rate_limited', message: '提交太频繁，请过一小时再试' }, 429);
    }

    const res = await env.JOBS_DB.prepare(
      `INSERT INTO jobs (title, company, city, category, salary, headcount, description,
                         contact, secret_phone, status, created_at, ip)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'pending', ?10, ?11)`
    )
      .bind(
        title,
        clean(body.company, 60),
        clean(body.city, 40),
        category,
        clean(body.salary, 40),
        clean(body.headcount, 20),
        description,
        clean(body.contact, 80),
        secretPhone,
        nowIso(),
        ip
      )
      .run();

    return json({ ok: true, id: res.meta ? res.meta.last_row_id : 0 });
  } catch (err) {
    return json({ error: 'server_error', message: '提交失败，请稍后再试' }, 500);
  }
}
