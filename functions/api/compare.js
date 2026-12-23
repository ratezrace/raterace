// Cloudflare Pages Function: GET /api/compare?from=AUD&to=PHP&amount=1000
// Needs two secrets in Cloudflare (Settings > Variables and Secrets): WISE_CLIENT_ID, WISE_CLIENT_SECRET
// UNTESTED: written from Wise's published docs and needs credentials issued by Wise.

const WISE_BASE = 'https://api.wise.com';
const COMPARE_PATH = '/2026Q3/comparisons'; // version path from Wise's docs; update if Wise retires it
let tokenCache = { token: null, exp: 0 };

async function getToken(env) {
  if (tokenCache.token && Date.now() < tokenCache.exp) return tokenCache.token;
  const res = await fetch(WISE_BASE + '/oauth/token', {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + btoa(env.WISE_CLIENT_ID + ':' + env.WISE_CLIENT_SECRET),
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: 'grant_type=client_credentials'
  });
  if (!res.ok) throw new Error('Wise token request failed: ' + res.status);
  const j = await res.json();
  tokenCache = { token: j.access_token, exp: Date.now() + Math.max(60, (j.expires_in || 600) - 60) * 1000 };
  return tokenCache.token;
}

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...extra }
  });
}

export async function onRequestGet(ctx) {
  const { request, env } = ctx;
  const q = new URL(request.url).searchParams;
  const from = (q.get('from') || '').toUpperCase();
  const to = (q.get('to') || '').toUpperCase();
  const amount = parseFloat(q.get('amount'));
  const country = (q.get('country') || '').toUpperCase(); // optional: country the money is sent from

  if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to) || !(amount > 0) || amount > 1e7 || (country && !/^[A-Z]{2}$/.test(country))) {
    return json({ error: 'bad request' }, 400);
  }
  if (!env.WISE_CLIENT_ID || !env.WISE_CLIENT_SECRET) return json({ error: 'not configured' }, 503);

  // Cache each route for 5 minutes to stay well inside Wise's rate limits.
  const cacheKey = new Request('https://cache.raterace.internal/cmp/' + from + '/' + to + '/' + Math.round(amount) + '/' + country);
  const cache = caches.default;
  const hit = await cache.match(cacheKey);
  if (hit) return hit;

  try {
    const token = await getToken(env);
    const url = WISE_BASE + COMPARE_PATH + '?sourceCurrency=' + from + '&targetCurrency=' + to + '&sendAmount=' + amount + (country ? '&sourceCountry=' + country : '');
    const res = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
    if (!res.ok) return json({ error: 'upstream ' + res.status }, 502);
    const d = await res.json();

    // One entry per provider: keep its best quote for this route.
    const providers = (d.providers || []).map((p) => {
      const qs = (p.quotes || []).filter((x) => x && x.rate > 0);
      if (!qs.length) return null;
      qs.sort((a, b) => (b.receivedAmount || 0) - (a.receivedAmount || 0) || b.rate - a.rate);
      const best = qs[0];
      return { name: p.name, alias: p.alias, rate: best.rate, fee: best.fee || 0, markup: best.markup, collected: best.dateCollected };
    }).filter(Boolean);

    const out = json({ from, to, amount, providers, source: 'Wise Comparison API' }, 200, { 'Cache-Control': 'public, max-age=300' });
    ctx.waitUntil(cache.put(cacheKey, out.clone()));
    return out;
  } catch (e) {
    return json({ error: 'failed' }, 502);
  }
}
