import {configStamp} from './src/safety/transaction.js';
// modelcfg — local HTTP server for the Web UI. Zero external dependencies.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  HOME,state,
  publicProviders, setProvider, deleteProvider, resetPreset, resolveProvider,
  fetchModels, modelMeta, pingProvider,
  adapters, agentStatus, backups, restore, history, switchAgents, reloadState, purgeHistory,
  listProfiles, saveProfile, deleteProfile, switchProfile, diffProfile,
} from './core.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, 'site/app');
const MAX_BODY_BYTES = 64 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
};

function sendJson(res, obj, code = 200) {
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('request body too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) return resolve({});
      try {
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          return reject(Object.assign(new Error('JSON object expected'), { statusCode: 400 }));
        }
        resolve(parsed);
      } catch {
        reject(Object.assign(new Error('invalid JSON body'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

async function handleApi(req, res, url) {
  const pathname = url.pathname;
  if(req.method!=='GET') {
    const origin=req.headers.origin;
    if(origin && origin!=='http://'+req.headers.host)return sendJson(res,{error:'Use the local UI origin'},403);
    if(req.headers['sec-fetch-site']==='cross-site')return sendJson(res,{error:'Cross-site request blocked'},403);
    if(req.method!=='DELETE' && req.headers['content-type'] && !/^application\/json\b/i.test(req.headers['content-type']))return sendJson(res,{error:'JSON required'},415);
  }
  if(pathname==='/api/stamp' && req.method==='GET')return sendJson(res,{stamp:configStamp()});
  const stamp=url.searchParams.get('stamp')??undefined;
  const snapshot=pathname==='/api/state'?configStamp():undefined;
  reloadState();
  if(pathname==='/api/doctor' && req.method==='GET')return sendJson(res,{agents:agentStatus(true)});
  if(pathname==='/api/history' && req.method==='GET')return sendJson(res,{history:history()});
  let m;

  if (pathname === '/api/state' && req.method === 'GET') {
    return sendJson(res, {
      mode: 'local', stamp:snapshot,
      providers: publicProviders(),
      agents: agentStatus(),
      profiles: listProfiles(),
      backupCount: backups().length, historyCount:history().length,
    });
  }

  if (pathname === '/api/profiles' && req.method === 'GET') {
    return sendJson(res, { profiles: listProfiles() });
  }

  if ((m = pathname.match(/^\/api\/profiles\/([^/]+)\/diff$/)) && req.method === 'GET') {
    const name = decodeURIComponent(m[1]);
    try { return sendJson(res, diffProfile(name)); }
    catch (e) { return sendJson(res, { error: e.message }, e.statusCode || 404); }
  }

  if ((m = pathname.match(/^\/api\/profiles\/([^/]+)\/use$/)) && req.method === 'POST') {
    const name = decodeURIComponent(m[1]);
    const body = await readBody(req);
    try {
      const change = switchProfile(name, { dryRun: body.dryRun === true, expectedPlan: body.revision, includeMissing: body.includeMissing === true });
      return sendJson(res, { ...change, ok: true, results: change.result, agents: agentStatus(), backupCount: backups().length });
    } catch (e) {
      return sendJson(res, { error: e.message }, e.statusCode || 422);
    }
  }

  if ((m = pathname.match(/^\/api\/profiles\/([^/]+)$/)) && req.method === 'PUT') {
    const name = decodeURIComponent(m[1]);
    const body = await readBody(req);
    try {
      const saved = saveProfile(name, { stamp, agents: body.agents });
      return sendJson(res, { ok: true, ...saved, profiles: listProfiles(), stamp: configStamp() });
    } catch (e) {
      return sendJson(res, { error: e.message }, e.statusCode || 400);
    }
  }

  if ((m = pathname.match(/^\/api\/profiles\/([^/]+)$/)) && req.method === 'DELETE') {
    const name = decodeURIComponent(m[1]);
    try {
      if (!deleteProfile(name, stamp)) return sendJson(res, { error: 'unknown profile' }, 404);
      return sendJson(res, { ok: true, profiles: listProfiles(), stamp: configStamp() });
    } catch (e) {
      return sendJson(res, { error: e.message }, e.statusCode || 400);
    }
  }

  if ((m = pathname.match(/^\/api\/models\/([^/]+)$/)) && req.method === 'GET') {
    const pid = decodeURIComponent(m[1]);
    if (!resolveProvider(pid)) return sendJson(res, { error: 'unknown provider' }, 404);
    const refresh = url.searchParams.get('refresh') === '1' || url.searchParams.get('refresh') === 'true';
    const freeOnly = url.searchParams.get('free') === '1' || url.searchParams.get('free') === 'true';
    const models = (await fetchModels(pid, { refresh, freeOnly })) || [];
    return sendJson(res, { provider: pid, models, ...modelMeta(pid) });
  }

  if ((m = pathname.match(/^\/api\/providers\/([^/]+)\/reset$/)) && req.method === 'POST') {
    const pid = decodeURIComponent(m[1]);
    try {
      resetPreset(pid,stamp);
      return sendJson(res, { ok: true, id: pid, provider: publicProviders()[pid] });
    } catch (e) {
      return sendJson(res, { error: e.message }, e.statusCode||400);
    }
  }

  if ((m = pathname.match(/^\/api\/providers\/([^/]+)$/)) && req.method === 'PUT') {
    const pid = decodeURIComponent(m[1]);
    const body = await readBody(req);
    try {
      const oldKey = resolveProvider(pid)?.key;
      const saved = setProvider(pid, body,stamp);
      const purged = body.purge===true && body.key==='' ? purgeHistory([oldKey]) : undefined;
      return sendJson(res, { ok: true, id: saved.id, provider: publicProviders()[saved.id], purged });
    } catch (e) {
      return sendJson(res, { error: e.message }, e.statusCode||400);
    }
  }

  if ((m = pathname.match(/^\/api\/providers\/([^/]+)$/)) && req.method === 'DELETE') {
    const pid = decodeURIComponent(m[1]);
    if (!deleteProvider(pid,stamp)) return sendJson(res, { error: 'unknown provider' }, 404);
    return sendJson(res, { ok: true });
  }

  if ((m = pathname.match(/^\/api\/agents\/([^/]+)\/switch$/)) && req.method === 'POST') {
    const target = decodeURIComponent(m[1]);
    const body = await readBody(req);
    const pid = String(body.provider || '').trim();
    const model = String(body.model || '').trim();
    const prov = resolveProvider(pid);
    if (!prov || !model) return sendJson(res, { error: 'provider and model required' }, 400);

    if(target!=='all' && !Object.hasOwn(adapters,target))return sendJson(res,{error:'Unknown agent'},404);
    try {
      const change=switchAgents(target,pid,model,{dryRun:body.dryRun===true,expectedPlan:body.revision,includeMissing:body.includeMissing===true});
      return sendJson(res,{...change,ok:true,results:change.result,current:change.result[0]?.current,
        agents:agentStatus(),backupCount:backups().length});
    }catch(e){return sendJson(res,{error:e.message},e.statusCode||422);}
  }

  if (pathname === '/api/test' && req.method === 'POST') {
    const body = await readBody(req);
    let pid = body.provider ? String(body.provider).trim() : '';
    let model = body.model ? String(body.model).trim() : '';
    if (body.agent && (!pid || !model)) {
      const adapter = adapters[body.agent];
      if (!adapter) return sendJson(res, { error: 'unknown agent' }, 404);
      const cur = adapter.read();
      if (!pid) pid = cur?.provider || '';
      if (!model) model = cur?.model || '';
    }
    if (!pid || !model) return sendJson(res, { error: 'provider and model required' }, 400);
    try {
      const agent = Object.hasOwn(adapters, body.agent ?? '') ? body.agent : undefined;
      const result = await pingProvider(pid, model, { agent });
      return sendJson(res, result);
    } catch (e) {
      return sendJson(res, { ok: false, error: e.message }, 502);
    }
  }

  if (pathname === '/api/history/purge' && req.method === 'POST') {
    if(stamp!==undefined && stamp!==configStamp())
      return sendJson(res,{error:'Configuration changed. Refresh and review your edits.'},409);
    const purged = purgeHistory(Object.values(state.providers).map(p => p.key));
    return sendJson(res, { ok: true, ...purged, historyCount: history().length, backupCount: backups().length });
  }

  if (pathname === '/api/backups' && req.method === 'GET') {
    const list = backups().map(b => ({
      file: b.file.replace(HOME, '~'),
      bak: b.bak.replace(HOME, '~'),
    }));
    return sendJson(res, { backups: list });
  }

  if (pathname === '/api/restore' && req.method === 'POST') {
    const body=await readBody(req);
    const change=restore(body.id||'original',{dryRun:body.dryRun===true,expectedPlan:body.revision});
    reloadState();
    const {result,...preview}=change;
    return sendJson(res,{ok:true,...preview,restored:preview.files.map(e=>e.file),agents:agentStatus(),backupCount:backups().length});
  }

  return sendJson(res, { error: 'not found' }, 404);
}

function createServer() {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const host = req.headers.host?.toLowerCase().replace(/:\d+$/,'');
      if(!['localhost','127.0.0.1','[::1]'].includes(host))return sendJson(res,{error:'Loopback host required'},403);
      res.setHeader('x-frame-options','DENY');
      res.setHeader('x-content-type-options','nosniff');
      if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);

      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405);
        return res.end('method not allowed');
      }
      const rel = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
      const fp = path.resolve(APP_ROOT, rel);
      if (fp !== APP_ROOT && !fp.startsWith(APP_ROOT + path.sep)) {
        res.writeHead(403);
        return res.end('forbidden');
      }
      if (!fs.existsSync(fp) || !fs.statSync(fp).isFile()) {
        res.writeHead(404);
        return res.end('not found');
      }
      const ext = path.extname(fp);
      res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream' });
      if (req.method === 'HEAD') return res.end();
      res.end(fs.readFileSync(fp));
    } catch (e) {
      const code = e?.statusCode || 500;
      sendJson(res, { error: String(e?.message || e) }, code);
    }
  });
}

function startServer({
  port = Number(process.env.PORT || 4517),
  host = process.env.HOST || '127.0.0.1',
  quiet = false,
} = {}) {
  if(!['127.0.0.1','localhost','::1'].includes(host))throw new Error('Use a loopback host and SSH port forwarding');
  const server = createServer();
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      const addr = server.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : port;
      if (!quiet) console.log(`modelcfg → http://${host.includes(':') ? `[${host}]` : host}:${boundPort}`);
      resolve({ server, port: boundPort, host });
    });
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  startServer().catch(err => {
    console.error('Failed to start server:', err.message);
    process.exit(1);
  });
}

export { createServer, startServer, handleApi };
