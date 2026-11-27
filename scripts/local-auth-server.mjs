// Standalone LOCAL auth server — the dev stand-in for the production
// Cloudflare auth worker. Serves /login and /staff on :8788, talks to the
// local Supabase via the service role, and signs tokens with the local JWT
// secret so RLS accepts them. Local dev only. Run: node scripts/local-auth-server.mjs
import http from 'node:http';
import crypto from 'node:crypto';

const SUPABASE_URL = process.env.SUPABASE_URL || 'http://127.0.0.1:54321';
const SERVICE_ROLE = process.env.SUPABASE_SERVICE_ROLE_KEY ||
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU';
const JWT_SECRET = process.env.SUPABASE_JWT_SECRET || 'super-secret-jwt-token-with-at-least-32-characters-long';
const PORT = Number(process.env.AUTH_PORT || 8788);

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function signToken(claims, ttl = 43200) {
  const now = Math.floor(Date.now() / 1000);
  const si = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ iss: 'supabase-demo', aud: 'authenticated', role: 'authenticated', iat: now, exp: now + ttl, ...claims })}`;
  return `${si}.${crypto.createHmac('sha256', JWT_SECRET).update(si).digest('base64url')}`;
}
function verifyToken(token) {
  const p = (token || '').split('.');
  if (p.length !== 3) return null;
  const expected = crypto.createHmac('sha256', JWT_SECRET).update(`${p[0]}.${p[1]}`).digest('base64url');
  const a = Buffer.from(p[2]), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try { const pl = JSON.parse(Buffer.from(p[1], 'base64url').toString()); if (pl.exp && Date.now() / 1000 > pl.exp) return null; return pl; } catch { return null; }
}
const sb = (path, opts = {}) => fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
  ...opts, headers: { apikey: SERVICE_ROLE, Authorization: `Bearer ${SERVICE_ROLE}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...(opts.headers || {}) },
});
function cors(res) { res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization'); }
function send(res, code, obj) { cors(res); res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); }
async function readBody(req) { let d = ''; for await (const c of req) d += c; try { return JSON.parse(d || '{}'); } catch { return {}; } }

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') { cors(res); res.writeHead(204); res.end(); return; }
  const path = new URL(req.url, 'http://localhost').pathname;
  try {
    if (path === '/health') return send(res, 200, { ok: true });
    if (path === '/login' && req.method === 'POST') {
      const { username, pin } = await readBody(req);
      if (!username || !pin) return send(res, 400, { error: 'Username and PIN required' });
      const users = await (await sb('app_users?select=user_id,full_name,email,role,active_status,pin&active_status=eq.true')).json();
      const u = (users || []).find((x) => x.full_name === String(username).trim() || x.email === String(username).trim());
      if (!u || String(u.pin) !== String(pin).trim()) return send(res, 401, { error: 'Incorrect username or PIN' });
      const role = u.role === 'admin' ? 'admin' : 'staff';
      return send(res, 200, { ok: true, token: signToken({ app_role: role, full_name: u.full_name, sub: String(u.user_id) }), role, full_name: u.full_name });
    }
    if (path === '/staff' && req.method === 'POST') {
      const claims = verifyToken((req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
      if (!claims) return send(res, 401, { error: 'Not signed in' });
      if (claims.app_role !== 'admin') return send(res, 403, { error: 'Admins only' });
      const b = await readBody(req);
      if (b.action === 'list') return send(res, 200, { users: await (await sb('app_users?select=user_id,full_name,email,role,active_status,created_at&order=user_id')).json() });
      if (b.action === 'create') {
        if (!b.full_name || !b.pin) return send(res, 400, { error: 'Full name and PIN required' });
        const r = await sb('app_users', { method: 'POST', body: JSON.stringify({ full_name: b.full_name, email: b.email || null, pin: b.pin, role: b.role === 'admin' ? 'admin' : 'staff', active_status: true }) });
        return r.ok ? send(res, 200, { ok: true }) : send(res, 500, { error: await r.text() });
      }
      if (b.action === 'set-active') {
        const r = await sb(`app_users?user_id=eq.${encodeURIComponent(b.user_id)}`, { method: 'PATCH', body: JSON.stringify({ active_status: !!b.active }) });
        return r.ok ? send(res, 200, { ok: true }) : send(res, 500, { error: await r.text() });
      }
      if (b.action === 'reset-pin') {
        if (!b.pin) return send(res, 400, { error: 'PIN required' });
        const r = await sb(`app_users?user_id=eq.${encodeURIComponent(b.user_id)}`, { method: 'PATCH', body: JSON.stringify({ pin: b.pin }) });
        return r.ok ? send(res, 200, { ok: true }) : send(res, 500, { error: await r.text() });
      }
      return send(res, 400, { error: 'Unknown action' });
    }
    send(res, 404, { error: 'Not found' });
  } catch (e) { send(res, 500, { error: String(e) }); }
});
server.listen(PORT, () => console.log(`local auth server on http://localhost:${PORT}`));
