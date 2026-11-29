// Generic world engine. A "case" (one company) defines its numbers, signals and surprises;
// this file applies effects, draws surprises and evaluates signals for any case.
// The model never does arithmetic: it proposes capped effects, the engine applies them.

// Optional per-case formulas (derived metrics). A case names one by id.
export const DERIVED = {
  // Vireon: US separator margin from the case's own arithmetic. List L, 23% commission on list,
  // cost ex duty 0.4813 L (fits 31% at 5% duty and 18% at 15%), duty and surcharge on list.
  vireon_margin: st => {
    const s = 1 + (st.us_sep_surcharge_pct || 0) / 100, t = (st.us_sep_tariff_pct || 0) / 100, net = 0.77 * s;
    return [{ key: 'us_sep_margin_pct', label: 'US separator margin', unit: '%', value: +(((net - 0.4813 - t * s) / net) * 100).toFixed(1), start: 18 }];
  },
};

// Money reads as symbol + K/M/B: "EUR M" 4.5 → €4.5M, "EUR M" 0.6 → €600K, "EUR" 2900 → €2.9K.
const CUR = { EUR: '€', '€': '€', USD: '$', '$': '$', GBP: '£', '£': '£', JPY: '¥', '¥': '¥', CHF: 'CHF ', SEK: 'SEK ', NOK: 'NOK ', DKK: 'DKK ' };
const SCALE = { k: 1e3, thousand: 1e3, thousands: 1e3, m: 1e6, mn: 1e6, mil: 1e6, milli: 1e6, million: 1e6, millions: 1e6, b: 1e9, bn: 1e9, billion: 1e9, billions: 1e9 };
export function compactMoney(unit, v) {
  const m = String(unit || '').trim().replace(/…$/, '').match(/^(EUR|USD|GBP|JPY|CHF|SEK|NOK|DKK|€|\$|£|¥)\s*([a-z]+)?\.?$/i);
  if (!m || v == null || v === '' || !isFinite(+v)) return null;
  const base = +v * (SCALE[(m[2] || '').toLowerCase()] || 1), a = Math.abs(base);
  const [d, s] = a >= 1e9 ? [1e9, 'B'] : a >= 1e6 ? [1e6, 'M'] : a >= 1e3 ? [1e3, 'K'] : [1, ''];
  const x = base / d;
  return `${base < 0 ? '−' : ''}${CUR[m[1].toUpperCase()] || CUR[m[1]]}${+Math.abs(x).toFixed(Math.abs(x) < 10 && s ? 2 : 1)}${s}`;
}
export function formatValue(unit, v) {
  if (v == null || v === '') return '–';
  return compactMoney(unit, v) ?? (unit === '%' ? `${+(+v).toFixed(1)}%` : unit === 'h' ? `${+(+v).toFixed(0)}h` : unit === 'idx' || !unit ? `${+(+v).toFixed(2)}` : `${+(+v).toFixed(2)} ${unit}`);
}

const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return isFinite(n) ? n : null; };
const clamp = (v, def) => Math.max(def.min ?? -Infinity, Math.min(def.max ?? Infinity, v));
export const compare = (a, op, b) => (op === '<' ? a < b : op === '<=' ? a <= b : op === '>' ? a > b : op === '>=' ? a >= b : false);

// Start values, then any option lever mapped onto a number (set or add).
export function initialState(cs, option) {
  const st = Object.fromEntries(Object.entries(cs.vars).map(([k, v]) => [k, v.start]));
  for (const l of option?.levers || []) {
    const v = num(l.value), def = cs.vars[l.maps];
    if (v === null || !def) continue;
    st[l.maps] = +clamp(l.op === 'add' ? st[l.maps] + v : v, def).toFixed(2);
  }
  return st;
}

export function derived(cs, st) { return DERIVED[cs.derived]?.(st) || []; }

// Effects: {var, delta} (agents, capped per quarter) or {var, set} (surprises only).
export function applyEffects(cs, st, effects, { leader = false, surprise = false } = {}) {
  const applied = [];
  for (const e of effects || []) {
    const def = cs.vars[e.var];
    if (!def) continue;
    if (def.leaderOnly && !leader && !surprise) continue;
    const before = st[e.var];
    let after;
    if (surprise && typeof e.set === 'number') after = e.set;
    else if (typeof e.delta === 'number' && isFinite(e.delta)) {
      const cap = surprise ? Infinity : (def.maxStep ?? Infinity);
      after = before + Math.max(-cap, Math.min(cap, e.delta));
    } else continue;
    st[e.var] = +clamp(after, def).toFixed(2);
    if (st[e.var] !== before) applied.push({ var: e.var, from: before, to: st[e.var] });
  }
  return applied;
}

// Seeded, so a run can be replayed exactly. Order of checks matches the case's surprise list.
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
export function drawSurprises(cs, st, round, seed, fired) {
  const r = rng(seed * 31 + round), out = [];
  for (const s of cs.surprises || []) {
    if (fired?.has(s.id)) continue; // an event happens once per run
    if (s.when && !(cs.vars[s.when.var] && compare(st[s.when.var], s.when.op, s.when.th))) continue;
    const p = s.pVar ? (st[s.pVar] || 0) * (s.pScale || 0) : (s.p || 0);
    if (r() < p) out.push({ id: s.id, text: s.text, effects: s.effects, basis: s.basis || '' });
  }
  return out;
}

const OPWORD = { '<': 'below', '<=': 'at or below', '>': 'above', '>=': 'at or above' };
export function signalStatus(cs) {
  return (cs.signals || []).map(s => ({
    ...s,
    rule: s.rule || (s.op ? `revisit ${OPWORD[s.op]} ${s.th}${s.unit === '%' ? '%' : s.unit ? ' ' + s.unit : ''}` : ''),
    fired: s.op && num(s.value) !== null && num(s.th) !== null ? compare(num(s.value), s.op, num(s.th)) : false,
  }));
}

// Short codes for variables, used in model outputs (fewer tokens). Cases may set their own.
export function varCodes(cs) {
  const used = new Set(), out = {};
  for (const [k, v] of Object.entries(cs.vars)) {
    let c = v.code || k.split('_').map(w => w[0]).join('').slice(0, 3) || 'v';
    let base = c, i = 2;
    while (used.has(c)) c = base + i++;
    used.add(c); out[k] = c;
  }
  return out;
}
