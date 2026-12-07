// Lee UNA transcripción (.jsonl) en streaming y devuelve un resumen compacto:
// peticiones con su consumo, llamadas a herramientas con el tamaño de su
// resultado, compactaciones y la «foto» del contexto fijo si la transcripción
// la trae. No guarda contenido de las conversaciones: solo tamaños, nombres
// de herramienta y huellas (hash) para detectar repeticiones.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { parseSystemBlob, parseInstructionsBlob, parseShape } from './fixed.js';

// Registros con "type" al inicio de la línea que sí interesan. El resto
// (telemetría, snapshots de archivos…) se salta sin parsear: es lo que hace
// viable leer varios GB.
const TOP_WANTED = new Set([
  'user', 'assistant', 'system', 'summary',
  'api-request-shape', 'api-request-blob', 'custom-title',
]);
const IMAGE_CHARS = 6000; // una imagen ≈ 1.500 tokens

export function hash(str) {
  let h = 5381;
  const n = Math.min(str.length, 4000);
  for (let i = 0; i < n; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36) + '.' + str.length.toString(36);
}

function contentChars(content) {
  if (typeof content === 'string') return content.length;
  if (!Array.isArray(content)) return 0;
  let n = 0;
  for (const b of content) {
    if (!b) continue;
    if (typeof b === 'string') n += b.length;
    else if (b.type === 'text') n += (b.text || '').length;
    else if (b.type === 'image') n += IMAGE_CHARS;
    else if (b.type === 'tool_reference') n += 40;
    else n += JSON.stringify(b).length;
  }
  return n;
}

function blobText(message) {
  const c = message && message.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((b) => (b && b.text) || '').join('');
  return '';
}

function toolKey(name, input) {
  if (name === 'Read' && input && input.file_path) {
    return { key: 'Read:' + hash(`${input.file_path}|${input.offset || 0}|${input.limit || 0}`), label: path.basename(String(input.file_path)) };
  }
  if (name === 'Skill' && input && input.skill) return { key: 'Skill:' + input.skill, label: String(input.skill) };
  if (name === 'Agent' || name === 'Task') {
    return { key: name + ':' + hash(JSON.stringify(input || {})), label: (input && input.subagent_type) || null };
  }
  return { key: name + ':' + hash(JSON.stringify(input || {})), label: null };
}

function isHumanPrompt(o) {
  if (o.isSidechain || o.isMeta || o.isCompactSummary) return false;
  const c = o.message && o.message.content;
  let text = '';
  if (typeof c === 'string') text = c;
  else if (Array.isArray(c)) {
    if (c.some((b) => b && b.type === 'tool_result')) return false;
    text = c.map((b) => (b && b.type === 'text' ? b.text : '')).join('');
  }
  text = text.trimStart();
  if (!text) return false;
  return !/^<(system-reminder|local-command|command-name|task-notification|side-sessions-event|ci-monitor-event)/.test(text);
}

export async function extractFile(info) {
  const requests = new Map(); // id → petición
  const order = [];
  const calls = new Map(); // tool_use_id → llamada
  const compactions = [];
  const sysBlobs = [];
  let instrBlob = null;
  let shape = null;
  const prompts = [];
  let cwd = null;
  let title = null;
  let version = null;
  let lines = 0;

  const rl = readline.createInterface({ input: fs.createReadStream(info.file), crlfDelay: Infinity });
  for await (const line of rl) {
    lines++;
    if (line.length < 20) continue;
    if (line.startsWith('{"type":"')) {
      const t = line.slice(9, line.indexOf('"', 9));
      if (!TOP_WANTED.has(t)) continue;
      if (t === 'api-request-blob' && (line.length < 3000 || (sysBlobs.length >= 4 && instrBlob))) continue;
      if (t === 'api-request-shape' && shape) continue;
    }
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    if (!cwd && o.cwd) cwd = o.cwd;
    if (!version && o.version) version = o.version;

    switch (o.type) {
      case 'assistant': {
        const m = o.message;
        if (!m || !m.usage || m.model === '<synthetic>') break;
        const id = m.id || o.uuid;
        let r = requests.get(id);
        const u = m.usage;
        const cc = u.cache_creation || {};
        const cw1 = cc.ephemeral_1h_input_tokens || 0;
        const cwAll = u.cache_creation_input_tokens || 0;
        const cw5 = cc.ephemeral_5m_input_tokens != null ? cc.ephemeral_5m_input_tokens : Math.max(0, cwAll - cw1);
        if (!r) {
          r = { id, ts: Date.parse(o.timestamp) || 0, model: m.model, in: 0, out: 0, cw5: 0, cw1: 0, cr: 0, nTools: 0, text: false, i: order.length };
          requests.set(id, r);
          order.push(r);
        }
        r.in = Math.max(r.in, u.input_tokens || 0);
        r.out = Math.max(r.out, u.output_tokens || 0);
        r.cw5 = Math.max(r.cw5, cw5);
        r.cw1 = Math.max(r.cw1, cw1);
        r.cr = Math.max(r.cr, u.cache_read_input_tokens || 0);
        if (Array.isArray(m.content)) {
          for (const b of m.content) {
            if (!b) continue;
            if (b.type === 'text' && b.text && b.text.trim()) r.text = true;
            else if (b.type === 'tool_use' && b.id && !calls.has(b.id)) {
              const { key, label } = toolKey(b.name, b.input);
              calls.set(b.id, { id: b.id, name: b.name, key, label, req: r.i, chars: -1, pos: -1 });
              r.nTools++;
            }
          }
        }
        break;
      }
      case 'user': {
        const c = o.message && o.message.content;
        if (Array.isArray(c)) {
          for (const b of c) {
            if (b && b.type === 'tool_result') {
              const call = calls.get(b.tool_use_id);
              if (call && call.chars < 0) {
                call.chars = contentChars(b.content);
                call.pos = order.length; // el resultado entra al contexto de la SIGUIENTE petición
                if (b.is_error) call.err = 1;
              }
            }
          }
        }
        if (!info.isAgent && isHumanPrompt(o)) prompts.push(Date.parse(o.timestamp) || 0);
        break;
      }
      case 'system':
        if (o.subtype === 'compact_boundary') {
          const md = o.compactMetadata || {};
          compactions.push({ pos: order.length, ts: Date.parse(o.timestamp) || 0, pre: md.preTokens || 0, post: md.postTokens || 0, trigger: md.trigger || null });
        }
        break;
      case 'api-request-shape':
        if (!shape && o.shape) shape = parseShape(o.shape);
        break;
      case 'api-request-blob': {
        const text = blobText(o.message);
        if (text.length < 3000) break;
        const role = o.message.role;
        if (role === 'system' && sysBlobs.length < 4) sysBlobs.push(parseSystemBlob(text));
        else if (role === 'user' && !instrBlob && text.includes('Contents of ')) instrBlob = parseInstructionsBlob(text);
        break;
      }
      case 'custom-title':
        if (o.customTitle) title = o.customTitle;
        break;
      default:
    }
  }

  const callList = [...calls.values()];

  return {
    v: SUMMARY_VERSION,
    project: info.project,
    sessionId: info.sessionId,
    isAgent: info.isAgent,
    agent: info.agent,
    cwd,
    title,
    version,
    lines,
    requests: order,
    calls: callList,
    compactions,
    prompts,
    fixed: shape || sysBlobs.length || instrBlob ? { shape, sys: mergeSections(sysBlobs), instr: instrBlob } : null,
  };
}

export const SUMMARY_VERSION = 3;

// Varios bloques de sistema pueden repetir una sección (p. ej. tras compactar):
// se queda con la más grande de cada etiqueta.
function mergeSections(blobs) {
  const by = new Map();
  for (const sections of blobs) {
    for (const s of sections) {
      const prev = by.get(s.kind);
      if (!prev || s.chars > prev.chars) by.set(s.kind, s);
    }
  }
  return [...by.values()];
}
