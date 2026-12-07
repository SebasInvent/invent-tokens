import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { defaultRoots } from './discover.js';
import { scan } from './scan.js';
import { aggregate } from './aggregate.js';
import { buildReport } from './diagnose.js';
import { makePricer } from './pricing.js';
import { texts, detectLang } from './i18n.js';
import { setLang, tok } from './format.js';
import { renderTerminal } from './report-terminal.js';
import { renderHtml } from './report-html.js';
import { scanInstructionFiles, defaultInstructionFiles } from './fixed.js';
import { writeDemo } from './demo.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const VERSION = JSON.parse(fs.readFileSync(path.join(here, '..', 'package.json'), 'utf8')).version;

const HELP = `invent-tokens ${VERSION} — mide y recorta el consumo de tokens de Claude Code

Uso:
  invent-tokens [opciones]

Opciones:
  --days <n>        Periodo en días (por defecto 30)
  --all             Todo el historial
  --project <txt>   Solo proyectos cuyo nombre contenga <txt>
  --html [ruta]     Guarda el informe en HTML (por defecto ./invent-tokens.html)
  --json [ruta]     Imprime el informe en JSON (o lo guarda en <ruta>)
  --full            Tablas completas, sin recortar
  --anon            Oculta nombres de proyectos, archivos y conectores (para compartir)
  --lang <es|en>    Idioma del informe
  --dir <ruta>      Carpeta de transcripciones (por defecto ~/.claude/projects)
  --prices <ruta>   JSON con precios propios, p. ej. {"mi-modelo":{"in":3,"out":15,"read":0.3}}
  --no-cache        No usar ni escribir la caché local
  --no-color        Sin colores
  --demo            Corre sobre datos de mentira (para probar o hacer capturas)
  -v, --version     Versión
  -h, --help        Esta ayuda

Todo corre en tu máquina. No se envía nada a ningún servidor.
`;

export function parseArgs(argv) {
  const o = { days: 30, all: false, html: null, json: null, full: false, anon: false, lang: null, dirs: [], prices: null, cache: true, color: null, demo: false, project: null };
  const optional = (i) => (argv[i + 1] && !argv[i + 1].startsWith('-') ? argv[i + 1] : null);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const need = () => {
      const v = argv[++i];
      if (v == null) throw new Error(`Falta el valor de ${a}`);
      return v;
    };
    if (a === '--days') { o.days = Number(need()); if (!(o.days > 0)) throw new Error('--days debe ser un número mayor que 0'); }
    else if (a === '--all') o.all = true;
    else if (a === '--project') o.project = need().toLowerCase();
    else if (a === '--html') { const v = optional(i); if (v) i++; o.html = v || 'invent-tokens.html'; }
    else if (a === '--json') { const v = optional(i); if (v) i++; o.json = v || '-'; }
    else if (a === '--full') o.full = true;
    else if (a === '--anon') o.anon = true;
    else if (a === '--lang') o.lang = need();
    else if (a === '--dir') o.dirs.push(need());
    else if (a === '--prices') o.prices = need();
    else if (a === '--no-cache') o.cache = false;
    else if (a === '--no-color') o.color = false;
    else if (a === '--demo') o.demo = true;
    else if (a === '-h' || a === '--help') o.help = true;
    else if (a === '-v' || a === '--version') o.version = true;
    else throw new Error(`Opción desconocida: ${a}`);
  }
  return o;
}

export async function analyze(o) {
  const roots = o.dirs.length ? o.dirs : defaultRoots();
  const days = o.all ? 36500 : o.days;
  const sinceMs = o.nowMs ? o.nowMs - days * 864e5 : Date.now() - days * 864e5;
  const overrides = o.prices ? JSON.parse(fs.readFileSync(o.prices, 'utf8')) : {};
  const pricer = makePricer(overrides);
  const res = await scan({ roots, sinceMs: o.all ? 0 : sinceMs, useCache: o.cache, onProgress: o.onProgress });
  let summaries = res.summaries;
  if (o.project) summaries = summaries.filter((s) => `${s.project} ${s.cwd || ''}`.toLowerCase().includes(o.project));
  const A = aggregate(summaries, { pricer, sinceMs: o.all ? 0 : sinceMs, untilMs: o.nowMs || Infinity });
  const report = buildReport(A, {
    pricer, days: o.all ? Math.max(1, Math.ceil((Date.now() - (A.first === Infinity ? Date.now() : A.first)) / 864e5)) : o.days,
    sinceMs: o.all ? (A.first === Infinity ? Date.now() : A.first) : sinceMs,
    scanned: { files: res.files, bytes: res.bytes, fromCache: res.cached, roots: o.anon ? roots.length : roots },
    version: VERSION, anon: o.anon, limit: o.full ? 50 : 12,
  });
  if (!report.fixed && !o.demo) {
    const files = scanInstructionFiles(defaultInstructionFiles());
    report.instructionsOnDisk = files.map((f) => ({
      file: o.anon ? path.basename(f.file) : f.file.replace(os.homedir(), '~'), tokens: Math.round(f.chars / A.ratio),
    }));
  }
  return report;
}

export async function main(argv) {
  let o;
  try { o = parseArgs(argv); } catch (e) { process.stderr.write(e.message + '\n\n' + HELP); return 2; }
  if (o.help) { process.stdout.write(HELP); return 0; }
  if (o.version) { process.stdout.write(VERSION + '\n'); return 0; }
  const lang = o.lang || detectLang();
  const T = texts(lang);
  setLang(lang);

  let demoDir = null;
  if (o.demo) {
    demoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'invent-tokens-demo-'));
    writeDemo(demoDir);
    o.dirs = [demoDir];
    o.cache = false;
  }
  if (!o.dirs.length && !defaultRoots().length) {
    process.stderr.write('No encontré transcripciones de Claude Code (~/.claude/projects). Usa --dir <ruta> o prueba --demo.\n');
    return 1;
  }
  const tty = process.stderr.isTTY;
  let last = 0;
  o.onProgress = tty ? (done, total, i, n) => {
    const now = Date.now();
    if (now - last < 120 && i < n) return;
    last = now;
    process.stderr.write(`\r${T.scanning}: ${i}/${n} · ${(done / 1e6).toFixed(0)} / ${(total / 1e6).toFixed(0)} MB   `);
  } : null;

  let report;
  try { report = await analyze(o); } finally {
    if (tty) process.stderr.write('\r' + ' '.repeat(70) + '\r');
    if (demoDir) fs.rmSync(demoDir, { recursive: true, force: true });
  }

  if (o.json && o.json !== '-') {
    fs.writeFileSync(o.json, JSON.stringify(report, null, 2));
  }
  if (o.html) fs.writeFileSync(o.html, renderHtml(report, T));
  if (o.json === '-') {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
    return 0;
  }
  const color = o.color ?? (process.stdout.isTTY && !process.env.NO_COLOR);
  process.stdout.write(renderTerminal(report, T, { color, width: process.stdout.columns || 100, full: o.full }));
  if (report.instructionsOnDisk && report.instructionsOnDisk.length) {
    process.stdout.write(`  ${T.fixedMissing}\n` + report.instructionsOnDisk.map((f) => `    ${f.file}  ${tok(f.tokens)}`).join('\n') + '\n\n');
  }
  if (o.html) process.stdout.write(`  ${T.htmlSaved}: ${path.resolve(o.html)}\n`);
  if (o.json && o.json !== '-') process.stdout.write(`  ${T.jsonSaved}: ${path.resolve(o.json)}\n`);
  return 0;
}
