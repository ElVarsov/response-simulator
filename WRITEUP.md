Title: Response Simulator

Tagline: Play a strategic move against everyone who will answer it, inside and outside the company, before the money is spent.

Challenge: Atenos, See the response before you move

---

The problem

A leadership team has one or two meetings to commit to a big move. They don't see how a distributor, a rival, a lender, their own sales team or their own plant will answer it, or what happens next.

Vireon, the case company, is about to put its EUR 6M 2027 budget into Southeast Asia. Its data already shows problems nobody played through: the 2027 incentive plan rewards the US almost entirely and can only change in December, and the Brno tripwire has fired while the dashboard still says "holding".

What we built

A response simulator for any company, plus an MCP server. Six steps:
- Company: pick one, or describe yours and paste any figures. The AI drafts facts (with sources), players, numbers, warning signals, surprises and leadership. Every row is editable. Vireon is the built-in example.
- Set up: type the move in plain words. The AI turns it into an option with its own settings (amounts, dates, choices), keeps only the players with a stake, adds players and numbers the profile lacks (for an equity investment: the board, lenders, a cash reserve), lists what has to be true and what the data does not say, and proposes alternatives. Your answers to the missing information become facts the simulation must respect.
- What's already moving: warning signals and findings ranked by relevance to this move, plus what the data says threatens or helps it.
- Options: your move and alternatives; duplicate, edit, add, remove.
- Play it out: each quarter, surprises land, players inside and outside the company react on their own interests, and leadership weighs 2-3 responses, picks one and names its blind spot. From the second quarter, every reaction names what it responds to (leadership's last decision, a surprise, another player's move), so effects compound. A live feed shows it happening, including the model's own reasoning.
- Inspect and correct: every quarter shows the AI's reasoning and exactly what it was told. Select any text, comment ("our bank already agreed a covenant waiver"), and rerun from that quarter: earlier quarters and other options stay unchanged, the AI must follow the comment, and the brief records it.
- Decide: end state side by side against today, a recommendation with its condition, the plan (steps, owner, timing), how effects compounded for each option, where it breaks and how to strengthen it, decision points with owners, and signals to watch. Print or download it; earlier runs stay available.

Test run, e-bike maker opening a repair workshop: after leadership hired two mechanics at the supplied EUR 4,200 a month, the labour market pushed wages to EUR 4,600, competitors cut prices twice, dealers cut referrals, and the brief recommended opening only with a rent-free fit-out period.

Vireon: the proposal drifts (EUR 1M moves to a US office pilot in Q2); a version with incentives rewritten in December holds up best. Simulated reactions, not forecasts: the point is to show where each plan breaks.

How it works (and what's AI about it)

- Follows the Atenos loop step by step: move, actors react, the world updates, the company responds, the next round brings second-order effects and surprises, then the options are compared. Each surprise happens once; no player repeats an earlier action.
- Facts are cited by id; unknown ids are dropped and anything missing is marked [TO CHECK].
- Code owns the numbers: a deterministic engine applies each effect with a cap per quarter, respects leadership-only numbers, evaluates signals and runs company formulas (Vireon's margin falls from 31% to 18% as the tariff goes from 5% to 15%). Surprises are seeded. Rules the model sometimes breaks are enforced in code: one reaction per player per quarter, and reviewing, approving or warning never moves a number. The brief sees which number changed because of whom, so it attributes causes correctly.
- Built to be cheap: one cached system prompt per company, one call per option per quarter, compact schemas with 1–3 letter keys, a short memory instead of transcripts. Measured on Groq's free tier: a 3-option, 3-quarter run plus brief is about 10 calls, ~42k tokens in (about 45% cached) and ~8–11k out, $0, 7–15 minutes depending on rate limits.
- Runs on free tiers without stalling: every call has a timeout, a model that hits its limit is swapped for another (three-model pool), an answer that breaks the format falls back to plain JSON, and one failed option never throws away the others.
- MCP (2025-06-18, stdio and HTTP): tools to create and edit companies, set up, discover, simulate, poll and deliver; resources for cases and briefs.

What's next

- Many runs per option with different seeds, to show which outcomes are robust.
- Let leadership play one side live in the meeting while the agents play everyone else.
- Re-run automatically when a warning signal crosses its threshold.
- Import company data straight from a CRM or ERP export.
