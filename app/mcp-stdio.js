// MCP over stdio. Add to Claude Code with:
//   claude mcp add response-sim -- node /path/to/atenos/app/mcp-stdio.js
import './lib/env.js';
import { createInterface } from 'node:readline';
import { handleRpc } from './lib/mcp.js';

const rl = createInterface({ input: process.stdin });
rl.on('line', async line => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  const res = await handleRpc(msg);
  if (res) process.stdout.write(JSON.stringify(res) + '\n');
});
