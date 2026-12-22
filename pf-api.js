/* Pack & Frame: connects the site to its own backend (/api) when it is not running inside Claude. */
(function(){
if (window.claude && window.claude.use) return;
const ADMIN = !!window.PF_ADMIN || /admin(\.html)?$/.test(location.pathname);
let pass = '';
try { pass = sessionStorage.getItem('pfAdmin') || '' } catch (e) {}
const hdr = (x) => { const h = Object.assign({}, x || {}); if (pass) h['x-admin'] = pass; return h };
const err = (code, m) => { const e = new Error(m || code); e.code = code; return e };
async function call(method, url, body, extra) {
  const r = await fetch(url, { method, headers: hdr(Object.assign(body !== undefined ? { 'content-type': 'application/json' } : {}, extra)), body: body !== undefined ? JSON.stringify(body) : undefined });
  if (r.status === 403 || r.status === 401) throw err('permission_denied', 'Not allowed');
  if (!r.ok) throw err('unavailable', 'Server error ' + r.status);
  return r.json();
}
function ekey(id) { const k = 'pfKey:' + id; let v = ''; try { v = localStorage.getItem(k) || '' } catch (e) {} if (!v) { v = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, ''); try { localStorage.setItem(k, v) } catch (e) {} } return v }
const META = { fromCache: false, hasPendingWrites: false };
function snapOf(id, exists, data) { return { id, exists, metadata: META, data: () => (exists ? JSON.parse(JSON.stringify(data)) : undefined) } }
function poll(fn, ms) { let stop = false, t; const run = async () => { if (stop) return; try { await fn() } catch (e) {} if (!stop) t = setTimeout(run, document.hidden ? ms * 3 : ms) }; run(); return () => { stop = true; clearTimeout(t) } }
function doc(p) {
  const id = p.split('/').pop(), col = p.split('/')[0];
  const ex = col === 'weddings' && !pass ? { 'x-edit-key': ekey(id) } : undefined;
  return {
    id,
    async get() { const r = await call('GET', '/api/doc?p=' + encodeURIComponent(p)); return snapOf(id, r.exists, r.data) },
    async set(d) { await call('PUT', '/api/doc?p=' + encodeURIComponent(p), { data: d }, ex) },
    async update(d) { await call('PUT', '/api/doc?p=' + encodeURIComponent(p), { data: d, merge: true }, ex) },
    async delete() { await call('DELETE', '/api/doc?p=' + encodeURIComponent(p)) },
    onSnapshot(cb, onErr) { let last = null; return poll(async () => { try { const r = await call('GET', '/api/doc?p=' + encodeURIComponent(p)); const s = JSON.stringify(r); if (s !== last) { last = s; cb(snapOf(id, r.exists, r.data)) } } catch (e) { onErr && onErr(e) } }, ADMIN ? 15000 : 60000) }
  };
}
function query(c, o, d, l) {
  return {
    orderBy(f, dir) { return query(c, f, dir || 'asc', l) },
    limit(n) { return query(c, o, d, n) },
    doc(id) { return doc(c + '/' + id) },
    async add(x) { const r = await call('POST', '/api/add?c=' + c, x); return { id: r.id } },
    async get() { const r = await call('GET', `/api/list?c=${c}&o=${o || ''}&d=${d || 'desc'}&l=${l || 500}`); const docs = r.map(x => snapOf(x.id, true, x.data)); return { docs, size: docs.length, empty: !docs.length, metadata: META } },
    onSnapshot(cb, onErr) { let last = null; const me = this; return poll(async () => { try { const r = await call('GET', `/api/list?c=${c}&o=${o || ''}&d=${d || 'desc'}&l=${l || 500}`); const s = JSON.stringify(r); if (s !== last) { last = s; const docs = r.map(x => snapOf(x.id, true, x.data)); cb({ docs, size: docs.length, empty: !docs.length, metadata: META }) } } catch (e) { onErr && onErr(e) } }, 15000) }
  };
}
const db = { doc, collection: (c) => query(c) };
const assets = { async upload(b) { const r = await fetch('/api/upload', { method: 'POST', headers: hdr({ 'content-type': b.type || 'image/jpeg' }), body: b }); if (!r.ok) throw err('unavailable', r.status === 413 ? 'File too big' : 'Upload failed'); return r.json() } };
const downloads = { async save({ filename, data }) { const b = data instanceof Blob ? data : new Blob([data], { type: /\.svg$/.test(filename) ? 'image/svg+xml' : /\.html$/.test(filename) ? 'text/html' : 'application/octet-stream' }); const u = URL.createObjectURL(b), a = document.createElement('a'); a.href = u; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 3000) } };
let loginP = null;
function login() {
  if (loginP) return loginP;
  loginP = (async () => {
    let down = false;
    try { await call('POST', '/api/login'); return } catch (e) { pass = ''; down = e.code === 'unavailable' }
    await new Promise(res => { const go = () => { if (document.body) res(); else setTimeout(go, 30) }; go() });
    return new Promise(res => {
      const w = document.createElement('div');
      w.style.cssText = 'position:fixed;inset:0;z-index:9999;display:grid;place-items:center;background:linear-gradient(160deg,#3e061a,#220812);font:15px Inter,system-ui,sans-serif;color:#fff;padding:20px';
      w.innerHTML = '<form style="background:#fff;color:#1a1a1a;border-radius:16px;padding:28px;width:min(360px,100%);display:grid;gap:12px;box-shadow:0 20px 60px #0006"><h1 style="margin:0;font:800 22px Poppins,Inter,sans-serif">Pack <span style="color:#ff2e63">&amp;</span> Frame dashboard</h1><label style="display:grid;gap:6px;font-weight:600">Password<input type="password" autocomplete="current-password" required style="font:inherit;padding:12px;border:1px solid #ccc;border-radius:10px"></label><button style="font:inherit;font-weight:700;padding:12px;border:0;border-radius:10px;background:#ff2e63;color:#fff;cursor:pointer">Open dashboard</button><p role="alert" style="margin:0;color:#b00020;min-height:1.2em"></p></form>';
      document.body.appendChild(w);
      const f = w.querySelector('form'), i = w.querySelector('input'), m = w.querySelector('p'); i.focus();
      if (down) m.textContent = 'The database is not connected to this site yet (Cloudflare: Settings → Bindings → DB).';
      f.onsubmit = async (e) => { e.preventDefault(); m.textContent = 'Checking…'; pass = i.value; try { await call('POST', '/api/login'); try { sessionStorage.setItem('pfAdmin', pass) } catch (x) {} w.remove(); res() } catch (x) { pass = ''; m.textContent = x.code === 'permission_denied' ? 'Wrong password.' : 'Could not reach the server.' } };
    });
  })();
  return loginP;
}
window.claude = { use: async (name) => {
  if (ADMIN && (name === 'db' || name === 'assets')) await login();
  return name === 'db' ? db : name === 'assets' ? assets : name === 'downloads' ? downloads : null;
} };
})();
