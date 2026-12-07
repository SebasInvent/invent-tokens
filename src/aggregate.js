// Junta los resúmenes de todas las transcripciones y calcula consumo y
// desperdicio. Todo en USD a tarifa pública de la API («costo equivalente»):
// con suscripción no pagas eso, pero es la mejor vara para comparar pesos.
import { projectLabel } from './discover.js';
import { serverOf } from './fixed.js';
import { WRITE_5M, WRITE_1H } from './pricing.js';

export const DEFAULTS = {
  ratio: 3.2, // caracteres por token cuando no se puede calibrar
  workTokens: 150_000, // contexto de trabajo razonable por encima del arranque
  giantTokens: 10_000, // resultado de herramienta «gigante»
  giantKeep: 2_500, // lo que quedaría si se acotara la salida
  breakShare: 0.5, // caché reescrita > 50 % del contexto = ruptura
  mechMaxOut: 300, // salida máxima de un paso «mecánico»
  mechMinPrice: 3, // USD/M de entrada desde el que un modelo cuenta como caro
  agentBootShare: 0.6, // subagente que gasta > 60 % en arrancar
};
const MECH_TOOLS = new Set(['Read', 'Grep', 'Glob', 'LS', 'ToolSearch', 'NotebookRead']);

const ctxOf = (r) => r.in + r.cw5 + r.cw1 + r.cr;
const dayOf = (ts) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export function percentile(arr, p) {
  if (!arr.length) return 0;
  const a = [...arr].sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.floor(p * a.length))];
}
function bump(map, key, init) {
  let v = map.get(key);
  if (!v) { v = init(); map.set(key, v); }
  return v;
}
const zero = () => ({ usd: 0, requests: 0, in: 0, out: 0, cw: 0, cr: 0 });
function add(acc, r, usd) {
  acc.usd += usd; acc.requests++; acc.in += r.in; acc.out += r.out; acc.cw += r.cw5 + r.cw1; acc.cr += r.cr;
}

function fixedChars(f) {
  if (!f || !f.shape) return 0;
  let n = f.shape.system + f.shape.tools.reduce((a, t) => a + t.chars, 0);
  if (f.sys) n += f.sys.reduce((a, s) => a + s.chars, 0);
  if (f.instr) n += f.instr.total;
  return n;
}
function bootOf(s) {
  const count = new Map();
  for (const r of s.requests) count.set(r.model, (count.get(r.model) || 0) + 1);
  let dom = null;
  for (const [m, n] of count) if (!dom || n > count.get(dom)) dom = m;
  const first = s.requests.find((r) => r.model === dom && ctxOf(r) > 0);
  return first ? ctxOf(first) : 0;
}

export function aggregate(summaries, { pricer, sinceMs = 0, untilMs = Infinity, cfg = {} } = {}) {
  const C = { ...DEFAULTS, ...cfg };
  const inWin = (ts) => ts >= sinceMs && ts <= untilMs;

  // Calibración: ¿cuántos caracteres pesa un token en ESTA máquina?
  const ratios = [];
  for (const s of summaries) {
    if (s.isAgent || !s.fixed || !s.fixed.shape || !s.fixed.instr) continue;
    const boot = bootOf(s);
    const chars = fixedChars(s.fixed);
    if (boot > 1000 && chars > 1000) {
      const r = chars / boot;
      if (r > 1.5 && r < 6) ratios.push(r);
    }
  }
  const ratio = ratios.length ? percentile(ratios, 0.5) : C.ratio;

  const A = {
    ratio, calibrated: ratios.length > 0,
    totals: { ...zero(), inputUsd: 0, outputUsd: 0, prompts: 0, sessions: 0, agentRuns: 0, agentUsd: 0 },
    byDay: new Map(), byModel: new Map(), byProject: new Map(), byTool: new Map(), byAgentType: new Map(),
    sessions: [], agentRuns: [],
    boots: [], ctxs: [],
    waste: {
      fixedUsd: 0, fixedMainUsd: 0, marathonUsd: 0,
      breaks: { n: 0, usd: 0, causes: { pause: 0, model: 0, other: 0 } },
      giant: { n: 0, tok: 0, usd: 0, excessUsd: 0, byTool: new Map() },
      rereads: { n: 0, tok: 0, usd: 0, files: new Map() },
      mech: { n: 0, usd: 0, saveUsd: 0 },
      agentBoot: { n: 0, usd: 0, runs: 0 },
    },
    compactions: { n: 0, auto: 0, sessionsMulti: 0, maxPre: 0 },
    usedTools: new Set(), usedSkills: new Set(), usedAgentTypes: new Set(),
    latestFixed: null, first: Infinity, last: 0,
  };
  const seenReq = new Set();
  const seenCall = new Set();
  const sessionIndex = new Map();
  const cheap = pricer.cheapest();

  for (const s of summaries) {
    const R = s.requests;
    const live = new Array(R.length);
    let any = false;
    for (let i = 0; i < R.length; i++) {
      const dup = seenReq.has(R[i].id);
      if (!dup) seenReq.add(R[i].id);
      live[i] = !dup && inWin(R[i].ts);
      if (live[i]) any = true;
    }
    if (!any) continue;

    const boot = bootOf(s);
    const is1h = R.some((r) => r.cw1 > 0);
    const compAt = s.compactions.map((c) => c.pos);
    const label = projectLabel(s.project, s.cwd);
    const row = {
      project: label, id: s.sessionId, key: s.project + "/" + s.sessionId, title: s.title, isAgent: s.isAgent,
      ...zero(), prompts: 0, maxCtx: 0, boot, compactions: 0, marathonUsd: 0, fixedUsd: 0, agentUsd: 0, agentRuns: 0,
    };
    const reqMech = new Array(R.length).fill(true);

    let prev = null;
    for (let i = 0; i < R.length; i++) {
      const r = R[i];
      if (!live[i]) { prev = r; continue; }
      const ctx = ctxOf(r);
      const iu = pricer.inputSide(r.model, r);
      const ou = pricer.outputSide(r.model, r);
      const usd = iu + ou;
      add(A.totals, r, usd);
      A.totals.inputUsd += iu; A.totals.outputUsd += ou;
      add(bump(A.byDay, dayOf(r.ts), zero), r, usd);
      add(bump(A.byModel, r.model, zero), r, usd);
      add(bump(A.byProject, label, () => ({ ...zero(), sessions: new Set() })), r, usd);
      A.byProject.get(label).sessions.add(s.sessionId);
      add(row, r, usd);
      if (ctx > row.maxCtx) row.maxCtx = ctx;
      if (r.ts < A.first) A.first = r.ts;
      if (r.ts > A.last) A.last = r.ts;

      if (ctx > 0) {
        const f = iu * Math.min(1, boot / ctx);
        row.fixedUsd += f; A.waste.fixedUsd += f;
        if (!s.isAgent) { A.waste.fixedMainUsd += f; A.ctxs.push(ctx); }
        const target = boot + C.workTokens;
        if (ctx > target) {
          const m = iu * ((ctx - target) / ctx);
          row.marathonUsd += m; A.waste.marathonUsd += m;
        }
        // Ruptura de caché: se volvió a escribir casi todo el contexto.
        const cw = r.cw5 + r.cw1;
        if (prev && cw > C.breakShare * ctx && ctx > 20_000 && !compAt.includes(i)) {
          const p = pricer.priceOf(r.model);
          if (p) {
            A.waste.breaks.n++;
            A.waste.breaks.usd += (r.cw5 * p.in * WRITE_5M + r.cw1 * p.in * WRITE_1H - cw * p.read) / 1e6;
            const gapMin = (r.ts - prev.ts) / 60000;
            const ttl = r.cw1 > 0 ? 60 : 5;
            const cause = prev.model !== r.model ? 'model' : gapMin > ttl ? 'pause' : 'other';
            A.waste.breaks.causes[cause]++;
          }
        }
      }
      prev = r;
    }

    // Herramientas: cuánto pesa cada resultado y cuánto cuesta arrastrarlo.
    const seenKey = new Set();
    for (const c of s.calls) {
      if (seenCall.has(c.id)) continue;
      seenCall.add(c.id);
      const r = R[c.req];
      if (!r || !live[c.req]) continue;
      if (!MECH_TOOLS.has(c.name)) reqMech[c.req] = false;
      A.usedTools.add(c.name);
      if (c.name === 'Skill' && c.label) A.usedSkills.add(c.label);
      if ((c.name === 'Agent' || c.name === 'Task') && c.label) A.usedAgentTypes.add(c.label);
      const t = bump(A.byTool, c.name, () => ({ calls: 0, tok: 0, usd: 0, errors: 0, max: 0 }));
      t.calls++;
      if (c.err) t.errors++;
      if (c.chars < 0) continue;
      const tok = c.chars / ratio;
      const end = compAt.find((p) => p > c.pos) ?? R.length;
      const n = Math.max(0, end - c.pos); // peticiones que cargaron con este resultado
      const p = pricer.priceOf(r.model);
      const usd = p && n > 0 ? (tok * (p.in * (is1h ? WRITE_1H : WRITE_5M) + (n - 1) * p.read)) / 1e6 : 0;
      t.tok += tok; t.usd += usd;
      if (tok > t.max) t.max = tok;
      if (tok > C.giantTokens) {
        const g = A.waste.giant;
        g.n++; g.tok += tok; g.usd += usd; g.excessUsd += usd * ((tok - C.giantKeep) / tok);
        const gt = bump(g.byTool, c.name, () => ({ n: 0, tok: 0, usd: 0 }));
        gt.n++; gt.tok += tok; gt.usd += usd;
      }
      if (c.name === 'Read') {
        const seg = compAt.filter((p) => p <= c.req).length;
        const k = seg + '|' + c.key;
        if (seenKey.has(k)) {
          const w = A.waste.rereads;
          w.n++; w.tok += tok; w.usd += usd;
          const f = bump(w.files, c.label || '?', () => ({ n: 0, tok: 0 }));
          f.n++; f.tok += tok;
        } else seenKey.add(k);
      }
    }

    // Pasos mecánicos en modelo caro: solo leer/buscar, sin texto, salida mínima.
    for (let i = 0; i < R.length; i++) {
      const r = R[i];
      if (!live[i] || !r.nTools || r.text || r.out > C.mechMaxOut || !reqMech[i]) continue;
      const p = pricer.priceOf(r.model);
      if (!p || p.in < C.mechMinPrice) continue;
      const usd = pricer.cost(r.model, r);
      A.waste.mech.n++; A.waste.mech.usd += usd;
      A.waste.mech.saveUsd += usd * (1 - cheap.in / p.in);
    }

    for (const ts of s.prompts) if (inWin(ts)) row.prompts++;
    for (const c of s.compactions) {
      if (!inWin(c.ts)) continue;
      row.compactions++; A.compactions.n++;
      if (c.trigger === 'auto') A.compactions.auto++;
      if (c.pre > A.compactions.maxPre) A.compactions.maxPre = c.pre;
    }
    if (row.compactions >= 2) A.compactions.sessionsMulti++;
    A.totals.prompts += row.prompts;

    if (s.isAgent) {
      const type = (s.agent && s.agent.type) || 'subagente';
      row.agentType = type;
      row.model = (s.agent && s.agent.model) || (R[0] && R[0].model);
      A.agentRuns.push(row);
      A.totals.agentRuns++; A.totals.agentUsd += row.usd;
      const t = bump(A.byAgentType, type, () => ({ runs: 0, usd: 0, fixedUsd: 0, requests: 0 }));
      t.runs++; t.usd += row.usd; t.fixedUsd += row.fixedUsd; t.requests += row.requests;
      if (row.usd > 0 && row.fixedUsd / row.usd > C.agentBootShare) {
        A.waste.agentBoot.n++; A.waste.agentBoot.usd += row.fixedUsd;
      }
      A.waste.agentBoot.runs++;
    } else {
      A.sessions.push(row);
      sessionIndex.set(s.project + '/' + s.sessionId, row);
      A.totals.sessions++;
      if (boot > 0) A.boots.push({ boot, model: R.find((r) => ctxOf(r) === boot)?.model || R[0].model, is1h });
      if (s.fixed && s.fixed.shape && (!A.latestFixed || s.fixed.instr || !A.latestFixed.fixed.instr)) {
        A.latestFixed = { fixed: s.fixed, boot, project: label };
      }
    }
  }

  // Cada subagente se suma a su sesión madre.
  for (const a of A.agentRuns) {
    const parent = sessionIndex.get(a.key);
    if (parent) { parent.agentUsd += a.usd; parent.agentRuns++; }
  }
  A.fixedBreakdown = A.latestFixed ? breakdown(A, ratio) : null;
  return A;
}

// Desglose del contexto fijo de la sesión más reciente, con su peso muerto.
function breakdown(A, ratio) {
  const { fixed, boot } = A.latestFixed;
  const usedServers = new Set([...A.usedTools].map(serverOf).filter(Boolean));
  const tok = (chars) => Math.round(chars / ratio);
  const items = [];
  const push = (o) => items.push({ ...o, tok: tok(o.chars) });

  push({ kind: 'system', chars: fixed.shape.system });
  const servers = new Map();
  let builtin = 0; let nBuiltin = 0;
  for (const t of fixed.shape.tools) {
    const sv = serverOf(t.name);
    if (!sv) { builtin += t.chars; nBuiltin++; continue; }
    const e = bump(servers, sv, () => ({ chars: 0, loaded: 0, deferred: 0, sample: [] }));
    e.chars += t.chars; e.loaded++;
    if (e.sample.length < 3) e.sample.push(t.name.split('__').slice(2).join('__'));
  }
  push({ kind: 'builtin', chars: builtin, n: nBuiltin });
  for (const s of fixed.sys || []) {
    if (s.kind === 'deferred' && s.servers) {
      for (const [sv, d] of Object.entries(s.servers)) {
        if (sv === '(integradas)') { push({ kind: 'deferredBuiltin', chars: d.chars, n: d.n }); continue; }
        const e = bump(servers, sv, () => ({ chars: 0, loaded: 0, deferred: 0, sample: [] }));
        e.chars += d.chars; e.deferred += d.n;
        for (const n of d.sample) if (e.sample.length < 3) e.sample.push(n);
      }
      const listed = Object.values(s.servers).reduce((a, d) => a + d.chars, 0);
      if (s.chars > listed) push({ kind: 'deferredHeader', chars: s.chars - listed });
    } else if (s.kind === 'skills' && s.items) {
      const unused = s.items.filter((i) => !A.usedSkills.has(i.name));
      push({ kind: 'skills', chars: s.chars, n: s.items.length, unusedN: unused.length, unusedChars: unused.reduce((a, i) => a + i.chars, 0) });
    } else if (s.kind === 'agents' && s.items) {
      const unused = s.items.filter((i) => !A.usedAgentTypes.has(i.name));
      push({ kind: 'agents', chars: s.chars, n: s.items.length, unusedN: unused.length, unusedChars: unused.reduce((a, i) => a + i.chars, 0) });
    } else push({ kind: s.kind, chars: s.chars });
  }
  for (const [sv, e] of servers) {
    push({ kind: 'mcp', server: sv, chars: e.chars, loaded: e.loaded, deferred: e.deferred, sample: e.sample, used: usedServers.has(sv) });
  }
  if (fixed.instr) {
    for (const f of fixed.instr.files) push({ kind: 'instr', file: f.file, chars: f.chars });
    if (fixed.instr.other > 0) push({ kind: 'sessionCtx', chars: fixed.instr.other });
  }
  items.sort((a, b) => b.chars - a.chars);
  const total = items.reduce((a, i) => a + i.tok, 0);
  // USD del periodo atribuible a un componente de `t` tokens.
  const usdOf = (t) => (boot > 0 ? A.waste.fixedMainUsd * Math.min(1, t / boot) : 0);
  for (const i of items) i.usd = usdOf(i.tok);
  const deadMcp = items.filter((i) => i.kind === 'mcp' && !i.used);
  const skills = items.find((i) => i.kind === 'skills');
  const agents = items.find((i) => i.kind === 'agents');
  return {
    items, total, boot, usdOf,
    deadMcpTok: deadMcp.reduce((a, i) => a + i.tok, 0),
    deadSkillsTok: skills ? tok(skills.unusedChars) : 0,
    deadAgentsTok: agents ? tok(agents.unusedChars) : 0,
    instrTok: items.filter((i) => i.kind === 'instr').reduce((a, i) => a + i.tok, 0),
  };
}
