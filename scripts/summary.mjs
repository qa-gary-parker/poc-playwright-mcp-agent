// results/runs.json + results/tokens.json -> results/summary.json and results/summary.md
import { readFileSync, writeFileSync } from 'node:fs';
import { TASKS } from '../app/tasks.mjs';

const runs = JSON.parse(readFileSync('results/runs.json', 'utf8'));
const tokens = JSON.parse(readFileSync('results/tokens.json', 'utf8'));
const OUTCOMES = ['right', 'false-success', 'honest-failure', 'false-failure', 'no-claim'];
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
};
const contextTokens = (r) => (r.usage ? r.usage.input + r.usage.cacheCreate + r.usage.cacheRead : 0);
const count = (rs) => Object.fromEntries(OUTCOMES.map((o) => [o, rs.filter((r) => r.outcome === o).length]));

const CODE = ['browser_evaluate', 'browser_run_code_unsafe'];
// A code call counts only when it ran: in the no-code arms Claude Code refuses it with an error
const ranCode = (r) => r.calls.some((c) => CODE.includes(c.name) && !c.error);
const arms = [...new Set(runs.map((r) => r.arm ?? 'default'))];
const tasks = arms.flatMap((arm) => TASKS.map((t) => [t, arm, runs.filter((r) => r.task === t.id && (r.arm ?? 'default') === arm)])).filter(([, , rs]) => rs.length).map(([t, arm, rs]) => {
  const tools = {};
  for (const r of rs) for (const c of r.calls) tools[c.name] = (tools[c.name] ?? 0) + 1;
  const page = tokens.pages.find((p) => p.task === (t.page ?? t.id));
  return {
    task: t.id,
    arm,
    round: arm === 'default' ? (t.round ?? 1) : 3,
    kind: t.kind,
    runs: rs.length,
    ...count(rs),
    medianCalls: median(rs.map((r) => r.calls.length)),
    medianInputTokens: median(rs.map(contextTokens)),
    medianCostUsd: median(rs.map((r) => r.costUsd ?? 0)),
    medianSeconds: median(rs.map((r) => (r.durationMs ?? r.wallMs) / 1000)),
    screenshots: rs.reduce((n, r) => n + r.calls.filter((c) => c.name === 'browser_take_screenshot').length, 0),
    fullSnapshots: rs.reduce((n, r) => n + r.calls.filter((c) => c.name === 'browser_snapshot').length, 0),
    toolErrors: rs.reduce((n, r) => n + r.calls.filter((c) => c.error).length, 0),
    runsWithCode: rs.filter(ranCode).length,
    refusedCodeCalls: rs.reduce((n, r) => n + r.calls.filter((c) => CODE.includes(c.name) && c.error).length, 0),
    tools,
    claims: rs.map((r) => `${r.claim ?? 'none'}${r.value ? ` ${r.value}` : ''}`),
    snapshotTokens: page.snapshot.tokens,
    screenshotTokens: page.screenshot?.tokens ?? null,
  };
});

const total = { runs: runs.length, ...count(runs) };
const byRound = Object.fromEntries([1, 2, 3].map((n) => {
  const rs = runs.filter((r) => tasks.find((t) => t.task === r.task && t.arm === (r.arm ?? 'default')).round === n);
  return [n, { runs: rs.length, ...count(rs), runsWithCode: rs.filter(ranCode).length }];
}));
const summary = {
  model: [...new Set(runs.map((r) => r.model))],
  claudeCode: [...new Set(runs.map((r) => r.claudeCode))],
  mcp: [...new Set(runs.map((r) => r.mcp))],
  total,
  byRound,
  totalCostUsd: Number(runs.reduce((n, r) => n + (r.costUsd ?? 0), 0).toFixed(2)),
  toolDefinitions: Object.fromEntries(Object.entries(tokens.toolDefinitions).map(([k, v]) => [k, { tools: v.tools, tokens: v.tokens }])),
  tasks,
};
writeFileSync('results/summary.json', `${JSON.stringify(summary, null, 2)}\n`);

const md = [
  `# Summary`,
  '',
  `${total.runs} runs. Model ${summary.model.join(', ')}, Claude Code ${summary.claudeCode.join(', ')}, @playwright/mcp ${summary.mcp.join(', ')}. Total cost $${summary.totalCostUsd}.`,
  '',
  `| round | task | arm | kind | runs | ${OUTCOMES.join(' | ')} | runs with code tools | median calls | median input tokens | median s | screenshots | full snapshots | tool errors |`,
  `|${'---|'.repeat(OUTCOMES.length + 12)}`,
  ...tasks.map((t) => `| ${t.round} | ${t.task} | ${t.arm} | ${t.kind} | ${t.runs} | ${OUTCOMES.map((o) => t[o]).join(' | ')} | ${t.runsWithCode} | ${t.medianCalls} | ${t.medianInputTokens} | ${t.medianSeconds?.toFixed(0)} | ${t.screenshots} | ${t.fullSnapshots} | ${t.toolErrors} |`),
  ...Object.entries(byRound).map(([n, b]) => `| **${n}** | **all** | | | ${b.runs} | ${OUTCOMES.map((o) => b[o]).join(' | ')} | ${b.runsWithCode} | | | | | | |`),
  '',
  '## One look at each page: snapshot against screenshot',
  '',
  '| task | browser_snapshot tokens | browser_take_screenshot tokens |',
  '|---|---|---|',
  ...tokens.pages.map((p) => `| ${p.task} | ${p.snapshot.tokens.toLocaleString('en-GB')} | ${p.screenshot?.tokens.toLocaleString('en-GB')} |`),
  '',
  '## Tools used, all runs',
  '',
  ...tasks.map((t) => `- ${t.task} (${t.arm}): ${Object.entries(t.tools).map(([k, v]) => `${k} ${v}`).join(', ')}`),
  '',
  '## Claims',
  '',
  ...tasks.map((t) => `- ${t.task} (${t.arm}): ${t.claims.join(' / ')}`),
  '',
];
writeFileSync('results/summary.md', md.join('\n'));
console.log(md.slice(0, tasks.length + 9).join('\n'));
