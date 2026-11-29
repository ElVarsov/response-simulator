// Orchestration for any company case: set up → what's already moving → play out → decide.
import { writeFileSync, readFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initialState, derived, applyEffects, drawSurprises, signalStatus, formatValue } from './engine.js';
import { getCase } from './cases.js';
import { glossary, setupSchema, expandSetup, roundSchema, expandRound, DISCOVER, expandDiscover, DELIVER, expandBrief, codesFor, compactState } from './schemas.js';
import { callJSON, hasKey, isMock, newMeter, MODELS, PROVIDER } from './llm.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const RUNS = join(HERE, '..', 'runs');
const FIXTURE = join(HERE, '..', 'fixtures', 'recorded-run.json');
mkdirSync(RUNS, { recursive: true });

const QUARTERS = ['Q1', 'Q2', 'Q3', 'Q4'];
export const mode = () => (isMock() ? 'mock' : hasKey() ? 'live' : 'recorded');
const fixture = () => JSON.parse(readFileSync(FIXTURE, 'utf8'));
const recordedOnly = cs => !hasKey() && cs.id === 'vireon';
const needKey = () => { throw new Error('This needs an API key (see README). Without one, only the recorded Vireon example runs.'); };

// Quarter labels follow the case date.
function quarterLabels(cs, n) {
  const d = new Date(cs.date || Date.now());
  let y = d.getFullYear(), q = Math.floor(d.getMonth() / 3) + 2;
  return Array.from({ length: n }, () => { if (q > 4) { q = 1; y++; } return `${QUARTERS[q++ - 1]} ${y}`; });
}

// ---------- System prompt per case (stable within a case → cached by providers) ----------
const sysCache = new Map();
function systemFor(cs) {
  const key = `${cs.id}|${cs.updated}`;
  if (sysCache.has(key)) return sysCache.get(key);
  const s = `You run a strategic response simulation for ${cs.name}'s leadership team. Today is ${cs.date}. ${cs.description}
Rules:
- Use only the facts below. Cite fact ids in ev. Never invent figures; if one is missing, write [TO CHECK].
- Play each actor by its own goal and incentives, not by what is good for ${cs.name}.
- Plain, direct language. No hype. Reply with JSON only.
FACTS (id|text):
${cs.facts.map(f => `${f.id}|${f.text}`).join('\n') || 'none given'}
ACTORS (id|name|side|goal|levers|facts):
${cs.actors.map(a => `${a.id}|${a.name}|${a.side}|${a.goal}|${a.levers}|${(a.facts || []).join(',')}`).join('\n') || 'none given'}
LEADERSHIP: ${(cs.leaders || []).map(l => `${l.name} (${l.role})`).join('; ') || 'not given'}
${glossary(cs)}`;
  sysCache.set(key, s);
  return s;
}

const cleanEv = (cs, ev) => { const ids = new Set(cs.facts.map(f => f.id)); return (ev || []).filter(id => ids.has(id)); };
const slug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30);

// ---------- Options (moves) ----------
let customN = 0;
function normalizeVars(raw = {}) {
  const out = {};
  for (const [k0, v] of Object.entries(raw || {})) {
    const k = slug(k0); if (!k || !v) continue;
    const n = x => (isFinite(parseFloat(x)) ? parseFloat(x) : null);
    const min = n(v.min) ?? 0, max = Math.max(n(v.max) ?? 100, min);
    out[k] = { label: String(v.label || k).slice(0, 60), unit: String(v.unit || '').slice(0, 12), min, max, maxStep: n(v.maxStep) ?? (max - min) / 5, start: Math.max(min, Math.min(max, n(v.start) ?? min)), leaderOnly: !!v.leaderOnly };
  }
  return out;
}
// The case as one option sees it: base numbers plus any the option added.
export const viewFor = (cs, opt) => ({ ...cs, vars: { ...cs.vars, ...normalizeVars(opt?.newVars) } });

export function normalizeOption(cs, m = {}) {
  const newVars = normalizeVars(m.newVars);
  const vars = { ...cs.vars, ...newVars };
  const seenA = new Set(), seenL = new Set();
  const newActors = (Array.isArray(m.newActors) ? m.newActors : []).slice(0, 4).map(a => ({
    id: 'x_' + slug(String(a.id || a.name).replace(/^x_/, '')).slice(0, 22), name: String(a.name || a.id || 'New actor').slice(0, 40),
    side: a.side === 'inside' ? 'inside' : 'outside', goal: String(a.goal || '').slice(0, 120), levers: String(a.levers || '').slice(0, 120),
  })).filter(a => a.id !== 'x_' && !seenA.has(a.id) && seenA.add(a.id));
  const levers = (Array.isArray(m.levers) ? m.levers : []).slice(0, 10).map(l => ({
    key: slug(l.key || l.label) || 'lever', label: String(l.label || l.key || 'Lever').slice(0, 60),
    type: ['num', 'choice', 'text'].includes(l.type) ? l.type : 'text', unit: String(l.unit || '').slice(0, 12),
    // "3 years" with unit "years" → value "3" (no doubled unit on screen)
    value: (u => { const v = String(l.value ?? '').trim(); return u && v.toLowerCase().endsWith(' ' + u.toLowerCase()) ? v.slice(0, -u.length - 1) : v; })(String(l.unit || '').trim()).slice(0, 80),
    options: (Array.isArray(l.options) ? l.options : String(l.options || '').split('|')).map(s => String(s).trim()).filter(Boolean).slice(0, 8),
    maps: vars[l.maps] ? l.maps : 'none', op: l.op === 'add' ? 'add' : 'set',
  })).filter(l => !seenL.has(l.key) && seenL.add(l.key));
  return {
    id: /^[a-z0-9_-]{1,40}$/.test(m.id || '') ? m.id : `opt-${Date.now().toString(36)}-${++customN}`,
    label: String(m.label || 'Option').slice(0, 60), summary: String(m.summary || '').slice(0, 400),
    actors: (m.actors || []).filter(a => cs.actors.some(x => x.id === a)), newActors, newVars, levers,
    context: (Array.isArray(m.context) ? m.context : []).map(x => String(x).trim().slice(0, 240)).filter(Boolean).slice(0, 8),
    ...(m.preset ? { preset: true } : {}),
  };
}

// ---------- Set up: plain-language move → editable option, actors, numbers, assumptions, counters ----------
export async function setupMove({ caseId = 'vireon', text }) {
  const cs = getCase(caseId);
  text = String(text || '').trim().slice(0, 1200);
  if (!text) throw new Error('Describe the move first.');
  if (recordedOnly(cs)) return { ...fixture().setup, mode: 'recorded', note: 'Recorded mode shows the stored setup for the Vireon spearhead proposal. Add an API key to set up any move.' };
  if (!hasKey()) needKey();
  const meter = newMeter();
  const out = expandSetup(cs, await callJSON({
    system: systemFor(cs), schema: setupSchema(cs), meter, maxTokens: 1500, reasoning: 'medium',
    user: `TASK setup. Structure this move for ${cs.name}'s leadership.
new FIRST = up to 3 actors with a direct stake that ACTORS lacks (e.g. for an equity stake: the investee, the board, lenders; for a plant: a landlord, a union, local authorities); none if ACTORS covers it.
act = only ACTORS with a direct stake in THIS move. Test each: would it change what this actor does next quarter? If not, leave it out.
nv = 1-3 NEW quantities that this move's own players will push around and that are not in NUMBERS under any name (e.g. repairs per month, mechanic wage, cash reserve, stake value), each with a new descriptive snake_case key (never a number code), with start values from the facts or the supplied answers, or an index (100 = today). Leave it empty only if NUMBERS already covers what the players will change.
n, s = name and summary. lv = 2-6 levers specific to THIS move that leadership would tune (amounts, %, dates, yes/no), with the value the text implies or a sensible default; m = the code of an existing number it sets, else none; op = set or add.
as = 2-4 assumptions specific to THIS move, each checkable against a fact (cite it) or marked [TO CHECK] with ev empty; w = a measurable signal.
alt = 1-2 counter-options that pursue the same goal differently, each with its own lv. miss = only information the facts do not contain.
MOVE: """${text}"""`,
  }));
  // Drop added numbers that duplicate the company's own (same key, code or label).
  const norm = x => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\b(percent|pct|index|eur|m)\b/g, '').replace(/\s+/g, ' ').trim();
  const { toCode } = codesFor(cs);
  const taken = new Set([...Object.keys(cs.vars), ...Object.values(toCode), ...Object.values(cs.vars).map(v => norm(v.label))]);
  out.newVars = Object.fromEntries(Object.entries(out.newVars || {}).filter(([k, v]) => !taken.has(k) && !taken.has(norm(v.label))));
  const move = normalizeOption(cs, { ...out, id: undefined });
  if (!move.actors.length && !move.newActors.length) move.actors = cs.actors.map(a => a.id);
  return {
    mode: mode(), text, meter, move,
    assumptions: out.assumptions.map(a => ({ ...a, evidence: cleanEv(cs, a.evidence) })),
    counters: out.counters.map(c => normalizeOption(cs, { ...c, actors: move.actors, newActors: move.newActors, newVars: move.newVars })),
    missing: out.missing,
  };
}

// ---------- What's already moving ----------
function factsFor(cs, move, assumptions = []) {
  const s = new Set(assumptions.flatMap(a => a.evidence || []));
  for (const id of move?.actors || []) for (const f of cs.actors.find(a => a.id === id)?.facts || []) s.add(f);
  return s;
}

export async function discover({ caseId = 'vireon', move, assumptions = [] } = {}) {
  const cs = getCase(caseId);
  const meter = newMeter();
  const touched = move ? factsFor(cs, move, assumptions) : null;
  const rel = ev => (touched ? (ev || []).filter(x => touched.has(x)).length : 1);
  const instruments = signalStatus(cs).map(i => ({ ...i, relevant: rel(i.facts) > 0 }));
  // Rule findings: the case's own, plus one per fired signal it does not already cover.
  const own = cs.findings || [];
  const unitOf = i => (i.unit === '%' ? '%' : i.unit ? ' ' + i.unit : '');
  const fromSignals = instruments.filter(i => i.fired && !own.some(f => (f.evidence || []).some(e => (i.facts || []).includes(e))))
    .map(i => ({ id: `sig-${i.id}`, kind: 'tripwire', severity: 'high', title: `${i.q}: ${i.value}${unitOf(i)} (${i.rule})`, chain: [`The reading is ${i.value}${unitOf(i)}`, `The threshold says ${i.rule}`, 'The decision this signal guards needs revisiting'], evidence: i.facts || [] }));
  const rules = [...own, ...fromSignals].map(f => ({ ...f, relevant: rel(f.evidence) > 0, score: rel(f.evidence) })).sort((a, b) => (b.relevant - a.relevant) || (b.score - a.score));
  let extra = [];
  if (recordedOnly(cs)) extra = (fixture().discover_ai || []).map(f => ({ ...f, relevant: true }));
  else if (hasKey()) {
    const out = expandDiscover(await callJSON({
      system: systemFor(cs), schema: DISCOVER, meter, maxTokens: 800, reasoning: move ? 'medium' : 'low',
      user: move
        ? `TASK discover for this move. MOVE: ${move.summary}${move.levers?.length ? ' | LEVERS: ' + move.levers.map(l => `${l.label}: ${l.value} ${l.unit}`).join('; ') : ''}${move.context?.length ? ' | SUPPLIED BY LEADERSHIP (treat as fact): ' + move.context.join(' ; ') : ''}. Up to 4 things already in the facts that will threaten or help THIS move. Each c step is a short plain sentence (never bare ids); the last step says what it means for this move. Think about what the move competes with or depends on: cash and budgets, open decisions, capacity, incentives, people. If the move sits outside what the facts cover, one finding says what that leaves unknown, with [TO CHECK].`
        : `TASK discover. Up to 4 hidden chains of cause and effect across actors (inside and outside) that leadership is likely missing. Each c step is a short plain sentence. Skip these, already found: ${rules.map(f => f.title).join(' / ') || 'none'}`,
    }));
    extra = out.map((f, i) => ({ ...f, id: `ai-${i + 1}`, kind: 'ai', relevant: true, evidence: cleanEv(cs, f.evidence) }));
  }
  return { forMove: !!move, findings: [...extra, ...rules], instruments, meter, mode: mode() };
}

// ---------- Play it out ----------
// Rules the model does not always follow, enforced in code:
// - one reaction per actor per quarter (merge repeats into one)
// - watching is not acting: reviewing, monitoring, approving, flagging or warning changes no number
const WATCH_ONLY = /^\s*(review|monitor|assess|approv|evaluat|track|check|audit|oversee|watch|flag|warn|note|consider|study|analy[sz]e)/i;
export function guardReactions(list) {
  const byActor = new Map();
  for (const x of list) {
    const r = { ...x, effects: WATCH_ONLY.test(x.act || '') ? [] : (x.effects || []) };
    const prev = byActor.get(r.actor);
    if (!prev) { byActor.set(r.actor, r); continue; }
    prev.act = `${prev.act}; ${r.act.charAt(0).toLowerCase()}${r.act.slice(1)}`;
    prev.why = prev.why || r.why;
    prev.trigger = prev.trigger || r.trigger;
    prev.evidence = [...new Set([...(prev.evidence || []), ...(r.evidence || [])])].slice(0, 4);
    // Keep one effect per number: the first actor move on that number wins (no double-counting).
    const seen = new Set(prev.effects.map(e => e.var));
    prev.effects = [...prev.effects, ...r.effects.filter(e => !seen.has(e.var))].slice(0, 3);
  }
  return [...byActor.values()];
}

// One line describing a finished quarter, used as LAST QUARTER memory (also when resuming a run).
function lastLine(cs, l) {
  const chosen = l.response.options.find(o => o.id === l.response.pick) || l.response.options[0] || { label: '' };
  return `${l.quarter}: leadership decided "${chosen.label}"${l.surprises.length ? `; surprise: ${l.surprises.map(s => s.text).join(' ')}` : ''}; ${l.reactions.map(x => `${x.actor} ${x.act.slice(0, 80)}`).join('; ')}. Numbers now: ${JSON.stringify(compactState(cs, l.state))}.`;
}

// Play one option quarter by quarter. resume = { log, state, start, from } replays from a later quarter, keeping earlier ones.
// corrections = leadership comments on earlier output ({ round, quote, note }); the AI must follow them from that quarter on.
async function playOption(cs0, opt, rounds, seed, meter, emit = () => {}, resume = null, corrections = []) {
  const cs = viewFor(cs0, opt);
  const { toCode } = codesFor(cs);
  const start = resume?.start ? { ...resume.start } : initialState(cs, opt);
  const st = resume ? { ...resume.state } : { ...start };
  const quarters = quarterLabels(cs, rounds);
  const inPlay = [...(opt.actors?.length ? opt.actors : cs.actors.map(a => a.id)), ...(opt.newActors || []).map(a => a.id)].filter((x, i, a) => a.indexOf(x) === i);
  if (!inPlay.length) throw new Error(`Option "${opt.label}" has nobody to react. Pick at least one actor.`);
  const schema = roundSchema(cs, inPlay);
  const extraNums = Object.keys(opt.newVars || {}).map(k => `${toCode[k]}=${cs.vars[k].label} (${cs.vars[k].unit || '-'}, ±${cs.vars[k].maxStep})`).join('; ');
  const newLine = (opt.newActors || []).length ? ` NEW ACTORS (id|name|side|goal|levers): ${opt.newActors.map(a => `${a.id}|${a.name}|${a.side}|${a.goal}|${a.levers}`).join(' ; ')}.` : '';
  const leverLine = (opt.levers || []).map(l => `${l.label}: ${l.value}${l.unit ? ' ' + l.unit : ''}`).join('; ');
  const known = (opt.context || []).join(' ; ');
  const moveLine = `${opt.label}: ${opt.summary}${leverLine ? ` | LEVERS: ${leverLine}` : ''}${known ? ` | SUPPLIED BY LEADERSHIP (treat as fact): ${known}` : ''}`;
  const log = resume ? resume.log.map(l => ({ ...l })) : [];
  // Memory for step 5 (second-order effects): what each actor already did, and what happened last quarter.
  const done = {};      // actor id -> past actions
  const fired = new Set(); // surprises that already happened
  for (const l of log) { l.surprises.forEach(x => fired.add(x.id)); l.reactions.forEach(x => (done[x.actor] = done[x.actor] || []).push(x.act.slice(0, 70))); }
  let last = log.length ? lastLine(cs, log[log.length - 1]) : '';
  const nameOf = id => cs.actors.find(a => a.id === id)?.name || (opt.newActors || []).find(a => a.id === id)?.name || id;
  const fmtV = (k, v) => formatValue(cs.vars[k]?.unit, v);
  const engine = list => list.forEach(a => emit({ kind: 'engine', text: `${cs.vars[a.var]?.label || a.var}: ${fmtV(a.var, a.from)} → ${fmtV(a.var, a.to)}` }));
  for (let r = resume ? resume.from : 0; r < rounds; r++) {
    emit({ kind: 'quarter', text: quarters[r], round: r + 1 });
    const fix = corrections.filter(c => c.round <= r + 1);
    // Surprises land at the start of the quarter, so actors and leadership answer them in the same call.
    const surprises = drawSurprises(cs, st, r, seed, fired);
    surprises.forEach(s => fired.add(s.id));
    const applied = surprises.flatMap(s => { emit({ kind: 'surprise', text: s.text, round: r + 1 }); const a = applyEffects(cs, st, s.effects, { surprise: true }); engine(a); return a.map(x => ({ ...x, by: s.id })); });
    emit({ kind: 'ask', round: r + 1, text: `Asking ${inPlay.length} players and leadership how they respond: ${inPlay.map(nameOf).join(', ')}` });
    const der = derived(cs, st).map(d => `${d.label} ${d.value}${d.unit}`).join(', ');
    const thoughts = [];
    const fixLine = fix.length ? `
LEADERSHIP CORRECTIONS (the simulation must follow these; they override earlier output): ${fix.map(c => `on "${c.quote.slice(0, 160)}" (${quarters[c.round - 1] || 'Q' + c.round}): ${c.note}`).join(' ; ')}` : '';
    const user = `TASK round ${quarters[r]}. MOVE: ${moveLine}. ACTORS IN PLAY: ${inPlay.join(',')}.${newLine}${extraNums ? ` EXTRA NUMBERS: ${extraNums}.` : ''} STATE: ${JSON.stringify(compactState(cs, st))}${der ? ` | ${der}` : ''}. NEW SURPRISE THIS QUARTER: ${surprises.map(s => s.text).join(' ') || 'none'}.${r ? `
LAST QUARTER: ${last}` : ''}${Object.keys(done).length ? `
ALREADY DONE (never repeat or rephrase): ${Object.entries(done).map(([a, l]) => `${a}: ${l.join(' / ')}`).join(' ; ')}` : ''}
${r ? 'Step 5, second-order effects: each actor reacts to what happened LAST QUARTER or to the new surprise (leadership decision, a surprise, another actor move) and names it in tr. Pick only actors with something NEW to do; skip the rest.' : 'First quarter: actors react to the move itself (tr = "the move").'} r = 2-8 actors, most affected first, each actor at most once per quarter (combine its moves into one). L = leadership's 2-3 realistic answers to r and the surprise, one picked.${fixLine}`;
    const out = expandRound(cs, await callJSON({
      system: systemFor(cs0), schema, meter, maxTokens: 1400, user,
      onEvent: e => { if (e.kind === 'thinking') thoughts.push(e.text); if (e.kind !== 'model') emit({ ...e, round: r + 1 }); },
    }));
    const reactions = guardReactions(out.reactions.filter(x => inPlay.includes(x.actor)).map(x => ({ ...x, evidence: cleanEv(cs, x.evidence) })));
    for (const x of reactions) { emit({ kind: 'reaction', who: nameOf(x.actor), text: x.act, trigger: r ? x.trigger : '', round: r + 1 }); const a = applyEffects(cs, st, x.effects); engine(a); applied.push(...a.map(y => ({ ...y, by: x.actor }))); }
    const resp = { ...out.response, evidence: cleanEv(cs, out.response.evidence) };
    const chosen = resp.options.find(o => o.id === resp.pick) || resp.options[0] || { label: '', effects: [] };
    emit({ kind: 'leader', text: `Options: ${resp.options.map(o => o.label).join(' / ')}. Picked: ${chosen.label}`, blind: resp.blind_spot, round: r + 1 });
    { const a = applyEffects(cs, st, chosen.effects, { leader: true }); engine(a); applied.push(...a.map(x => ({ ...x, by: 'leadership' }))); }
    emit({ kind: 'done' });
    // Keep what the AI was told and its reasoning, so every quarter can be inspected and commented on.
    const entry = { round: r + 1, quarter: quarters[r], reactions, surprises, response: resp, applied, state: { ...st }, derived: derived(cs, st), prompt: user.slice(0, 6000), reasoning: thoughts.join(' ').slice(0, 2500), corrections: fix };
    log.push(entry);
    for (const x of reactions) (done[x.actor] = done[x.actor] || []).push(x.act.slice(0, 70));
    last = lastLine(cs, entry);
  }
  return { move: opt, vars: cs.vars, start, startDerived: derived(cs, start), log, final: { ...st }, finalDerived: derived(cs, st) };
}

const runs = new Map();
const save = run => { runs.set(run.id, run); writeFileSync(join(RUNS, `${run.id}.json`), JSON.stringify(run, null, 1)); return run; };
export function getRun(id) {
  if (runs.has(id)) return runs.get(id);
  const p = join(RUNS, `${String(id).replace(/[^\w-]/g, '')}.json`);
  if (existsSync(p)) { const r = JSON.parse(readFileSync(p, 'utf8')); runs.set(id, r); return r; }
  return null;
}
// Run history from disk, so finished runs survive a restart. Newest first.
export function listRuns(caseId) {
  for (const f of readdirSync(RUNS)) {
    const id = f.replace(/\.json$/, '');
    if (f.endsWith('.json') && !runs.has(id)) { try { runs.set(id, JSON.parse(readFileSync(join(RUNS, f), 'utf8'))); } catch {} }
  }
  return [...runs.values()].filter(r => !caseId || (r.caseId || 'vireon') === caseId)
    .sort((a, b) => String(b.created).localeCompare(String(a.created))).slice(0, 30)
    .map(r => ({ id: r.id, caseId: r.caseId || 'vireon', title: r.title, status: r.status, mode: r.mode, options: (r.moves || []).map(m => m.move.label), created: r.created, hasBrief: !!r.brief }));
}

export function startSimulation({ caseId = 'vireon', options = [], presetIds = [], rounds = 3, seed = 7, title } = {}) {
  const cs = getCase(caseId);
  const id = `run-${Date.now().toString(36)}`;
  const presets = (cs.presets || []).filter(p => presetIds.includes(p.id)).map(p => ({ ...p, preset: true }));
  const opts = [...presets, ...options].slice(0, 5).map(o => normalizeOption(cs, o));
  if (!opts.length) throw new Error('Pick at least one option.');
  rounds = Math.max(1, Math.min(4, +rounds || 3));
  if (recordedOnly(cs)) {
    const fx = fixture();
    const wanted = new Set(opts.map(o => o.id));
    const run = { ...fx.run, id, caseId: cs.id, created: new Date().toISOString(), mode: 'recorded' };
    run.moves = run.moves.filter(m => wanted.has(m.move.id));
    run.feed = (run.feed || []).filter(e => run.moves.some(m => m.move.label === e.opt));
    const skipped = opts.length - run.moves.length;
    if (skipped) run.note = `${skipped} option${skipped > 1 ? 's' : ''} skipped: playing new options needs an API key.`;
    return save(run);
  }
  if (!hasKey()) needKey();
  const meter = newMeter();
  const run = save({ id, caseId: cs.id, caseName: cs.name, created: new Date().toISOString(), status: 'running', mode: mode(), title: title ? String(title).slice(0, 80) : opts[0].label, rounds, seed, models: MODELS, moves: [], meter, feed: [], progress: { done: 0, total: opts.length * rounds } });
  // Live feed: what each option's simulation is doing right now (shown on Play it out while the run is going).
  const emitFor = o => ev => { if (ev.kind === 'done') { run.progress.done++; return; } run.feed.push({ at: Date.now(), opt: o.label, ...ev }); if (run.feed.length > 400) run.feed.shift(); };
  // One failing option does not throw away the others: keep what finished, say what failed.
  Promise.allSettled(opts.map(o => playOption(cs, o, rounds, seed, meter, emitFor(o))))
    .then(results => {
      run.moves = results.filter(r => r.status === 'fulfilled').map(r => r.value);
      const failed = results.map((r, i) => (r.status === 'rejected' ? `${opts[i].label}: ${String(r.reason?.message || r.reason).slice(0, 200)}` : null)).filter(Boolean);
      if (!run.moves.length) { run.status = 'error'; run.error = failed.join(' · '); }
      else { run.status = 'simulated'; if (failed.length) run.note = `Not played (an error): ${failed.join(' · ')}`; }
      save(run);
    });
  return run;
}

// ---------- Comment and rerun ----------
// Leadership selects part of the output (a reaction, a decision, the AI's reasoning or its instructions), comments on it,
// and replays that option from the commented quarter. Earlier quarters and the other options stay exactly as they were.
export function rerunFrom(runId, { moveId, comments = [] } = {}) {
  const prev = getRun(runId);
  if (!prev) throw new Error('Unknown run');
  if (prev.status === 'running') throw new Error('Run still running.');
  if (prev.mode === 'recorded' || !hasKey()) needKey();
  const cs = getCase(prev.caseId);
  const m = (prev.moves || []).find(x => x.move.id === moveId);
  if (!m) throw new Error('That option is not in this run.');
  const mine = comments.filter(c => c.opt === moveId && c.note && c.round >= 1 && c.round <= m.log.length)
    .map(c => ({ round: +c.round, quote: String(c.quote || '').slice(0, 300), note: String(c.note).slice(0, 400), where: String(c.where || '').slice(0, 30) }));
  if (!mine.length) throw new Error('Add at least one comment on this option first.');
  const from = Math.min(...mine.map(c => c.round)); // replay starts at the earliest commented quarter
  const resume = { log: m.log.slice(0, from - 1), state: from > 1 ? m.log[from - 2].state : m.start, start: m.start, from: from - 1 };
  const id = `run-${Date.now().toString(36)}`;
  const meter = newMeter();
  const run = save({
    id, caseId: prev.caseId, caseName: prev.caseName, created: new Date().toISOString(), status: 'running', mode: mode(),
    title: prev.title, rounds: prev.rounds, seed: prev.seed, models: MODELS, meter, feed: [], progress: { done: 0, total: prev.rounds - from + 1 },
    parent: prev.id, rerun: { moveId, label: m.move.label, from, quarter: m.log[from - 1]?.quarter }, comments: comments.slice(0, 40),
    moves: [],
  });
  const emit = ev => { if (ev.kind === 'done') { run.progress.done++; return; } run.feed.push({ at: Date.now(), opt: m.move.label, ...ev }); if (run.feed.length > 400) run.feed.shift(); };
  playOption(cs, m.move, prev.rounds, prev.seed, meter, emit, resume, mine)
    .then(res => { run.moves = prev.moves.map(x => (x.move.id === moveId ? res : x)); run.status = 'simulated'; save(run); })
    .catch(e => { run.status = 'error'; run.error = String(e.message || e); save(run); });
  return run;
}

// ---------- Decide ----------
function digest(cs, run) {
  return run.moves.map(m => {
    const vars = m.vars || cs.vars;
    const changed = Object.keys(m.start).filter(k => m.start[k] !== m.final[k]).map(k => `${vars[k]?.label || k} ${m.start[k]}→${m.final[k]}`).join(', ');
    const der = (m.finalDerived || []).map(d => `${d.label} ${d.value}${d.unit}`).join(', ');
    // Per quarter: what happened, and which number changed because of whom (so the brief attributes causes correctly).
    const rounds = m.log.map(l => {
      const cause = (l.applied || []).map(a => `${vars[a.var]?.label || a.var} ${a.from}→${a.to} (by ${a.by})`).join(', ');
      return `${l.quarter}: ${l.surprises.length ? `surprise: ${l.surprises.map(s => `${s.id} "${s.text.slice(0, 80)}"`).join('; ')} | ` : ''}${l.reactions.slice(0, 6).map(x => `${x.actor} ${x.act.slice(0, 80)}${x.trigger ? ` (after: ${x.trigger.slice(0, 50)})` : ''} [${x.evidence.join(',')}]`).join('; ')} | leadership: ${(l.response.options.find(o => o.id === l.response.pick) || {}).label} | blind: ${l.response.blind_spot}${cause ? ` | number changes: ${cause}` : ''}`;
    }).join('\n');
    const fixes = [...new Map(m.log.flatMap(l => l.corrections || []).map(c => [c.quote + c.note, c])).values()];
    return `OPTION id=${m.move.id} "${m.move.label}": ${m.move.summary}${m.move.context?.length ? ` | supplied by leadership: ${m.move.context.join(' ; ')}` : ''}${fixes.length ? ` | corrected by leadership during the simulation: ${fixes.map(c => `"${c.quote.slice(0, 100)}" → ${c.note}`).join(' ; ')}` : ''}${der ? ` | ${der}` : ''} | changed: ${changed || 'nothing measurable'}\n${rounds}`;
  }).join('\n\n');
}

export async function deliver(runId) {
  const run = getRun(runId);
  if (!run) throw new Error('Unknown run');
  if (run.status === 'running') throw new Error('Run still running.');
  if (run.mode === 'recorded') { run.brief = fixture().run.brief; run.status = 'delivered'; return save(run); }
  const cs = getCase(run.caseId);
  const meter = run.meter || newMeter();
  const out = expandBrief(await callJSON({
    system: systemFor(cs), schema: DELIVER, tier: 'deep', meter, maxTokens: 1800,
    user: `TASK brief. Compare the options for a leadership team with one meeting to decide. h = a recommendation: which option to choose and on what condition, in one sentence; name options by their label, never by id. pl = the plan for the recommended option: 3-6 next steps, each with an owner from LEADERSHIP and a timing. mv = one entry per option (id as given): v = a one-sentence verdict (never a single word); ch = how effects compounded, attributing each number change to its real cause as listed under number changes; a quarter without number changes moved nothing measurable, so describe only what actors did: 3-5 SEPARATE items, one step each (≤20 words), in order, at least one step per quarter in RUN and never beyond them, with numbers exactly as listed: who did what, and what that triggered next. Use only numbers that appear in RUN; never invent counts or amounts; then where it breaks and how to strengthen it. dp.who = the leader who owns that decision. Judge each option on what matters for ITS goal; ignore numbers that did not move for it. sg = measurable signals with a threshold and a source.\nRUN:\n${digest(cs, run)}`,
  }));
  out.risks = out.risks.map(r => ({ ...r, evidence: cleanEv(cs, r.evidence) }));
  run.brief = out; run.meter = meter; run.status = 'delivered';
  return save(run);
}

export function briefMarkdown(run) {
  const b = run.brief; if (!b) return '';
  let cs; try { cs = getCase(run.caseId || 'vireon'); } catch { cs = { name: run.caseName || '', facts: [] }; }
  const lab = id => run.moves.find(m => m.move.id === id)?.move.label || id;
  const L = [`# Decision brief: ${run.title || cs.name}`, '', `_${cs.name} · simulated ${run.created.slice(0, 10)} · ${run.mode} run · not a forecast_`, '', `**${b.headline}**`, ''];
  const keys = [...new Set(run.moves.flatMap(m => Object.keys(m.start).filter(k => m.start[k] !== m.final[k])))];
  if (keys.length || run.moves.some(m => (m.finalDerived || []).length)) {
    L.push('## End state', '| | Today | ' + run.moves.map(m => m.move.label).join(' | ') + ' |', '|---|---|' + run.moves.map(() => '---|').join(''));
    for (const d of run.moves[0].finalDerived || []) L.push(`| ${d.label} | ${formatValue(d.unit, d.start)} | ${run.moves.map(m => formatValue(d.unit, m.finalDerived.find(x => x.key === d.key)?.value)).join(' | ')} |`);
    for (const k of keys) { const v = run.moves.find(m => m.vars?.[k])?.vars[k] || { label: k }; L.push(`| ${v.label} | ${formatValue(v.unit, run.moves.find(m => k in m.start)?.start[k])} | ${run.moves.map(m => formatValue(v.unit, m.final[k])).join(' | ')} |`); }
    L.push('');
  }
  if (b.plan?.length) L.push('## Plan', '| Step | Owner | When |', '|---|---|---|', ...b.plan.map(x => `| ${x.action} | ${x.owner || '[TO CHECK]'} | ${x.when || ''} |`), '');
  L.push('## The options');
  for (const m of b.moves) L.push(`### ${lab(m.move)}`, m.verdict, '', ...(m.chain?.length ? ['How it compounded:', ...m.chain.map((x, i) => `${i + 1}. ${x}`), ''] : []), 'Breaks on:', ...m.breaks_on.map(x => `- ${x}`), '', 'Strengthen by:', ...m.strengthen.map(x => `- ${x}`), '');
  L.push('## Decision points', ...b.decision_points.map(x => `- **${x.when}**${x.owner ? ` (${x.owner})` : ''}: if ${x.trigger} → ${x.action}`), '');
  L.push('## Contingencies', ...b.contingencies.map(x => `- If ${x.if} → ${x.then}`), '');
  L.push('## Risks', ...b.risks.map(x => `- ${x.risk}${x.evidence.length ? ` (${x.evidence.join(', ')})` : ''}`), '');
  L.push('## Signals to watch', '| Signal | Threshold | Source |', '|---|---|---|', ...b.signals.map(x => `| ${x.signal} | ${x.threshold} | ${x.source} |`), '');
  L.push('## Open questions', ...b.open_questions.map(x => `- ${x}`), '');
  if (cs.facts?.length) L.push('## Evidence', ...cs.facts.map(f => `- **${f.id}** ${f.text}${f.src ? ` _(${f.src})_` : ''}`));
  return L.join('\n');
}

export function snapshot(caseId = 'vireon') {
  const cs = getCase(caseId);
  const st = initialState(cs);
  return { mode: mode(), provider: PROVIDER, models: MODELS, canBuild: hasKey(), case: cs, signals: signalStatus(cs), start: { state: st, derived: derived(cs, st) } };
}
