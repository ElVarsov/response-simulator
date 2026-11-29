// MCP server, protocol revision 2025-06-18. JSON-RPC 2.0, shared by the stdio and Streamable HTTP transports.
// Capabilities: tools (with inputSchema, outputSchema, structuredContent, annotations), resources, prompts.
// Every simulation tool takes case_id (a company). Default: the built-in Vireon example.
// Built for agent token budgets: small structured results by default, detail on request, long-poll instead of polling.
import { discover, setupMove, startSimulation, rerunFrom, getRun, deliver, briefMarkdown, mode, listRuns } from './sim.js';
import { listCases, getCase, saveCase, blankCase, duplicateCase, buildCaseWithAI } from './cases.js';
import { signalStatus } from './engine.js';

export const PROTOCOL_VERSION = '2025-06-18';
const SUPPORTED = ['2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER = { name: 'response-simulator', title: 'Response Simulator', version: '1.0.0' };

// ---------- Schema helpers ----------
const str = (extra = {}) => ({ type: 'string', ...extra });
const int = (min, max) => ({ type: 'integer', minimum: min, maximum: max });
const arr = items => ({ type: 'array', items });
const obj = (props, required = []) => ({ type: 'object', properties: props, required, additionalProperties: false });
const open = (props, required = []) => ({ type: 'object', properties: props, required });
const caseId = str({ description: 'Company case id from list_cases. Default: vireon.' });

const leverSchema = open({ key: str(), label: str(), type: str({ enum: ['num', 'choice', 'text'] }), value: str(), unit: str(), options: arr(str()), maps: str({ description: 'Number key it sets, or none' }), op: str({ enum: ['set', 'add'] }) }, ['label', 'value']);
const optionSchema = open({
  id: str(), label: str({ maxLength: 60 }), summary: str({ maxLength: 400 }),
  actors: arr(str()), newActors: arr(open({ id: str(), name: str(), side: str({ enum: ['outside', 'inside'] }), goal: str(), levers: str() }, ['name'])),
  newVars: open({}), levers: arr(leverSchema),
  context: arr(str({ description: 'Answers to missing information, treated as facts supplied by leadership' })),
}, ['label', 'summary']);
const findingSchema = open({ id: str(), severity: str(), title: str(), chain: arr(str()), evidence: arr(str()), relevant: { type: 'boolean' } }, ['title', 'chain']);
const meterSchema = open({ calls: int(0), prompt_tokens: int(0), completion_tokens: int(0), cached_tokens: int(0), cost_usd: { type: 'number' } });
const caseSummary = open({ id: str(), name: str(), description: str(), builtin: { type: 'boolean' }, facts: int(0), actors: int(0), vars: int(0) }, ['id', 'name']);

// ---------- Tools ----------
const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const LLM = { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true };
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
class ToolError extends Error {}
const trimFinding = f => ({ id: f.id, severity: f.severity, title: f.title, chain: f.chain, evidence: f.evidence, ...(f.relevant !== undefined ? { relevant: f.relevant } : {}) });

const TOOLS = [
  {
    name: 'list_cases', title: 'Companies',
    description: 'Company cases the simulator can run: the built-in Vireon example and any created by the user.',
    inputSchema: obj({}), outputSchema: obj({ cases: arr(caseSummary) }, ['cases']), annotations: { title: 'Companies', ...RO },
    run: async () => ({ cases: listCases() }),
  },
  {
    name: 'get_case', title: 'Company case',
    description: 'One company case. part: summary (default: counts, actors, numbers, signals), facts, or full.',
    inputSchema: obj({ case_id: caseId, part: str({ enum: ['summary', 'facts', 'full'], default: 'summary' }) }),
    outputSchema: open({ id: str(), name: str() }, ['id', 'name']), annotations: { title: 'Company case', ...RO },
    run: async a => {
      const c = getCase(a.case_id || 'vireon');
      if (a.part === 'full') return c;
      if (a.part === 'facts') return { id: c.id, name: c.name, facts: c.facts };
      return { id: c.id, name: c.name, description: c.description, date: c.date, actors: c.actors.map(x => ({ id: x.id, name: x.name, side: x.side })), numbers: Object.entries(c.vars).map(([k, v]) => ({ key: k, label: v.label, unit: v.unit, start: v.start })), signals: signalStatus(c).map(s => ({ id: s.id, q: s.q, value: s.value, rule: s.rule, fired: s.fired })), presets: (c.presets || []).map(p => ({ id: p.id, label: p.label })), facts: c.facts.length };
    },
  },
  {
    name: 'create_case', title: 'Create a company',
    description: 'Create a company case. With description (and optional data such as pasted CSV or notes), the model drafts facts, actors, numbers, signals and surprises (1 call). from_case duplicates an existing case. Neither: a blank case. Edit with update_case.',
    inputSchema: obj({ name: str({ maxLength: 60 }), description: str({ maxLength: 2000 }), data: str({ maxLength: 12000 }), from_case: str() }),
    outputSchema: caseSummary, annotations: { title: 'Create a company', ...WRITE, openWorldHint: true },
    run: async a => {
      const c = a.from_case ? duplicateCase(a.from_case) : a.description ? (await buildCaseWithAI(a)).case : blankCase(a.name);
      return { id: c.id, name: c.name, description: c.description, builtin: false, facts: c.facts.length, actors: c.actors.length, vars: Object.keys(c.vars).length };
    },
  },
  {
    name: 'update_case', title: 'Edit a company',
    description: 'Replace parts of a user-created case. Pass only the parts to change: facts [{id,text,src}], actors [{id,name,side,role,goal,levers,facts}], vars {key:{label,unit,start,min,max,maxStep,leaderOnly}}, signals [{q,value,unit,op,th,facts}], surprises [{text,p,effects:[{var,delta}]}], leaders, name, description, date.',
    inputSchema: open({ case_id: str(), name: str(), description: str(), date: str(), facts: arr(open({})), actors: arr(open({})), vars: open({}), signals: arr(open({})), surprises: arr(open({})), leaders: arr(open({})) }, ['case_id']),
    outputSchema: caseSummary, annotations: { title: 'Edit a company', ...WRITE, idempotentHint: true },
    run: async a => {
      const { case_id, ...parts } = a;
      const c = saveCase({ ...getCase(case_id), ...parts, id: case_id });
      return { id: c.id, name: c.name, description: c.description, builtin: false, facts: c.facts.length, actors: c.actors.length, vars: Object.keys(c.vars).length };
    },
  },
  {
    name: 'setup_move', title: 'Set up a move',
    description: 'Turn a plain-language move into an editable option: levers specific to it, the actors with a stake (adding new ones the case lacks), numbers it needs, assumptions with signals, and 1-2 counter-options. 1 model call.',
    inputSchema: obj({ case_id: caseId, text: str({ minLength: 3, maxLength: 1200 }) }, ['text']),
    outputSchema: obj({ move: optionSchema, counters: arr(optionSchema), assumptions: arr(open({ text: str(), evidence: arr(str()), watch: str() })), missing: arr(str()), note: str() }, ['move', 'counters', 'assumptions']),
    annotations: { title: 'Set up a move', ...LLM },
    run: async a => { const s = await setupMove({ caseId: a.case_id || 'vireon', text: a.text }); return { move: s.move, counters: s.counters, assumptions: s.assumptions, missing: s.missing || [], ...(s.note ? { note: s.note } : {}) }; },
  },
  {
    name: 'discover', title: 'What is already moving',
    description: 'Warning signals vs thresholds and findings for a company. Pass move (from setup_move) to rank them by relevance to it and add up to 4 move-specific findings from the model (1 call).',
    inputSchema: obj({ case_id: caseId, move: optionSchema, assumptions: arr(open({ text: str(), evidence: arr(str()) })) }),
    outputSchema: obj({ signals: arr(open({ id: str(), q: str(), value: { type: 'number' }, rule: str(), fired: { type: 'boolean' }, relevant: { type: 'boolean' } })), findings: arr(findingSchema) }, ['signals', 'findings']),
    annotations: { title: 'What is already moving', ...LLM },
    run: async a => {
      const d = await discover({ caseId: a.case_id || 'vireon', move: a.move, assumptions: a.assumptions || [] });
      return { signals: d.instruments.map(({ id, q, value, rule, fired, relevant }) => ({ id, q, value, rule, fired, relevant })), findings: d.findings.map(trimFinding) };
    },
  },
  {
    name: 'simulate', title: 'Play options out',
    description: 'Start a simulation: each option is played quarter by quarter against its actors (1 model call per option per quarter). options = from setup_move (edited as you like); preset_ids = a case\'s example options. Returns run_id at once; call get_run with wait_s.',
    inputSchema: obj({ case_id: caseId, options: arr(optionSchema), preset_ids: arr(str()), quarters: { ...int(1, 4), default: 3 }, seed: { type: 'integer', default: 7 }, title: str({ maxLength: 80 }) }),
    outputSchema: obj({ run_id: str(), status: str(), mode: str(), note: str() }, ['run_id', 'status', 'mode']),
    annotations: { title: 'Play options out', ...LLM },
    run: async a => {
      if (!a.options?.length && !a.preset_ids?.length) throw new ToolError('Give options (from setup_move) or preset_ids (from get_case).');
      const r = startSimulation({ caseId: a.case_id || 'vireon', options: a.options || [], presetIds: a.preset_ids || [], rounds: a.quarters ?? 3, seed: a.seed ?? 7, title: a.title });
      return { run_id: r.id, status: r.status, mode: r.mode, ...(r.note ? { note: r.note } : {}) };
    },
  },
  {
    name: 'get_run', title: 'Run status and outcome',
    description: 'Status and per-option outcome. wait_s (0-120) blocks until the run finishes, so one call replaces a polling loop. detail: summary (default), quarters (adds top reactions per quarter), full.',
    inputSchema: obj({ run_id: str(), wait_s: { ...int(0, 120), default: 0 }, detail: str({ enum: ['summary', 'quarters', 'full'], default: 'summary' }) }, ['run_id']),
    outputSchema: open({ run_id: str(), status: str(), mode: str(), meter: meterSchema, options: arr(open({})) }, ['run_id', 'status']),
    annotations: { title: 'Run status and outcome', ...RO },
    run: async a => {
      const until = Date.now() + (a.wait_s || 0) * 1000;
      let r = getRun(a.run_id);
      if (!r) throw new ToolError(`Unknown run_id ${a.run_id}. Start one with simulate.`);
      while (r.status === 'running' && Date.now() < until) { await new Promise(res => setTimeout(res, 1000)); r = getRun(a.run_id); }
      return runView(r, a.detail || 'summary');
    },
  },
  {
    name: 'rerun_from', title: 'Comment and rerun',
    description: 'Correct the simulation: comment on part of an option output (a reaction, a decision, the AI reasoning or its instructions) and replay that option from the earliest commented quarter. Earlier quarters and other options stay unchanged; the AI must follow the comments. Returns a new run_id linked to the original.',
    inputSchema: obj({ run_id: str(), option_id: str(), comments: arr(obj({ round: int(1, 4), quote: str({ maxLength: 300 }), note: str({ minLength: 3, maxLength: 400 }), where: str() }, ['round', 'note'])) }, ['run_id', 'option_id', 'comments']),
    outputSchema: obj({ run_id: str(), status: str(), parent: str(), from_quarter: int(1, 4) }, ['run_id', 'status']),
    annotations: { title: 'Comment and rerun', ...LLM },
    run: async a => { const r = rerunFrom(a.run_id, { moveId: a.option_id, comments: a.comments.map(c => ({ ...c, opt: a.option_id, quote: c.quote || '' })) }); return { run_id: r.id, status: r.status, parent: r.parent, from_quarter: r.rerun.from }; },
  },
  {
    name: 'deliver', title: 'Decision brief',
    description: 'Compare the options of a finished run and write the decision brief (1 model call). Markdown also at resource rsim://runs/{run_id}/brief.',
    inputSchema: obj({ run_id: str() }, ['run_id']),
    outputSchema: open({ run_id: str(), headline: str() }, ['run_id', 'headline']),
    annotations: { title: 'Decision brief', ...LLM },
    run: async a => {
      const r0 = getRun(a.run_id);
      if (!r0) throw new ToolError(`Unknown run_id ${a.run_id}.`);
      if (r0.status === 'running') throw new ToolError('Run still running. Call get_run with wait_s first.');
      const r = await deliver(a.run_id), b = r.brief;
      return { run_id: r.id, headline: b.headline, options: b.moves, decision_points: b.decision_points, signals: b.signals, risks: b.risks, contingencies: b.contingencies, open_questions: b.open_questions, brief_uri: `rsim://runs/${r.id}/brief` };
    },
  },
  {
    name: 'get_facts', title: 'Facts by id',
    description: 'Resolve fact ids cited in outputs to text and source. Pass ids to fetch only what you need.',
    inputSchema: obj({ case_id: caseId, ids: arr(str()) }),
    outputSchema: obj({ facts: arr(open({ id: str(), text: str(), src: str() })) }, ['facts']),
    annotations: { title: 'Facts by id', ...RO },
    run: async a => ({ facts: getCase(a.case_id || 'vireon').facts.filter(f => !a.ids?.length || a.ids.includes(f.id)) }),
  },
];

function runView(r, detail) {
  const base = { run_id: r.id, case_id: r.caseId, status: r.status, mode: r.mode, ...(r.meter ? { meter: r.meter } : {}), ...(r.error ? { error: r.error } : {}), ...(r.note ? { note: r.note } : {}) };
  if (detail === 'full') return { ...base, run: r };
  base.options = (r.moves || []).map(m => {
    const changed = Object.fromEntries(Object.keys(m.start).filter(k => m.start[k] !== m.final[k]).map(k => [k, [m.start[k], m.final[k]]]));
    const o = { id: m.move.id, label: m.move.label, derived: (m.finalDerived || []).map(d => ({ label: d.label, value: d.value, unit: d.unit })), changed, picks: m.log.map(l => `${l.quarter}: ${(l.response.options.find(x => x.id === l.response.pick) || {}).label}`) };
    if (detail === 'quarters') o.quarters = m.log.map(l => ({ quarter: l.quarter, surprises: l.surprises.map(s => s.text), reactions: l.reactions.slice(0, 5).map(x => ({ actor: x.actor, act: x.act, evidence: x.evidence })), blind_spot: l.response.blind_spot }));
    return o;
  });
  if (r.brief) base.headline = r.brief.headline;
  return base;
}

// ---------- Input validation (the subset of JSON Schema used above) ----------
function validate(schema, v, path = 'arguments') {
  if (v === undefined || !schema) return [];
  const e = [];
  if (schema.type === 'object') {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return [`${path} must be an object`];
    for (const k of schema.required || []) if (v[k] === undefined) e.push(`${path}.${k} is required`);
    for (const [k, val] of Object.entries(v)) {
      if (schema.properties?.[k]) e.push(...validate(schema.properties[k], val, `${path}.${k}`));
      else if (schema.additionalProperties === false) e.push(`${path}.${k} is not allowed`);
    }
  } else if (schema.type === 'array') {
    if (!Array.isArray(v)) return [`${path} must be an array`];
    v.forEach((x, i) => e.push(...validate(schema.items, x, `${path}[${i}]`)));
  } else if (schema.type === 'string') {
    if (typeof v !== 'string') return [`${path} must be a string`];
    if (schema.enum && !schema.enum.includes(v)) e.push(`${path} must be one of ${schema.enum.join(', ')}`);
    if (schema.maxLength && v.length > schema.maxLength) e.push(`${path} longer than ${schema.maxLength}`);
    if (schema.minLength && v.length < schema.minLength) e.push(`${path} shorter than ${schema.minLength}`);
  } else if (schema.type === 'integer' || schema.type === 'number') {
    if (typeof v !== 'number' || (schema.type === 'integer' && !Number.isInteger(v))) return [`${path} must be ${schema.type === 'integer' ? 'an integer' : 'a number'}`];
    if (schema.minimum !== undefined && v < schema.minimum) e.push(`${path} below ${schema.minimum}`);
    if (schema.maximum !== undefined && v > schema.maximum) e.push(`${path} above ${schema.maximum}`);
  } else if (schema.type === 'boolean' && typeof v !== 'boolean') e.push(`${path} must be a boolean`);
  return e;
}

// ---------- Resources ----------
const RESOURCES = [
  { uri: 'rsim://cases', name: 'cases', title: 'Companies', description: 'Company cases available.', mimeType: 'application/json' },
  { uri: 'rsim://runs', name: 'runs', title: 'Runs', description: 'Runs started in this server session.', mimeType: 'application/json' },
];
const TEMPLATES = [
  { uriTemplate: 'rsim://cases/{case_id}', name: 'case', title: 'Company case', description: 'Full case: facts, actors, numbers, signals, surprises.', mimeType: 'application/json' },
  { uriTemplate: 'rsim://cases/{case_id}/facts', name: 'facts', title: 'Fact pack', description: 'One fact per line: id|text|source.', mimeType: 'text/plain' },
  { uriTemplate: 'rsim://runs/{run_id}', name: 'run', title: 'Run', description: 'Full run record (large).', mimeType: 'application/json' },
  { uriTemplate: 'rsim://runs/{run_id}/brief', name: 'brief', title: 'Decision brief', description: 'Markdown brief with every cited fact.', mimeType: 'text/markdown' },
];
function readResource(uri) {
  const text = (mimeType, t) => ({ contents: [{ uri, mimeType, text: typeof t === 'string' ? t : JSON.stringify(t) }] });
  if (uri === 'rsim://cases') return text('application/json', listCases());
  if (uri === 'rsim://runs') return text('application/json', listRuns());
  let m = uri.match(/^rsim:\/\/cases\/([\w-]+)(\/facts)?$/);
  if (m) { let c; try { c = getCase(m[1]); } catch { return null; } return m[2] ? text('text/plain', c.facts.map(f => `${f.id}|${f.text}|${f.src}`).join('\n')) : text('application/json', c); }
  m = uri.match(/^rsim:\/\/runs\/([\w-]+)(\/brief)?$/);
  if (m) { const r = getRun(m[1]); if (!r) return null; if (m[2]) return r.brief ? text('text/markdown', briefMarkdown(r)) : null; return text('application/json', r); }
  return null;
}

// ---------- Prompts ----------
const PROMPTS = [
  { name: 'stress_test_move', title: 'Stress-test a move', description: 'Run the full loop on a move for one company and report where it breaks.', arguments: [{ name: 'move', description: 'The move in plain words', required: true }, { name: 'case_id', description: 'Company (default vireon)', required: false }, { name: 'quarters', description: '1-4, default 3', required: false }] },
  { name: 'new_company', title: 'Set up a new company', description: 'Create a company case from a description and check it before simulating.', arguments: [{ name: 'description', description: 'What the company is and does, with any figures', required: true }] },
];
function getPrompt(name, args = {}) {
  if (name === 'stress_test_move') {
    if (!args.move) throw Object.assign(new Error('Missing argument: move'), { code: -32602 });
    const c = args.case_id || 'vireon';
    return { description: 'Stress-test a strategic move', messages: [{ role: 'user', content: { type: 'text', text: `Stress-test this move for company case "${c}": "${args.move}".
1. setup_move (case_id ${c}). Show the option, its levers, who reacts and the assumptions; fix anything wrong.
2. discover with the move; note fired signals that bear on it.
3. simulate with the move and its counters, quarters ${args.quarters || 3}.
4. get_run with wait_s 120 until status is simulated.
5. deliver, then report: the recommendation, where each option breaks, decision points, signals to watch. Cite fact ids.` } }] };
  }
  if (name === 'new_company') {
    if (!args.description) throw Object.assign(new Error('Missing argument: description'), { code: -32602 });
    return { description: 'Set up a new company', messages: [{ role: 'user', content: { type: 'text', text: `Create a company case from this description with create_case, then show me its facts, actors, numbers and signals (get_case part summary) and ask what to correct before we simulate anything. Description: ${args.description}` } }] };
  }
  return null;
}

// ---------- JSON-RPC dispatch ----------
const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
const fail = (id, code, message, data) => ({ jsonrpc: '2.0', id, error: { code, message, ...(data ? { data } : {}) } });

export async function handleRpc(msg) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return msg && 'id' in msg && !('result' in msg || 'error' in msg) ? fail(msg.id ?? null, -32600, 'Invalid Request') : null;
  }
  const { id, method, params = {} } = msg;
  if (id === undefined) return null; // notification
  try {
    switch (method) {
      case 'initialize': {
        const v = SUPPORTED.includes(params.protocolVersion) ? params.protocolVersion : PROTOCOL_VERSION;
        return ok(id, {
          protocolVersion: v,
          capabilities: { tools: { listChanged: false }, resources: { subscribe: false, listChanged: false }, prompts: { listChanged: false } },
          serverInfo: SERVER,
          instructions: `Strategic response simulator for any company (${mode()} mode). Pick or create a company (list_cases, create_case), then: setup_move → discover → simulate → get_run(wait_s) → deliver. Every claim cites fact ids; resolve them with get_facts. Numbers come from a deterministic engine, not the model.`,
        });
      }
      case 'ping': return ok(id, {});
      case 'tools/list': return ok(id, { tools: TOOLS.map(({ run, ...t }) => t) });
      case 'tools/call': {
        const tool = TOOLS.find(t => t.name === params.name);
        if (!tool) return fail(id, -32602, `Unknown tool: ${params.name}`);
        const args = params.arguments ?? {};
        const errs = validate(tool.inputSchema, args);
        if (errs.length) return ok(id, { content: [{ type: 'text', text: `Invalid arguments: ${errs.join('; ')}` }], isError: true });
        try {
          const out = await tool.run(args);
          return ok(id, { content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out });
        } catch (e) {
          return ok(id, { content: [{ type: 'text', text: String(e.message || e) }], isError: true });
        }
      }
      case 'resources/list': return ok(id, { resources: RESOURCES });
      case 'resources/templates/list': return ok(id, { resourceTemplates: TEMPLATES });
      case 'resources/read': { const r = readResource(params.uri); return r ? ok(id, r) : fail(id, -32002, 'Resource not found', { uri: params.uri }); }
      case 'prompts/list': return ok(id, { prompts: PROMPTS });
      case 'prompts/get': { const p = getPrompt(params.name, params.arguments); return p ? ok(id, p) : fail(id, -32602, `Unknown prompt: ${params.name}`); }
      default: return fail(id, -32601, `Method not found: ${method}`);
    }
  } catch (e) {
    return fail(id, e.code || -32603, String(e.message || e));
  }
}
