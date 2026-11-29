# Protocols

Two contracts:

1. **Agent calls**: how the orchestrator talks to the model.
2. **MCP**: how an outside assistant talks to the app.

Both follow the same rules:
- Structured input in, schema-checked output out.
- Fact ids instead of quoted text.
- Numbers owned by code, never by the model.
- Everything is scoped to a **company case**.

---

## 1. Agent calls

### Message layout

| Part | Content | Changes per call? |
|---|---|---|
| system | Rules · the company's facts (`id\|text`) · players (`id\|name\|side\|goal\|levers\|facts`) · output-key glossary · the company's number codes | No: one per company and version, so providers cache it |
| user | `TASK <name>` + compact context (move line with levers, players in play and added players, extra numbers, state as `{code: value}`, surprise, one-line memory per past quarter) | Yes |
| response_format | Strict JSON Schema built for this company (player and number enums), no descriptions, no length limits | Per task |

**Length limits are enforced by the client.** Strict provider-side checks (Groq) reject a whole answer when one string runs over a limit. So schemas are sent without `maxLength`, `maxItems` or `minItems`. The system prompt gives word and list limits, and the client trims strings at a word boundary and caps lists after parsing. Types, enums and required fields stay strict.

**Timeouts and retries:**
- Every call is aborted after 75 s (`LLM_TIMEOUT_MS`) and retried twice.
- If an answer fails validation anyway, the client samples again (up to 2 times).
- If a model rejects strict mode, the client falls back once to JSON mode with the schema in the prompt.
- A 429 response blocks that model's token window for `retry-after`, then retries.

### Output keys

`new` added players `[{id,n,side,goal,lev}]` · `act` players in play · `nv` added numbers `[{k,n,u,start,min,max,step}]` · `n` name · `s` summary · `lv` levers `[{k,t,ty,v,u,opts,m,op}]` · `as` assumptions `[{t,ev,w}]` · `alt` alternatives `[{n,s,lv}]` · `miss` missing info · `a` player · `tr` trigger (what from last quarter it reacts to) · `do` action · `why` motive · `ev` fact ids · `fx` effects `[{v,d}]` · `p` likelihood `l|m|h` · `L` leadership · `o` options `[{id,t,fx}]` · `pick` · `blind` · `f` findings `[{t,c,ev,s}]` · `h` headline · `pl` plan `[{d,who,w}]` · `mv` per option `[{id,v,ch,brk,fix}]` (`ch` = how effects compounded) · `dp` decision points `[{w,t,a,who}]` · `ct` contingencies · `rk` risks · `sg` signals · `q` open questions.

Number codes are generated per company from its number keys (e.g. `cash_balance` → `cb`), or set in the case.

### Tasks

| Task | When | Calls | Reasoning | max_tokens |
|---|---|---|---|---|
| `company_case` | Draft a company from a description and optional pasted data | 1 per company | medium | 3,500 |
| `setup` | Set up a move | 1 per move | medium | 1,500 |
| `discover` | Opening "What's already moving" | 1 per move | medium (with a move) | 800 |
| `round` | Each option × quarter | options × quarters | low | 1,400 |
| `brief` | Decide | 1 per run | low (deep tier) | 1,800 |

### What adapts to the move

- **Players:** `act` keeps only the company's players with a direct stake. `new` adds up to 3 the profile lacks; these get `x_` ids and are described in each round prompt.
- **Numbers:** `nv` adds up to 3 numbers the move needs. They join the engine's state for that run and appear in the round schema's number enum.
- **Levers:** `lv` are the move's own controls. `m` names a number the lever sets (`op: set`) or shifts (`op: add`) before the first quarter; `none` means it steers behaviour, and it goes into every round prompt.
- **Discovery:** signals and rule findings are marked relevant when their facts overlap the facts of the players in play or the assumptions' evidence. The model adds up to 4 findings for this move.

### How a quarter follows the Atenos loop

| Brief step | In each round call |
|---|---|
| 1 Choose a move | The option: summary, settings, and answers supplied by leadership (treated as facts) |
| 2 Actors react | Players in play react; from Q2 on each names its trigger (`tr`): leadership's last decision, a surprise, or another player's move |
| 3 Update the world | The engine applies capped effects; outside players cannot move the company's own finances |
| 4 Company responds | Leadership weighs 2–3 responses, picks one, names its blind spot |
| 5 Next round | Prompt gets LAST QUARTER (decision, surprise, reactions, numbers) and ALREADY DONE per player (no repeats); each surprise fires at most once per run |
| 6 Compare | The brief sees, per quarter, which number changed because of whom, and must attribute causes accordingly |

**Enforced in code, not just asked for:** one reaction per player per quarter (repeats are merged, with no double-counted effect on the same number), and reviewing, monitoring, approving, flagging or warning never changes a number.

### Comment and rerun

Each quarter stores the exact user prompt (`prompt`) and the model's reasoning (`reasoning`) next to its output. A rerun (`POST /api/run/{id}/rerun` or MCP `rerun_from`) takes comments `{round, quote, note}` on one option, keeps that option's quarters before the earliest commented one and every other option as they were, and replays from there. From that quarter on, the round prompt carries `LEADERSHIP CORRECTIONS` (quote + note) that override earlier output; the brief digest lists them too. The new run links to its parent.

### What the model never does

- **Arithmetic.** `lib/engine.js` applies effects, caps them per quarter, respects leadership-only numbers, evaluates signals and runs case formulas.
- **Inventing evidence.** Unknown fact ids are dropped.
- **Seeing transcripts.** Each quarter gets one line per past quarter. The brief gets a digest.

### Throttling

- Each model has a sliding 60-second window for requests and tokens. On Groq the limit is 7,600 tokens per minute per model, just under its 8,000 cap.
- The fast tier is a pool, `openai/gpt-oss-120b,openai/gpt-oss-20b`. Each call goes to whichever model frees up first.
- Estimates are corrected to the real token count after each call.

---

## 2. MCP

| | |
|---|---|
| Protocol revision | `2025-06-18` (also accepts `2025-03-26` and `2024-11-05`) |
| Transports | stdio (`node --use-system-ca mcp-stdio.js`) · Streamable HTTP `POST /mcp` (stateless, `application/json`) |
| Capabilities | `tools`, `resources`, `prompts` |
| HTTP rules | `GET /mcp` → 405; unsupported `MCP-Protocol-Version` → 400; non-localhost `Origin` → 403 |

### Tools

Every tool declares `inputSchema` and `outputSchema`, returns `structuredContent` (plus the same JSON as text), and carries annotations. The simulation tools take `case_id`, which defaults to `vireon`.

| Tool | Does | Model calls |
|---|---|---|
| `list_cases {}` | Companies available | 0 |
| `get_case {case_id, part?}` | `summary` (players, numbers, signals, examples) · `facts` · `full` | 0 |
| `create_case {name?, description?, data?, from_case?}` | Draft with AI from a description, duplicate a case, or start blank | 0–1 |
| `update_case {case_id, …parts}` | Replace facts, players, numbers, signals, surprises, leaders, name, description or date | 0 |
| `setup_move {case_id, text}` | Move → option, levers, players (with added ones), added numbers, assumptions, alternatives | 1 |
| `discover {case_id, move?, assumptions?}` | Signals and findings, ranked for the move when one is given | 0–1 |
| `simulate {case_id, options?, preset_ids?, quarters?, seed?, title?}` | Starts a run and returns `run_id` | options × quarters |
| `get_run {run_id, wait_s?, detail?}` | Status and outcome. `wait_s` ≤120 blocks until done | 0 |
| `deliver {run_id}` | Decision brief, structured | 1 |
| `get_facts {case_id, ids?}` | Resolve cited ids | 0 |

**Errors:** an unknown tool returns `-32602`. Bad arguments or a failed tool return `isError: true` with a message the agent can act on. An unknown method returns `-32601`, and an unknown resource returns `-32002`.

### Resources

`rsim://cases` · `rsim://runs` · templates `rsim://cases/{case_id}` · `rsim://cases/{case_id}/facts` · `rsim://runs/{run_id}` · `rsim://runs/{run_id}/brief` (markdown).

### Prompts

- `stress_test_move {move, case_id?, quarters?}`: scripts setup → discover → simulate → `get_run(wait_s=120)` → deliver.
- `new_company {description}`: creates a case and asks the user to check it before simulating.

### Typical session

```
create_case {"name":"Nordlys Bikes","description":"Finnish e-bike maker, EUR 42M revenue, …"}
setup_move  {"case_id":"nordlys_bikes","text":"Open our own flagship store in Stockholm"}
simulate    {"case_id":"nordlys_bikes","options":[<move>, <alternative>],"quarters":3}
get_run     {"run_id":"run-…","wait_s":120}
deliver     {"run_id":"run-…"}
```
