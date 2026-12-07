// Encuentra las transcripciones de Claude Code en disco.
// Estructura esperada:
//   <raíz>/<proyecto>/<sesión>.jsonl                      sesión principal
//   <raíz>/<proyecto>/<sesión>/subagents/**/agent-*.jsonl  subagentes
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export function defaultRoots() {
  const roots = [];
  const env = process.env.CLAUDE_CONFIG_DIR;
  if (env) for (const d of env.split(',')) roots.push(path.join(d.trim(), 'projects'));
  roots.push(path.join(os.homedir(), '.claude', 'projects'));
  roots.push(path.join(os.homedir(), '.config', 'claude', 'projects'));
  return [...new Set(roots)].filter((r) => fs.existsSync(r));
}

function walk(dir, out) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.isFile() && e.name.endsWith('.jsonl')) out.push(p);
  }
}

// sinceMs: se descartan archivos sin cambios desde antes de esa fecha.
export function discover(roots, sinceMs = 0) {
  const files = [];
  for (const root of roots) {
    const all = [];
    walk(root, all);
    for (const file of all) {
      let st;
      try { st = fs.statSync(file); } catch { continue; }
      if (st.mtimeMs < sinceMs || st.size === 0) continue;
      const rel = path.relative(root, file).split(path.sep);
      const project = rel[0];
      const base = path.basename(file, '.jsonl');
      const isAgent = rel.length > 2;
      const sessionId = isAgent ? rel[1] : base;
      let agent = null;
      if (isAgent) {
        agent = { id: base.replace(/^agent-/, '') };
        try {
          const meta = JSON.parse(fs.readFileSync(file.replace(/\.jsonl$/, '.meta.json'), 'utf8'));
          agent.type = meta.agentType || null;
          agent.model = meta.model || null;
        } catch { /* sin metadatos: no pasa nada */ }
      }
      files.push({ file, project, sessionId, isAgent, agent, size: st.size, mtimeMs: st.mtimeMs });
    }
  }
  files.sort((a, b) => a.mtimeMs - b.mtimeMs);
  return files;
}

// «-Users-ana-code-mi-app» → «mi-app» (el nombre de carpeta pierde las barras,
// así que es una aproximación; si la transcripción trae cwd se usa ese).
export function projectLabel(dirName, cwd) {
  if (cwd) return path.basename(cwd);
  const parts = dirName.split('-').filter(Boolean);
  return parts.slice(-2).join('-') || dirName;
}
