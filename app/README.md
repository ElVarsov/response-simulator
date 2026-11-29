# Response Simulator

See how competitors, customers, partners, regulators and your own people will answer a strategic move before you commit to it. Works for any company. Built for the Atenos challenge ("See the response before you move"); the Vireon case ships as the built-in example.

| Screen | What happens | Model calls |
|---|---|---|
| 1 Company | Pick a company, or create one: describe it (and paste any data) and the AI drafts its facts, players, numbers, warning signals, surprises and leadership. Edit every row. | 1 to draft a company |
| 2 Set up | Type the move in plain words. The AI turns it into an option with its own levers, picks who has a stake, adds players and numbers the profile lacks, lists what has to be true, and proposes alternatives. Add, edit or remove any of it. | 1 |
| 3 What's already moving | Warning signals and findings, ranked by relevance to the move, plus what the data says threatens or helps it. | 1 |
| 4 Options | Your move and alternatives: add, duplicate, edit, remove. The company's example options on request. | 0 |
| 5 Play it out | Per quarter: surprises land, players react (tagged inside/outside), leadership weighs 2–3 responses, picks one and names its blind spot. A live feed shows it happening, with the model's reasoning; recorded runs replay the same way. | 1 per option per quarter |
| 6 Decide | End state side by side (coloured against today), a recommendation with its condition, the plan (steps, owners, timing), how effects compounded for each option, where it breaks and how to strengthen it, decision points with owners, signals to watch. Print/PDF or markdown. Earlier runs stay available. | 1 |

## Run

```
npm start      # = node --use-system-ca server.js → http://localhost:3000
```

No dependencies. Node 22.15+. `--use-system-ca` makes Node trust the Windows certificate store; without it, antivirus HTTPS scanning (for example Norton) breaks calls to the model API with "fetch failed".

Modes, shown in the header:
- **Recorded run** (no key): the stored Vireon example (`fixtures/recorded-run.json`). Everything else needs a key.
- **Live**: copy `.env.example` to `.env`, set one key, restart. Any OpenAI-compatible API:
  - `GROQ_API_KEY`: free, no card. Calls are spread over two models and throttled to the free tier's 8,000 tokens/min each.
  - `GEMINI_API_KEY`: free, no card. Throttled to 9 calls/min.
  - `OPENROUTER_API_KEY`: paid or credit; shows cost per run.
- **Mock model** (`LLM_MOCK=1`): the live code path with placeholder outputs, for testing.

Measured on Groq's free tier: a company draft or a setup takes about 5–40 s; a 3-option × 3-quarter run plus brief about 7–8 minutes (10 calls, ~42k tokens in of which ~45% cached, ~8–11k out, $0).

## A company case

Everything the simulator knows about one company, stored as JSON in `cases/` and editable in the app:

- **Facts**: one per row, with source. Agents may only use these and must cite their ids.
- **Players**: name, side (outside/inside), role, goal, levers, facts that shape them.
- **Numbers**: what a move can shift, with today's value, range, max change per quarter, and whether only leadership moves it.
- **Warning signals**: current reading and the condition that means "revisit the decision".
- **Surprises**: outside events with a chance per quarter and the number they hit.
- **Leadership**: who decides.

A move can add its own players and numbers on top (e.g. "Board", "Lenders", "Cash reserve" for an equity investment).

## No black box: inspect, comment, rerun

Every quarter shows what each player did and why (with the facts it cited), the AI's own reasoning, and exactly what the AI was told. Select any of that text, add a comment ("dealers here have exclusive contracts"), and rerun: earlier quarters and the other options stay unchanged, the option replays from the commented quarter, and the AI must follow your comments from there on. Comments stay highlighted, are marked "applied" in the rerun, link back to the original run, and reach the decision brief. Also available over MCP (`rerun_from`).

## Why the output can be trusted

- **Facts cited by id.** Unknown ids are dropped; missing information is marked [TO CHECK].
- **No model arithmetic.** `lib/engine.js` applies every effect, caps it per quarter and evaluates signals. A case can add a formula (Vireon: US separator margin from its own cost structure).
- **Replayable.** Surprises are drawn with a seed.
- **Each player plays its own interest**, with only the facts that shape it.
- **Nothing hangs.** Every model call has a 75 s timeout with two retries; the UI gives up after 4 minutes with a clear message.

## How it keeps cost down

- One system prompt per company (rules, facts, players, output glossary), identical across calls, so providers cache it.
- One call per quarter: players react and leadership answers together.
- Compact schemas: 1–3 letter keys, short number codes, no descriptions; lengths and list sizes trimmed by the client so strict providers don't reject whole answers.
- One-line memory per past quarter; the brief sees a digest, not transcripts.
- Low reasoning for rounds; medium only for the once-per-move setup, company draft and discovery.

Details: [PROTOCOL.md](PROTOCOL.md).

## MCP

Protocol 2025-06-18 over stdio and Streamable HTTP (`POST /mcp`). Tools with input/output schemas, structured results and annotations; resources (`rsim://cases/{id}`, `rsim://runs/{id}/brief`, …); prompts `stress_test_move` and `new_company`.

`list_cases` · `get_case` · `create_case` · `update_case` · `setup_move` · `discover` · `simulate` · `get_run` (with `wait_s`) · `deliver` · `get_facts`

```
claude mcp add response-sim -- node --use-system-ca "<path>/atenos/app/mcp-stdio.js"
claude mcp add --transport http response-sim-http http://localhost:3000/mcp
```

## Files

```
server.js            HTTP: UI, /api/*, /mcp, signal watcher
mcp-stdio.js         MCP over stdio
lib/engine.js        generic engine: start state, capped effects, surprises, signals, formulas
lib/cases.js         company store (cases/*.json) + AI company builder
lib/sim.js           set up, discover, play out, decide; brief export
lib/schemas.js       per-company output contracts + expanders
lib/llm.js           OpenAI-compatible client: throttling, retries, length trimming, metering
lib/mcp.js           MCP server
lib/vireon.js        the Vireon example as a case (from lib/data.js + lib/vireon-source.js)
public/              UI (vanilla JS)
fixtures/            recorded Vireon run + the script that builds it through the engine
```

## How we built it (Double Diamond)

- **Discover:** read the Atenos brief, the Vireon case and its 31 CSVs; found the incentive conflict, the stale Brno reading and the fired tripwires.
- **Define:** the user is a leadership team with one meeting. Per option they need who pushes back, where it breaks, what to watch, for their own company.
- **Develop:** agents for players and leadership, a deterministic engine, facts cited by id. Iterations: one job per screen; setup that adapts to the move; then every step following the move; then any company.
- **Deliver:** company builder and editor, recorded demo, live mode on free providers, MCP server, brief export.

## Design tokens

No tokens were supplied. Red `#C8102E` (attention only), ink `#1E1E1E`, greys `#55565A / #85868A / #D3D3D5 / #EFEFEE`, paper `#FBFBF9`, green `#2E6B4F` (improvements). Type: IBM Plex Serif (headings), IBM Plex Sans (body), IBM Plex Mono (data, ids). Spacing 4/8/12/16/24/32/48/72. Square corners, hairline rules, no shadows. In `public/styles.css` `:root`.
