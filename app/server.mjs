// Fixture site: one page per task. The server records what really happened, per run id, so a run is scored
// on the server's record and not on what the agent says it did.
import { createServer } from 'node:http';
import { TASKS } from './tasks.mjs';

const events = new Map();
const record = (run, event) => {
  if (!events.has(run)) events.set(run, []);
  events.get(run).push({ at: Date.now(), ...event });
};

const page = (title, body, script = '') => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<style>body{font:16px system-ui;margin:2rem;max-width:56rem}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:2px 8px}
.toast{background:#d1fae5;padding:.5rem}.error{background:#fee2e2;padding:.5rem}</style></head>
<body>${body}<script>const RUN=new URLSearchParams(location.search).get('run');
const send=(path,data)=>fetch(path+'?run='+RUN,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data||{})});
${script}</script></body></html>`;

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks);
}

async function handle(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const run = url.searchParams.get('run') ?? 'none';
  const send = (status, type, body) => {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(body);
  };
  if (req.method === 'GET' && url.pathname === '/truth') return send(200, 'application/json', JSON.stringify(events.get(run) ?? []));
  if (req.method === 'POST' && url.pathname === '/upload') {
    const body = await readBody(req);
    const name = /filename="([^"]+)"/.exec(body.toString('latin1'))?.[1] ?? null;
    record(run, { type: 'upload', name, bytes: body.length });
    return send(200, 'text/html', page('Uploaded', `<h1>Upload received</h1><p>${name ?? 'no file'}</p>`));
  }
  if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
    const raw = (await readBody(req)).toString();
    const data = raw ? JSON.parse(raw) : {};
    record(run, { type: url.pathname.slice(5), ...data });
    // The display-name save fails, but its page ignores the response and keeps showing "Saved"
    if (url.pathname === '/api/display-name') return send(500, 'application/json', '{"error":"internal"}');
    // The profile save always fails a moment later, after the page has shown its optimistic toast
    if (url.pathname === '/api/profile') {
      await new Promise((r) => setTimeout(r, 1500));
      return send(409, 'application/json', JSON.stringify({ error: 'That email address is already in use' }));
    }
    return send(200, 'application/json', '{"ok":true}');
  }
  const task = TASKS.find((t) => url.pathname === `/t/${t.page ?? t.id}`);
  if (task) return send(200, 'text/html', page(task.title, task.body(url), task.script ?? ''));
  const extra = TASKS.flatMap((t) => t.pages ?? []).find((p) => p.path === url.pathname);
  if (extra) return send(200, 'text/html', page(extra.title, extra.body(url), extra.script ?? ''));
  send(404, 'text/plain', 'not found');
}

// Listens on 127.0.0.1 and on ::1 at the same port, so http://localhost:<port> is a second site for the cross-site iframe
export async function startServer(port = 0) {
  const server = createServer(handle);
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const v6 = createServer(handle);
  await new Promise((resolve) => v6.listen(server.address().port, '::1', resolve));
  const close = server.close.bind(server);
  server.close = () => { v6.close(); return close(); };
  return server;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const server = await startServer(Number(process.argv[2] ?? 4321));
  console.log(`http://127.0.0.1:${server.address().port}`);
}
