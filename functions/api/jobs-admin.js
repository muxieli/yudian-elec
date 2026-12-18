/* 发布信息栏 —— 管理端（Cloudflare Pages Function + D1）
 *
 * 所有操作都要带管理密钥（请求头 x-admin-key），密钥存在 Pages 项目的环境变量
 * ADMIN_KEY 里，不写进代码。没配密钥时一律拒绝 —— 宁可你自己也进不去，
 * 也不能让任何人改到别人发的信息。
 *
 * 先发后删：信息提交时就是 approved 直接展示，管理端的日常动作因此只剩两件事 ——
 * 删除违规内容（delete）、把有问题的先下架（pending），需要时再恢复展示。
 *
 *   GET  /api/jobs-admin            列出全部（可 ?status=approved）
 *   POST /api/jobs-admin            动作：delete / pending / approve / reject / period
 */

const DAY_MS = 24 * 3600 * 1000;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });

const isAuthed = (request, env) =>
  !!env.ADMIN_KEY && (request.headers.get('x-admin-key') || '') === env.ADMIN_KEY;

export async function onRequestGet({ request, env }) {
  if (!isAuthed(request, env)) {
    return json({ error: 'unauthorized', message: '管理密钥不正确' }, 401);
  }

  const status = (new URL(request.url).searchParams.get('status') || '').trim();
  try {
    const base = 'SELECT * FROM jobs';
    const rows = status
      ? await env.JOBS_DB.prepare(`${base} WHERE status = ?1 ORDER BY created_at DESC LIMIT 300`)
          .bind(status)
          .all()
      : await env.JOBS_DB.prepare(`${base} ORDER BY created_at DESC LIMIT 300`).all();
    return json({ ok: true, items: rows.results || [] });
  } catch (err) {
    return json({ error: 'server_error', message: String(err) }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  if (!isAuthed(request, env)) {
    return json({ error: 'unauthorized', message: '管理密钥不正确' }, 401);
  }

  let body;
  try {
    body = await request.json();
  } catch (err) {
    return json({ error: 'bad_request' }, 400);
  }

  const id = parseInt(body.id, 10);
  const action = String(body.action || '');
  if (!id) return json({ error: 'bad_request', message: '缺少 id' }, 400);

  try {
    if (action === 'delete') {
      await env.JOBS_DB.prepare('DELETE FROM jobs WHERE id = ?1').bind(id).run();
      return json({ ok: true, id, deleted: true });
    }

    // 通过：默认展示 30 天，也可以在界面上指定起止日期
    if (action === 'approve') {
      const days = Math.min(Math.max(parseInt(body.days, 10) || 30, 1), 180);
      const start = body.publishAt ? new Date(body.publishAt) : new Date();
      const end = body.expireAt
        ? new Date(body.expireAt)
        : new Date(start.getTime() + days * DAY_MS);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
        return json({ error: 'bad_period', message: '展示结束时间要晚于开始时间' }, 400);
      }
      await env.JOBS_DB.prepare(
        "UPDATE jobs SET status = 'approved', publish_at = ?1, expire_at = ?2 WHERE id = ?3"
      )
        .bind(start.toISOString(), end.toISOString(), id)
        .run();
      return json({ ok: true, id, publishAt: start.toISOString(), expireAt: end.toISOString() });
    }

    if (action === 'reject' || action === 'pending') {
      const next = action === 'reject' ? 'rejected' : 'pending';
      await env.JOBS_DB.prepare('UPDATE jobs SET status = ?1 WHERE id = ?2').bind(next, id).run();
      return json({ ok: true, id, status: next });
    }

    // 单独调整展示期：已发布的信息想延长或提前下架时用
    if (action === 'period') {
      const end = body.expireAt ? new Date(body.expireAt) : null;
      if (!end || Number.isNaN(end.getTime())) {
        return json({ error: 'bad_period', message: '请给出展示结束时间' }, 400);
      }
      await env.JOBS_DB.prepare('UPDATE jobs SET expire_at = ?1 WHERE id = ?2')
        .bind(end.toISOString(), id)
        .run();
      return json({ ok: true, id, expireAt: end.toISOString() });
    }

    return json({ error: 'bad_action', message: `不认识的动作：${action}` }, 400);
  } catch (err) {
    return json({ error: 'server_error', message: String(err) }, 500);
  }
}
