// Genera transcripciones DE MENTIRA con la misma forma que las de Claude Code.
// Sirve para probar la herramienta, para las pruebas automáticas y para hacer
// capturas sin mostrar datos de nadie. Todo es inventado y determinista.
import fs from 'node:fs';
import path from 'node:path';

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}
const filler = (n, word = 'lorem ipsum dolor sit amet ') => word.repeat(Math.ceil(n / word.length)).slice(0, n);

const PROJECTS = [
  { dir: '-home-ana-code-tienda-demo', cwd: '/home/ana/code/tienda-demo', model: 'claude-opus-5-5', sessions: 3, turns: 60 },
  { dir: '-home-ana-code-api-pagos', cwd: '/home/ana/code/api-pagos', model: 'claude-fable-5-2', sessions: 2, turns: 35 },
  { dir: '-home-ana-code-blog-personal', cwd: '/home/ana/code/blog-personal', model: 'claude-sonnet-5-5', sessions: 2, turns: 18 },
];

function tool(name, descChars) {
  return { name, description: filler(descChars), input_schema: { type: 'object', properties: { q: { type: 'string', description: filler(120) } } } };
}

function fixedRecords(sessionId) {
  const tools = [
    tool('Read', 2400), tool('Bash', 5200), tool('Edit', 1500), tool('Grep', 1800), tool('Glob', 900), tool('Agent', 4200), tool('Skill', 1200),
    ...['query', 'list_tables', 'run_migration', 'explain'].map((t) => tool(`mcp__postgres__${t}`, 1400)),
    ...['create_issue', 'list_issues', 'get_pr', 'merge_pr', 'search_code', 'list_repos'].map((t) => tool(`mcp__tracker__${t}`, 2100)),
    ...['screenshot', 'click', 'type', 'navigate', 'read_page'].map((t) => tool(`mcp__browser__${t}`, 1700)),
  ];
  const skills = ['deploy-check', 'write-tests', 'review-pr', 'seo-audit', 'make-slides', 'brand-voice', 'sql-style', 'changelog']
    .map((s) => `- ${s}: ${filler(260)}`).join('\n');
  const agents = ['Explore', 'code-reviewer', 'db-migrator', 'copywriter'].map((a) => `- ${a}: ${filler(420)}`).join('\n');
  const deferred = Array.from({ length: 60 }, (_, i) => `mcp__designkit__tool_${i}`).join('\n');
  const sys = [
    'SessionStart hook additional context: demo', '',
    '# Environment', filler(900), '',
    'The following deferred tools are now available via ToolSearch. Their schemas are NOT loaded.', deferred, '',
    'Available agent types for the Agent tool:', agents, '',
    '# MCP Server Instructions', filler(5200), '',
    'The following skills are available for use with the Skill tool:', '', skills,
  ].join('\n');
  const instr = [
    '<system-reminder>', 'Codebase and user instructions are shown below.', '',
    "Contents of /home/ana/.claude/CLAUDE.md (user's private global instructions for all projects):", '', filler(6000), '',
    "Contents of /home/ana/notas/INDICE-MEMORIA.md (user's private global instructions for all projects):", '', filler(52000), '',
    'Contents of /home/ana/code/tienda-demo/CLAUDE.md (project instructions, checked into the codebase):', '', filler(3800), '',
    '# gitStatus', filler(400), '</system-reminder>',
  ].join('\n');
  return {
    chars: 9000 + JSON.stringify(tools).length + sys.length + instr.length,
    records: [
      { type: 'api-request-shape', sessionId, shapeHash: 'demo', shape: { system: [{ type: 'text', text: filler(9000) }], tools } },
      { type: 'api-request-blob', sessionId, hash: 'demo-sys', message: { role: 'system', content: [{ type: 'text', text: sys }] } },
      { type: 'api-request-blob', sessionId, hash: 'demo-instr', message: { role: 'user', content: [{ type: 'text', text: instr }] } },
    ],
  };
}

// Escribe una transcripción. Devuelve { requests, lastTs }.
function writeSession(file, { sessionId, cwd, model, turns, startMs, rand, isAgent = false, marathon = false, tag = sessionId.slice(0, 8) }) {
  const lines = [];
  const fx = fixedRecords(sessionId);
  if (!isAgent) lines.push(...fx.records);
  const RATIO = 3;
  const boot = isAgent ? 14000 : Math.round(fx.chars / RATIO);
  let ctx = boot;
  let ts = startMs;
  let n = 0;
  let id = 0;
  const stamp = () => new Date(ts).toISOString();
  const base = { isSidechain: isAgent, cwd, sessionId, version: '9.9.9-demo' };
  const files = ['src/carrito.ts', 'src/pagos.ts', 'src/index.ts', 'README.md', 'src/db/esquema.sql'];
  const tools = ['Read', 'Read', 'Bash', 'Bash', 'Grep', 'Edit', 'mcp__postgres__query', 'mcp__browser__screenshot'];

  for (let t = 0; t < turns; t++) {
    ts += 20_000 + Math.floor(rand() * 240_000);
    const longPause = !isAgent && t > 0 && t % 17 === 0;
    if (longPause) ts += 95 * 60_000; // pausa más larga que la caché de 1 hora
    lines.push({ ...base, type: 'user', uuid: `u${id++}`, timestamp: stamp(), message: { role: 'user', content: `Tarea de ejemplo número ${t}` } });
    const steps = 2 + Math.floor(rand() * 5);
    for (let s = 0; s < steps; s++) {
      ts += 4000 + Math.floor(rand() * 20_000);
      const last = s === steps - 1;
      const name = tools[Math.floor(rand() * tools.length)];
      const toolId = `toolu_${tag}_${id++}`;
      const out = last ? 500 + Math.floor(rand() * 1500) : 60 + Math.floor(rand() * 200);
      const first = n === 0;
      const broke = longPause && s === 0;
      const fresh = first || broke ? ctx : 800 + Math.floor(rand() * 2500);
      const usage = {
        input_tokens: 3, output_tokens: out,
        cache_creation_input_tokens: fresh, cache_read_input_tokens: first || broke ? 0 : ctx - fresh,
        cache_creation: { ephemeral_1h_input_tokens: fresh, ephemeral_5m_input_tokens: 0 },
      };
      const input = name === 'Read' ? { file_path: `${cwd}/${files[Math.floor(rand() * files.length)]}` }
        : name === 'Bash' ? { command: `npm test -- --case ${id}` } : { q: `consulta ${id}` };
      const content = last ? [{ type: 'text', text: 'Listo: cambio aplicado y pruebas en verde.' }] : [{ type: 'tool_use', id: toolId, name, input }];
      lines.push({ ...base, type: 'assistant', uuid: `a${id++}`, timestamp: stamp(), requestId: `req_${tag}_${n}`,
        message: { id: `msg_${tag}_${n}`, model, role: 'assistant', content, usage } });
      n++;
      ctx += out;
      if (!last) {
        const big = name === 'Bash' && rand() < 0.12;
        const chars = big ? 60_000 + Math.floor(rand() * 60_000) : name === 'mcp__browser__screenshot' ? 0 : 1500 + Math.floor(rand() * 9000);
        const result = name === 'mcp__browser__screenshot' ? [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }] : filler(chars, 'resultado de ejemplo ');
        lines.push({ ...base, type: 'user', uuid: `u${id++}`, timestamp: stamp(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolId, content: result }] } });
        ctx += Math.round((chars || 6000) / RATIO);
      }
      if (!marathon && !isAgent && ctx > boot + 260_000) {
        lines.push({ ...base, type: 'system', subtype: 'compact_boundary', uuid: `c${id++}`, timestamp: stamp(), content: 'Conversation compacted', compactMetadata: { trigger: 'auto', preTokens: ctx, postTokens: boot + 20_000 } });
        ctx = boot + 20_000;
      }
    }
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  return { requests: n, lastTs: ts };
}

export function writeDemo(root, nowMs = Date.now()) {
  const rand = rng(20261207);
  let sid = 0;
  const made = [];
  for (const p of PROJECTS) {
    for (let i = 0; i < p.sessions; i++) {
      const sessionId = `demo${String(++sid).padStart(4, '0')}-0000-4000-8000-000000000000`;
      const startMs = nowMs - (1 + Math.floor(rand() * 6)) * 864e5 - Math.floor(rand() * 6 * 36e5);
      const file = path.join(root, p.dir, `${sessionId}.jsonl`);
      const res = writeSession(file, { sessionId, cwd: p.cwd, model: p.model, turns: p.turns, startMs, rand, marathon: i === 0 });
      made.push({ file, ...res });
      if (i === 0) {
        const types = ['Explore', 'general-purpose', 'general-purpose'];
        types.forEach((type, k) => {
          const af = path.join(root, p.dir, sessionId, 'subagents', `agent-demo${sid}${k}.jsonl`);
          writeSession(af, { sessionId, cwd: p.cwd, model: type === 'Explore' ? 'claude-haiku-5-5' : p.model, turns: 1 + k * 3, startMs: startMs + 600_000 * (k + 1), rand, isAgent: true, tag: `ag${sid}${k}` });
          fs.writeFileSync(af.replace(/\.jsonl$/, '.meta.json'), JSON.stringify({ agentType: type, model: type === 'Explore' ? 'claude-haiku-5-5' : p.model, description: 'Subagente de ejemplo' }));
        });
      }
    }
  }
  return made;
}
