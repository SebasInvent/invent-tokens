// Informe para la terminal. Sin dependencias: colores ANSI a mano.
import { usd, tok, int, pct, bar } from './format.js';
import { fixedName } from './i18n.js';

export function renderTerminal(r, T, { color = true, width = 100, full = false } = {}) {
  const c = (code, s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const bold = (s) => c('1', s);
  const dim = (s) => c('2', s);
  const cyan = (s) => c('36', s);
  const sevColor = { high: '31', medium: '33', low: '2' };
  const out = [];
  const W = Math.min(width, 110);
  const h = (s) => { out.push('', bold(cyan(s)), dim('─'.repeat(Math.min(W, 72)))); };
  const wrap = (text, indent) => {
    const max = W - indent.length;
    const lines = [];
    let cur = '';
    for (const word of text.split(/\s+/)) {
      if (cur.length + word.length + 1 > max && cur) { lines.push(cur); cur = word; } else cur = cur ? cur + ' ' + word : word;
    }
    if (cur) lines.push(cur);
    return lines.map((l) => indent + l);
  };
  const len = (s) => s.replace(/\x1b\[[0-9;]*m/g, '').length;
  const table = (head, rows, align) => {
    const all = [head, ...rows];
    const widths = head.map((_, i) => Math.max(...all.map((row) => len(String(row[i] ?? '')))));
    const fmt = (row, isHead) => row.map((cell, i) => {
      const s = String(cell ?? '');
      const pad = ' '.repeat(Math.max(0, widths[i] - len(s)));
      const v = align[i] === 'r' ? pad + s : s + pad;
      return isHead ? dim(v) : v;
    }).join('  ');
    out.push('  ' + fmt(head, true));
    for (const row of rows) out.push('  ' + fmt(row, false));
  };
  const clip = (s, n) => (s && s.length > n ? s.slice(0, n - 1) + '…' : s || '');

  out.push('', bold(`${T.title} · ${T.subtitle}`) + dim(`  (${T.period(r.period.days)})`));
  if (!r.totals.requests) { out.push('', T.noData, ''); return out.join('\n'); }

  h(T.verdict);
  out.push(...wrap(T.verdictText(r), '  '));
  const m = r.metrics;
  out.push('', `  ${bold(T.score)}: ${bold(cyan(`${m.score}/100 (${m.grade})`))}  ${dim(T.scoreHelp)}`);

  h(T.findings);
  if (!r.findings.length) out.push('  ' + T.noFindings);
  r.findings.forEach((f, i) => {
    const t = T.f[f.id](f.data);
    out.push(`  ${bold(`${i + 1}. ${t.title}`)}`);
    out.push(`     ${c(sevColor[f.severity], T.severity[f.severity])} · ${T.save} ${bold(usd(f.saveUsd))} (${pct(f.savePct, 1)} ${T.ofTotal}) · ${T.cost} ${usd(f.usd)} · ${dim(T.confidence[f.confidence])}`);
    out.push(...wrap(t.evidence, '     ').map(dim));
    out.push(...wrap('→ ' + t.action, '     '));
    out.push('');
  });

  h(T.metrics);
  const metric = (k, value) => out.push(`  ${T.m[k][0].padEnd(28)} ${bold(String(value).padEnd(26))} ${dim(T.m[k][1])}`);
  metric('boot', tok(m.bootTokens));
  metric('bootUsd', usd(m.bootUsd));
  metric('fixedTax', pct(m.fixedTaxPct));
  metric('ctx', `${tok(m.ctxMedian)} · ${tok(m.ctxP90)} · ${tok(m.ctxMax)}`);
  metric('cache', pct(m.cacheReadPct, 1));
  metric('breaks', int(m.cacheBreaks));
  metric('perPrompt', `${usd(m.usdPerPrompt)} (${m.requestsPerPrompt.toFixed(0)} ${T.cols.requests})`);
  metric('dead', tok(m.deadTokens));

  if (r.fixed) {
    h(T.sections.fixed);
    const items = full ? r.fixed.items : r.fixed.items.slice(0, 14);
    table([T.cols.component, T.cols.tokens, T.cols.share, '', T.cols.perPeriod],
      items.map((i) => [
        clip(fixedName(T, i), 54) + (i.kind === 'mcp' && i.used === false ? ' ' + c('31', `(${T.unused})`) : '') + (i.unusedN ? dim(` (${i.unusedN}/${i.n} ${T.unused})`) : ''),
        tok(i.tokens), pct(i.pctOfBoot, 1), cyan(bar(i.pctOfBoot / 100, 12)), usd(i.usd),
      ]), ['l', 'r', 'r', 'l', 'r']);
    out.push('', '  ' + dim(T.fixedNote));
  }

  h(T.sections.byModel);
  table([T.cols.model, T.cols.usd, T.cols.pct, T.cols.requests, T.cols.in, T.cols.out, T.cols.cw, T.cols.cr],
    r.byModel.map((x) => [x.model, usd(x.usd), pct(x.pct), int(x.requests), tok(x.in), tok(x.out), tok(x.cacheWrite), tok(x.cacheRead)]),
    ['l', 'r', 'r', 'r', 'r', 'r', 'r', 'r']);

  h(T.sections.byDay);
  const maxDay = Math.max(...r.byDay.map((d) => d.usd), 1e-9);
  const days = full ? r.byDay : r.byDay.slice(-14);
  table([T.cols.day, T.cols.usd, '', T.cols.requests], days.map((d) => [d.day, usd(d.usd), cyan(bar(d.usd / maxDay, 24)), int(d.requests)]), ['l', 'r', 'l', 'r']);

  h(T.sections.byProject);
  table([T.cols.project, T.cols.usd, T.cols.pct, T.cols.sessions, T.cols.requests],
    r.byProject.map((x) => [clip(x.project, 40), usd(x.usd), pct(x.pct), int(x.sessions), int(x.requests)]), ['l', 'r', 'r', 'r', 'r']);

  h(T.sections.sessions);
  table([T.cols.session, T.cols.usd, T.cols.agents, T.cols.requests, T.cols.prompts, T.cols.maxCtx, T.cols.compactions],
    r.sessions.map((s) => [clip(`${s.project} · ${s.title || s.id}`, 48), usd(s.usd + s.agentUsd), s.agentRuns ? `${usd(s.agentUsd)} (${s.agentRuns})` : '', int(s.requests), int(s.prompts), tok(s.maxCtx), s.compactions || '']),
    ['l', 'r', 'r', 'r', 'r', 'r', 'r']);

  h(T.sections.tools);
  table([T.cols.tool, T.cols.calls, T.cols.resultTokens, T.cols.avg, T.cols.max, T.cols.usd, T.cols.pct],
    r.tools.map((t) => [clip(t.tool, 46), int(t.calls), tok(t.resultTokens), tok(t.avgTokens), tok(t.maxTokens), usd(t.usd), pct(t.pct, 1)]),
    ['l', 'r', 'r', 'r', 'r', 'r', 'r']);

  if (r.agents.length) {
    h(T.sections.agents);
    table([T.cols.type, T.cols.runs, T.cols.usd, T.cols.pct, T.cols.perRun, T.cols.bootShare],
      r.agents.map((a) => [clip(a.type, 34), int(a.runs), usd(a.usd), pct(a.pct, 1), usd(a.usdPerRun), pct(a.bootSharePct)]), ['l', 'r', 'r', 'r', 'r', 'r']);
  }

  out.push('', dim('  ' + T.footer));
  out.push(...wrap(T.assumptionsText(r), '  ').map(dim));
  if (r.assumptions.unknownModels.length) out.push(dim('  ' + T.unknownModels(r.assumptions.unknownModels)));
  out.push('');
  return out.join('\n');
}
