// Pack & Frame backend: Cloudflare Pages advanced mode (_worker.js).
// Bindings (Pages > Settings > Bindings): D1 database "DB", KV namespace "IMG".
// Secret (Pages > Settings > Variables and Secrets): ADMIN_PASS.
const COLS = { site: 1, orders: 1, quotes: 1, track: 1, weddings: 1 };
const PUBLIC_READ = { site: 1, track: 1, weddings: 1 };   // get one doc by id
const PUBLIC_ADD = { orders: 1, quotes: 1 };               // customers may add
const MAX = { orders: 20000, quotes: 20000, weddings: 900000, site: 1500000, track: 10000 };
const ID = /^[A-Za-z0-9_-]{1,120}$/;
const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const bad = (m, s = 400) => J({ error: m }, s);
let ready = false;
const SEED = {"banners": [{"b": "Ask about the package", "go": "iframe", "on": true, "s": "Printed cards, a digital wedding website, a couple photo frame and return-gift bags in one package.", "t": "Your whole wedding, from one place", "tag": "Wedding season", "th": "maroon"}, {"b": "Get a quote", "go": "ipack", "on": true, "s": "Labels, boxes and printed bags with your logo. Free design mockup before printing.", "t": "Shop Starter Kit", "tag": "For shops", "th": "black"}, {"b": "Browse wallpapers", "go": "wallpapers", "on": true, "s": "See each one on a wall before you buy. Download the HD file or get it printed.", "t": "Fresh wallpaper designs", "tag": "New designs", "th": "pink"}], "tpls": {"church": {"hide": false, "p": 2999}, "classic": {"hide": false, "p": 2999}, "floral": {"hide": false, "p": 3499}, "garden": {"hide": false, "p": 3299}, "haldi": {"hide": false, "p": 2999}, "ivory": {"hide": false, "p": 2499}, "kerala": {"hide": false, "p": 3499}, "navy": {"hide": false, "p": 3499}, "nikah": {"hide": false, "p": 3499}, "noir": {"hide": false, "p": 3999}, "rose": {"hide": false, "p": 3299}, "royal": {"hide": false, "p": 3999}}};
async function init(env) {
  if (ready) return;
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS docs (col TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, ekey TEXT, at INTEGER, upd INTEGER, PRIMARY KEY (col, id))').run();
  await env.DB.prepare('INSERT OR IGNORE INTO docs (col,id,data,at,upd) VALUES (?,?,?,?,?)').bind('site', 'catalog', JSON.stringify(SEED), Date.now(), Date.now()).run();
  ready = true;
}
function same(a, b) { if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }
async function sha(s) { const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join(''); }
// TEMPORARY (test preview only, remove before merging to main): no password while ADMIN_PASS is not set, only on this branch's preview address.
const TEST_HOST = 'claude-project-thread-aapfse.ipackframewebsite.pages.dev';
const isAdmin = (req, env) => (!env.ADMIN_PASS && new URL(req.url).hostname === TEST_HOST) || (!!env.ADMIN_PASS && same(req.headers.get('x-admin') || '', env.ADMIN_PASS));
function path(p) { const m = /^([a-z]+)\/([A-Za-z0-9_-]{1,120})$/.exec(p || ''); return m && COLS[m[1]] ? [m[1], m[2]] : null; }
const newId = () => Date.now().toString(36) + crypto.randomUUID().replace(/-/g, '').slice(0, 12);
async function getDoc(env, c, i) { return env.DB.prepare('SELECT data, ekey FROM docs WHERE col=? AND id=?').bind(c, i).first(); }
async function putDoc(env, c, i, data, ekey) {
  const now = Date.now();
  await env.DB.prepare('INSERT INTO docs (col,id,data,ekey,at,upd) VALUES (?,?,?,?,?,?) ON CONFLICT(col,id) DO UPDATE SET data=excluded.data, ekey=COALESCE(docs.ekey, excluded.ekey), upd=excluded.upd').bind(c, i, data, ekey, now, now).run();
}
async function api(req, env, url) {
  await init(env);
  const r = url.pathname.slice(5), admin = isAdmin(req, env);
  if (r === 'login' && req.method === 'POST') { if (!admin) await new Promise(s => setTimeout(s, 800)); return admin ? J({ ok: true }) : bad('wrong password', 401); }
  if (r === 'doc') {
    const p = path(url.searchParams.get('p')); if (!p) return bad('bad path');
    const [c, i] = p;
    if (req.method === 'GET') {
      if (!admin && !PUBLIC_READ[c]) return bad('not allowed', 403);
      const row = await getDoc(env, c, i);
      return J({ exists: !!row, data: row ? JSON.parse(row.data) : null });
    }
    if (req.method === 'PUT') {
      const body = await req.text(); if (body.length > (MAX[c] || 20000) + 100) return bad('too big', 413);
      let b; try { b = JSON.parse(body) } catch { return bad('bad json') }
      if (!b || typeof b.data !== 'object' || Array.isArray(b.data)) return bad('bad data');
      const row = await getDoc(env, c, i);
      let ekey = null;
      if (!admin) {
        if (c !== 'weddings') return bad('not allowed', 403);
        const k = req.headers.get('x-edit-key') || ''; if (k.length < 16) return bad('not allowed', 403);
        ekey = await sha(k);
        if (row && !same(row.ekey || '', ekey)) return bad('not allowed', 403);
      }
      const data = b.merge && row ? { ...JSON.parse(row.data), ...b.data } : b.data;
      if (b.merge && !row) return bad('not found', 404);
      await putDoc(env, c, i, JSON.stringify(data), ekey);
      return J({ ok: true });
    }
    if (req.method === 'DELETE') {
      if (!admin) return bad('not allowed', 403);
      await env.DB.prepare('DELETE FROM docs WHERE col=? AND id=?').bind(c, i).run();
      return J({ ok: true });
    }
  }
  if (r === 'add' && req.method === 'POST') {
    const c = url.searchParams.get('c'); if (!COLS[c]) return bad('bad collection');
    if (!admin && !PUBLIC_ADD[c]) return bad('not allowed', 403);
    const body = await req.text(); if (body.length > (MAX[c] || 20000)) return bad('too big', 413);
    let d; try { d = JSON.parse(body) } catch { return bad('bad json') }
    if (!d || typeof d !== 'object' || Array.isArray(d)) return bad('bad data');
    const id = newId(); await putDoc(env, c, id, JSON.stringify(d), null);
    return J({ id });
  }
  if (r === 'list' && req.method === 'GET') {
    if (!admin) return bad('not allowed', 403);
    const c = url.searchParams.get('c'); if (!COLS[c]) return bad('bad collection');
    const f = /^[A-Za-z]{1,20}$/.test(url.searchParams.get('o') || '') ? url.searchParams.get('o') : null;
    const dir = url.searchParams.get('d') === 'asc' ? 'ASC' : 'DESC';
    const lim = Math.min(1000, Math.max(1, +url.searchParams.get('l') || 500));
    const q = f ? `SELECT id, data FROM docs WHERE col=? ORDER BY json_extract(data, '$.${f}') ${dir} LIMIT ?` : 'SELECT id, data FROM docs WHERE col=? ORDER BY at DESC LIMIT ?';
    const { results } = await env.DB.prepare(q).bind(c, lim).all();
    return J(results.map(x => ({ id: x.id, data: JSON.parse(x.data) })));
  }
  if (r === 'upload' && req.method === 'POST') {
    const type = (req.headers.get('content-type') || '').split(';')[0].trim();
    if (!/^image\/(jpeg|png|webp|gif|svg\+xml|avif)$/.test(type)) return bad('images only', 415);
    if (type === 'image/svg+xml' && !admin) return bad('images only', 415);
    const buf = await req.arrayBuffer(); const lim = admin ? 20e6 : 5e6;
    if (!buf.byteLength || buf.byteLength > lim) return bad('too big', 413);
    const id = newId(); await env.IMG.put(id, buf, { metadata: { type } });
    return J({ id });
  }
  return bad('not found', 404);
}
// Home page: mark the shops switched off in the dashboard (catalog.shops) on <html data-off>, so they are hidden before the page paints.
async function home(req, env, solo) {
  const h = new Headers(req.headers); h.delete('if-none-match'); h.delete('if-modified-since');
  const r = await env.ASSETS.fetch(new Request(req.url, { method: 'GET', headers: h }));
  if (!r.ok || !(r.headers.get('content-type') || '').includes('text/html')) return r;
  let off = '';
  if (env.DB) try { await init(env); const row = await getDoc(env, 'site', 'catalog'); const s = row && JSON.parse(row.data).shops; if (s && typeof s === 'object') off = ['ipack', 'iframe', 'wallpapers'].filter(k => s[k] === false).join(' '); } catch (e) {}
  const out = new Headers(r.headers); out.delete('etag'); out.set('cache-control', 'no-cache');
  const res = new Response(r.body, { status: r.status, headers: out });
  return off || solo ? new HTMLRewriter().on('html', { element(e) { if (off) e.setAttribute('data-off', off); if (solo) e.setAttribute('data-solo', solo) } }).transform(res) : res;
}
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    try {
      if (url.pathname.startsWith('/api/')) {
        if (!env.DB) return bad('Database not connected yet (add the DB binding).', 503);
        return await api(req, env, url);
      }
      if (url.pathname.startsWith('/_blob/')) {
        const id = url.pathname.slice(7); if (!ID.test(id) || !env.IMG) return new Response('Not found', { status: 404 });
        const o = await env.IMG.getWithMetadata(id, 'arrayBuffer');
        if (!o || !o.value) return new Response('Not found', { status: 404 });
        const t = (o.metadata && o.metadata.type) || 'image/jpeg';
        const h = { 'content-type': t, 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' };
        if (t === 'image/svg+xml') h['content-security-policy'] = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
        return new Response(o.value, { headers: h });
      }
      // Owner dashboard: only at the secret address set in ADMIN_PATH (falls back to /admin when not set)
      const ap = /^[A-Za-z0-9_-]{6,64}$/.test(env.ADMIN_PATH || '') ? '/' + env.ADMIN_PATH : null;
      const p = url.pathname.replace(/\/+$/, '') || '/';
      if (ap && p === ap) {
        const r = await env.ASSETS.fetch(new Request(new URL('/admin', url), req));
        const h = new Headers(r.headers); h.set('cache-control', 'no-store'); h.set('x-robots-tag', 'noindex, nofollow'); h.set('referrer-policy', 'no-referrer');
        return new Response(r.body, { status: r.status, headers: h });
      }
      if (ap && (p === '/admin' || p === '/admin.html')) return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } });
      const solo = /^\/(ipack|iframe|wallpapers)$/.exec(p);
      if (solo && url.pathname !== p) return Response.redirect(new URL(p + url.search + url.hash, url).toString(), 302);
      if (req.method === 'GET' && solo) { const u = new URL('/', url); try { return await home(new Request(u, req), env, solo[1]) } catch (e) { return env.ASSETS.fetch(new Request(u, req)) } }
      if (req.method === 'GET' && (p === '/' || p === '/index' || p === '/index.html') && env.DB) { try { return await home(req, env) } catch (e) { return env.ASSETS.fetch(req) } }
      return env.ASSETS.fetch(req);
    } catch (e) { return bad('server error', 500); }
  }
};
