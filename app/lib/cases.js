// Company cases: the built-in Vireon case plus any the user creates, stored as JSON in app/cases/.
// A case is everything the simulator needs about one company: facts, actors, numbers, signals,
// surprises, leadership, example options. Every part is editable in the app.
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildVireonCase } from './vireon.js';
import { CASE, CASE_KEYS } from './schemas.js';
import { callJSON, hasKey, newMeter } from './llm.js';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'cases');
mkdirSync(DIR, { recursive: true });

const builtin = { vireon: buildVireonCase() };
const slug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30);
const str = (v, n) => String(v ?? '').slice(0, n);
const numOr = (v, d) => (typeof v === 'number' && isFinite(v) ? v : (isFinite(parseFloat(v)) ? parseFloat(v) : d));
const OPS = ['<', '<=', '>', '>='];

// Clean anything coming from the UI, the MCP or the model into a valid case.
export function normalizeCase(c = {}) {
  const facts = (c.facts || []).map((f, i) => ({ id: str(f.id, 6) || `F${i + 1}`, text: str(f.text, 400), src: str(f.src, 80) })).filter(f => f.text);
  const factIds = new Set(facts.map(f => f.id));
  const keepFacts = list => (list || []).map(String).filter(id => factIds.has(id)).slice(0, 6);
  const seen = new Set();
  const actors = (c.actors || []).map(a => ({
    id: slug(a.id || a.name) || 'actor', name: str(a.name || a.id, 60), side: a.side === 'inside' ? 'inside' : 'outside',
    role: str(a.role, 60), goal: str(a.goal, 160), levers: str(a.levers, 160), facts: keepFacts(a.facts),
  })).filter(a => a.name && !seen.has(a.id) && seen.add(a.id));
  const vars = {};
  for (const [k0, v] of Object.entries(c.vars || {})) {
    const k = slug(k0); if (!k || !v) continue;
    const min = numOr(v.min, 0), max = numOr(v.max, 100);
    vars[k] = { label: str(v.label || k, 60), unit: str(v.unit, 16), min, max: Math.max(max, min), maxStep: numOr(v.maxStep, (max - min) / 5), start: Math.max(min, Math.min(max, numOr(v.start, min))), leaderOnly: !!v.leaderOnly, ...(v.code ? { code: str(v.code, 4) } : {}), facts: keepFacts(v.facts) };
  }
  const signals = (c.signals || []).map((s, i) => ({
    id: slug(s.id || s.q) || `signal_${i + 1}`, q: str(s.q, 90), value: numOr(s.value, 0), unit: str(s.unit, 16),
    op: OPS.includes(s.op) ? s.op : '<', th: numOr(s.th, 0), ...(s.note ? { note: str(s.note, 120) } : {}), facts: keepFacts(s.facts),
  })).filter(s => s.q);
  const surprises = (c.surprises || []).map((s, i) => ({
    id: slug(s.id) || `surprise_${i + 1}`, text: str(s.text, 200),
    ...(s.pVar && vars[s.pVar] ? { pVar: s.pVar, pScale: numOr(s.pScale, 0.01) } : { p: Math.max(0, Math.min(1, numOr(s.p, 0.1))) }),
    ...(s.when && vars[s.when.var] ? { when: { var: s.when.var, op: OPS.includes(s.when.op) ? s.when.op : '<', th: numOr(s.when.th, 0) } } : {}),
    effects: (s.effects || []).filter(e => vars[e.var]).map(e => (typeof e.set === 'number' ? { var: e.var, set: e.set } : { var: e.var, delta: numOr(e.delta, 0) })),
    basis: str(s.basis, 40),
  })).filter(s => s.text);
  return {
    id: c.id, builtin: !!c.builtin, name: str(c.name, 60) || 'New company', description: str(c.description, 400), date: str(c.date, 10) || new Date().toISOString().slice(0, 10),
    defaultMove: str(c.defaultMove, 400), facts, actors, vars, derived: c.derived || null, signals, surprises,
    findings: (c.findings || []).slice(0, 12),
    leaders: (c.leaders || []).map(l => ({ name: str(l.name, 50), role: str(l.role, 60), owns: str(l.owns, 120), flags: l.flags || [] })).filter(l => l.name),
    presets: (c.presets || []).slice(0, 6),
    updated: c.updated || new Date().toISOString(),
  };
}

export function listCases() {
  const own = readdirSync(DIR).filter(f => f.endsWith('.json')).map(f => { try { return JSON.parse(readFileSync(join(DIR, f), 'utf8')); } catch { return null; } }).filter(Boolean);
  return [builtin.vireon, ...own].map(c => ({ id: c.id, name: c.name, description: c.description, builtin: !!c.builtin, facts: c.facts.length, actors: c.actors.length, vars: Object.keys(c.vars).length, updated: c.updated }));
}

export function getCase(id = 'vireon') {
  if (builtin[id]) return builtin[id];
  const p = join(DIR, `${slug(id)}.json`);
  if (!existsSync(p)) throw new Error(`Unknown company case: ${id}`);
  return JSON.parse(readFileSync(p, 'utf8'));
}

export function saveCase(c) {
  if (builtin[c.id]) throw new Error('The built-in case is read-only. Duplicate it to edit.');
  const out = normalizeCase({ ...c, id: slug(c.id) || newId(c.name), builtin: false, updated: new Date().toISOString() });
  writeFileSync(join(DIR, `${out.id}.json`), JSON.stringify(out, null, 1));
  return out;
}

export function deleteCase(id) {
  if (builtin[id]) throw new Error('The built-in case cannot be deleted.');
  const p = join(DIR, `${slug(id)}.json`);
  if (existsSync(p)) unlinkSync(p);
  return { ok: true };
}

function newId(name) {
  let base = slug(name) || 'company', id = base, i = 2;
  while (builtin[id] || existsSync(join(DIR, `${id}.json`))) id = `${base}_${i++}`;
  return id;
}

export function duplicateCase(id) {
  const src = getCase(id);
  return saveCase({ ...structuredClone(src), id: newId(`${src.name} copy`), name: `${src.name} (copy)`, builtin: false });
}

export function blankCase(name = 'New company') {
  return saveCase({
    id: newId(name), name, description: '', date: new Date().toISOString().slice(0, 10), facts: [], actors: [],
    vars: { revenue_index: { label: 'Revenue index (100 = today)', unit: 'idx', min: 40, max: 200, maxStep: 15, start: 100 } },
    signals: [], surprises: [], leaders: [], presets: [],
  });
}

// ---------- AI company builder ----------
const BUILDER = `You build company cases for a strategic response simulator. From a company description and optional data, produce the facts, actors, numbers, warning signals, surprises and leadership team the simulator needs.
Rules:
- Facts: only what the description or data says, one fact per item, with its number and source. Never invent figures. If something important is unknown, add a fact saying "[TO CHECK]: <what is unknown>".
- Actors: 4-12 people or groups who would react to the company's moves: outside (customers, competitors, distributors, regulators, investors, lenders) and inside (sales, operations, finance, staff, board). Use real names only if given.
- Numbers: 3-10 quantities a move could shift, each with a start value from the data. When the data gives no figure, make it an index with start 100 and say "(index, 100 = today)" in the label.
- Signals: current readings with the threshold that would mean "revisit". Only from the data; skip if none.
- Surprises: plausible external events with a chance per quarter.
Plain language. Reply with JSON only.
${CASE_KEYS}`;

export async function buildCaseWithAI({ name, description, data }) {
  if (!hasKey()) throw new Error('Building a company with AI needs an API key. Start a blank company instead and fill it in.');
  const meter = newMeter();
  const o = await callJSON({
    system: BUILDER, schema: CASE, meter, maxTokens: 3500, reasoning: 'medium',
    user: `COMPANY: ${str(name, 80)}\nDESCRIPTION: ${str(description, 2000)}\n${data ? `DATA:\n${str(data, 12000)}` : 'DATA: none given'}`,
  });
  const facts = (o.f || []).map((f, i) => ({ id: `F${i + 1}`, text: f.t, src: f.src || 'description' }));
  const fid = idx => [...new Set((idx || []).map(i => facts[Math.round(i) - 1]?.id).filter(Boolean))]; // 1-based, as the prompt says
  const vars = {};
  for (const v of o.v || []) vars[slug(v.k)] = { label: v.n, unit: v.u, start: v.start, min: v.min, max: v.max, maxStep: v.step, leaderOnly: !!v.lead };
  const c = saveCase({
    id: newId(o.nm || name), name: o.nm || name, description: o.d || description, date: o.dt, defaultMove: o.mv || '',
    facts,
    actors: (o.a || []).map(a => ({ id: a.id, name: a.n, side: a.side, role: a.role, goal: a.goal, levers: a.lev, facts: fid(a.f) })),
    vars,
    signals: (o.sg || []).map(s => ({ q: s.q, value: s.val, unit: s.u, op: s.op, th: s.th, facts: fid(s.f) })),
    surprises: (o.sp || []).map(s => ({ text: s.t, p: s.p, effects: vars[slug(s.k)] ? [{ var: slug(s.k), delta: s.d }] : [] })),
    leaders: (o.ld || []).map(l => ({ name: l.n, role: l.r, owns: l.own })),
  });
  return { case: c, meter };
}
