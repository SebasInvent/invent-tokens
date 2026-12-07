// Convierte el agregado en el informe final: métricas Invent, tablas y
// recomendaciones ordenadas por ahorro. Devuelve un objeto plano (JSON).
import os from 'node:os';
import { percentile } from './aggregate.js';
import { WRITE_5M, WRITE_1H } from './pricing.js';

// Qué parte de cada desperdicio es razonable recuperar. Son supuestos, a la
// vista y fáciles de discutir; el informe los lista.
export const ACHIEVABLE = {
  marathon: 0.6, // al cortar una sesión hay que volver a cargar algo de contexto
  instructions: 0.5, // recortar a la mitad los archivos de instrucciones grandes
  deadMcp: 1, // un servidor sin uso se puede apagar entero
  deadSkills: 0.8,
  deadAgents: 0.8,
  cacheBreaks: 0.7,
  giant: 1, // ya se calcula solo sobre el exceso
  rereads: 0.8,
  mechanical: 0.5, // no todo paso de lectura se puede delegar
  agentBoot: 0.5,
};
const INSTR_MIN_TOK = 3000;
const top = (map, n, by = 'usd') => [...map].map(([name, v]) => ({ name, ...v })).sort((a, b) => b[by] - a[by]).slice(0, n);

function makeAnon(enabled) {
  const maps = {};
  return (kind, value, prefix) => {
    if (!enabled || value == null) return value;
    const m = (maps[kind] = maps[kind] || new Map());
    if (!m.has(value)) m.set(value, `${prefix} ${m.size + 1}`);
    return m.get(value);
  };
}
function serverLabel(name, anon) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-/.test(name);
  if (uuid) return anon ? anon('conn', name, 'conector') : `conector ${name.slice(0, 8)}`;
  return name;
}
function fileLabel(file, anon, isAnon) {
  if (isAnon) {
    const base = file.split('/').pop();
    return base === 'CLAUDE.md' ? anon('claudemd', file, 'CLAUDE.md') : anon('instr', file, 'instrucciones');
  }
  const home = os.homedir();
  return file.startsWith(home) ? '~' + file.slice(home.length) : file;
}

export function buildReport(A, { pricer, days, sinceMs, scanned, version, anon: isAnon = false, limit = 12 }) {
  const anon = makeAnon(isAnon);
  const total = A.totals.usd || 0;
  const pct = (x) => (total > 0 ? (100 * x) / total : 0);
  const b = A.fixedBreakdown;
  const w = A.waste;

  // ── métricas Invent ───────────────────────────────────────────────
  const boots = A.boots.map((x) => x.boot);
  const bootTok = percentile(boots, 0.5);
  const bootUsd = percentile(A.boots.map((x) => {
    const p = pricer.priceOf(x.model);
    return p ? (x.boot * p.in * (x.is1h ? WRITE_1H : WRITE_5M)) / 1e6 : 0;
  }), 0.5);
  const inputTok = A.totals.in + A.totals.cw + A.totals.cr;

  // ── hallazgos ─────────────────────────────────────────────────────
  const findings = [];
  const addF = (id, usd, save, data, confidence) => {
    if (!(usd > 0)) return;
    findings.push({ id, usd, pct: pct(usd), saveUsd: save, savePct: pct(save), confidence, data });
  };
  const marathonSessions = A.sessions.filter((s) => s.marathonUsd > 0);
  addF('marathon', w.marathonUsd, w.marathonUsd * ACHIEVABLE.marathon, {
    sessions: marathonSessions.length, ctxMedian: percentile(A.ctxs, 0.5), ctxP90: percentile(A.ctxs, 0.9),
    ctxMax: A.ctxs.reduce((a, x) => (x > a ? x : a), 0), compactions: A.compactions.n, bootTok,
  }, 'estimated');
  if (b) {
    const big = b.items.filter((i) => i.kind === 'instr' && i.tok >= INSTR_MIN_TOK);
    const usd = big.reduce((a, i) => a + i.usd, 0);
    addF('instructions', usd, usd * ACHIEVABLE.instructions, {
      files: big.map((i) => ({ file: fileLabel(i.file, anon, isAnon), tok: i.tok, usd: i.usd })), tok: big.reduce((a, i) => a + i.tok, 0), bootTok: b.boot,
    }, 'measured');
    const dead = b.items.filter((i) => i.kind === 'mcp' && !i.used);
    addF('deadMcp', b.usdOf(b.deadMcpTok), b.usdOf(b.deadMcpTok) * ACHIEVABLE.deadMcp, {
      servers: dead.slice(0, 6).map((i) => ({ name: serverLabel(i.server, isAnon ? anon : null), tok: i.tok, tools: i.loaded + i.deferred })), more: Math.max(0, dead.length - 6), tok: b.deadMcpTok,
    }, 'measured');
    const sk = b.items.find((i) => i.kind === 'skills');
    if (sk) addF('deadSkills', b.usdOf(b.deadSkillsTok), b.usdOf(b.deadSkillsTok) * ACHIEVABLE.deadSkills, { unused: sk.unusedN, total: sk.n, tok: b.deadSkillsTok }, 'measured');
    const ag = b.items.find((i) => i.kind === 'agents');
    if (ag) addF('deadAgents', b.usdOf(b.deadAgentsTok), b.usdOf(b.deadAgentsTok) * ACHIEVABLE.deadAgents, { unused: ag.unusedN, total: ag.n, tok: b.deadAgentsTok }, 'measured');
  }
  addF('cacheBreaks', w.breaks.usd, w.breaks.usd * ACHIEVABLE.cacheBreaks, { n: w.breaks.n, ...w.breaks.causes }, 'measured');
  addF('giant', w.giant.usd, w.giant.excessUsd * ACHIEVABLE.giant, {
    n: w.giant.n, tok: Math.round(w.giant.tok), tools: top(w.giant.byTool, 4).map((t) => ({ name: toolLabel(t.name, isAnon ? anon : null), n: t.n, tok: Math.round(t.tok) })),
  }, 'estimated');
  addF('rereads', w.rereads.usd, w.rereads.usd * ACHIEVABLE.rereads, {
    n: w.rereads.n, tok: Math.round(w.rereads.tok), files: top(w.rereads.files, 4, 'n').map((f) => ({ name: anon('file', f.name, 'archivo'), n: f.n })),
  }, 'estimated');
  addF('mechanical', w.mech.usd, w.mech.saveUsd * ACHIEVABLE.mechanical, { n: w.mech.n, requests: A.totals.requests }, 'ceiling');
  addF('agentBoot', w.agentBoot.usd, w.agentBoot.usd * ACHIEVABLE.agentBoot, { n: w.agentBoot.n, runs: w.agentBoot.runs }, 'estimated');

  const shown = findings.filter((f) => f.savePct >= 0.2).sort((a, b2) => b2.saveUsd - a.saveUsd);
  for (const f of shown) f.severity = f.savePct >= 10 ? 'high' : f.savePct >= 3 ? 'medium' : 'low';
  const recoverable = shown.reduce((a, f) => a + f.saveUsd, 0);
  const recoverablePct = Math.min(90, pct(recoverable));
  const score = Math.round(100 - recoverablePct);
  const grade = score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 50 ? 'C' : 'D';

  // ── tablas ────────────────────────────────────────────────────────
  const row = (v) => ({ usd: v.usd, pct: pct(v.usd), requests: v.requests, in: v.in, out: v.out, cacheWrite: v.cw, cacheRead: v.cr });
  const byDay = [...A.byDay].sort((a, c) => a[0].localeCompare(c[0])).map(([day, v]) => ({ day, ...row(v) }));
  const byModel = top(A.byModel, 20).map((v) => ({ model: v.name, ...row(v) }));
  const byProject = top(A.byProject, limit).map((v) => ({ project: anon('project', v.name, 'Proyecto'), sessions: v.sessions.size, ...row(v) }));
  const sessions = [...A.sessions].sort((a, c) => c.usd + c.agentUsd - (a.usd + a.agentUsd)).slice(0, limit).map((s) => ({
    project: anon('project', s.project, 'Proyecto'), id: s.id.slice(0, 8), title: isAnon ? null : s.title,
    ...row(s), prompts: s.prompts, maxCtx: s.maxCtx, boot: s.boot, compactions: s.compactions,
    marathonUsd: s.marathonUsd, fixedUsd: s.fixedUsd, agentUsd: s.agentUsd, agentRuns: s.agentRuns,
  }));
  const tools = top(A.byTool, limit).map((t) => ({
    tool: toolLabel(t.name, isAnon ? anon : null), calls: t.calls, resultTokens: Math.round(t.tok), usd: t.usd, pct: pct(t.usd),
    avgTokens: t.calls ? Math.round(t.tok / t.calls) : 0, maxTokens: Math.round(t.max), errors: t.errors,
  }));
  const agents = top(A.byAgentType, limit).map((t) => ({
    type: t.name, runs: t.runs, usd: t.usd, pct: pct(t.usd), requests: t.requests,
    usdPerRun: t.runs ? t.usd / t.runs : 0, bootSharePct: t.usd ? (100 * t.fixedUsd) / t.usd : 0,
  }));
  const fixed = b ? {
    totalTokens: b.total, bootTokens: b.boot,
    items: b.items.filter((i) => i.tok > 0).map((i) => ({
      kind: i.kind,
      name: i.kind === 'instr' ? fileLabel(i.file, anon, isAnon) : i.kind === 'mcp' ? serverLabel(i.server, isAnon ? anon : null) : null,
      tokens: i.tok, pctOfBoot: b.total ? (100 * i.tok) / b.total : 0, usd: i.usd,
      n: i.n ?? (i.kind === 'mcp' ? i.loaded + i.deferred : undefined),
      loaded: i.loaded, deferred: i.deferred, used: i.used, unusedN: i.unusedN,
      sample: isAnon ? undefined : i.sample,
    })),
  } : null;

  return {
    tool: { name: 'invent-tokens', version },
    generatedAt: new Date().toISOString(),
    period: { days, since: new Date(sinceMs).toISOString(), first: A.first === Infinity ? null : new Date(A.first).toISOString(), last: A.last ? new Date(A.last).toISOString() : null },
    scanned,
    totals: {
      usd: total, inputUsd: A.totals.inputUsd, outputUsd: A.totals.outputUsd, requests: A.totals.requests,
      sessions: A.totals.sessions, prompts: A.totals.prompts, agentRuns: A.totals.agentRuns, agentUsd: A.totals.agentUsd,
      tokens: { in: A.totals.in, out: A.totals.out, cacheWrite: A.totals.cw, cacheRead: A.totals.cr },
    },
    metrics: {
      score, grade, recoverableUsd: recoverable, recoverablePct,
      bootTokens: bootTok, bootUsd,
      fixedTaxUsd: w.fixedUsd, fixedTaxPct: pct(w.fixedUsd),
      ctxMedian: percentile(A.ctxs, 0.5), ctxP90: percentile(A.ctxs, 0.9), ctxMax: A.ctxs.reduce((a, x) => (x > a ? x : a), 0),
      cacheReadPct: inputTok ? (100 * A.totals.cr) / inputTok : 0,
      cacheBreaks: w.breaks.n,
      usdPerPrompt: A.totals.prompts ? total / A.totals.prompts : 0,
      requestsPerPrompt: A.totals.prompts ? A.totals.requests / A.totals.prompts : 0,
      deadTokens: b ? b.deadMcpTok + b.deadSkillsTok + b.deadAgentsTok : 0,
      compactions: A.compactions.n,
      charsPerToken: A.ratio, calibrated: A.calibrated,
    },
    findings: shown,
    byDay, byModel, byProject, sessions, tools, agents, fixed,
    assumptions: { achievable: ACHIEVABLE, unknownModels: [...pricer.unknown] },
  };
}

function toolLabel(name, anon) {
  if (!name.startsWith('mcp__')) return name;
  const parts = name.split('__');
  return `${serverLabel(parts[1], anon)} · ${parts.slice(2).join('__')}`;
}
