import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makePricer } from '../src/pricing.js';
import { extractFile } from '../src/extract.js';
import { parseSystemBlob, parseInstructionsBlob, scanInstructionFiles, serverOf } from '../src/fixed.js';
import { aggregate, percentile } from '../src/aggregate.js';
import { parseArgs } from '../src/cli.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'invent-tokens-test-'));
const usage = (o = {}) => ({
  input_tokens: o.in ?? 10, output_tokens: o.out ?? 100,
  cache_creation_input_tokens: (o.cw5 ?? 0) + (o.cw1 ?? 0), cache_read_input_tokens: o.cr ?? 0,
  cache_creation: { ephemeral_5m_input_tokens: o.cw5 ?? 0, ephemeral_1h_input_tokens: o.cw1 ?? 0 },
});
const asst = (id, ts, u, content = [{ type: 'text', text: 'ok' }], model = 'claude-opus-5-5') =>
  ({ type: 'assistant', uuid: 'a' + id, timestamp: new Date(ts).toISOString(), cwd: '/x/proyecto', message: { id, model, content, usage: usage(u) } });
const result = (toolId, ts, text) =>
  ({ type: 'user', uuid: 'r' + toolId, timestamp: new Date(ts).toISOString(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolId, content: text }] } });
const human = (ts, text) => ({ type: 'user', uuid: 'h' + ts, timestamp: new Date(ts).toISOString(), message: { role: 'user', content: text } });
function writeJsonl(dir, name, records) {
  const file = path.join(dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, records.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return { file, project: 'p', sessionId: path.basename(name, '.jsonl'), isAgent: false, agent: null };
}
const T0 = Date.parse('2026-01-10T10:00:00Z');

test('precios: costo, familia desconocida y sobrescritura', () => {
  const p = makePricer();
  const u = { in: 1e6, out: 1e6, cw5: 1e6, cw1: 1e6, cr: 1e6 };
  // opus 5.5: 4 + 20 + 4*1.25 + 4*2 + 0.2
  assert.equal(Math.round(p.cost('claude-opus-5-5', u) * 100) / 100, 37.2);
  assert.equal(p.priceOf('claude-sonnet-9-9-20300101').in, 2);
  assert.ok(p.unknown.has('claude-sonnet-9-9-20300101'));
  assert.equal(p.priceOf('modelo-raro'), null);
  assert.equal(p.cost('modelo-raro', u), 0);
  const q = makePricer({ 'modelo-raro': { in: 1, out: 2, read: 0.1 } });
  assert.equal(q.priceOf('modelo-raro').out, 2);
});

test('extracción: une registros repetidos del mismo mensaje y mide resultados', async () => {
  const dir = tmp();
  const info = writeJsonl(dir, 's1.jsonl', [
    { type: 'data-flow-records', records: ['x'.repeat(500)] },
    human(T0, 'haz algo'),
    human(T0 + 1, '<system-reminder>no cuenta</system-reminder>'),
    asst('m1', T0 + 1000, { out: 5, cr: 1000 }, [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/x/a.ts' } }]),
    asst('m1', T0 + 1100, { out: 50, cr: 1000 }, [{ type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'ls' } }]),
    result('t1', T0 + 2000, 'a'.repeat(3200)),
    { type: 'system', subtype: 'compact_boundary', timestamp: new Date(T0 + 2500).toISOString(), compactMetadata: { trigger: 'auto', preTokens: 900, postTokens: 100 } },
    asst('m2', T0 + 3000, { out: 20 }),
    { type: 'assistant', message: { id: 'syn', model: '<synthetic>', content: [], usage: usage() } },
    'línea rota {',
  ]);
  const s = await extractFile(info);
  assert.equal(s.requests.length, 2);
  assert.equal(s.requests[0].out, 50);
  assert.equal(s.requests[0].nTools, 2);
  assert.equal(s.calls.length, 2);
  const read = s.calls.find((c) => c.name === 'Read');
  assert.equal(read.chars, 3200);
  assert.equal(read.label, 'a.ts');
  assert.equal(read.pos, 1);
  assert.equal(s.calls.find((c) => c.name === 'Bash').chars, -1);
  assert.deepEqual(s.compactions.map((c) => [c.pos, c.pre, c.trigger]), [[1, 900, 'auto']]);
  assert.equal(s.prompts.length, 1);
  assert.equal(s.cwd, '/x/proyecto');
  // No se guarda contenido de la conversación.
  assert.ok(!JSON.stringify(s).includes('haz algo'));
  assert.ok(!JSON.stringify(s).includes('/x/a.ts'));
});

test('contexto fijo: secciones del bloque de sistema e instrucciones', () => {
  const sys = ['cabecera', '# Environment', 'x'.repeat(100),
    'The following deferred tools are now available via ToolSearch. Their schemas', 'mcp__srv__uno', 'mcp__srv__dos', 'WebSearch',
    'Available agent types for the Agent tool:', '- Explore: busca', '- revisor: revisa',
    '# MCP Server Instructions', 'y'.repeat(50),
    'The following skills are available for use with the Skill tool:', '', '- pdf: hace pdf', '- plug:skill: otra'].join('\n');
  const sections = parseSystemBlob(sys);
  const kinds = sections.map((s) => s.kind);
  assert.deepEqual(kinds, ['other', 'env', 'deferred', 'agents', 'mcpInstructions', 'skills']);
  assert.equal(sections.reduce((a, s) => a + s.chars, 0), sys.length);
  const def = sections.find((s) => s.kind === 'deferred');
  assert.equal(def.servers.srv.n, 2);
  assert.equal(def.servers['(integradas)'].n, 1);
  assert.deepEqual(sections.find((s) => s.kind === 'skills').items.map((i) => i.name), ['pdf', 'plug']);
  assert.equal(sections.find((s) => s.kind === 'agents').items.length, 2);

  const instr = ['<system-reminder>', 'Contents of /u/.claude/CLAUDE.md (global):', 'a'.repeat(300),
    'Contents of /u/notas/indice.md (global):', 'b'.repeat(900), '# gitStatus', 'rama main', '</system-reminder>'].join('\n');
  const parsed = parseInstructionsBlob(instr);
  assert.deepEqual(parsed.files.map((f) => f.file), ['/u/.claude/CLAUDE.md', '/u/notas/indice.md']);
  assert.ok(parsed.files[1].chars > 900 && parsed.files[1].chars < 960);
  assert.equal(parsed.total, instr.length);
  assert.equal(serverOf('mcp__srv__uno'), 'srv');
  assert.equal(serverOf('Read'), null);
});

test('instrucciones en disco: sigue los @imports sin ciclos', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'CLAUDE.md'), 'Reglas\n@./extra.md\n`@no-importar.md`\n');
  fs.writeFileSync(path.join(dir, 'extra.md'), 'x'.repeat(40) + '\n@./CLAUDE.md\n');
  const files = scanInstructionFiles([path.join(dir, 'CLAUDE.md')]);
  assert.equal(files.length, 2);
  assert.equal(path.basename(files[1].file), 'extra.md');
});

test('agregado: no cuenta dos veces, ventana de fechas y desperdicios', async () => {
  const dir = tmp();
  const big = 'z'.repeat(64_000); // 20 mil tokens a 3,2 caracteres por token
  const a = writeJsonl(dir, 'a.jsonl', [
    human(T0, 'uno'),
    asst('m1', T0 + 1000, { cw1: 30_000 }, [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/x/a.ts' } }]),
    result('t1', T0 + 2000, big),
    asst('m2', T0 + 3000, { cr: 30_000, cw1: 20_000 }, [{ type: 'tool_use', id: 't2', name: 'Read', input: { file_path: '/x/a.ts' } }]),
    result('t2', T0 + 4000, big),
    asst('m3', T0 + 5000, { cr: 50_000, cw1: 20_000 }),
    // pausa de dos horas: la caché de una hora se pierde y se reescribe todo
    asst('m4', T0 + 5000 + 2 * 3600_000, { cw1: 71_000 }),
    asst('m5', T0 + 6000 + 2 * 3600_000, { cr: 71_000, cw1: 300_000 }),
  ]);
  const b = writeJsonl(dir, 'b.jsonl', [asst('m1', T0 + 1000, { cw1: 30_000 }), asst('viejo', T0 - 40 * 864e5, { cw1: 999 })]);
  const summaries = [await extractFile(a), await extractFile(b)];
  const pricer = makePricer();
  const A = aggregate(summaries, { pricer, sinceMs: T0 - 864e5 });
  assert.equal(A.totals.requests, 5, 'm1 repetido y el mensaje viejo no cuentan');
  assert.equal(A.totals.prompts, 1);
  assert.equal(A.byTool.get('Read').calls, 2);
  assert.equal(A.waste.rereads.n, 1);
  assert.equal(A.waste.giant.n, 2);
  assert.ok(A.waste.giant.excessUsd > 0 && A.waste.giant.excessUsd < A.waste.giant.usd);
  assert.equal(A.waste.breaks.n, 2);
  assert.equal(A.waste.breaks.causes.pause, 1);
  assert.ok(A.waste.marathonUsd > 0, 'm5 pasa del arranque + 150 mil');
  assert.ok(A.waste.fixedUsd > 0 && A.waste.fixedUsd < A.totals.usd);
  const sum = [...A.byModel.values()].reduce((x, v) => x + v.usd, 0);
  assert.ok(Math.abs(sum - A.totals.usd) < 1e-9);
  assert.equal(percentile([1, 2, 3, 4], 0.5), 3);
});

test('argumentos de la línea de comandos', () => {
  const o = parseArgs(['--days', '7', '--html', '--json', 'x.json', '--anon', '--lang', 'en']);
  assert.equal(o.days, 7);
  assert.equal(o.html, 'invent-tokens.html');
  assert.equal(o.json, 'x.json');
  assert.ok(o.anon);
  assert.throws(() => parseArgs(['--nope']));
  assert.throws(() => parseArgs(['--days', 'abc']));
});
