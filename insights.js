// Only fixed counter names and release numbers cross the storage boundary.
const day = ms => new Date(ms).toISOString().slice(0,10);
const span = 86400000;
const version = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const CACHE_TTL_MS = 10 * 60 * 1000;

const esc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[ch]));

export class DailyCounts {
  constructor(ctx) {
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS counts (date TEXT, kind TEXT, n INTEGER, PRIMARY KEY(date,kind))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS cache (key TEXT PRIMARY KEY, body TEXT, at INTEGER)');
  }
  async fetch(req) {
    const now = Date.now(), today = day(now), start = day(now-29*span);
    const sql = this.sql;
    const path = new URL(req.url).pathname;
    if(path.startsWith('/cache/')){
      const key = path.slice('/cache/'.length);
      if(!['npm','github'].includes(key)) return new Response(null,{status:400});
      if(req.method==='GET'){
        const rows = sql.exec('SELECT body,at FROM cache WHERE key=?',key).toArray();
        return Response.json(rows[0] ?? null);
      }
      if(req.method==='PUT'){
        const body = await req.text();
        sql.exec('INSERT INTO cache VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET body=excluded.body, at=excluded.at',key,body,now);
        return new Response(null,{status:204});
      }
      return new Response(null,{status:405});
    }
    sql.exec('DELETE FROM counts WHERE date < ?',start);
    if(req.method==='GET')
      return Response.json(sql.exec('SELECT date,kind,n FROM counts ORDER BY date DESC,kind').toArray());
    const kind = path.slice(1);
    if(version.test(kind)){
      const used = sql.exec('SELECT count(*) AS n FROM counts WHERE date=?',today).one().n;
      if(used>=64 && !sql.exec('SELECT 1 FROM counts WHERE date=? AND kind=?',today,kind).toArray().length)
        return new Response(null,{status:429});
    } else if(!['visit','view','missing','probe'].includes(kind)) return new Response(null,{status:400});
    sql.exec('INSERT INTO counts VALUES(?,?,1) ON CONFLICT(date,kind) DO UPDATE SET n=n+1',today,kind);
    return new Response(null,{status:204});
  }
}

function store(env) {
  return env.COUNTS.get(env.COUNTS.idFromName('daily-v1'));
}

export function missingKind(path) {
  return /(?:^|\/)(?:\.git|\.env|wp-admin|wp-login\.php|phpmyadmin|vendor\/phpunit|secrets\.ya?ml|config\.php)(?:[./]|$)/i.test(path)
    ? 'probe':'missing';
}

export function countMissing(env,ctx,path) {
  if(env.COUNTS && ctx) ctx.waitUntil(store(env).fetch('https://internal/'+missingKind(path),{method:'POST'}).catch(()=>{}));
}

export async function record(req,env) {
  const reject = () => new Response(null,{status:400});
  if(req.method!=='POST'||!req.body||new URL(req.url).search||
    !/^text\/plain(?:;|$)/i.test(req.headers.get('content-type')||'')||
    req.headers.get('content-encoding')||Number(req.headers.get('content-length'))>14)return reject();
  const reader=req.body.getReader();
  let value='';
  for(;;){
    const chunk=await reader.read();
    if(chunk.done)break;
    if(value.length+chunk.value.length>14){void reader.cancel();return reject()}
    value+=String.fromCharCode(...chunk.value);
  }
  const origin=req.headers.get('origin');
  if(value==='visit'||value==='view'){
    if(origin!==new URL(req.url).origin)return reject();
  }else if(origin||!version.test(value))return reject();
  if(!env.COUNTS)return new Response(null,{status:503});
  return store(env).fetch('https://internal/'+value,{method:'POST'});
}

const headers={'Cache-Control':'private, no-store','X-Robots-Tag':'noindex','Referrer-Policy':'no-referrer',
  'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"};
async function authorized(req,secret){
  if(!/^[!-~]{10,128}$/.test(secret||''))return false;
  const digest=async s=>new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s)));
  const [a,b]=await Promise.all([digest(req.headers.get('authorization')||''),digest('Basic '+btoa('admin:'+secret))]);
  return a.reduce((diff,x,i)=>diff|(x^b[i]),0)===0;
}

// Cloudflare Workers forbids redirect:'error' without a compat flag; 'manual' rejects 3xx via !r.ok.
async function upstream(url,extraHeaders={}){
  try{
    const r=await fetch(url,{
      headers:{'User-Agent':'modelcfg-stats','Accept':'application/json',...extraHeaders},
      signal:AbortSignal.timeout(4500),
      redirect:'manual',
    });
    if(!r.ok) return {data:null,error:`HTTP ${r.status}`};
    return {data:await r.json(),error:null};
  }catch(e){
    return {data:null,error:String(e?.message||e||'fetch failed')};
  }
}

async function cachedUpstream(env,key,url,extraHeaders={},force=false){
  const stub = store(env);
  let cached = null;
  try{
    cached = await stub.fetch('https://internal/cache/'+key).then(r=>r.ok?r.json():null);
  }catch{}
  if(!force && cached && Number.isFinite(cached.at) && Date.now()-cached.at < CACHE_TTL_MS){
    try{ return {data:JSON.parse(cached.body),error:null,cachedAt:cached.at,fromCache:true}; }catch{}
  }
  const fresh = await upstream(url,extraHeaders);
  if(fresh.data){
    try{
      await stub.fetch('https://internal/cache/'+key,{method:'PUT',body:JSON.stringify(fresh.data)});
    }catch{}
    return {data:fresh.data,error:null,cachedAt:Date.now(),fromCache:false};
  }
  if(cached){
    try{ return {data:JSON.parse(cached.body),error:fresh.error,cachedAt:cached.at,fromCache:true}; }catch{}
  }
  return {data:null,error:fresh.error,cachedAt:null,fromCache:false};
}

export async function admin(req,env){
  const u=new URL(req.url);
  if(req.method!=='GET'||u.protocol!=='https:'||!env.STATS_PASSWORD||!env.COUNTS)
    return new Response(null,{status:404,headers});
  if(!await authorized(req,env.STATS_PASSWORD))
    return new Response(null,{status:401,headers:{...headers,'WWW-Authenticate':'Basic realm="modelcfg admin"'}});
  const force = u.searchParams.get('refresh') === '1';
  const ghHeaders = env.GITHUB_TOKEN ? {Authorization:'Bearer '+env.GITHUB_TOKEN} : {};
  const [rows,npmRes,ghRes]=await Promise.all([
    store(env).fetch('https://internal/').then(r=>r.json()),
    cachedUpstream(env,'npm','https://api.npmjs.org/downloads/range/last-month/modelcfg',{},force),
    cachedUpstream(env,'github','https://api.github.com/repos/gavinz0228/modelcfg/releases?per_page=100',ghHeaders,force),
  ]);
  return new Response(dashboard(rows,npmRes.data,ghRes.data,Date.now(),{
    npmError:npmRes.error,ghError:ghRes.error,
    npmCachedAt:npmRes.fromCache?npmRes.cachedAt:null,
    ghCachedAt:ghRes.fromCache?ghRes.cachedAt:null,
  }),{headers:{...headers,'Content-Type':'text/html; charset=utf-8'}});
}

function summarizeReleases(releaseOrList){
  const list = Array.isArray(releaseOrList)
    ? releaseOrList
    : (releaseOrList && typeof releaseOrList === 'object' && releaseOrList.tag_name ? [releaseOrList] : []);
  if(!list.length) return '';
  let exe=0, zip=0, dmg=0;
  for(const rel of list){
    if(!Array.isArray(rel?.assets)) continue;
    for(const a of rel.assets){
      const n = a?.download_count;
      if(!Number.isSafeInteger(n) || n < 0) continue;
      const name = String(a?.name || '');
      if(name === 'modelcfg.exe') exe += n;
      else if(name.endsWith('.zip')) zip += n;
      else if(name.endsWith('.dmg')) dmg += n;
    }
  }
  const latest = list[0];
  const tag = typeof latest?.tag_name === 'string' && latest.tag_name.startsWith('v') && version.test(latest.tag_name.slice(1))
    ? latest.tag_name : '';
  const parts = [`exe · ${exe}`, `zip · ${zip}`];
  if(dmg > 0) parts.push(`dmg · ${dmg}`);
  const total = exe + zip + dmg;
  const latestParts = tag && Array.isArray(latest.assets)
    ? latest.assets
        .filter(a => Number.isSafeInteger(a?.download_count) && (a.name === 'modelcfg.exe' || String(a.name).endsWith('.zip') || String(a.name).endsWith('.dmg')))
        .map(a => `${esc(a.name)} · ${a.download_count}`)
    : [];
  const latestSuffix = latestParts.length ? ` (${esc(tag)}: ${latestParts.join(' / ')})` : '';
  return `${total} total (${parts.join(' / ')})${latestSuffix}`;
}

export function dashboard(rows,npm,release,now=Date.now(),meta={}){
  const days=Array.from({length:30},(_,i)=>day(now-i*span));
  const byDay=new Map(days.map(d=>[d,{visit:0,view:0,missing:0,probe:0,cli:0,versions:[]}]));
  for(const {date,kind,n} of rows){
    const row=byDay.get(date);
    if(!row||!Number.isSafeInteger(n))continue;
    if(version.test(kind)){row.cli+=n;row.versions.push(esc(kind)+' × '+n)}
    else if(['visit','view','missing','probe'].includes(kind))row[kind]=n;
  }
  let npm30d = 0, hasNpm = false;
  for(const item of Array.isArray(npm?.downloads)?npm.downloads:[]){
    if(byDay.has(item?.day)&&Number.isSafeInteger(item.downloads)){
      byDay.get(item.day).npm=item.downloads;
      npm30d += item.downloads;
      hasNpm = true;
    }
  }
  const downloads = summarizeReleases(release);
  const ghText = downloads
    ? (meta.ghCachedAt ? `${downloads} · cached` : downloads)
    : `unavailable${meta.ghError ? ` (${esc(meta.ghError)})` : ''}`;
  const today=byDay.get(days[0]);
  const latest=days.find(d=>byDay.get(d).npm!=null);
  const npmLabel = latest
    ? `npm · ${esc(latest)} (30d: ${npm30d})`
    : `npm · unavailable${meta.npmError ? ` (${esc(meta.npmError)})` : ''}`;
  const cells=days.map(d=>{
    const r=byDay.get(d);
    return '<tr>'+[d,r.npm??'—',r.visit,r.visit+r.view,r.cli,r.versions.join(', ')||'—',r.probe,r.missing]
      .map(v=>'<td>'+v+'</td>').join('')+'</tr>';
  }).join('');
  const cards=[
    [npmLabel, hasNpm ? (byDay.get(latest)?.npm ?? '—') : '—'],
    ['Browsers today',today.visit],
    ['Opted-in installs today',today.cli],
    ['404s today',today.missing+today.probe],
  ];
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>modelcfg · Usage</title><style>
body{background:#f4f7f5;color:#15392f;font:15px/1.55 system-ui;margin:4vw auto;width:min(94%,1160px)}
h1{font-size:clamp(32px,5vw,48px);letter-spacing:-.045em;margin:12px 0}
small{font-weight:700;letter-spacing:.12em}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr));gap:14px}
article,div{background:white;border:1px solid #d7e4de;border-radius:16px;overflow:auto}article{padding:20px}
article:first-child{background:#144d40;color:white}b{display:block;font-size:32px}table{width:100%;border-collapse:collapse;text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
td,th{padding:12px;border-bottom:1px solid #e8eeeb}th,tr:hover{background:#e3f2eb}p{color:#4e665f}
</style><small>MODELCFG / ADMIN</small><h1>Usage over 30 days</h1>
<p>UTC · Today is partial. npm reports completed days. GitHub release downloads, lifetime · ${ghText}</p>
<section>${cards.map(([label,n])=>'<article>'+label+'<b>'+n+'</b></article>').join('')}</section>
<p>Browser counts use a local date marker. CLI counts are voluntary daily reports, grouped by modelcfg version. Neither identifies people.</p>
<div><table><thead><tr><th>UTC day</th><th>npm</th><th>Browsers</th><th>Views</th><th>CLI</th><th>Versions</th><th>Likely probes</th><th>Other 404s</th></tr></thead><tbody>${cells}</tbody></table></div>
<p>— means unavailable. Local counters start at deployment. Zero means no reports recorded, including before collection began. Automated requests may affect counts.</p></html>`;
}
