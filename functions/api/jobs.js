/* 发布信息栏 —— 公开接口（Cloudflare Pages Function + D1）
 *
 * 设计上刻意不做用户账号，也不需要登录：
 *   任何人都可以匿名发布，联系方式选填（留空即完全匿名）；
 *   提交后立即落成 approved 并展示（先发后删），管理员看到违规内容再删除。
 *   开放的只是发帖，把关放在事后 —— 靠人工 + 限流兜住。
 *
 * 两个接口：
 *   GET  /api/jobs   公开列表：只给"已展示且未过期"的
 *   POST /api/jobs   发布：校验 → 限流 → 直接 approved 展示
 */

// 信息的类型。用两字短标签，筛选按钮才排得整齐；
// "其他"兜底，避免发布人选不到合适的分类就放弃。
const CATEGORIES = ['招聘', '求职', '供应', '求购', '合作', '二手', '其他'];

/** 同一个 IP 每小时最多发几条 —— 先发后删的开放表单，靠这道闸挡住灌水 */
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
    // contact 是发布者选填的联系方式：填了就对外显示，留空即完全匿名。
    // 先发后删的模式下不再收集"只给管理端看"的手机号，所以这里也没有该字段。
    const rows = await env.JOBS_DB.prepare(
      `SELECT id, title, company, city, category, salary, headcount, description,
              contact, publish_at, expire_at, created_at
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
    // 数据库没绑好时返回空列表而不是 500：页面上少几条信息，比整页报错好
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
  const category = CATEGORIES.includes(clean(body.category, 10)) ? clean(body.category, 10) : '其他';

  if (title.length < 2) return json({ error: 'invalid', message: '标题太短' }, 400);
  if (description.length < 10) {
    return json({ error: 'invalid', message: '详细说明请写详细一点（至少 10 个字）' }, 400);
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
      return json({ error: 'rate_limited', message: '发布太频繁，请过一小时再试' }, 429);
    }

    // 先发后删：直接写成 approved 并记发布时间；expire_at 留空表示长期有效，
    // 直到被管理员下架或删除。发布者的联系方式选填，留空即完全匿名。
    const res = await env.JOBS_DB.prepare(
      `INSERT INTO jobs (title, company, city, category, salary, headcount, description,
                         contact, status, publish_at, created_at, ip)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'approved', ?9, ?10, ?11)`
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
        nowIso(),
        nowIso(),
        ip
      )
      .run();

    return json({ ok: true, id: res.meta ? res.meta.last_row_id : 0 });
  } catch (err) {
    return json({ error: 'server_error', message: '发布失败，请稍后再试' }, 500);
  }
}
