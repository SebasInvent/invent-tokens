// Recorre las transcripciones y devuelve sus resúmenes. Guarda cada resumen
// en una caché local (por ruta + tamaño + fecha de cambio) para que la
// segunda corrida sea instantánea. La caché no contiene texto de las
// conversaciones.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { discover } from './discover.js';
import { extractFile, SUMMARY_VERSION } from './extract.js';

export function cacheDir() {
  const base = process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache');
  return path.join(base, 'invent-tokens');
}

function cachePath(dir, f) {
  const h = crypto.createHash('sha1').update(f.file).digest('hex').slice(0, 20);
  return path.join(dir, h + '.json');
}

export async function scan({ roots, sinceMs = 0, useCache = true, onProgress = null, concurrency = 4 }) {
  const files = discover(roots, sinceMs);
  const dir = cacheDir();
  if (useCache) fs.mkdirSync(dir, { recursive: true });
  const out = new Array(files.length);
  const totalBytes = files.reduce((a, f) => a + f.size, 0);
  let doneBytes = 0;
  let cached = 0;
  let next = 0;

  async function worker() {
    for (;;) {
      const i = next++;
      if (i >= files.length) return;
      const f = files[i];
      const cp = cachePath(dir, f);
      let summary = null;
      if (useCache) {
        try {
          const c = JSON.parse(fs.readFileSync(cp, 'utf8'));
          if (c.v === SUMMARY_VERSION && c.size === f.size && c.mtimeMs === f.mtimeMs) { summary = c.summary; cached++; }
        } catch { /* sin caché */ }
      }
      if (!summary) {
        try {
          summary = await extractFile(f);
          if (useCache) fs.writeFileSync(cp, JSON.stringify({ v: SUMMARY_VERSION, size: f.size, mtimeMs: f.mtimeMs, summary }));
        } catch (e) {
          summary = null;
        }
      }
      out[i] = summary;
      doneBytes += f.size;
      if (onProgress) onProgress(doneBytes, totalBytes, i + 1, files.length);
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  return { summaries: out.filter(Boolean), files: files.length, bytes: totalBytes, cached };
}
