/* 访问量计数（Cloudflare Pages Function）
 *
 * 静态站本身没有后端。这个函数挂在同一个项目、同一个域名下的 /api/visit，
 * 用 KV 存两个数：
 *   visitors —— 独立访客：浏览器里存一个一年期的 cookie，首次访问才计一次
 *   total    —— 总访问次数：每次请求都加一
 *
 * 配额：KV 免费额度每天 1000 次写，一次访问写 1~2 次，教学站够用。
 * 计数器坏了不能影响页面 —— 出错时也返回 200 + 0，前端拿不到数字就静默隐藏。
 */

const COOKIE = 'elec_visit';

export async function onRequestGet({ request, env }) {
  try {
    const cookie = request.headers.get('Cookie') || '';
    const isNewVisitor = !cookie.includes(`${COOKIE}=`);

    const total = (parseInt(await env.VISITS.get('total'), 10) || 0) + 1;
    await env.VISITS.put('total', String(total));

    let visitors = parseInt(await env.VISITS.get('visitors'), 10) || 0;
    if (isNewVisitor) {
      visitors += 1;
      await env.VISITS.put('visitors', String(visitors));
    }

    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      // 计数必须实时，不能被任何一层缓存住
      'Cache-Control': 'no-store',
    };
    if (isNewVisitor) {
      headers['Set-Cookie'] = `${COOKIE}=1; Path=/; Max-Age=31536000; SameSite=Lax`;
    }
    return new Response(JSON.stringify({ visitors, total }), { headers });
  } catch (err) {
    return new Response(
      JSON.stringify({ visitors: 0, total: 0, error: String(err) }),
      {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      }
    );
  }
}
