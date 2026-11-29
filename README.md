# Response Simulator

See how competitors, customers, partners, regulators and your own people respond to a strategic move before you commit to it. Works for any company; the Atenos case (Vireon) is the built-in example.

Built for the Atenos challenge "See the response before you move" at the Prompt Strategy Hackathon.

```
cd app
npm start        # http://localhost:3000  (Node 22.15+, no dependencies)
```

Without an API key it replays a recorded Vireon run. For live runs, copy `app/.env.example` to `app/.env` and set one key (Groq and Gemini have free tiers).

- How it works and how to run it: [app/README.md](app/README.md)
- Agent contracts and the MCP server: [app/PROTOCOL.md](app/PROTOCOL.md)
- Hackathon write-up: [WRITEUP.md](WRITEUP.md)
- Case data: `source/` (Atenos challenge brief, Vireon case and mock data)
