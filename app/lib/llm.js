// Minimal client for any OpenAI-compatible chat API: structured outputs, usage metering,
// per-model request and token throttling for free tiers, 429 backoff, schema downgrade, JSON repair.
const PROVIDERS = {
  // Model ids are defaults; confirm the ones available on your account [TO CHECK].
  // fast may list several models (comma-separated): calls are spread across them, and each has its own rate limit.
  openrouter: { url: 'https://openrouter.ai/api/v1/chat/completions', keyVar: 'OPENROUTER_API_KEY', fast: 'anthropic/claude-haiku-4.5', deep: 'anthropic/claude-sonnet-4.5', rpm: 0, tpm: 0 },
  gemini: { url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', keyVar: 'GEMINI_API_KEY', fast: 'gemini-2.5-flash', deep: 'gemini-2.5-flash', rpm: 9, tpm: 0 },
  // Groq free tier: 8,000 tokens/min per model, plus a daily cap. Three models in the pool = three allowances.
  groq: { url: 'https://api.groq.com/openai/v1/chat/completions', keyVar: 'GROQ_API_KEY', fast: 'openai/gpt-oss-120b,openai/gpt-oss-20b,qwen/qwen3.8-27b', deep: 'openai/gpt-oss-120b', rpm: 25, tpm: 7600 },
  custom: { url: process.env.LLM_BASE_URL, keyVar: 'LLM_API_KEY', fast: '', deep: '', rpm: 0, tpm: 0 },
};

// Pick the provider: explicit LLM_PROVIDER, else the first one whose key is set.
const NAME = process.env.LLM_PROVIDER || Object.keys(PROVIDERS).find(k => process.env[PROVIDERS[k].keyVar]) || 'openrouter';
const P = PROVIDERS[NAME] || PROVIDERS.openrouter;
const KEY = process.env[P.keyVar];
const RPM = Number(process.env.LLM_MAX_RPM ?? P.rpm) || 0;
const TPM = Number(process.env.LLM_MAX_TPM ?? P.tpm) || 0;

export const PROVIDER = NAME;
export const MODELS = {
  fast: process.env.MODEL_FAST || P.fast,   // setup, actors, leadership, discover
  deep: process.env.MODEL_DEEP || P.deep,   // final brief only
};
// The brief prefers the deep model but falls back to the fast pool when it is blocked or busy.
const pool = tier => [...new Set([...MODELS[tier].split(','), ...(tier === 'deep' ? MODELS.fast.split(',') : [])].map(s => s.trim()).filter(Boolean))];

// LLM_MOCK=1 runs the live code path with schema-valid placeholder outputs. For testing the plumbing only.
const MOCK = process.env.LLM_MOCK === '1';
export const hasKey = () => MOCK || !!KEY;
export const isMock = () => MOCK;

export function newMeter() { return { calls: 0, prompt_tokens: 0, completion_tokens: 0, cached_tokens: 0, cost_usd: 0, waited_s: 0 }; }

function mockFrom(s, path = '', i = 0) {
  if (s.enum) return s.enum[i % s.enum.length];
  if (s.type === 'object') return Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, mockFrom(v, k, i)]));
  if (s.type === 'array') { const n = Math.max(s.minItems || 0, Math.min(s.maxItems ?? 2, 3)); return Array.from({ length: n }, (_, j) => mockFrom(s.items, path, i + j)); }
  if (s.type === 'number') return (path === 'delta' || path === 'd') ? (i % 2 ? -3 : 2) : path === 'sea' ? 4 : path === 'us' ? 2 : 0;
  if (s.type === 'string') return s.maxLength <= 4 ? ['B1', 'I1', 'O2', 'T4'][i % 4] : `[mock ${path}]`.slice(0, s.maxLength || 60);
  return null;
}

// ---------- Throttle: per model, requests/min and tokens/min over a sliding 60s window ----------
const sleep = ms => new Promise(r => setTimeout(r, ms));
const buckets = new Map(); // model -> [{ t, tokens }]
const bucket = m => (buckets.has(m) || buckets.set(m, []), buckets.get(m));
function readyAt(model, tokens) {
  const now = Date.now(), b = bucket(model);
  while (b.length && now - b[0].t > 60000) b.shift();
  let at = now;
  if (RPM && b.length >= RPM) at = Math.max(at, b[b.length - RPM].t + 60000);
  if (TPM) {
    let used = b.reduce((s, x) => s + x.tokens, 0), i = 0;
    while (used + tokens > TPM && i < b.length) { used -= b[i].tokens; at = Math.max(at, b[i].t + 60000); i++; }
  }
  return at;
}
// Models the provider has blocked for longer than a minute (e.g. a daily token limit): skipped until then.
const blockedUntil = new Map();
const isBlocked = m => (blockedUntil.get(m) || 0) > Date.now();

// Reserve a slot on whichever unblocked model in the pool frees up first.
async function reserve(models, tokens, meter, onEvent) {
  let told = false;
  for (;;) {
    const open = models.filter(m => !isBlocked(m));
    if (!open.length) {
      const soonest = Math.min(...models.map(m => blockedUntil.get(m)));
      throw new Error(`The free-tier limit is used up on every model in the pool (${models.join(', ')}). It resets in about ${Math.ceil((soonest - Date.now()) / 60000)} min. Use a paid key or another provider to continue now.`);
    }
    const best = open.map(m => ({ m, at: readyAt(m, tokens) })).sort((a, b) => a.at - b.at)[0];
    const wait = best.at - Date.now();
    if (wait <= 0) { const slot = { t: Date.now(), tokens }; bucket(best.m).push(slot); return { model: best.m, slot }; }
    if (!told && wait > 3000) { told = true; onEvent?.({ kind: 'wait', text: `Free-tier rate limit: waiting ${Math.round(wait / 1000)}s for ${best.m}` }); }
    if (meter) meter.waited_s += wait / 1000;
    await sleep(Math.min(wait + 50, 15000));
  }
}

// Length caps are enforced here, not by the provider: a strict server-side check rejects the whole answer
// when one string runs 10 characters long. Send the schema without maxLength, then clip to the cap.
// Same for list sizes: maxItems is trimmed here; minItems is asked for in the prompt, not enforced by the provider.
const stripLengths = s => JSON.parse(JSON.stringify(s, (k, v) => (['maxLength', 'maxItems', 'minItems'].includes(k) ? undefined : v)));
function clip(s, v) {
  if (v == null || !s) return v;
  if (s.type === 'string' && typeof v === 'string' && s.maxLength && v.length > s.maxLength) {
    const cut = v.slice(0, s.maxLength - 1), sp = cut.lastIndexOf(' ');
    return (sp > s.maxLength * 0.6 ? cut.slice(0, sp) : cut) + '…';
  }
  if (s.type === 'array' && Array.isArray(v)) return v.slice(0, s.maxItems ?? v.length).map(x => clip(s.items, x));
  if (s.type === 'object' && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clip(s.properties?.[k], x)]));
  return v;
}

// onEvent receives {kind: 'wait'|'thinking'|'model', text} so the UI can show what is happening.
export async function callJSON({ system, user, schema, tier = 'fast', maxTokens = 1200, meter, reasoning = 'low', onEvent }) {
  if (MOCK) { if (meter) meter.calls++; await sleep(400); onEvent?.({ kind: 'thinking', text: '[mock] Weighing each actor incentives against the move and the current numbers…' }); return mockFrom(schema.schema); }
  const messages = [
    // System prompt is identical across calls in a run → providers that support prompt caching reuse it.
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
  let format = { type: 'json_schema', json_schema: { name: schema.name, strict: true, schema: stripLengths(schema.schema) } };
  let downgraded = false, backoff = 0, repairs = 0, resamples = 0;
  for (;;) {
    // Expected tokens: prompt (~3.8 chars/token) + a typical answer. Corrected to the real count after the call.
    const estimate = Math.ceil(JSON.stringify(messages).length / 3.8) + Math.min(maxTokens, 900) + 300;
    const { model, slot } = await reserve(pool(tier), estimate, meter, onEvent);
    onEvent?.({ kind: 'model', text: model });
    const body = { model, temperature: resamples ? 0.4 : 0.7, max_tokens: maxTokens, messages, response_format: format };
    if (NAME === 'openrouter') body.usage = { include: true };
    // Reasoning models (gpt-oss) spend output tokens on thinking: keep it short and leave room for the answer.
    if (/qwen3/.test(model)) body.reasoning_format = 'parsed'; // keep thinking out of the JSON answer
    if (/gpt-oss/.test(model)) { body.reasoning_effort = reasoning; body.max_tokens = maxTokens + (reasoning === 'low' ? 800 : 2000); }
    let res, j;
    try {
      // Hard timeout per attempt: a stalled connection must never freeze a run.
      res = await fetch(P.url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', 'X-Title': 'Response Simulator' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(Number(process.env.LLM_TIMEOUT_MS || 75000)),
      });
      if (res.ok) j = await res.json();
    } catch (e) {
      // Network failure or timeout. Retry twice, then say what actually failed.
      const timedOut = e.name === 'TimeoutError' || e.name === 'AbortError';
      if (backoff < 4) { const wait = [2000, 5000, 10000, 20000][backoff++]; slot.tokens = 0; onEvent?.({ kind: 'wait', text: timedOut ? 'The model took too long; asking again' : `Network hiccup; retrying in ${wait / 1000}s` }); await sleep(wait); continue; }
      const c = e.cause || {};
      throw new Error(timedOut ? `${new URL(P.url).host} did not answer in time (5 tries). Try again in a minute.` : `Cannot reach ${new URL(P.url).host}: ${c.code || ''} ${c.message || e.message}`.trim());
    }
    if ((res.status === 429 || res.status === 503) && backoff < 8) {
      const ra = Number(res.headers.get('retry-after')) || 0;
      // A long block (daily limit): park this model and switch to another one in the pool right away.
      if (ra > 60) {
        blockedUntil.set(model, Date.now() + ra * 1000);
        slot.tokens = 0;
        onEvent?.({ kind: 'wait', text: `${model} has hit its free-tier limit for about ${Math.ceil(ra / 60)} min; switching model` });
        continue;
      }
      // A short block (per-minute limit): occupy this model's window until it resets, then retry.
      const wait = Math.max(ra * 1000, 4000 * 2 ** Math.min(backoff++, 3));
      slot.tokens = TPM || 0; slot.t = Date.now() + wait - 60000; // occupies the window until the wait is over
      if (meter) meter.waited_s += wait / 1000;
      onEvent?.({ kind: 'wait', text: `Rate limited by the provider: retrying in ${Math.round(wait / 1000)}s` });
      await sleep(wait);
      continue;
    }
    const errText = res.status === 400 ? await res.clone().text() : '';
    const schemaFail = /json_validate_failed|does not match the expected schema|Failed to generate JSON/.test(errText);
    if (schemaFail && resamples < 2) {
      // The model's answer broke the schema (often a repetition loop). Sample again, cooler.
      resamples++; slot.tokens = Math.round(estimate * 0.6);
      onEvent?.({ kind: 'wait', text: 'The answer did not fit the format; asking again' });
      continue;
    }
    // Still failing, or the model rejects strict schemas: fall back once to JSON mode with the schema in the prompt.
    // The client then parses, trims and checks the answer itself.
    if (res.status === 400 && !downgraded && (schemaFail || !/api key|auth/i.test(errText))) {
      // Some models reject strict json_schema. Fall back to JSON mode with the schema in the prompt.
      downgraded = true;
      format = { type: 'json_object' };
      messages[1] = { role: 'user', content: `${user}\nReply with one JSON object matching this JSON Schema:\n${JSON.stringify(schema.schema)}` };
      continue;
    }
    if (!res.ok) throw new Error(`${NAME} ${res.status}: ${(await res.text()).slice(0, 300)}`);
    if (j.usage?.total_tokens) slot.tokens = j.usage.total_tokens; // replace the estimate with the real count
    if (meter) {
      meter.calls++;
      meter.prompt_tokens += j.usage?.prompt_tokens || 0;
      meter.completion_tokens += j.usage?.completion_tokens || 0;
      meter.cached_tokens += j.usage?.prompt_tokens_details?.cached_tokens || 0;
      meter.cost_usd += j.usage?.cost || 0;
    }
    const msg = j.choices?.[0]?.message || {};
    const thought = msg.reasoning || msg.reasoning_content || '';
    // Show the substance of the reasoning, not the model talking about output formats.
    const plumbing = /\b(json|schema|keys?|fields?|output|format|array|ids?|ev|fx|enum|tokens?)\b/i;
    const sentences = String(thought).replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+/).filter(x => !plumbing.test(x));
    if (sentences.length) onEvent?.({ kind: 'thinking', text: sentences.join(' ').slice(0, 600) });
    const text = msg.content || '';
    try {
      return clip(schema.schema, JSON.parse(text.replace(/^```(json)?\s*|\s*```$/g, '')));
    } catch {
      if (repairs++ >= 1) throw new Error(`Model did not return valid JSON (${j.choices?.[0]?.finish_reason || 'unknown'}): ${text.slice(0, 120)}`);
      messages.push({ role: 'assistant', content: text }, { role: 'user', content: 'Invalid JSON. Reply with only the JSON object matching the schema.' });
    }
  }
}
