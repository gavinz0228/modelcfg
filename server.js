// modelcfg — HTTP server. Zero dependencies. Core logic in core.js.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  state, saveState, sanitizeId,
  fetchModels, modelError, bustModelCache,
  adapters, agentStatus, readJson, p,
} from './core.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 4517);

// ---------- API ----------

async function handleApi(req, res, url) {
  const send = (obj, code = 200) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(obj));
  };
  const body = await new Promise(r => {
    let d = ''; req.on('data', c => (d += c)); req.on('end', () => { try { return r(JSON.parse(d || '{}')); } catch { return r({}); } });
  });

  let m;
  if (url.pathname === '/api/state') {
    return send({ providers: state.providers, agents: agentStatus() });
  }
  if ((m = url.pathname.match(/^\/api\/models\/([^/]+)$/))) {
    const pid = decodeURIComponent(m[1]);
    if (!state.providers[pid]) {
      // hermes stores custom providers in its own credential pool (custom:<host>-<port>-v1),
      // not in our state — resolve the base_url from there so its models can still be listed
      const auth = readJson(p('.hermes/auth.json'));
      const entry = Object.entries(auth?.credential_pool || {})
        .filter(([k]) => k === pid).flatMap(([, v]) => v)[0];
      if (!entry?.base_url) return send({ error: 'unknown provider' }, 404);
      state.providers[pid] = { label: pid, baseUrl: entry.base_url, api: 'openai', key: entry.key || '' };
    }
    const models = await fetchModels(pid);
    return send({ provider: pid, models, error: modelError(pid) });
  }
  if ((m = url.pathname.match(/^\/api\/providers\/([^/]+)$/)) && req.method === 'PUT') {
    const pid = sanitizeId(m[1]);
    state.providers[pid] = { ...(state.providers[pid] || {}), ...body, label: body.label || pid };
    bustModelCache(pid);
    saveState();
    return send({ ok: true, provider: state.providers[pid] });
  }
  if ((m = url.pathname.match(/^\/api\/providers\/([^/]+)$/)) && req.method === 'DELETE') {
    delete state.providers[m[1]];
    saveState();
    return send({ ok: true });
  }
  if ((m = url.pathname.match(/^\/api\/agents\/([^/]+)\/switch$/)) && req.method === 'POST') {
    const a = adapters[m[1]];
    if (!a) return send({ error: 'unknown agent' }, 404);
    const { provider: pid, model } = body;
    const prov = state.providers[pid];
    if (!prov || !model) return send({ error: 'provider and model required' }, 400);
    const note = a.apply(pid, model, prov);
    return send({ ok: true, note, current: a.read() });
  }
  return send({ error: 'not found' }, 404);
}

// ---------- server ----------

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    let file = url.pathname === '/' ? '/index.html' : url.pathname;
    const fp = path.join(__dirname, 'site/app', path.normalize(file));
    if (!fp.startsWith(__dirname) || !fs.existsSync(fp)) { res.writeHead(404); return res.end('not found'); }
    const ext = path.extname(fp);
    const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }[ext] || 'application/octet-stream';
    res.writeHead(200, { 'content-type': type });
    res.end(fs.readFileSync(fp));
  } catch (e) {
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: String(e) }));
  }
});

server.listen(PORT, () => {
  console.log(`modelcfg → http://localhost:${PORT}`);
});
