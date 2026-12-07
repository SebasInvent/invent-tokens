// Prueba de punta a punta sobre los datos de mentira.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { writeDemo } from '../src/demo.js';
import { analyze } from '../src/cli.js';
import { texts } from '../src/i18n.js';
import { renderTerminal } from '../src/report-terminal.js';
import { renderHtml } from '../src/report-html.js';

const bin = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'invent-tokens.js');
let dir;
const base = () => ({ dirs: [dir], days: 30, all: false, cache: false, demo: true });

before(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'invent-tokens-demo-test-')); writeDemo(dir); });
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('informe completo sobre la demo', async () => {
  const r = await analyze(base());
  assert.equal(r.byProject.length, 3);
  assert.equal(r.totals.sessions, 7);
  assert.equal(r.totals.agentRuns, 9);
  assert.ok(r.totals.usd > 0);
  const sumModels = r.byModel.reduce((a, m) => a + m.usd, 0);
  assert.ok(Math.abs(sumModels - r.totals.usd) < 1e-6);
  const sumDays = r.byDay.reduce((a, d) => a + d.usd, 0);
  assert.ok(Math.abs(sumDays - r.totals.usd) < 1e-6);

  const ids = r.findings.map((f) => f.id);
  for (const id of ['marathon', 'cacheBreaks', 'instructions', 'deadMcp', 'giant', 'rereads']) assert.ok(ids.includes(id), `falta el hallazgo ${id}`);
  for (let i = 1; i < r.findings.length; i++) assert.ok(r.findings[i - 1].saveUsd >= r.findings[i].saveUsd, 'ordenado por ahorro');
  for (const f of r.findings) assert.ok(f.saveUsd <= f.usd + 1e-9, 'el ahorro nunca supera el costo');
  assert.ok(r.metrics.score >= 10 && r.metrics.score <= 100);
  assert.ok(r.metrics.calibrated);
  assert.ok(Math.abs(r.metrics.charsPerToken - 3) < 0.2, 'la demo se genera a 3 caracteres por token');

  // El contexto fijo desglosado debe sumar, más o menos, el arranque medido.
  assert.ok(Math.abs(r.fixed.totalTokens - r.fixed.bootTokens) / r.fixed.bootTokens < 0.05);
  const dead = r.fixed.items.filter((i) => i.kind === 'mcp' && i.used === false).map((i) => i.name);
  assert.deepEqual(dead.sort(), ['designkit', 'tracker']);
  assert.ok(r.fixed.items.some((i) => i.kind === 'instr' && i.name.endsWith('INDICE-MEMORIA.md')));
  assert.doesNotThrow(() => JSON.stringify(r));
});

test('los informes de terminal y HTML salen en los dos idiomas', async () => {
  const r = await analyze(base());
  for (const lang of ['es', 'en']) {
    const T = texts(lang);
    const term = renderTerminal(r, T, { color: false });
    assert.ok(term.includes(T.verdict));
    assert.ok(!term.includes('undefined') && !term.includes('NaN'));
    const html = renderHtml(r, T);
    assert.ok(html.startsWith('<!doctype html>'));
    assert.ok(!html.includes('undefined') && !html.includes('NaN'));
    assert.ok(!/<script|https?:\/\//.test(html), 'el HTML no carga nada de fuera');
  }
});

test('--anon no deja nombres de proyectos, rutas ni archivos', async () => {
  const r = await analyze({ ...base(), anon: true });
  const out = JSON.stringify(r) + renderHtml(r, texts('es')) + renderTerminal(r, texts('es'), { color: false });
  for (const secret of ['tienda-demo', 'api-pagos', 'blog-personal', '/home/ana', 'INDICE-MEMORIA', 'carrito.ts', dir]) {
    assert.ok(!out.includes(secret), `se filtró «${secret}»`);
  }
  assert.ok(out.includes('Proyecto 1'));
});

test('periodo vacío: mensaje claro y sin errores', async () => {
  const r = await analyze({ ...base(), nowMs: Date.now() - 400 * 864e5, days: 1 });
  assert.equal(r.totals.requests, 0);
  assert.ok(renderTerminal(r, texts('es'), { color: false }).includes('--days'));
  assert.ok(renderHtml(r, texts('es')).includes('--days'));
});

test('el comando corre de punta a punta', () => {
  const out = execFileSync(process.execPath, [bin, '--demo', '--no-color'], { encoding: 'utf8' });
  assert.ok(out.includes('Nota Invent'));
  const json = JSON.parse(execFileSync(process.execPath, [bin, '--demo', '--json'], { encoding: 'utf8' }));
  assert.equal(json.tool.name, 'invent-tokens');
  assert.ok(json.findings.length > 0);
});
