// Response Simulator UI. Any company, every field editable. One job per screen, detail on demand.
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const api = async (path, body, method) => {
  const opts = body === undefined && !method ? {} : { method: method || 'POST', headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) };
  let r;
  try { r = await fetch(path, { ...opts, signal: AbortSignal.timeout(240000) }); }
  catch (e) { throw new Error(e.name === 'TimeoutError' ? 'The server took more than 4 minutes. Try again.' : 'Cannot reach the app server. Is it running?'); }
  const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status); return j;
};
const clone = o => JSON.parse(JSON.stringify(o));
const slug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30);

const STEPS = [['company', 'Company'], ['setup', 'Set up'], ['signals', 'What\'s already moving'], ['options', 'Options'], ['play', 'Play it out'], ['decide', 'Decide']];
const S = { step: 'company', caseId: localStorage.getItem('rsim.case') || 'vireon', cases: [], snap: null, edit: null, text: '', setup: null, disc: null, discFor: null, picked: new Set(), rounds: 3, seed: 7, run: null, tab: 0, busy: false, err: '', showExamples: false, form: { name: '', description: '', data: '' } };

// ---------- Lookups ----------
const CS = () => S.snap.case;
const fact = id => CS().facts.find(f => f.id === id);
const cast = () => S.setup?.cast || { actors: [], newActors: [], newVars: [] };
const actor = id => CS().actors.find(a => a.id === id) || cast().newActors.find(a => a.id === id) || (S.run?.moves || []).flatMap(m => m.move.newActors || []).find(a => a.id === id) || { name: id, side: '', role: '' };
const varsFor = m => m?.vars || { ...CS().vars, ...varsObj(cast().newVars) };
const varsObj = list => Object.fromEntries((list || []).filter(v => v.key).map(v => [slug(v.key), { label: v.label, unit: v.unit, start: +v.start || 0, min: +v.min || 0, max: +v.max || 100, maxStep: +v.maxStep || 10 }]));
const ownOptions = () => (S.setup ? [S.setup.move, ...S.setup.counters] : []);
const presets = () => (CS().presets || []).map(p => ({ ...p, preset: true }));
const optionList = () => { const own = ownOptions(); return own.length && !S.showExamples ? own : [...own, ...presets().filter(p => !own.some(o => o.id === p.id))]; };
const LOWER_BETTER = /\b(lost|loss|cost|churn|debt|delay|return rate|risk|tariff|duty|price war|attrition|lapse)/i;
// Money reads as symbol + K/M/B (same rule as formatValue in lib/engine.js): €4.5M, €600K, €2.9K.
const CUR = { EUR: '€', '€': '€', USD: '$', '$': '$', GBP: '£', '£': '£', JPY: '¥', '¥': '¥', CHF: 'CHF ', SEK: 'SEK ', NOK: 'NOK ', DKK: 'DKK ' };
const SCALE = { k: 1e3, thousand: 1e3, thousands: 1e3, m: 1e6, mn: 1e6, mil: 1e6, milli: 1e6, million: 1e6, millions: 1e6, b: 1e9, bn: 1e9, billion: 1e9, billions: 1e9 };
function money(unit, v) {
  const m = String(unit || '').trim().replace(/…$/, '').match(/^(EUR|USD|GBP|JPY|CHF|SEK|NOK|DKK|€|\$|£|¥)\s*([a-z]+)?\.?$/i);
  if (!m || v == null || v === '' || !isFinite(+v)) return null;
  const base = +v * (SCALE[(m[2] || '').toLowerCase()] || 1), a = Math.abs(base);
  const [d, s] = a >= 1e9 ? [1e9, 'B'] : a >= 1e6 ? [1e6, 'M'] : a >= 1e3 ? [1e3, 'K'] : [1, ''];
  const x = base / d;
  return `${base < 0 ? '−' : ''}${CUR[m[1].toUpperCase()] || CUR[m[1]]}${+Math.abs(x).toFixed(Math.abs(x) < 10 && s ? 2 : 1)}${s}`;
}
const fmt = (unit, v) => v == null || v === '' ? '–' : money(unit, v) ?? (unit === '%' ? `${+(+v).toFixed(1)}%` : unit === 'h' ? `${+(+v).toFixed(0)}h` : unit === 'idx' ? `${Math.round(v)}` : `${+(+v).toFixed(2)}${unit ? ' ' + unit : ''}`);
const ev = ids => (ids || []).length ? `<span class="src">Source ${ids.map(id => `<button class="ev" data-ev="${esc(id)}" title="${esc(fact(id)?.text || '')}">${esc(id)}</button>`).join('')}</span>` : '';
const head = (title, lede, action = '') => `<div class="head"><div><h1>${title}</h1>${lede ? `<p class="lede">${lede}</p>` : ''}</div>${action}</div>`;
const btn = (label, act, cls = '') => `<button class="btn ${cls}" data-act="${act}" ${S.busy ? 'disabled' : ''}>${label}</button>`;
const next = (label, to) => btn(`${label} →`, `go:${to}`);
const note = t => t ? `<p class="note">${esc(t)}</p>` : '';
const errLine = () => S.err ? `<p class="err">${esc(S.err)}</p>` : '';

// ---------- Editable tables ----------
// cols: {k, label, type: text|num|area|select|bool|list, options, width}. Rows edit in place at `path`.
function grid(path, rows, cols, { add = 'Add', readonly = false, empty = 'Nothing yet.', addClass = '' } = {}) {
  const cell = (r, i, c) => {
    const p = `${path}.${i}.${c.k}`, v = r[c.k];
    if (readonly) return `<td>${c.type === 'bool' ? (v ? 'yes' : '') : c.type === 'list' ? esc((v || []).join(', ')) : c.type === 'select' ? esc((c.options.find(o => (o.v ?? o) === v) || {}).l ?? v ?? '') : esc(v ?? '')}</td>`;
    if (c.type === 'select') return `<td><select data-f="${p}">${c.options.map(o => { const val = o.v ?? o, lab = o.l ?? o; return `<option value="${esc(val)}" ${String(val) === String(v ?? '') ? 'selected' : ''}>${esc(lab)}</option>`; }).join('')}</select></td>`;
    if (c.type === 'bool') return `<td class="c"><input type="checkbox" data-f="${p}" data-kind="bool" ${v ? 'checked' : ''}></td>`;
    if (c.type === 'area') return `<td><textarea data-f="${p}" rows="${String(v ?? '').length > 70 ? 2 : 1}">${esc(v ?? '')}</textarea></td>`;
    if (c.type === 'list') return `<td><input data-f="${p}" data-kind="list" value="${esc((v || []).join(', '))}" placeholder="F1, F2"></td>`;
    return `<td><input data-f="${p}" ${c.type === 'num' ? 'data-kind="num" inputmode="decimal"' : ''} value="${esc(v ?? '')}"></td>`;
  };
  return `<table class="grid ${readonly ? 'ro' : ''}"><thead><tr>${cols.map(c => `<th ${c.width ? `style="width:${c.width}"` : ''}>${c.label}</th>`).join('')}${readonly ? '' : '<th></th>'}</tr></thead><tbody>
    ${rows.length ? rows.map((r, i) => `<tr>${cols.map(c => cell(r, i, c)).join('')}${readonly ? '' : `<td class="c"><button class="del" data-del="${path}.${i}" title="Remove" aria-label="Remove row">×</button></td>`}</tr>`).join('') : `<tr><td colspan="${cols.length + 1}" class="muted">${empty}</td></tr>`}
  </tbody></table>${readonly ? '' : `<button class="${addClass || 'link add'}" data-add="${path}">+ ${add}</button>`}`;
}
const ROOTS = { edit: () => S.edit, setup: () => S.setup, form: () => S.form };
function walk(path) { const keys = path.split('.'); let o = ROOTS[keys.shift()](); while (keys.length > 1) o = o[keys.shift()]; return [o, keys[0]]; }
function setPath(path, value) { const [o, k] = walk(path); o[k] = value; }

// ---------- Chrome ----------
function drawChrome() {
  const i = STEPS.findIndex(s => s[0] === S.step);
  $('#steps').innerHTML = STEPS.map(([id, label], n) => `<button class="${id === S.step ? 'on' : n < i ? 'past' : ''}" data-go="${id}"><span>${n + 1}</span>${label}</button>`).join('');
  $('#casename').textContent = S.snap ? `${CS().name}${CS().date ? ' · as of ' + CS().date : ''}` : '';
  const mt = S.run?.meter, m = S.snap?.mode;
  const PROV = { groq: 'Groq', gemini: 'Gemini', openrouter: 'OpenRouter', custom: 'custom API' };
  $('#mode').innerHTML = !m ? '' : m === 'recorded' ? '<span class="dot"></span>Recorded demo (no API key)' : `<span class="dot live"></span>${m === 'mock' ? 'Mock model (test mode)' : `Live AI · ${PROV[S.snap.provider] || S.snap.provider}`}${mt?.calls ? ` · ${mt.calls} calls${mt.cost_usd ? ` · $${mt.cost_usd.toFixed(3)}` : ''}` : ''}`;
  $('#mode').title = m === 'recorded' ? 'No API key set. Only the recorded Vireon example runs.' : S.snap ? `${S.snap.models.fast} / ${S.snap.models.deep}` : '';
}

// ---------- Company: pick, create, edit ----------
const FACT_COLS = [{ k: 'id', label: 'Id', width: '64px' }, { k: 'text', label: 'Fact', type: 'area' }, { k: 'src', label: 'Source', width: '22%' }];
const ACTOR_COLS = [{ k: 'name', label: 'Name', width: '16%' }, { k: 'side', label: 'Side', type: 'select', options: ['outside', 'inside'], width: '90px' }, { k: 'role', label: 'Role', width: '14%' }, { k: 'goal', label: 'Goal', type: 'area' }, { k: 'levers', label: 'Levers they can pull', type: 'area' }, { k: 'facts', label: 'Facts', type: 'list', width: '90px' }];
const VAR_COLS = [{ k: 'label', label: 'Number', width: '24%' }, { k: 'unit', label: 'Unit', width: '70px' }, { k: 'start', label: 'Today', type: 'num' }, { k: 'min', label: 'Min', type: 'num' }, { k: 'max', label: 'Max', type: 'num' }, { k: 'maxStep', label: 'Max change / quarter', type: 'num' }, { k: 'leaderOnly', label: 'Leadership only', type: 'bool', width: '80px' }];
const OPS = [{ v: '<', l: 'below' }, { v: '<=', l: 'at or below' }, { v: '>', l: 'above' }, { v: '>=', l: 'at or above' }];
const SIG_COLS = [{ k: 'q', label: 'Signal', type: 'area' }, { k: 'value', label: 'Now', type: 'num', width: '80px' }, { k: 'unit', label: 'Unit', width: '64px' }, { k: 'op', label: 'Revisit if', type: 'select', options: OPS, width: '110px' }, { k: 'th', label: 'Threshold', type: 'num', width: '90px' }, { k: 'facts', label: 'Facts', type: 'list', width: '90px' }];
const LEAD_COLS = [{ k: 'name', label: 'Name', width: '22%' }, { k: 'role', label: 'Role', width: '28%' }, { k: 'owns', label: 'Owns' }];

function toDraft(c) {
  const d = clone(c);
  d.varsList = Object.entries(d.vars).map(([key, v]) => ({ key, ...v }));
  d.surpriseList = (d.surprises || []).map(s => ({ ...s, pct: s.pVar ? '' : Math.round((s.p || 0) * 100), var: s.effects?.[0]?.var || '', change: s.effects?.[0]?.delta ?? s.effects?.[0]?.set ?? '' }));
  return d;
}
function fromDraft(d) {
  const out = clone(d);
  out.vars = Object.fromEntries(d.varsList.filter(v => v.label || v.key).map(v => [slug(v.key || v.label), { label: v.label, unit: v.unit, start: +v.start || 0, min: +v.min || 0, max: +v.max || 100, maxStep: +v.maxStep || 10, leaderOnly: !!v.leaderOnly, ...(v.code ? { code: v.code } : {}), facts: v.facts || [] }]));
  out.surprises = d.surpriseList.filter(s => s.text).map(s => {
    const rest = s.effects?.slice(1) || [];
    const first = s.var ? (s.effects?.[0] && 'set' in s.effects[0] && s.effects[0].var === s.var ? { var: s.var, set: +s.change } : { var: slug(s.var), delta: +s.change || 0 }) : null;
    return { id: s.id, text: s.text, ...(s.pVar ? { pVar: s.pVar, pScale: s.pScale } : { p: Math.max(0, Math.min(100, +s.pct || 0)) / 100 }), ...(s.when ? { when: s.when } : {}), effects: [...(first ? [first] : []), ...rest], basis: s.basis || '' };
  });
  delete out.varsList; delete out.surpriseList;
  return out;
}

const svg = d => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  edit: svg('<path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M14 6l4 4"/>'),
  view: svg('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  copy: svg('<rect x="9" y="9" width="11" height="11" rx="1"/><path d="M5 15V5a1 1 0 0 1 1-1h10"/>'),
  trash: svg('<path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13"/><path d="M9 7V4h6v3"/>'),
};

function companyView() {
  if (S.edit) return caseEditor();
  // The whole card opens the company; the icons do the rest.
  const card = c => `<article class="case ${c.id === S.caseId ? 'current' : ''}" data-act="use:${c.id}" tabindex="0" role="button" aria-pressed="${c.id === S.caseId}" aria-label="Select ${esc(c.name)}">
    <div><h3>${esc(c.name)}${c.builtin ? ' <span class="tag">example</span>' : ''}${c.id === S.caseId ? ' <span class="tag on">selected</span>' : ''}</h3><p>${esc(c.description || 'No description yet.')}</p>
    <small>${c.facts} facts · ${c.actors} players · ${c.vars} numbers</small></div>
    <div class="case-actions">
      <button class="icon" data-act="edit:${c.id}" title="${c.builtin ? 'View' : 'Edit'}" aria-label="${c.builtin ? 'View' : 'Edit'} ${esc(c.name)}">${c.builtin ? ICON.view : ICON.edit}</button>
      <button class="icon" data-act="dup:${c.id}" title="Duplicate" aria-label="Duplicate ${esc(c.name)}">${ICON.copy}</button>
      ${c.builtin ? '' : `<button class="icon danger" data-act="delcase:${c.id}" title="Delete" aria-label="Delete ${esc(c.name)}">${ICON.trash}</button>`}
    </div>
  </article>`;
  return head('Which company?', '', S.snap ? next('Set up a move', 'setup') : '') + `
    <div class="cases">${S.cases.map(card).join('')}</div>
    <section class="block newco">
      <h2>New company</h2>
      <div class="fields">
        <label>Name<input data-f="form.name" value="${esc(S.form.name)}" placeholder="e.g. Nordlys Bikes"></label>
        <label class="wide">What the company is and does, with any figures you know<textarea data-f="form.description" rows="3" placeholder="e.g. Finnish e-bike maker, EUR 40M revenue, 180 staff, sells through 60 dealers in the Nordics; main rival is…">${esc(S.form.description)}</textarea></label>
        <label class="wide">Data (optional): paste figures, a CSV, meeting notes<textarea data-f="form.data" rows="4" placeholder="Paste anything the simulation should know. Every number becomes a fact the agents must cite.">${esc(S.form.data)}</textarea></label>
      </div>
      <div class="row-actions">${S.snap?.canBuild ? btn(S.busy ? 'Drafting the company…' : 'Draft it with AI', 'buildcase') : '<span class="muted">Drafting with AI needs an API key.</span>'}<button class="link" data-act="blankcase">Start blank and fill it in yourself</button></div>
      ${errLine()}
    </section>`;
}

function caseEditor() {
  const d = S.edit, ro = !!d.builtin;
  const varOpts = [{ v: '', l: '—' }, ...d.varsList.map(v => ({ v: v.key || slug(v.label), l: v.label || v.key }))];
  const SUR_COLS = [{ k: 'text', label: 'Event', type: 'area' }, { k: 'pct', label: 'Chance / quarter (%)', type: 'num', width: '110px' }, { k: 'var', label: 'Hits number', type: 'select', options: varOpts, width: '22%' }, { k: 'change', label: 'Change', type: 'num', width: '90px' }];
  const sec = (title, sub, body) => `<section class="block"><h2>${title}</h2>${body}</section>`;
  return head(ro ? `${esc(d.name)} (example, read-only)` : `Edit ${esc(d.name)}`, ro ? 'Read-only. Duplicate it to edit.' : '',
    ro ? `<div class="row-actions">${btn('Duplicate to edit', `dup:${d.id}`)}<button class="link" data-act="closeedit">Back</button></div>` : `<div class="row-actions">${btn(S.busy ? 'Saving…' : 'Save', 'savecase')}<button class="link" data-act="closeedit">Cancel</button></div>`) + errLine() + `
    ${sec('Company', '', ro ? `<dl class="facts-dl"><dt>Name</dt><dd>${esc(d.name)}</dd><dt>Description</dt><dd>${esc(d.description)}</dd><dt>As of</dt><dd>${esc(d.date)}</dd><dt>Example move</dt><dd>${esc(d.defaultMove)}</dd></dl>` : `<div class="fields">
      <label>Name<input data-f="edit.name" value="${esc(d.name)}"></label><label>As of (date)<input data-f="edit.date" value="${esc(d.date)}" placeholder="YYYY-MM-DD"></label>
      <label class="wide">Description<textarea data-f="edit.description" rows="2">${esc(d.description)}</textarea></label>
      <label class="wide">Example move (prefilled on Set up)<textarea data-f="edit.defaultMove" rows="2">${esc(d.defaultMove || '')}</textarea></label></div>`)}
    ${sec(`Facts (${d.facts.length})`, 'One fact per row, with its number and source. Agents cite these ids; anything missing should say [TO CHECK].', grid('edit.facts', d.facts, FACT_COLS, { add: 'Add fact', readonly: ro }))}
    ${sec(`Players (${d.actors.length})`, 'Everyone who could react to a move, outside and inside the company.', grid('edit.actors', d.actors, ACTOR_COLS, { add: 'Add player', readonly: ro }))}
    ${sec(`Numbers (${d.varsList.length})`, 'What a move can shift. The engine caps each change per quarter; leadership-only numbers move only by leadership decisions.', grid('edit.varsList', d.varsList, VAR_COLS, { add: 'Add number', readonly: ro }))}
    ${sec(`Warning signals (${d.signals.length})`, 'Current readings and the threshold that means "revisit the decision".', grid('edit.signals', d.signals, SIG_COLS, { add: 'Add signal', readonly: ro }))}
    ${sec(`Surprises (${d.surpriseList.length})`, 'Outside events drawn each quarter by chance. The same seed replays the same surprises.', grid('edit.surpriseList', d.surpriseList, SUR_COLS, { add: 'Add surprise', readonly: ro }))}
    ${sec(`Leadership (${d.leaders.length})`, 'Who decides.', grid('edit.leaders', d.leaders, LEAD_COLS, { add: 'Add person', readonly: ro }))}`;
}
const ROW_TEMPLATES = {
  'edit.facts': () => ({ id: `F${(S.edit.facts.length + 1)}`, text: '', src: '' }),
  'edit.actors': () => ({ id: '', name: '', side: 'outside', role: '', goal: '', levers: '', facts: [] }),
  'edit.varsList': () => ({ key: '', label: '', unit: '', start: 100, min: 0, max: 200, maxStep: 15, leaderOnly: false }),
  'edit.signals': () => ({ q: '', value: 0, unit: '', op: '<', th: 0, facts: [] }),
  'edit.surpriseList': () => ({ text: '', pct: 10, var: '', change: 0, effects: [] }),
  'edit.leaders': () => ({ name: '', role: '', owns: '' }),
  'setup.assumptions': () => ({ text: '', watch: '', evidence: [] }),
  'setup.cast.newActors': () => ({ id: '', name: '', side: 'outside', goal: '', levers: '' }),
  'setup.missing': () => ({ q: '', a: '' }),
  'setup.cast.newVars': () => ({ key: '', label: '', unit: '', start: 100, min: 0, max: 200, maxStep: 15 }),
};
const leverTemplate = () => ({ key: '', label: '', type: 'text', value: '', unit: '', options: [], maps: 'none', op: 'set' });

// ---------- Set up ----------
function optionEditor(o, path) {
  const vars = { ...CS().vars, ...varsObj(cast().newVars) };
  const mapOpts = [{ v: 'none', l: 'steers behaviour' }, ...Object.entries(vars).map(([k, v]) => ({ v: k, l: `sets: ${v.label}` }))];
  const LEVER_COLS = [{ k: 'label', label: 'Setting', width: '26%' }, { k: 'value', label: 'Value', width: '14%' }, { k: 'unit', label: 'Unit', width: '70px' }, { k: 'type', label: 'Type', type: 'select', options: [{ v: 'num', l: 'number' }, { v: 'choice', l: 'choice' }, { v: 'text', l: 'text' }], width: '90px' }, { k: 'optionsText', label: 'Choices (a | b)', width: '16%' }, { k: 'maps', label: 'Effect', type: 'select', options: mapOpts }, { k: 'op', label: 'How', type: 'select', options: [{ v: 'set', l: 'sets to' }, { v: 'add', l: 'adds' }], width: '80px' }];
  o.levers.forEach(l => { if (l.optionsText === undefined) l.optionsText = (l.options || []).join(' | '); });
  return `<div class="fields">
      <label class="wide">Name<input data-f="${path}.label" value="${esc(o.label)}" maxlength="60"></label>
      <label class="wide">What the company does<textarea data-f="${path}.summary" rows="2">${esc(o.summary)}</textarea></label>
    </div>
    <h3 class="sub">Settings</h3>
    ${grid(`${path}.levers`, o.levers, LEVER_COLS, { add: 'Add setting', addClass: 'btn ghost small', empty: 'No settings yet. Add the amounts, dates or choices leadership would tune.' })}`;
}

function setupView() {
  if (!S.setup) return head(`What move is ${esc(CS().name)} considering?`, '') + `
    <div class="compose">
      <textarea id="movetext" rows="4" placeholder="e.g. Raise prices 8% in Germany from January">${esc(S.text || CS().defaultMove || '')}</textarea>
      <div class="compose-foot"><span class="muted">Ctrl+Enter to set up · or <button class="link" data-act="manual">start from an empty option</button></span>${btn(S.busy ? 'Setting up…' : 'Set up the simulation', 'setup')}</div>
    </div>${S.busy ? `<p class="waiting">The AI is reading ${CS().facts.length} facts about ${esc(CS().name)}, deciding who has a stake and what has to be true. Usually 5–40 seconds.</p>` : ''}${errLine()}`;
  const s = S.setup, c = s.cast;
  const chip = a => `<label class="chip ${c.actors.includes(a.id) ? 'on' : ''}"><input type="checkbox" data-actor="${a.id}" ${c.actors.includes(a.id) ? 'checked' : ''}>${esc(a.name)}</label>`;
  const picked = side => CS().actors.filter(a => a.side === side && c.actors.includes(a.id)).map(chip).join('');
  const others = CS().actors.filter(a => !c.actors.includes(a.id));
  const NA_COLS = [{ k: 'name', label: 'Name', width: '22%' }, { k: 'side', label: 'Side', type: 'select', options: ['outside', 'inside'], width: '90px' }, { k: 'goal', label: 'Goal', type: 'area' }, { k: 'levers', label: 'Levers', type: 'area' }];
  const NV_COLS = [{ k: 'label', label: 'Number', width: '28%' }, { k: 'unit', label: 'Unit', width: '70px' }, { k: 'start', label: 'Today', type: 'num' }, { k: 'min', label: 'Min', type: 'num' }, { k: 'max', label: 'Max', type: 'num' }, { k: 'maxStep', label: 'Max change / quarter', type: 'num' }];
  const MISS_COLS = [{ k: 'q', label: 'What the data does not say', type: 'area', width: '45%' }, { k: 'a', label: 'Your answer (used in the simulation)', type: 'area' }];
  const AS_COLS = [{ k: 'text', label: 'Assumption', type: 'area' }, { k: 'watch', label: 'Signal that shows it failing', type: 'area' }, { k: 'evidence', label: 'Facts', type: 'list', width: '90px' }];
  return head('Check the setup', '', next('See what\'s already moving', 'signals')) + note(s.note) + `
    <section class="block"><h2>Your move</h2>${optionEditor(s.move, 'setup.move')}</section>
    <section class="block"><h2>Who reacts</h2>
      ${picked('outside') ? `<div class="chips"><span class="side">Outside</span>${picked('outside')}</div>` : ''}
      ${picked('inside') ? `<div class="chips"><span class="side">Inside</span>${picked('inside')}</div>` : ''}
      ${others.length ? `<details class="more-actors"><summary>Add from ${esc(CS().name)}'s other ${others.length} players</summary><div class="chips">${others.map(chip).join('')}</div></details>` : ''}
      <h3 class="sub">Players added for this move</h3>${grid('setup.cast.newActors', c.newActors, NA_COLS, { add: 'Add player', empty: 'None. Add anyone with a stake the company profile lacks.' })}
    </section>
    <section class="block"><h2>Numbers added for this move</h2>
      ${grid('setup.cast.newVars', c.newVars, NV_COLS, { add: 'Add number', empty: 'None. The company\'s own numbers cover this move.' })}</section>
    <section class="block"><h2>What has to be true</h2>${grid('setup.assumptions', s.assumptions, AS_COLS, { add: 'Add assumption' })}
      <h3 class="sub">Missing information</h3>${grid('setup.missing', s.missing, MISS_COLS, { add: 'Add a question', empty: 'Nothing missing. Add anything the simulation should know that the data does not say.' })}</section>
    <section class="block"><h2>Alternatives to compare</h2>
      ${s.counters.map((o, i) => `<details class="alt" ${o._open ? 'open' : ''}><summary><b>${esc(o.label)}</b> ${esc(o.summary)}</summary>${optionEditor(o, `setup.counters.${i}`)}
        <div class="row-actions"><button class="link" data-act="dupopt:${i}">Duplicate</button><button class="link danger" data-act="delopt:${i}">Remove</button></div></details>`).join('')}
      <div class="row-actions"><button class="link add" data-act="addopt">+ Add an option</button><button class="link" data-act="dupmove">Duplicate my move as an alternative</button></div>
    </section>
    <p class="again"><button class="link" data-act="reset">Describe a different move</button></p>`;
}

// ---------- What's already moving ----------
function signalsView() {
  const forMove = !!S.setup;
  const key = forMove ? `${S.caseId}|${S.setup.move.id}` : `${S.caseId}|case`;
  if (S.discFor !== key && !S.busy) setTimeout(() => ACTIONS.discover(key));
  if (S.discFor !== key) return head('What\'s already moving', forMove ? `Checking ${esc(CS().name)}'s data against "${esc(S.setup.move.label)}"…` : 'Reading the warning signals…') + '<div class="waiting">Looking…</div>' + errLine();
  const inst = S.disc?.instruments || [], all = S.disc?.findings || [];
  const owner = id => (CS().leaders || []).filter(l => (l.flags || []).includes(id)).map(l => l.name).join(', ');
  const card = f => `<article class="finding ${f.kind === 'ai' ? 'ai' : ''}">
      <h3>${esc(f.title)}</h3><p>${(f.chain || []).map(esc).join(' → ')}</p>
      <div class="foot">${owner(f.id) ? `<span>On the desk of ${esc(owner(f.id))}</span>` : f.kind === 'ai' ? `<span>Found for ${forMove ? 'this move' : 'the company'}</span>` : '<span></span>'}${ev(f.evidence)}</div>
      ${f.todo ? `<p class="todo">${esc(f.todo)}</p>` : ''}</article>`;
  const sig = i => `<div class="sig ${i.fired ? 'fired' : ''} ${forMove && !i.relevant ? 'dim' : ''}"><b>${esc(fmt(i.unit, i.value))}</b><span>${esc(i.q)}</span><small>${i.fired ? 'Fired' : 'Holding'} · ${esc(i.rule)}</small></div>`;
  const rel = forMove ? inst.filter(i => i.relevant) : inst;
  const mine = forMove ? all.filter(f => f.relevant) : all, other = forMove ? all.filter(f => !f.relevant) : [];
  const lede = !inst.length ? `${esc(CS().name)} has no warning signals set up. Add them in the company profile.` : forMove ? (rel.length ? `${rel.filter(i => i.fired).length} of the ${rel.length} warning signals linked to this move have already fired.` : 'None of the tracked warning signals cover this move. The findings say what the data does and does not tell you.') : `${inst.filter(i => i.fired).length} of ${inst.length} warning signals have fired.`;
  return head('What\'s already moving', lede, next('Choose options', 'options')) + `
    ${inst.length ? `<div class="signals">${[...rel, ...inst.filter(i => !rel.includes(i))].map(sig).join('')}</div>${forMove && rel.length < inst.length ? '<p class="muted sig-note">Greyed out: signals not linked to this move.</p>' : ''}` : ''}
    <h2 class="sec">${forMove ? 'What bears on this move' : 'What the data shows'}</h2>
    <div class="findings">${mine.map(card).join('') || '<p class="muted">Nothing in the data bears on this directly.</p>'}</div>
    ${other.length ? `<details class="more"><summary>Other things in ${esc(CS().name)}'s data (${other.length}), not linked to this move</summary><div class="findings">${other.map(card).join('')}</div></details>` : ''}
    ${errLine()}`;
}

// ---------- Options ----------
function optionsView() {
  const list = optionList();
  if (!S.picked.size) (ownOptions().length ? ownOptions() : list).forEach(o => S.picked.add(o.id));
  const own = ownOptions();
  const nPick = list.filter(o => S.picked.has(o.id)).length, calls = nPick * S.rounds + 1;
  const free = ['groq', 'gemini'].includes(S.snap.provider);
  const est = S.snap.mode !== 'live' ? '' : `${nPick} option${nPick === 1 ? '' : 's'} × ${S.rounds} quarter${S.rounds === 1 ? "" : "s"} = ${calls} model calls${free ? `, about ${Math.max(1, Math.round(calls * 0.75))} min on the free tier` : ''}.`;
  return head('Which options to play out', est, btn(S.busy ? 'Starting…' : 'Play it out →', 'simulate')) + `
    <div class="options">${list.map(m => { const i = own.indexOf(m); return `
      <div class="opt ${S.picked.has(m.id) ? 'on' : ''}">
        <input type="checkbox" data-pick="${m.id}" ${S.picked.has(m.id) ? 'checked' : ''} aria-label="${esc(m.label)}">
        <div>
          <h3>${esc(m.label)}${m.preset ? ' <span class="tag">example</span>' : i === 0 ? ' <span class="tag">your move</span>' : ''}</h3>
          <p>${esc(m.summary)}</p>
          <div class="specs">${(m.levers || []).map(l => `<span>${esc(l.label)}: <b>${esc(l.value)}${l.unit ? ' ' + esc(l.unit) : ''}</b></span>`).join('') || '<span>No settings</span>'}</div>
          ${i >= 0 ? `<div class="row-actions"><button class="link" data-act="editopt:${i}">Edit</button><button class="link" data-act="${i === 0 ? 'dupmove' : `dupopt:${i - 1}`}">Duplicate</button>${i > 0 ? `<button class="link danger" data-act="delopt:${i - 1}">Remove</button>` : ''}</div>` : ''}
        </div>
      </div>`; }).join('') || '<p class="muted">No options yet. Set up a move first.</p>'}</div>
    <div class="row-actions">${S.setup ? '<button class="link add" data-act="addopt">+ Add an option</button>' : ''}${presets().length ? `<button class="link" data-act="examples">${S.showExamples || !own.length ? (own.length ? 'Hide' : '') : 'Also show'}${own.length ? ` ${esc(CS().name)}'s example options` : ''}</button>` : ''}</div>
    <details class="settings"><summary>Settings</summary><div class="controls">
      <label>Quarters<select data-ctl="rounds">${[1, 2, 3, 4].map(n => `<option ${n === S.rounds ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <label>Surprise seed<input data-ctl="seed" type="number" value="${S.seed}"></label>
      <p class="muted">Surprises come from the company's list. The same seed replays the same surprises.</p></div></details>
    ${S.snap.mode === 'recorded' ? note('Recorded mode replays a stored run of the Vireon example options. New options play once an API key is set.') : ''}
    ${S.history?.filter(h => h.options.length).length ? `<section class="block history"><h2>Earlier runs for ${esc(CS().name)}</h2><ul class="plain">${S.history.filter(h => h.options.length).map(h => `<li><button class="link" data-act="openrun:${esc(h.id)}">${esc(h.title || 'Run')}</button> <small>${esc(h.created?.slice(0, 16).replace('T', ' '))} · ${esc(h.options.join(' / '))} · ${h.hasBrief ? 'brief written' : esc(h.status)}${h.mode === 'recorded' ? ' · recorded' : ''}</small></li>`).join('')}</ul></section>` : ''}
    ${errLine()}`;
}

// ---------- Play it out ----------
function playView() {
  if (!S.run) return head('Play it out', 'Choose options first.', next('Choose options', 'options'));
  if (S.run.status === 'running' || S.replaying) return head(S.replaying ? 'Replaying the recorded run…' : 'Playing it out…', S.replaying ? 'A stored run at playback speed.' : esc(S.run.title), S.replaying ? '<button class="btn ghost" data-act="skipreplay">Skip to results</button>' : '') + `
    <div class="progress"><span style="width:${progressPct()}%"></span></div><p class="muted" id="progress-text">${progressText()}</p>
    <div class="feed" id="feed"></div>`;
  if (S.run.status === 'error') return head('The run failed', esc(S.run.error), next('Back to options', 'options'));
  if (!S.run.moves.length) return head('Nothing to play', esc(S.run.note || 'No options in this run.'), next('Back to options', 'options'));
  const m = S.run.moves[S.tab];
  const feed = (S.run.feed || []).filter(e => e.opt === m.move.label);
  const parentLink = S.run.parent ? ` <button class="link" data-act="openrun:${esc(S.run.parent)}">Open the original run</button>` : '';
  return head('How the world answers', 'Simulated, not a forecast. Select any text to comment on it and rerun from there.', btn('Decide →', 'deliver')) + note(S.run.note) +
    (S.run.rerun ? `<p class="note rerun-note">Rerun of <b>${esc(S.run.rerun.label)}</b> from ${esc(S.run.rerun.quarter || 'Q' + S.run.rerun.from)}, following ${(S.run.comments || []).filter(c => c.opt === S.run.rerun.moveId).length} comment(s). Earlier quarters and other options are unchanged.${parentLink}</p>` : '') + `
    <p class="legend"><span class="side-tag outside">out</span> outside the company <span class="side-tag inside">in</span> inside <i class="mark"></i> changed a tracked number <span class="surprise-key">Surprise</span> outside event drawn by chance</p>
    <div class="tabs">${S.run.moves.map((x, i) => `<button class="${i === S.tab ? 'on' : ''}" data-tab="${i}">${esc(x.move.label)}</button>`).join('')}</div>
    <div class="play"><div class="commentable" data-opt="${esc(m.move.id)}">${m.log.map(l => roundView(l, m)).join('')}
      ${feed.length ? `<details class="more"><summary>How this was simulated: the live log, with the model's reasoning (${feed.length} steps)</summary><div class="feed done">${feed.map(e => e.round ? `<div data-round="${e.round}" data-where="live log">${feedItem(e, false)}</div>` : feedItem(e, false)).join('')}</div></details>` : ''}
    </div>${ledger(m)}</div>`;
}

// ---------- Comments on the AI's output (select → comment → rerun from there) ----------
// Comments belong to a run; a rerun carries them forward so the trail stays visible.
function syncComments() { if (S.run && S.commentsFor !== S.run.id) { S.comments = clone(S.run.comments || []); S.commentsFor = S.run.id; } }
function commentsPanel(m) {
  syncComments();
  const mine = (S.comments || []).filter(c => c.opt === m.move.id).sort((a, b) => a.round - b.round);
  // A comment is applied when this run already followed it; only new comments need a rerun.
  const applied = c => m.log.some(l => (l.corrections || []).some(x => x.note === c.note));
  const fresh = mine.filter(c => !applied(c));
  const from = fresh.length ? Math.min(...fresh.map(c => c.round)) : 0;
  const canRerun = S.snap.mode !== 'recorded';
  return `<div class="comments"><h3>Your comments</h3>
    ${mine.length ? `<ul class="clist">${mine.map(c => `<li><span class="cq">${esc(m.log[c.round - 1]?.quarter || 'Q' + c.round)} · ${esc(c.where || '')}</span><q>${esc(c.quote.slice(0, 140))}${c.quote.length > 140 ? '…' : ''}</q><p>${esc(c.note)}</p>${applied(c) ? '<span class="applied">Applied in this run ✓</span>' : `<button class="link danger" data-act="delcomment:${esc(c.id)}">Remove</button>`}</li>`).join('')}</ul>
      ${!fresh.length ? '<p class="muted">This run follows all your comments. Select more text to add another.</p>' : canRerun ? `<button class="btn small" data-act="rerun" ${S.busy ? 'disabled' : ''}>Rerun from ${esc(m.log[from - 1]?.quarter || 'Q' + from)} with ${fresh.length} new comment${fresh.length > 1 ? 's' : ''}</button><p class="muted">Quarters before stay as they are; the AI must follow your comments from there on.</p>` : '<p class="muted">Reruns need an API key.</p>'}`
      : '<p class="muted">Select any text on the left (a reaction, a decision, the AI reasoning or its instructions) and comment on it.</p>'}
  </div>`;
}
// Mark commented quotes in the rendered text so you can see what each comment refers to.
function highlightComments() {
  const root = document.querySelector('.commentable'); if (!root) return;
  for (const c of (S.comments || []).filter(x => x.opt === root.dataset.opt)) {
    const box = root.querySelector(`[data-round="${c.round}"]`) || root;
    const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    const needle = c.quote.slice(0, 80);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const i = n.nodeValue.indexOf(needle);
      if (i < 0 || n.parentElement.closest('mark')) continue;
      const r = document.createRange(); r.setStart(n, i); r.setEnd(n, Math.min(n.nodeValue.length, i + c.quote.length));
      const mk = document.createElement('mark'); mk.className = 'cmark'; mk.title = c.note;
      try { r.surroundContents(mk); } catch {}
      break;
    }
  }
}
// Floating "Comment" button on text selection, then a small comment box.
const CBTN = Object.assign(document.createElement('button'), { className: 'cbtn', textContent: 'Comment', hidden: true });
const CPOP = Object.assign(document.createElement('div'), { className: 'cpop', hidden: true });
document.body.append(CBTN, CPOP);
let pending = null;
document.addEventListener('mouseup', e => {
  if (e.target.closest('.cpop, .cbtn')) return;
  setTimeout(() => {
    const sel = window.getSelection(), text = String(sel || '').replace(/\s+/g, ' ').trim();
    const node = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
    const area = node?.closest?.('.commentable');
    if (!area || text.length < 3 || S.step !== 'play' || S.run?.status === 'running') { CBTN.hidden = true; return; }
    const round = +(node.closest('[data-round]')?.dataset.round || 0);
    if (!round) { CBTN.hidden = true; return; }
    pending = { opt: area.dataset.opt, round, quote: text.slice(0, 300), where: node.closest('[data-where]')?.dataset.where || '' };
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    Object.assign(CBTN.style, { top: `${window.scrollY + rect.top - 36}px`, left: `${window.scrollX + rect.left}px` });
    CBTN.hidden = false;
  });
});
CBTN.addEventListener('click', () => {
  if (!pending) return;
  CBTN.hidden = true;
  CPOP.innerHTML = `<p class="cq">${esc(S.run.moves.find(m => m.move.id === pending.opt)?.log[pending.round - 1]?.quarter || '')} · ${esc(pending.where)}</p><q>${esc(pending.quote)}</q>
    <textarea id="cnote" rows="3" placeholder="What is wrong or missing here? e.g. Dealers have exclusive contracts and cannot cut referrals"></textarea>
    <div class="row-actions"><button class="btn small" id="cadd">Add comment</button><button class="btn ghost small" id="crun" ${S.snap.mode === 'recorded' ? 'disabled title="Needs an API key"' : ''}>Add and rerun from here</button><button class="link" id="ccancel">Cancel</button></div>`;
  Object.assign(CPOP.style, { top: CBTN.style.top, left: CBTN.style.left });
  CPOP.hidden = false; $('#cnote').focus();
});
function addPending() {
  const note = $('#cnote')?.value.trim();
  if (!note || !pending) return false;
  S.comments = [...(S.comments || []), { id: Date.now().toString(36), ...pending, note }];
  pending = null; CPOP.hidden = true; window.getSelection().removeAllRanges();
  return true;
}
CPOP.addEventListener('click', e => {
  if (e.target.id === 'ccancel') { CPOP.hidden = true; pending = null; }
  if (e.target.id === 'cadd' && addPending()) render();
  if (e.target.id === 'crun') { const opt = pending?.opt; if (addPending()) ACTIONS.rerun(opt); }
});

// ---------- Live feed ----------
const progressPct = () => { const p = S.run?.progress; return p?.total ? Math.round((p.done / p.total) * 100) : 0; };
const progressText = () => { if (S.replaying) return 'Replaying a recorded run'; const p = S.run?.progress, mt = S.run?.meter; return p ? `${p.done} of ${p.total} option-quarters played${mt?.calls ? ` · ${mt.calls} model calls · ${((mt.prompt_tokens + mt.completion_tokens) / 1000).toFixed(1)}k tokens` : ''}` : ''; };
function feedItem(e, showOpt) {
  const opt = showOpt ? `<span class="f-opt">${esc(e.opt)}</span>` : '';
  switch (e.kind) {
    case 'quarter': return `<div class="f f-q">${opt}<b>${esc(e.text)}</b></div>`;
    case 'surprise': return `<div class="f f-s">${opt}<span class="f-k">Surprise</span>${esc(e.text)}</div>`;
    case 'ask': return `<div class="f f-ask">${opt}${esc(e.text)}</div>`;
    case 'thinking': return `<div class="f f-t">${opt}<span class="f-k">Model reasoning</span><span class="f-tt">${esc(e.text)}</span></div>`;
    case 'wait': return `<div class="f f-w">${opt}${esc(e.text)}</div>`;
    case 'reaction': return `<div class="f f-r">${opt}${e.trigger ? `<span class="trig">↳ ${esc(e.trigger)}</span>` : ''}<b>${esc(e.who)}</b> ${esc(e.text)}</div>`;
    case 'engine': return `<div class="f f-e">${opt}<span class="f-k">Engine</span>${esc(e.text)}</div>`;
    case 'leader': return `<div class="f f-l">${opt}<span class="f-k">Leadership</span>${esc(e.text)}${e.blind ? `<em>Not seeing: ${esc(e.blind)}</em>` : ''}</div>`;
    default: return '';
  }
}
// New events are revealed one at a time so the run reads as it happens, not in bursts per model call.
const FEED = { shown: 0, queue: [], timer: null, lastOpt: null };
function feedTick() {
  const el = $('#feed');
  if (!el) { clearInterval(FEED.timer); FEED.timer = null; return; }
  const e = FEED.queue.shift();
  if (!e) return;
  el.querySelectorAll('.typing').forEach(x => x.classList.remove('typing'));
  const multi = (S.run.moves.length || S.run.progress?.total / S.run.rounds) > 1;
  el.insertAdjacentHTML('beforeend', feedItem(e, multi && (e.kind === 'quarter' || e.opt !== FEED.lastOpt)));
  FEED.lastOpt = e.opt;
  const last = el.lastElementChild; if (last && e.kind === 'thinking') last.classList.add('typing');
  const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  if (nearBottom) el.scrollTop = el.scrollHeight;
}
function feedSync() {
  const feed = S.run?.feed || [];
  if (FEED.shown > feed.length) FEED.shown = 0;
  FEED.queue.push(...feed.slice(FEED.shown)); FEED.shown = feed.length;
  const bar = document.querySelector('.progress span'); if (bar) bar.style.width = `${progressPct()}%`;
  const pt = $('#progress-text'); if (pt) pt.textContent = progressText();
  if (!FEED.timer) FEED.timer = setInterval(feedTick, S.replaying ? 130 : 280);
}
function roundView(l, m) {
  const vars = varsFor(m);
  const worse = k => /lost|cost|churn|risk|debt|delay/i.test(vars[k]?.label || '');
  const tone = (k, d) => !d ? '' : (d < 0) !== worse(k) ? 'bad' : 'good';
  const fx = by => l.applied.filter(a => a.by === by);
  const fxLine = by => fx(by).map(a => `<span class="${tone(a.var, a.to - a.from)}">${esc(vars[a.var]?.label || a.var)} ${fmt(vars[a.var]?.unit, a.from)} → ${fmt(vars[a.var]?.unit, a.to)}</span>`).join('');
  const r = l.response, pick = r.options.find(o => o.id === r.pick) || r.options[0] || { label: '' };
  return `<section class="round" data-round="${l.round}"><h3><span>${esc(l.quarter)}</span></h3>
    ${(l.corrections || []).length ? `<p class="followed">Following your comment${l.corrections.length > 1 ? 's' : ''}: ${l.corrections.map(c => `“${esc(c.note)}”`).join(' · ')}</p>` : ''}
    ${l.surprises.map(s => `<div class="surprise"><b>Surprise</b> ${esc(s.text)} <p class="fx">${fxLine(s.id)}</p></div>`).join('')}
    <ul class="rx">${l.reactions.map(x => { const a = actor(x.actor); return `<li data-where="${esc(a.name)}">
      <div class="rx-line"><span class="side-tag ${a.side}">${a.side === 'inside' ? 'in' : 'out'}</span><b>${esc(a.name)}</b> ${esc(x.act)}${fx(x.actor).length ? '<i class="mark" title="Changed a tracked number"></i>' : ''}${x.trigger && l.round > 1 ? `<span class="trig">↳ responding to: ${esc(x.trigger)}</span>` : ''}</div>
      <div class="detail"><p>${esc(x.why)}</p>${fx(x.actor).length ? `<p class="fx">${fxLine(x.actor)}</p>` : ''}${ev(x.evidence)}</div></li>`; }).join('')}</ul>
    <div class="resp" data-where="Leadership"><b>Leadership responds</b>
      <ol class="lopts">${r.options.map(o => `<li class="${o === pick ? 'pick' : ''}">${esc(o.label)}${o === pick ? ' <span class="tag on">chosen</span>' : ''}</li>`).join('')}</ol>
      <p>${esc(r.why)}</p>${r.blind_spot ? `<p class="blind">Not seeing: ${esc(r.blind_spot)}</p>` : ''}${fx('leadership').length ? `<p class="fx">${fxLine('leadership')}</p>` : ''}</div>
    ${l.reasoning ? `<details class="open-box" data-where="AI reasoning"><summary>The AI's reasoning this quarter</summary><p class="raw">${esc(l.reasoning)}</p></details>` : ''}
    ${l.prompt ? `<details class="open-box" data-where="AI instructions"><summary>Exactly what the AI was told</summary><pre class="raw">${esc(l.prompt)}</pre></details>` : ''}
  </section>`;
}
function ledger(m) {
  const vars = varsFor(m);
  const keys = Object.keys(m.start).filter(k => m.start[k] !== m.final[k]);
  return `<aside class="ledger"><h3>What changed</h3><table>
    ${(m.finalDerived || []).map(d => `<tr><td>${esc(d.label)}</td><td class="num">${fmt(d.unit, d.start)} → ${fmt(d.unit, d.value)}</td></tr>`).join('')}
    ${keys.map(k => `<tr><td>${esc(vars[k]?.label || k)}</td><td class="num">${fmt(vars[k]?.unit, m.start[k])} → ${fmt(vars[k]?.unit, m.final[k])}</td></tr>`).join('') || (m.finalDerived?.length ? '' : '<tr><td class="muted">No tracked number moved.</td></tr>')}
  </table>${commentsPanel(m)}</aside>`;
}

// ---------- Decide ----------
function decideView() {
  if (!S.run?.brief) return head('Decide', S.busy ? `Writing the brief: comparing ${S.run?.moves?.length || ''} options, the plan, decision points and signals to watch. Usually 10–60 seconds.` : 'Play it out first.', S.busy ? '' : next('Play it out', 'play')) + errLine();
  const b = S.run.brief, moves = S.run.moves;
  const allVars = Object.assign({}, ...moves.map(m => m.vars || {}));
  const keys = [...new Set(moves.flatMap(m => Object.keys(m.start).filter(k => m.start[k] !== m.final[k])))];
  const lab = id => moves.find(m => m.move.id === id)?.move.label || id;
  // Colour each end value against today: green better, red worse (lower is better for losses, costs, debt…).
  const cls = (label, from, to) => from == null || to == null || +from === +to ? '' : ((+to > +from) !== LOWER_BETTER.test(label || '') ? 'good' : 'bad');
  const dRows = (moves[0].finalDerived || []).map(d => `<tr><td>${esc(d.label)}</td><td>${fmt(d.unit, d.start)}</td>${moves.map(m => { const v = m.finalDerived.find(x => x.key === d.key)?.value; return `<td class="${cls(d.label, d.start, v)}">${fmt(d.unit, v)}</td>`; }).join('')}</tr>`).join('');
  const vRows = keys.map(k => { const lab = allVars[k]?.label || k, from = moves.find(m => k in m.start)?.start[k]; return `<tr><td>${esc(lab)}</td><td>${fmt(allVars[k]?.unit, from)}</td>${moves.map(m => `<td class="${k in m.final ? cls(lab, m.start[k], m.final[k]) : ''}">${k in m.final ? fmt(allVars[k]?.unit, m.final[k]) : '–'}</td>`).join('')}</tr>`; }).join('');
  return head('Decide', esc(b.headline), `<div class="row-actions head-actions"><button class="btn ghost" data-act="print">Print / save as PDF</button><a class="btn" href="/api/run/${S.run.id}/brief.md" download="decision-brief.md">Download brief</a></div>`) + `
    <p class="printonly">${esc(CS().name)} · ${esc(S.run.title)} · simulated ${esc(S.run.created.slice(0, 10))} · simulated reactions, not forecasts</p>
    ${dRows || vRows ? `<table class="compare"><thead><tr><th>After ${moves[0].log.length} quarters</th><th>Today</th>${moves.map(m => `<th>${esc(m.move.label)}</th>`).join('')}</tr></thead><tbody>${dRows}${vRows}</tbody></table>` : ''}
    ${b.plan?.length ? `<section class="block plan"><h2>The plan</h2><table class="grid ro"><thead><tr><th>Step</th><th style="width:24%">Owner</th><th style="width:18%">When</th></tr></thead><tbody>${b.plan.map(x => `<tr><td>${esc(x.action)}</td><td>${esc(x.owner || '[TO CHECK]')}</td><td>${esc(x.when)}</td></tr>`).join('')}</tbody></table></section>` : ''}
    <div class="verdicts">${b.moves.map(v => `<section><h3>${esc(lab(v.move))}</h3><p>${esc(v.verdict)}</p>${v.chain?.length ? `<h4>How it compounded</h4><ol class="chain-list">${v.chain.map(x => `<li>${esc(x)}</li>`).join('')}</ol>` : ''}<h4>Breaks on</h4><ul>${v.breaks_on.map(x => `<li>${esc(x)}</li>`).join('')}</ul><h4>Strengthen by</h4><ul>${v.strengthen.map(x => `<li>${esc(x)}</li>`).join('')}</ul></section>`).join('')}</div>
    <div class="two">
      <section><h2>Decision points</h2><ul class="plain">${b.decision_points.map(x => `<li><b>${esc(x.when)}</b>${x.owner ? ` <span class="owner">${esc(x.owner)}</span>` : ''} If ${esc(x.trigger)}, ${esc(x.action)}.</li>`).join('')}</ul></section>
      <section><h2>Signals to watch</h2><ul class="plain">${b.signals.map(x => `<li>${esc(x.signal)} <b>${esc(x.threshold)}</b><small>${esc(x.source)}</small></li>`).join('')}</ul></section>
    </div>
    <details class="more"><summary>Contingencies, risks and open questions</summary><div class="three">
      <section><h3>Contingencies</h3><ul>${b.contingencies.map(x => `<li>If ${esc(x.if)}: ${esc(x.then)}</li>`).join('')}</ul></section>
      <section><h3>Risks</h3><ul>${b.risks.map(x => `<li>${esc(x.risk)} ${ev(x.evidence)}</li>`).join('')}</ul></section>
      <section><h3>Open questions</h3><ul>${b.open_questions.map(x => `<li>${esc(x)}</li>`).join('')}</ul></section>
    </div></details>
    <p class="again"><button class="link" data-act="go:setup">Change the setup and run again</button></p>`;
}

const VIEW = { company: companyView, setup: setupView, signals: signalsView, options: optionsView, play: playView, decide: decideView };
function render() {
  CBTN.hidden = true;
  drawChrome();
  if (!S.snap && S.step !== 'company') S.step = 'company';
  // Keep focus and caret when re-rendering after an edit.
  const a = document.activeElement, f = a?.dataset?.f, pos = a?.selectionStart;
  $('#stage').innerHTML = VIEW[S.step]();
  if (S.step === 'play') highlightComments();
  if (f) { const el = document.querySelector(`[data-f="${CSS.escape(f)}"]`); if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch {} } }
}
function go(s) { if (S.edit && s !== 'company') S.edit = null; S.step = s; S.err = ''; render(); window.scrollTo({ top: 0 }); }

// ---------- Setup ↔ server shapes ----------
function fromServerSetup(s) {
  const toArr = o => Object.entries(o || {}).map(([key, v]) => ({ key, ...v }));
  const cast = { actors: s.move.actors || [], newActors: s.move.newActors || [], newVars: toArr(s.move.newVars) };
  const strip = o => ({ ...o, levers: (o.levers || []).map(l => ({ ...l })) });
  return { ...s, cast, move: strip(s.move), counters: (s.counters || []).map(strip), assumptions: s.assumptions || [], missing: (s.missing || []).map(x => (typeof x === 'string' ? { q: x.replace(/\s*\[TO CHECK\]\s*$/i, ''), a: '' } : x)) };
}
function toServerOption(o) {
  const c = cast();
  return {
    ...o, _open: undefined, actors: o.preset ? o.actors : c.actors, newActors: o.preset ? [] : c.newActors.map(a => ({ ...a, id: a.id || slug(a.name) })), newVars: o.preset ? {} : varsObj(c.newVars),
    // Answers to missing information travel with every option as facts leadership supplied.
    context: (S.setup?.missing || []).filter(m => String(m.a || '').trim()).map(m => `${m.q ? m.q + ': ' : ''}${m.a}`.trim()),
    levers: (o.levers || []).map(l => ({ ...l, options: l.optionsText !== undefined ? String(l.optionsText).split('|').map(x => x.trim()).filter(Boolean) : l.options, optionsText: undefined })),
  };
}

async function loadCase(id) {
  S.caseId = id; localStorage.setItem('rsim.case', id);
  S.snap = await api(`/api/state?case=${encodeURIComponent(id)}`);
  S.setup = null; S.run = null; S.disc = null; S.discFor = null; S.picked = new Set(); S.text = ''; S.showExamples = false;
  S.history = await api(`/api/runs?case=${encodeURIComponent(id)}`).catch(() => []);
}
async function refreshCases() { S.cases = await api('/api/cases'); }
// Recorded mode: play the stored run's events back through the same feed, then show the results.
async function replay() {
  S.replaying = true; go('play');
  FEED.shown = 0; FEED.queue = []; FEED.lastOpt = null; clearInterval(FEED.timer); FEED.timer = null;
  feedSync();
  while (S.replaying && FEED.queue.length && $('#feed')) await new Promise(r => setTimeout(r, 200));
  if (S.replaying) await new Promise(r => setTimeout(r, 700));
  S.replaying = false; clearInterval(FEED.timer); FEED.timer = null; render();
}
// While running, only the feed and progress update (no full re-render), so nothing flickers.
async function poll() {
  FEED.shown = 0; FEED.queue = [];
  if (S.step === 'play') feedSync();
  while (S.run && S.run.status === 'running') {
    await new Promise(r => setTimeout(r, 1500));
    try { S.run = await api(`/api/run/${S.run.id}`); } catch { continue; } // a hiccup (e.g. server restart) is not the end of the run
    if (S.run.status === 'running' && S.step === 'play' && $('#feed')) { feedSync(); drawChrome(); }
    else if (S.run.status === 'running') render();
  }
  // Let the last events finish dripping in before switching to the results.
  while (FEED.queue.length && $('#feed')) await new Promise(r => setTimeout(r, 300));
  await new Promise(r => setTimeout(r, 600));
  render();
}
const busy = async fn => { S.busy = true; S.err = ''; render(); try { await fn(); } catch (e) { S.err = e.message; } S.busy = false; render(); };

const ACTIONS = {
  // Clicking a card selects the company; "Set up a move" moves on.
  use: id => { if (id === S.caseId && S.snap) return; busy(async () => { await loadCase(id); }); },
  edit: id => busy(async () => { S.edit = toDraft(await api(`/api/cases/${encodeURIComponent(id)}`)); }),
  dup: id => busy(async () => { const c = await api('/api/cases', { from: id }); await refreshCases(); S.edit = toDraft(c); }),
  delcase: id => { if (!confirm('Delete this company and everything in it? This cannot be undone.')) return; busy(async () => { await api(`/api/cases/${encodeURIComponent(id)}`, undefined, 'DELETE'); await refreshCases(); if (S.caseId === id) await loadCase('vireon'); }); },
  closeedit: () => { S.edit = null; render(); },
  savecase: () => busy(async () => { const c = await api(`/api/cases/${encodeURIComponent(S.edit.id)}`, fromDraft(S.edit), 'PUT'); await refreshCases(); S.edit = null; await loadCase(c.id); }),
  buildcase: () => busy(async () => { if (!S.form.description.trim()) throw new Error('Describe the company first.'); const c = await api('/api/cases', { ai: true, ...S.form }); await refreshCases(); S.form = { name: '', description: '', data: '' }; await loadCase(c.id); S.edit = toDraft(c); }),
  blankcase: () => busy(async () => { const c = await api('/api/cases', { name: S.form.name || 'New company' }); await refreshCases(); await loadCase(c.id); S.edit = toDraft(c); }),
  setup: () => { S.text = $('#movetext').value; busy(async () => { S.setup = fromServerSetup(await api('/api/setup', { case: S.caseId, text: S.text })); S.picked = new Set(); S.run = null; S.discFor = null; }); },
  manual: () => { S.setup = { move: { id: `opt-${Date.now().toString(36)}`, label: 'My move', summary: '', levers: [leverTemplate()] }, counters: [], assumptions: [], missing: [], cast: { actors: CS().actors.map(a => a.id), newActors: [], newVars: [] } }; render(); },
  reset: () => { S.setup = null; S.picked = new Set(); S.run = null; S.discFor = null; render(); },
  addopt: () => { S.setup.counters.push({ id: `opt-${Date.now().toString(36)}`, label: 'New option', summary: '', levers: [leverTemplate()], _open: true }); if (S.step === 'options') S.picked.add(S.setup.counters.at(-1).id); render(); },
  dupmove: () => { const c = clone(S.setup.move); c.id = `opt-${Date.now().toString(36)}`; c.label += ' (variant)'; c._open = true; S.setup.counters.push(c); render(); },
  dupopt: i => { const c = clone(S.setup.counters[+i]); c.id = `opt-${Date.now().toString(36)}`; c.label += ' (copy)'; c._open = true; S.setup.counters.splice(+i + 1, 0, c); render(); },
  delopt: i => { const [o] = S.setup.counters.splice(+i, 1); S.picked.delete(o.id); render(); },
  editopt: i => { if (+i > 0) S.setup.counters[+i - 1]._open = true; go('setup'); },
  examples: () => { S.showExamples = !S.showExamples; render(); },
  delcomment: id => { S.comments = (S.comments || []).filter(c => c.id !== id); render(); },
  rerun: optId => busy(async () => {
    const moveId = optId || S.run.moves[S.tab].move.id;
    const prev = S.run;
    S.run = await api(`/api/run/${prev.id}/rerun`, { moveId, comments: S.comments });
    S.commentsFor = S.run.id; // keep the comments we just sent
    S.tab = Math.max(0, prev.moves.findIndex(m => m.move.id === moveId)); S.busy = false;
    go('play'); await poll();
    S.history = await api(`/api/runs?case=${encodeURIComponent(S.caseId)}`).catch(() => S.history);
  }),
  skipreplay: () => { S.replaying = false; FEED.queue = []; render(); },
  print: () => { document.querySelectorAll('main details').forEach(d => (d.open = true)); window.print(); },
  openrun: id => busy(async () => { S.run = await api(`/api/run/${encodeURIComponent(id)}`); S.tab = 0; S.busy = false; go(S.run.brief ? 'decide' : 'play'); if (S.run.status === 'running') await poll(); }),
  discover: key => busy(async () => {
    try { S.disc = await api('/api/discover', S.setup ? { case: S.caseId, move: toServerOption(S.setup.move), assumptions: S.setup.assumptions } : { case: S.caseId }); }
    finally { S.discFor = key; }
  }),
  simulate: () => busy(async () => {
    const chosen = optionList().filter(o => S.picked.has(o.id));
    if (!chosen.length) throw new Error('Pick at least one option.');
    if (chosen.length > 5) throw new Error('Pick at most 5 options.');
    S.run = await api('/api/simulate', { case: S.caseId, presetIds: chosen.filter(o => o.preset).map(o => o.id), options: chosen.filter(o => !o.preset).map(toServerOption), rounds: S.rounds, seed: S.seed, title: S.setup?.move.label });
    S.tab = 0; S.busy = false;
    if (S.run.mode === 'recorded' && S.run.feed?.length) return replay();
    go('play'); await poll();
  }),
  deliver: () => { go('decide'); busy(async () => { if (!S.run.brief) S.run = await api(`/api/run/${S.run.id}/deliver`, {}); S.history = await api(`/api/runs?case=${encodeURIComponent(S.caseId)}`).catch(() => S.history); }); },
};

function openDrawer(id) {
  $('#drawer-body').innerHTML = `<h2>Sources</h2><p class="muted">Every fact the agents can see for ${esc(CS().name)}.</p>${CS().facts.map(f => `<div class="fact ${f.id === id ? 'hl' : ''}" ${f.id === id ? 'id="hl"' : ''}><b>${esc(f.id)}</b> ${esc(f.text)}<small>${esc(f.src)}</small></div>`).join('')}`;
  $('#drawer').hidden = false;
  document.getElementById('hl')?.scrollIntoView({ block: 'center' });
}

// ---------- Events ----------
document.addEventListener('click', e => {
  const t = e.target.closest('[data-go],[data-act],[data-ev],[data-tab],[data-add],[data-del]');
  if (!t) { if (!e.target.closest('#drawer')) $('#drawer').hidden = true; return; }
  if (t.dataset.go) return go(t.dataset.go);
  if (t.dataset.add) {
    const [o, k] = walk(t.dataset.add);
    const tpl = ROW_TEMPLATES[t.dataset.add] || (t.dataset.add.endsWith('.levers') ? leverTemplate : () => ({}));
    (o[k] = o[k] || []).push(tpl()); return render();
  }
  if (t.dataset.del) { const i = t.dataset.del.lastIndexOf('.'); const [o, k] = walk(t.dataset.del.slice(0, i)); o[k].splice(+t.dataset.del.slice(i + 1), 1); return render(); }
  if (t.dataset.act) { e.preventDefault(); const [a, ...arg] = t.dataset.act.split(':'); return a === 'go' ? go(arg[0]) : ACTIONS[a](arg.join(':')); }
  if (t.dataset.tab) { S.tab = +t.dataset.tab; return render(); }
  if (t.dataset.ev) { e.preventDefault(); e.stopPropagation(); openDrawer(t.dataset.ev); }
});
document.addEventListener('input', e => {
  const t = e.target;
  if (!t.dataset.f || t.dataset.kind === 'bool' || t.tagName === 'SELECT') return;
  const v = t.dataset.kind === 'list' ? t.value.split(',').map(x => x.trim()).filter(Boolean) : t.dataset.kind === 'num' ? (t.value === '' ? '' : +t.value) : t.value;
  setPath(t.dataset.f, v);
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.f && (t.dataset.kind === 'bool' || t.tagName === 'SELECT')) { setPath(t.dataset.f, t.dataset.kind === 'bool' ? t.checked : t.value); if (/\.(type|maps|var)$/.test(t.dataset.f)) render(); }
  if (t.dataset.pick) { t.checked ? S.picked.add(t.dataset.pick) : S.picked.delete(t.dataset.pick); render(); }
  if (t.dataset.actor) { const c = cast(); c.actors = t.checked ? [...new Set([...c.actors, t.dataset.actor])] : c.actors.filter(x => x !== t.dataset.actor); S.discFor = null; render(); }
  if (t.dataset.ctl === 'rounds') { S.rounds = +t.value; render(); }
  if (t.dataset.ctl === 'seed') S.seed = +t.value;
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') $('#drawer').hidden = true;
  if (e.key === 'Enter' && e.target.matches?.('article.case[data-act]')) e.target.click();
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.target.id === 'movetext') ACTIONS.setup();
});
$('#drawer-x').onclick = () => ($('#drawer').hidden = true);

// ---------- Start ----------
await refreshCases();
if (!S.cases.some(c => c.id === S.caseId)) S.caseId = 'vireon';
await loadCase(S.caseId);
render();
