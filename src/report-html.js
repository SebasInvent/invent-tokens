// Informe HTML en un solo archivo: sin scripts, sin fuentes ni recursos
// externos. Se puede abrir sin conexión y compartir tal cual.
import { usd, tok, int, pct } from './format.js';
import { fixedName } from './i18n.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

const CSS = `
:root{--bg:#0A0A0A;--card:#121212;--line:#262626;--fg:#FAFAFA;--mut:#9A9A9A;--acc:#00D4FF;--acc2:#00A3CC;--red:#E5484D;--amb:#F5A524}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font-family:"Schibsted Grotesk","Hanken Grotesk","Helvetica Neue",sans-serif;font-size:15px;line-height:1.5}
main{max-width:1080px;margin:0 auto;padding:48px 24px 80px}
header{display:flex;justify-content:space-between;align-items:flex-end;gap:24px;flex-wrap:wrap;border-bottom:1px solid var(--line);padding-bottom:20px}
h1{font-size:15px;letter-spacing:.14em;text-transform:uppercase;margin:0;color:var(--acc);font-weight:600}
header p{margin:4px 0 0;color:var(--mut)}
h2{font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:var(--mut);margin:56px 0 16px;font-weight:600}
.verdict{display:grid;grid-template-columns:1fr auto;gap:32px;align-items:center;margin-top:32px}
.verdict p{font-size:30px;line-height:1.2;margin:0;font-weight:500;letter-spacing:-.01em;max-width:24ch}
.verdict p b{color:var(--acc);font-weight:600}
.score{text-align:center;border:1px solid var(--line);border-radius:14px;padding:20px 28px;background:var(--card)}
.score .n{font-size:64px;line-height:1;font-weight:600;color:var(--acc)}
.score .l{color:var(--mut);font-size:12px;letter-spacing:.1em;text-transform:uppercase;margin-top:8px}
.score .h{color:var(--mut);font-size:12px;max-width:22ch;margin:6px auto 0}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:12px}
.m{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px}
.m .k{color:var(--mut);font-size:12px;letter-spacing:.08em;text-transform:uppercase}
.m .v{font-size:26px;font-weight:600;margin:6px 0 2px}
.m .d{color:var(--mut);font-size:13px}
.f{background:var(--card);border:1px solid var(--line);border-left:3px solid var(--mut);border-radius:12px;padding:18px 20px;margin-bottom:12px;display:grid;grid-template-columns:1fr auto;gap:8px 24px}
.f.high{border-left-color:var(--red)}.f.medium{border-left-color:var(--amb)}
.f h3{margin:0;font-size:18px;font-weight:600}
.f .s{text-align:right;white-space:nowrap}
.f .s b{display:block;font-size:24px;color:var(--acc);font-weight:600}
.f .s span{color:var(--mut);font-size:12px}
.f .e{grid-column:1/-1;color:var(--mut);margin:0}
.f .a{grid-column:1/-1;margin:0}
.f .a::before{content:"→ ";color:var(--acc)}
.tag{display:inline-block;font-size:11px;letter-spacing:.08em;text-transform:uppercase;border:1px solid var(--line);border-radius:99px;padding:1px 8px;color:var(--mut);margin-left:8px;vertical-align:middle}
.stack{display:flex;height:22px;border-radius:6px;overflow:hidden;border:1px solid var(--line);margin-bottom:16px}
.stack i{display:block;height:100%;background:var(--acc);opacity:.9;border-right:1px solid var(--bg)}
.stack i:nth-child(2n){background:var(--acc2)}.stack i.dead{background:var(--red)}.stack i.rest{background:#333}
table{width:100%;border-collapse:collapse;font-size:14px}
th{text-align:left;color:var(--mut);font-weight:500;font-size:12px;letter-spacing:.06em;text-transform:uppercase;padding:8px 10px;border-bottom:1px solid var(--line)}
td{padding:8px 10px;border-bottom:1px solid #1a1a1a;vertical-align:top}
td.r,th.r{text-align:right;white-space:nowrap}td.r{font-variant-numeric:tabular-nums}
td .bar{display:inline-block;height:8px;border-radius:4px;background:var(--acc);min-width:1px;vertical-align:middle}
.dead{color:var(--red)}.mut{color:var(--mut)}
.wrap{overflow-x:auto;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:6px 8px}
footer{margin-top:56px;color:var(--mut);font-size:13px;border-top:1px solid var(--line);padding-top:20px}
@media(max-width:640px){.verdict{grid-template-columns:1fr}.verdict p{font-size:24px}.f{grid-template-columns:1fr}.f .s{text-align:left}}
@media print{body{background:#fff;color:#000}.m,.f,.wrap,.score{background:#fff}}
`;

function table(head, rows, align) {
  const th = head.map((hd, i) => `<th class="${align[i] === 'r' ? 'r' : ''}">${esc(hd)}</th>`).join('');
  const tr = rows.map((row) => '<tr>' + row.map((cell, i) => `<td class="${align[i] === 'r' ? 'r' : ''}">${cell}</td>`).join('') + '</tr>').join('');
  return `<div class="wrap"><table><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table></div>`;
}
const barCell = (fraction) => `<span class="bar" style="width:${Math.max(1, Math.round(140 * Math.min(1, fraction || 0)))}px"></span>`;

export function renderHtml(r, T) {
  const m = r.metrics;
  const C = T.cols;
  const parts = [];
  parts.push(`<header><div><h1>${esc(T.title)}</h1><p>${esc(T.subtitle)} · ${esc(T.period(r.period.days))}</p></div><p>${esc(r.generatedAt.slice(0, 10))} · v${esc(r.tool.version)}</p></header>`);
  if (!r.totals.requests) {
    parts.push(`<p>${esc(T.noData)}</p>`);
  } else {
    const verdict = esc(T.verdictText(r)).replace(/(\$[\d,.]+)/g, '<b>$1</b>').replace(/(\d+ ?%)/g, '<b>$1</b>');
    parts.push(`<section class="verdict"><p>${verdict}</p><div class="score"><div class="n">${m.score}</div><div class="l">${esc(T.score)} · ${m.grade}</div><div class="h">${esc(T.scoreHelp)}</div></div></section>`);

    parts.push(`<h2>${esc(T.findings)}</h2>`);
    if (!r.findings.length) parts.push(`<p class="mut">${esc(T.noFindings)}</p>`);
    r.findings.forEach((f, i) => {
      const t = T.f[f.id](f.data);
      parts.push(`<article class="f ${f.severity}"><h3>${i + 1}. ${esc(t.title)}<span class="tag">${esc(T.confidence[f.confidence])}</span></h3>` +
        `<div class="s"><b>${usd(f.saveUsd)}</b><span>${esc(T.save)} · ${pct(f.savePct, 1)} ${esc(T.ofTotal)}</span></div>` +
        `<p class="e">${esc(t.evidence)}</p><p class="a">${esc(t.action)}</p></article>`);
    });

    const card = (k, v) => `<div class="m"><div class="k">${esc(T.m[k][0])}</div><div class="v">${esc(v)}</div><div class="d">${esc(T.m[k][1])}</div></div>`;
    parts.push(`<h2>${esc(T.metrics)}</h2><div class="grid">` + [
      card('boot', tok(m.bootTokens)), card('bootUsd', usd(m.bootUsd)), card('fixedTax', pct(m.fixedTaxPct)),
      card('ctx', `${tok(m.ctxMedian)} · ${tok(m.ctxP90)} · ${tok(m.ctxMax)}`), card('cache', pct(m.cacheReadPct, 1)), card('breaks', int(m.cacheBreaks)),
      card('perPrompt', usd(m.usdPerPrompt)), card('dead', tok(m.deadTokens)),
    ].join('') + '</div>');

    if (r.fixed) {
      const shown = r.fixed.items.slice(0, 10);
      const rest = 100 - shown.reduce((a, i) => a + i.pctOfBoot, 0);
      parts.push(`<h2>${esc(T.sections.fixed)}</h2><div class="stack">` +
        shown.map((i) => `<i class="${i.kind === 'mcp' && i.used === false ? 'dead' : ''}" style="width:${i.pctOfBoot.toFixed(2)}%" title="${esc(fixedName(T, i))} · ${tok(i.tokens)}"></i>`).join('') +
        (rest > 0.5 ? `<i class="rest" style="width:${rest.toFixed(2)}%"></i>` : '') + '</div>');
      parts.push(table([C.component, C.tokens, C.share, '', C.perPeriod], r.fixed.items.map((i) => [
        esc(fixedName(T, i)) + (i.kind === 'mcp' && i.used === false ? ` <span class="dead">(${esc(T.unused)})</span>` : '') +
          (i.unusedN ? ` <span class="mut">(${i.unusedN}/${i.n} ${esc(T.unused)})</span>` : '') +
          (i.kind === 'mcp' ? ` <span class="mut">${int(i.n)} ${esc(T.tools)}${i.sample && i.sample.length ? ': ' + esc(i.sample.join(', ')) + '…' : ''}</span>` : ''),
        tok(i.tokens), pct(i.pctOfBoot, 1), barCell(i.pctOfBoot / (r.fixed.items[0].pctOfBoot || 1)), usd(i.usd),
      ]), ['l', 'r', 'r', 'l', 'r']));
      parts.push(`<p class="mut">${esc(T.fixedNote)}</p>`);
    }

    const maxDay = Math.max(...r.byDay.map((d) => d.usd), 1e-9);
    parts.push(`<h2>${esc(T.sections.byDay)}</h2>` + table([C.day, C.usd, '', C.requests, C.out, C.cr],
      r.byDay.map((d) => [esc(d.day), usd(d.usd), barCell(d.usd / maxDay), int(d.requests), tok(d.out), tok(d.cacheRead)]), ['l', 'r', 'l', 'r', 'r', 'r']));

    parts.push(`<h2>${esc(T.sections.byModel)}</h2>` + table([C.model, C.usd, C.pct, C.requests, C.in, C.out, C.cw, C.cr],
      r.byModel.map((x) => [esc(x.model), usd(x.usd), pct(x.pct), int(x.requests), tok(x.in), tok(x.out), tok(x.cacheWrite), tok(x.cacheRead)]), ['l', 'r', 'r', 'r', 'r', 'r', 'r', 'r']));

    parts.push(`<h2>${esc(T.sections.byProject)}</h2>` + table([C.project, C.usd, C.pct, C.sessions, C.requests, C.out, C.cr],
      r.byProject.map((x) => [esc(x.project), usd(x.usd), pct(x.pct), int(x.sessions), int(x.requests), tok(x.out), tok(x.cacheRead)]), ['l', 'r', 'r', 'r', 'r', 'r', 'r']));

    parts.push(`<h2>${esc(T.sections.sessions)}</h2>` + table([C.session, C.usd, C.agents, C.requests, C.prompts, C.maxCtx, C.compactions],
      r.sessions.map((s) => [esc(`${s.project} · ${s.title || s.id}`), usd(s.usd + s.agentUsd), s.agentRuns ? `${usd(s.agentUsd)} (${s.agentRuns})` : '', int(s.requests), int(s.prompts), tok(s.maxCtx), s.compactions || '']),
      ['l', 'r', 'r', 'r', 'r', 'r', 'r']));

    parts.push(`<h2>${esc(T.sections.tools)}</h2>` + table([C.tool, C.calls, C.resultTokens, C.avg, C.max, C.usd, C.pct],
      r.tools.map((t) => [esc(t.tool), int(t.calls), tok(t.resultTokens), tok(t.avgTokens), tok(t.maxTokens), usd(t.usd), pct(t.pct, 1)]), ['l', 'r', 'r', 'r', 'r', 'r', 'r']));

    if (r.agents.length) {
      parts.push(`<h2>${esc(T.sections.agents)}</h2>` + table([C.type, C.runs, C.usd, C.pct, C.perRun, C.bootShare],
        r.agents.map((a) => [esc(a.type), int(a.runs), usd(a.usd), pct(a.pct, 1), usd(a.usdPerRun), pct(a.bootSharePct)]), ['l', 'r', 'r', 'r', 'r', 'r']));
    }
    parts.push(`<footer><p>${esc(T.footer)}</p><p>${esc(T.assumptionsText(r))}` +
      (r.assumptions.unknownModels.length ? ' ' + esc(T.unknownModels(r.assumptions.unknownModels)) : '') + '</p><p>Invent Tokens · Invent Agency</p></footer>');
  }
  return `<!doctype html><html lang="${T.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<title>${esc(T.title)} · ${esc(T.period(r.period.days))}</title><style>${CSS}</style></head><body><main>${parts.join('\n')}</main></body></html>\n`;
}
