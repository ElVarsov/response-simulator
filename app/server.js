// HTTP server: web UI, JSON API, MCP endpoint and the signal watcher. No dependencies.
import './lib/env.js';
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mode, snapshot, discover, setupMove, startSimulation, rerunFrom, getRun, deliver, briefMarkdown, listRuns } from './lib/sim.js';
import { listCases, getCase, saveCase, deleteCase, duplicateCase, blankCase, buildCaseWithAI } from './lib/cases.js';
import { signalStatus } from './lib/engine.js';
import { handleRpc } from './lib/mcp.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const PUB = join(HERE, 'public');
const PORT = Number(process.env.PORT || 3000);
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.json': 'application/json' };

const send = (res, code, body, type = 'application/json') => {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const readBody = req => new Promise(r => { let b = ''; req.on('data', c => (b += c)); req.on('end', () => { try { r(b ? JSON.parse(b) : {}); } catch { r({}); } }); });

// Watcher: re-reads every company's signals on an interval and logs changes in what has fired.
// Deterministic, no model calls, so it can run 24/7 for free.
const lastFired = new Map();
const watchLog = [];
function watchTick() {
  for (const c of listCases()) {
    const fired = signalStatus(getCase(c.id)).filter(i => i.fired).map(i => i.id).join(',');
    if (fired !== lastFired.get(c.id)) { watchLog.unshift({ at: new Date().toISOString(), case: c.id, fired: fired.split(',').filter(Boolean) }); lastFired.set(c.id, fired); }
  }
  watchLog.length = Math.min(watchLog.length, 100);
}
watchTick();
setInterval(watchTick, Number(process.env.WATCH_INTERVAL_MS || 6 * 3600e3)).unref();

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const caseId = url.searchParams.get('case') || 'vireon';
  // PUBLIC_DEMO=1: safe public instance. Read-only companies, no MCP, no model calls (run it without an API key).
  if (process.env.PUBLIC_DEMO === '1') {
    const write = (p.startsWith('/api/cases') && req.method !== 'GET') || p === '/mcp' || p.endsWith('/rerun');
    if (write) return send(res, 403, { error: 'This is a public read-only demo. Run it locally (see the GitHub README) to create companies or run live.' });
  }
  try {
    if (p === '/mcp') {
      // Streamable HTTP transport, stateless: POST JSON-RPC in, application/json out. No server-initiated stream.
      const origin = req.headers.origin;
      if (origin && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)) return send(res, 403, { error: 'Origin not allowed' });
      const pv = req.headers['mcp-protocol-version'];
      if (pv && !['2025-06-18', '2025-03-26', '2024-11-05'].includes(pv)) return send(res, 400, { error: `Unsupported MCP-Protocol-Version ${pv}` });
      if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }); return res.end(); }
      const msg = await readBody(req);
      const out = Array.isArray(msg) ? (await Promise.all(msg.map(handleRpc))).filter(Boolean) : await handleRpc(msg);
      if (!out || (Array.isArray(out) && !out.length)) { res.writeHead(202); return res.end(); }
      return send(res, 200, out);
    }

    // Companies
    if (p === '/api/cases' && req.method === 'GET') return send(res, 200, listCases());
    if (p === '/api/cases' && req.method === 'POST') {
      const b = await readBody(req);
      if (b.from) return send(res, 200, duplicateCase(b.from));
      if (b.ai) return send(res, 200, (await buildCaseWithAI(b)).case);
      return send(res, 200, blankCase(b.name));
    }
    if (p.startsWith('/api/cases/')) {
      const id = decodeURIComponent(p.split('/')[3]);
      if (req.method === 'GET') return send(res, 200, getCase(id));
      if (req.method === 'PUT') return send(res, 200, saveCase({ ...(await readBody(req)), id }));
      if (req.method === 'DELETE') return send(res, 200, deleteCase(id));
    }

    // Simulation (all take a case id)
    if (p === '/api/state') return send(res, 200, snapshot(caseId));
    if (p === '/api/setup' && req.method === 'POST') { const b = await readBody(req); return send(res, 200, await setupMove({ caseId: b.case || caseId, text: b.text })); }
    if (p === '/api/discover' && req.method === 'POST') { const b = await readBody(req); return send(res, 200, await discover({ caseId: b.case || caseId, move: b.move, assumptions: b.assumptions })); }
    if (p === '/api/simulate' && req.method === 'POST') { const b = await readBody(req); return send(res, 200, startSimulation({ ...b, caseId: b.case || caseId })); }
    if (p === '/api/runs') return send(res, 200, listRuns(url.searchParams.get('case') || undefined));
    if (p.startsWith('/api/run/')) {
      const [, , , id, action] = p.split('/');
      if (action === 'deliver' && req.method === 'POST') return send(res, 200, await deliver(id));
      if (action === 'rerun' && req.method === 'POST') return send(res, 200, rerunFrom(id, await readBody(req)));
      const run = getRun(id);
      if (!run) return send(res, 404, { error: 'not found' });
      if (action === 'brief.md') return send(res, 200, briefMarkdown(run), 'text/markdown; charset=utf-8');
      return send(res, 200, run);
    }
    if (p === '/api/watch') return send(res, 200, { log: watchLog });

    const file = normalize(join(PUB, p === '/' ? 'index.html' : p));
    if (file.startsWith(PUB) && existsSync(file) && statSync(file).isFile()) return send(res, 200, readFileSync(file), TYPES[extname(file)] || 'application/octet-stream');
    send(res, 404, { error: 'not found' });
  } catch (e) {
    send(res, /Unknown company|not found/i.test(e.message) ? 404 : /read-only|cannot be deleted|needs an API key|Pick at least|Describe/i.test(e.message) ? 400 : 500, { error: String(e.message || e) });
  }
}).listen(PORT, '0.0.0.0', () => console.log(`Response simulator on http://localhost:${PORT} (${mode()} mode)`));
