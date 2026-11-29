// Agent output contracts, built per company case. Token-lean without losing content:
// - 1-3 letter keys; the glossary sits once in the cached system prompt
// - short codes for the case's numbers
// - no descriptions in schemas (resent with every request)
// - lengths and list sizes are trimmed by the client (llm.js), types and enums are strict on the provider
// Each schema has an expander that turns compact output into the app's readable internal shape.
import { varCodes } from './engine.js';

const S = n => ({ type: 'string', maxLength: n });
const A = (items, max, min = 0) => ({ type: 'array', items, maxItems: max, minItems: min });
const O = props => ({ type: 'object', properties: props, required: Object.keys(props), additionalProperties: false });
const E = values => ({ type: 'string', enum: values });
const N = { type: 'number' };
const B = { type: 'boolean' };
const ev = A(S(4), 3, 1);
const LIK = { l: 'low', m: 'med', h: 'high' };
const SEV = { h: 'high', m: 'medium', l: 'low' };

export function codesFor(cs) {
  const toCode = varCodes(cs);
  return { toCode, toVar: Object.fromEntries(Object.entries(toCode).map(([k, c]) => [c, k])) };
}
export const compactState = (cs, st) => { const { toCode } = codesFor(cs); return Object.fromEntries(Object.entries(st).map(([k, v]) => [toCode[k] || k, v])); };

export function glossary(cs) {
  const { toCode } = codesFor(cs);
  return `LENGTHS: do ≤18 words, why ≤14, t/labels ≤15, blind ≤18, chain steps ≤12, headline ≤35. Lists: ev 1-3 fact ids, fx ≤2 (leadership options ≤3), r 2-8, o 2-3, lv 2-6. Extra text and items are cut.
EFFECTS: fx only for numbers the actor directly moves, d never 0, within the max. Outside actors move outside numbers (their demand, prices, share, terms), never the company's own finances (cash, debt, margin) directly. Reviewing, monitoring, assessing or approving changes no number: fx only when the action itself changes it. Leadership-only numbers appear only in L. Leave fx empty when nothing measurable changes.
FACTS SUPPLIED BY LEADERSHIP override assumptions; never contradict them.
OUTPUT KEYS: tr=what from last quarter this reacts to (leadership's decision, a surprise, another actor's move; "the move" only in the first quarter), new=actors this move needs that are not in ACTORS [{id=snake_case,n=name,side=outside|inside,goal,lev=levers}], act=actor ids in play, nv=numbers this move needs that NUMBERS lacks [{k=snake_case,n=label,u=unit,start,min,max,step=max change per quarter}], lv=levers specific to this move [{k=snake_case key,t=label,ty=num|choice|text,v=value as text,u=unit or "",opts=choices or [],m=number code it sets, or none,op=set|add}], n=name, s=summary, as=assumptions [{t,ev,w=signal that shows it failing}], alt=counter-options [{n,s,lv}], miss=missing info, a=actor id, do=what they do this quarter (concrete), why=motive tied to facts, ev=fact ids, fx=effects [{v=number code,d=change this quarter}], p=likelihood l|m|h, L=leadership, o=options [{id,t=label,fx}], pick=chosen option id, blind=what leadership is not seeing, f=findings [{t=title,c=chain steps,ev,s=severity h|m|l}], h=headline, pl=plan for the recommended option [{d=step,who=owner,w=when}], mv=per option [{id,v=verdict,ch=how effects compounded, step by step,brk=breaks on,fix=strengthen by}], dp=decision points [{w=when,t=trigger,a=action,who=owner}], ct=contingencies [{if,then}], rk=risks [{t,ev}], sg=signals [{s,th=threshold,src}], q=open questions.
NUMBERS (code=label, unit, max change per quarter): ${Object.entries(cs.vars).map(([k, v]) => `${toCode[k]}=${v.label} (${v.unit || '-'}, ±${v.maxStep ?? '∞'}${v.leaderOnly ? ', leadership only' : ''})`).join('; ') || 'none'}.`;
}

const fxFor = (codes, max) => A(O({ v: E(codes.length ? codes : ['none']), d: N }), max);
const leverSchema = codes => O({ k: S(30), t: S(50), ty: E(['num', 'choice', 'text']), v: S(60), u: S(12), opts: A(S(30), 5), m: E([...codes, 'none']), op: E(['set', 'add']) });

// ---------- SETUP: plain-language move → structured option ----------
export function setupSchema(cs) {
  const codes = Object.values(codesFor(cs).toCode);
  const opt = { n: S(60), s: S(240), lv: A(leverSchema(codes), 6, 2) };
  return {
    name: 'setup',
    // Order matters: the model decides who has a stake (new, then act) before filling in the option.
    schema: O({
      new: A(O({ id: S(24), n: S(40), side: E(['outside', 'inside']), goal: S(90), lev: S(90) }), 3),
      act: A(E(cs.actors.length ? cs.actors.map(a => a.id) : ['none']), cs.actors.length || 1),
      nv: A(O({ k: S(30), n: S(50), u: S(16), start: N, min: N, max: N, step: N }), 3),
      ...opt,
      as: A(O({ t: S(130), ev, w: S(80) }), 4, 2),
      alt: A(O(opt), 2, 1),
      miss: A(S(120), 3),
    }),
  };
}
export function expandSetup(cs, o) {
  const { toVar } = codesFor(cs);
  const lever = l => ({ key: l.k, label: l.t, type: l.ty, value: l.v, unit: l.u, options: l.opts || [], maps: toVar[l.m] || 'none', op: l.op === 'add' ? 'add' : 'set' });
  const opt = x => ({ label: x.n, summary: x.s, levers: (x.lv || []).map(lever) });
  return {
    ...opt(o), actors: (o.act || []).filter(id => id !== 'none'),
    newVars: Object.fromEntries((o.nv || []).map(v => [String(v.k || v.n).toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 30), { label: v.n, unit: v.u, start: v.start, min: v.min, max: v.max, maxStep: v.step }])),
    newActors: (o.new || []).map(a => ({ id: a.id, name: a.n, side: a.side, goal: a.goal, levers: a.lev })),
    assumptions: (o.as || []).map(a => ({ text: a.t, evidence: a.ev || [], watch: a.w })),
    counters: (o.alt || []).map(opt), missing: o.miss || [],
  };
}

// ---------- ROUND: one call per quarter = actors react + leadership responds ----------
export function roundSchema(cs, actorIds) {
  const codes = Object.values(codesFor(cs).toCode);
  return {
    name: 'round',
    schema: O({
      r: A(O({ a: E(actorIds), tr: S(90), do: S(120), why: S(100), ev, fx: fxFor(codes, 2), p: E(['l', 'm', 'h']) }), 8, 2),
      L: O({ o: A(O({ id: E(['a', 'b', 'c']), t: S(100), fx: fxFor(codes, 3) }), 3, 2), pick: E(['a', 'b', 'c']), why: S(160), ev, blind: S(120) }),
    }),
  };
}
export function expandRound(cs, o) {
  const { toVar } = codesFor(cs);
  const fx = list => (list || []).map(e => ({ var: toVar[e.v], delta: e.d })).filter(e => e.var && e.delta);
  return {
    reactions: (o.r || []).map(x => ({ actor: x.a, trigger: x.tr || '', act: x.do, why: x.why, evidence: x.ev || [], effects: fx(x.fx), likelihood: LIK[x.p] || 'med' })),
    response: { options: (o.L?.o || []).map(x => ({ id: x.id, label: x.t, effects: fx(x.fx) })), pick: o.L?.pick, why: o.L?.why || '', evidence: o.L?.ev || [], blind_spot: o.L?.blind || '' },
  };
}

// ---------- DISCOVER ----------
export const DISCOVER = { name: 'discover', schema: O({ f: A(O({ t: S(100), c: A(S(90), 4, 2), ev, s: E(['h', 'm', 'l']) }), 4) }) };
export const expandDiscover = o => (o.f || []).map(x => ({ title: x.t, chain: x.c || [], evidence: x.ev || [], severity: SEV[x.s] || 'medium' }));

// ---------- DELIVER ----------
export const DELIVER = {
  name: 'brief',
  schema: O({
    h: S(220),
    pl: A(O({ d: S(130), who: S(40), w: S(30) }), 6),
    mv: A(O({ id: S(40), v: S(200), ch: A(S(160), 5), brk: A(S(110), 3), fix: A(S(130), 3) }), 4),
    dp: A(O({ w: S(30), t: S(110), a: S(130), who: S(40) }), 5),
    ct: A(O({ if: S(110), then: S(130) }), 4),
    rk: A(O({ t: S(130), ev }), 4),
    sg: A(O({ s: S(80), th: S(50), src: S(50) }), 6),
    q: A(S(130), 4),
  }),
};
export const expandBrief = o => ({
  headline: o.h || '',
  plan: (o.pl || []).map(x => ({ action: x.d, owner: x.who, when: x.w })),
  moves: (o.mv || []).map(x => ({ move: x.id, verdict: x.v, chain: x.ch || [], breaks_on: x.brk || [], strengthen: x.fix || [] })),
  decision_points: (o.dp || []).map(x => ({ when: x.w, trigger: x.t, action: x.a, owner: x.who || '' })),
  contingencies: (o.ct || []).map(x => ({ if: x.if, then: x.then })),
  risks: (o.rk || []).map(x => ({ risk: x.t, evidence: x.ev || [] })),
  signals: (o.sg || []).map(x => ({ signal: x.s, threshold: x.th, source: x.src })),
  open_questions: o.q || [],
});

// ---------- CASE: company description (+ pasted data) → a full editable case ----------
export const CASE = {
  name: 'company_case',
  schema: O({
    nm: S(60), d: S(300), dt: S(10),
    f: A(O({ t: S(220), src: S(40) }), 30, 5),
    a: A(O({ id: S(24), n: S(40), side: E(['outside', 'inside']), role: S(50), goal: S(110), lev: S(110), f: A(N, 4) }), 12, 4),
    v: A(O({ k: S(30), n: S(50), u: S(16), start: N, min: N, max: N, step: N, lead: B }), 10, 3),
    sg: A(O({ q: S(70), k: S(30), val: N, u: S(16), op: E(['<', '<=', '>', '>=']), th: N, f: A(N, 3) }), 6),
    sp: A(O({ t: S(140), p: N, k: S(30), d: N }), 5),
    ld: A(O({ n: S(40), r: S(50), own: S(80) }), 6),
    mv: S(300),
  }),
};
export const CASE_KEYS = `CASE KEYS: nm=company name, d=one-line description, dt=as-of date YYYY-MM-DD, f=facts [{t=one fact with its number, src=where it came from}], a=actors [{id,n=name,side,role,goal,lev=levers they can pull,f=fact numbers it cares about, 1 = the first fact in f}], v=numbers to track [{k=snake_case key,n=label,u=unit,start,min,max,step=max change per quarter in the same unit,lead=true ONLY for numbers that only leadership sets directly (own prices, budgets, headcount plans); false for outcomes like revenue, share, margin, cash}], sg=warning signals [{q=what is watched,k=number key or "",val=current value,u,op+th=the condition that means TROUBLE and the decision must be revisited (e.g. net debt/EBITDA > 2.5),f=fact numbers}], sp=surprises [{t=event,p=chance per quarter 0-1,k=number key it hits,d=change in that number's own unit}], ld=leadership team [{n,r=role,own=what they own}], mv=a realistic strategic move this company is weighing.`;
