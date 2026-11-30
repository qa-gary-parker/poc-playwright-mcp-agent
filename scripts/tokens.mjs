// What one look at each task page costs: a browser_snapshot (text) against a browser_take_screenshot (image).
// Also the size of the tool definitions with default caps and with --caps vision. No model is involved.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { countTokens } from 'gpt-tokenizer';
import { startServer } from '../app/server.mjs';
import { TASKS } from '../app/tasks.mjs';

const CLI = resolve('node_modules/@playwright/mcp/cli.js');
const MCP_VERSION = JSON.parse(readFileSync('node_modules/@playwright/mcp/package.json', 'utf8')).version;

// Anthropic's estimate for an image: width * height / 750, after scaling the long edge down to 1568 px
function imageTokens(b64) {
  const buf = Buffer.from(b64, 'base64');
  let w;
  let h;
  if (buf.subarray(1, 4).toString() === 'PNG') {
    w = buf.readUInt32BE(16);
    h = buf.readUInt32BE(20);
  } else {
    // JPEG: walk the segments to the start-of-frame marker
    let i = 2;
    while (i < buf.length) {
      const marker = buf[i + 1];
      const len = buf.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xc3) {
        h = buf.readUInt16BE(i + 5);
        w = buf.readUInt16BE(i + 7);
        break;
      }
      i += 2 + len;
    }
  }
  const scale = Math.min(1, 1568 / Math.max(w, h));
  return { width: w, height: h, tokens: Math.ceil((Math.round(w * scale) * Math.round(h * scale)) / 750) };
}

async function connect(extra = []) {
  const transport = new StdioClientTransport({ command: process.execPath, args: [CLI, '--headless', '--isolated', '--viewport-size', '1280x720', ...extra], stderr: 'ignore' });
  const client = new Client({ name: 'tokens', version: '0' });
  await client.connect(transport);
  return client;
}

const server = await startServer();
const base = `http://127.0.0.1:${server.address().port}`;
const out = { mcp: MCP_VERSION, tokenizer: 'o200k_base (gpt-tokenizer)', toolDefinitions: {}, pages: [] };

for (const [label, extra] of [['default', []], ['--caps vision', ['--caps', 'vision']]]) {
  const client = await connect(extra);
  const { tools } = await client.listTools();
  out.toolDefinitions[label] = { tools: tools.length, tokens: countTokens(JSON.stringify(tools)), names: tools.map((t) => t.name) };
  await client.close();
}

const client = await connect();
for (const t of TASKS.filter((t) => !t.page)) {
  await client.callTool({ name: 'browser_navigate', arguments: { url: `${base}/t/${t.id}?run=tokens` } });
  const snap = await client.callTool({ name: 'browser_snapshot', arguments: {} });
  const text = snap.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  const shot = await client.callTool({ name: 'browser_take_screenshot', arguments: {} });
  const img = shot.content.find((c) => c.type === 'image');
  const shotText = shot.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  const image = img ? imageTokens(img.data) : null;
  out.pages.push({
    task: t.id,
    snapshot: { chars: text.length, tokens: countTokens(text) },
    screenshot: image && { ...image, mime: img.mimeType, textTokens: countTokens(shotText), tokens: image.tokens + countTokens(shotText) },
  });
  console.log(`${t.id}: snapshot ${countTokens(text)} tokens, screenshot ${image ? `${image.width}x${image.height} ~${image.tokens}` : 'none'}`);
}
await client.close();
server.close();
writeFileSync('results/tokens.json', `${JSON.stringify(out, null, 2)}\n`);
