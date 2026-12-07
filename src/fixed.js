// Contexto fijo: todo lo que Claude Code manda en CADA petición antes de que
// escribas nada (instrucciones, herramientas, skills, agentes…).
//
// Dos fuentes:
//  1. La transcripción misma. Las versiones recientes de Claude Code guardan
//     la «forma» de la petición (prompt de sistema + definiciones de
//     herramientas) y los bloques grandes inyectados (CLAUDE.md, listas de
//     skills…). Es lo que de verdad viajó: se mide, no se estima.
//  2. Los archivos de instrucciones en disco (CLAUDE.md y sus @imports), como
//     respaldo para versiones que no guardan lo anterior.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export function serverOf(toolName) {
  if (!toolName.startsWith('mcp__')) return null;
  const parts = toolName.split('__');
  return parts[1] || null;
}

// shape = { system: [{text}], tools: [{name, description, input_schema}] }
export function parseShape(shape) {
  const system = (shape.system || []).reduce((n, b) => n + ((b && b.text) || '').length, 0);
  const tools = (shape.tools || []).map((t) => ({ name: t.name, chars: JSON.stringify(t).length }));
  return { system, tools };
}

const SYS_MARKERS = [
  ['hooks', /^SessionStart hook additional context/m],
  ['env', /^# Environment$/m],
  ['deferred', /^The following deferred tools are now available via ToolSearch/m],
  ['mcpStatus', /^The following MCP servers (require authentication|are configured but failed|are connected, but)/m],
  ['agents', /^Available agent types for the Agent tool:/m],
  ['mcpInstructions', /^# MCP Server Instructions$/m],
  ['skills', /^The following skills are available for use with the Skill tool:/m],
];

// Parte el bloque de sistema inyectado en secciones conocidas.
export function parseSystemBlob(text) {
  const cuts = [];
  for (const [kind, re] of SYS_MARKERS) {
    const m = re.exec(text);
    if (m) cuts.push({ kind, at: m.index });
  }
  cuts.sort((a, b) => a.at - b.at);
  const out = [];
  if (!cuts.length) return [{ kind: 'other', chars: text.length }];
  if (cuts[0].at > 0) out.push({ kind: 'other', chars: cuts[0].at });
  for (let i = 0; i < cuts.length; i++) {
    const end = i + 1 < cuts.length ? cuts[i + 1].at : text.length;
    const body = text.slice(cuts[i].at, end);
    const s = { kind: cuts[i].kind, chars: body.length };
    if (s.kind === 'deferred') s.servers = deferredServers(body);
    if (s.kind === 'skills') s.items = listItems(body);
    if (s.kind === 'agents') s.items = listItems(body);
    out.push(s);
  }
  // Varias secciones «mcpStatus» pueden coincidir en una sola marca: ya quedan sumadas.
  return out;
}

function deferredServers(body) {
  const by = {};
  for (const line of body.split('\n')) {
    const name = line.trim().split(/[:\s]/)[0];
    if (!/^[A-Za-z][\w-]*$/.test(name) && !name.startsWith('mcp__')) continue;
    if (name.length < 3 || /^(The|Their|If|Treat|Claude|Otherwise)$/.test(name)) continue;
    const server = serverOf(name) || '(integradas)';
    const e = (by[server] = by[server] || { n: 0, chars: 0, sample: [] });
    e.n++;
    e.chars += line.length + 1;
    if (e.sample.length < 3 && name.startsWith('mcp__')) e.sample.push(name.split('__').slice(2).join('__'));
  }
  return by;
}

// «- nombre: descripción» → [{name, chars}]
function listItems(body) {
  const items = [];
  let cur = null;
  for (const line of body.split('\n')) {
    const m = /^- ([^\s:(]+)/.exec(line);
    if (m) { cur = { name: m[1], chars: line.length + 1 }; items.push(cur); } else if (cur) cur.chars += line.length + 1;
  }
  return items;
}

// Bloque «Codebase and user instructions…» con «Contents of <ruta> (…):».
export function parseInstructionsBlob(text) {
  const re = /^Contents of (.+?) \(([^)\n]*)\):\s*$/gm;
  const cuts = [];
  let m;
  while ((m = re.exec(text))) cuts.push({ at: m.index, file: m[1] });
  const tail = /^# (userEmail|gitStatus|currentDate|claudeMd)\b/m.exec(text.slice(cuts.length ? cuts[cuts.length - 1].at : 0));
  const tailAt = tail && cuts.length ? cuts[cuts.length - 1].at + tail.index : -1;
  const files = [];
  for (let i = 0; i < cuts.length; i++) {
    let end = i + 1 < cuts.length ? cuts[i + 1].at : text.length;
    if (i === cuts.length - 1 && tailAt > 0) end = tailAt;
    files.push({ file: cuts[i].file, chars: end - cuts[i].at });
  }
  const known = files.reduce((n, f) => n + f.chars, 0);
  return { total: text.length, files, other: text.length - known };
}

// Respaldo: mide CLAUDE.md y lo que importa con @ruta, desde disco.
export function scanInstructionFiles(startFiles) {
  const seen = new Set();
  const out = [];
  function visit(file, depth, via) {
    let real;
    try { real = fs.realpathSync(file); } catch { return; }
    if (seen.has(real) || depth > 5) return;
    seen.add(real);
    let text;
    try { text = fs.readFileSync(real, 'utf8'); } catch { return; }
    out.push({ file, chars: text.length, via });
    const noCode = text.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
    for (const m of noCode.matchAll(/(?:^|\s)@((?:~|\.{1,2})?\/[^\s]+\.md|[\w./-]+\.md)/g)) {
      let p = m[1];
      if (p.startsWith('~/')) p = path.join(os.homedir(), p.slice(2));
      else if (!path.isAbsolute(p)) p = path.join(path.dirname(real), p);
      visit(p, depth + 1, file);
    }
  }
  for (const f of startFiles) visit(f, 0, null);
  return out;
}

export function defaultInstructionFiles(cwd = process.cwd()) {
  const list = [path.join(os.homedir(), '.claude', 'CLAUDE.md')];
  let dir = cwd;
  const chain = [];
  for (let i = 0; i < 8; i++) {
    chain.push(path.join(dir, 'CLAUDE.md'), path.join(dir, '.claude', 'CLAUDE.md'), path.join(dir, 'CLAUDE.local.md'));
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return [...list, ...chain.reverse()].filter((f) => fs.existsSync(f));
}
