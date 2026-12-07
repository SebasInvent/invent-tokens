// Textos del informe en español e inglés. Los hallazgos son funciones que
// reciben los datos medidos y devuelven { title, evidence, action }.
import { tok, usd, int } from './format.js';

const es = {
  lang: 'es',
  title: 'Invent Tokens',
  subtitle: 'A dónde se van tus tokens de Claude Code',
  period: (d) => `últimos ${d} días`,
  verdict: 'Veredicto',
  verdictText: (r) => `Gastaste ${usd(r.totals.usd)} (a precio de API) en ${int(r.totals.requests)} peticiones. ` +
    `Se puede recuperar cerca del ${Math.round(r.metrics.recoverablePct)} %: unos ${usd(r.metrics.recoverableUsd)}.`,
  noData: 'No encontré consumo en ese periodo. Prueba con --days 90 o --all.',
  score: 'Nota Invent',
  scoreHelp: '100 menos el % del gasto que es recuperable',
  metrics: 'Métricas Invent',
  m: {
    boot: ['Peso de arranque', 'tokens que se cargan antes de tu primera palabra'],
    bootUsd: ['Costo de abrir una sesión', 'lo que vale escribir ese arranque en caché'],
    fixedTax: ['Impuesto fijo', 'del gasto se va en cargar ese arranque una y otra vez'],
    ctx: ['Contexto por petición', 'mediana · el 10 % más pesado · máximo'],
    cache: ['Lectura de caché', 'de la entrada llegó desde caché (más alto es mejor)'],
    breaks: ['Rupturas de caché', 'veces que hubo que reescribir casi todo el contexto'],
    perPrompt: ['Costo por instrucción tuya', 'cada mensaje que escribes dispara varias peticiones'],
    dead: ['Peso muerto', 'tokens por petición en cosas que no usaste en el periodo'],
  },
  findings: 'Qué recortar, ordenado por ahorro',
  noFindings: 'No encontré desperdicio que valga la pena recortar.',
  save: 'ahorro', cost: 'cuesta', ofTotal: 'del gasto',
  confidence: { measured: 'medido', estimated: 'estimado', ceiling: 'techo' },
  severity: { high: 'ALTO', medium: 'MEDIO', low: 'BAJO' },
  sections: {
    fixed: 'Contexto fijo: qué viaja en cada petición', byDay: 'Por día', byModel: 'Por modelo', byProject: 'Por proyecto',
    sessions: 'Sesiones más caras', tools: 'Herramientas: lo que pesan sus resultados', agents: 'Subagentes',
  },
  cols: {
    day: 'día', model: 'modelo', project: 'proyecto', session: 'sesión', tool: 'herramienta', type: 'tipo',
    usd: 'USD', pct: '%', requests: 'peticiones', in: 'entrada', out: 'salida', cw: 'caché escrita', cr: 'caché leída',
    sessions: 'sesiones', prompts: 'instr.', maxCtx: 'contexto máx.', compactions: 'compact.', agents: 'de eso, subagentes',
    calls: 'llamadas', resultTokens: 'tokens de resultado', avg: 'promedio', max: 'máximo', runs: 'corridas',
    perRun: 'USD/corrida', bootShare: '% en arrancar', component: 'componente', tokens: 'tokens', share: '% del arranque', perPeriod: 'USD en el periodo',
  },
  fixedKinds: {
    system: 'Prompt de sistema de Claude Code', builtin: 'Herramientas integradas', deferredBuiltin: 'Lista de herramientas integradas diferidas',
    deferredHeader: 'Encabezado de herramientas diferidas', skills: 'Lista de skills', agents: 'Lista de tipos de agente',
    mcpInstructions: 'Instrucciones de servidores MCP', mcpStatus: 'Avisos de estado de MCP', env: 'Entorno', hooks: 'Salida de hooks',
    other: 'Otros', sessionCtx: 'Contexto de sesión (git, fecha…)', mcp: 'MCP', instr: 'Instrucciones',
  },
  unused: 'sin uso', tools: 'herramientas',
  fixedNote: 'Medido en la sesión más reciente; el costo es lo que ese componente te costó en el periodo.',
  fixedMissing: 'Tu versión de Claude Code no guarda el contexto fijo en la transcripción; se muestra lo medido en disco.',
  footer: 'USD = costo equivalente a tarifa pública de la API. Con suscripción no pagas esto, pero es la vara para comparar pesos.',
  assumptions: 'Supuestos',
  assumptionsText: (r) => `Calibración: ${r.metrics.charsPerToken.toFixed(2)} caracteres por token (${r.metrics.calibrated ? 'medida en esta máquina' : 'valor por defecto'}). ` +
    'El ahorro aplica un factor de «alcanzable» a cada desperdicio (ver README).',
  unknownModels: (l) => `Modelos sin precio propio (se usó el de su familia): ${l.join(', ')}.`,
  scanning: 'Leyendo transcripciones', htmlSaved: 'Informe HTML', jsonSaved: 'JSON',
  f: {
    marathon: (d) => ({
      title: 'Sesiones demasiado largas: cada petición arrastra todo lo anterior',
      evidence: `Sesiones que pasaron de ${tok(d.bootTok + 150000)} de contexto: ${int(d.sessions)}. Mediana por petición ${tok(d.ctxMedian)}, el 10 % más pesado ${tok(d.ctxP90)}, máximo ${tok(d.ctxMax)}. Compactaciones: ${int(d.compactions)}.`,
      action: 'Al cerrar un tema, abre sesión nueva o usa /compact en ese momento, en vez de seguir en la misma hasta que compacte sola. Deja lo aprendido en una nota y arranca limpio.',
    }),
    instructions: (d) => ({
      title: 'Instrucciones que se cargan en cada petición y pesan demasiado',
      evidence: d.files.map((f) => `${f.file}: ${tok(f.tok)} (${usd(f.usd)})`).join(' · ') + `. Son ${Math.round((100 * d.tok) / d.bootTok)} % del arranque.`,
      action: 'Deja en el archivo solo lo que sirve en TODAS las sesiones. Lo demás, a notas que se leen bajo demanda: una línea corta por tema, o una búsqueda, en vez del texto completo.',
    }),
    deadMcp: (d) => ({
      title: 'Servidores MCP conectados que no usaste ni una vez',
      evidence: d.servers.map((s) => `${s.name} (${int(s.tools)} herramientas, ${tok(s.tok)})`).join(' · ') + (d.more ? ` · y ${d.more} más` : '') + `. En total ${tok(d.tok)} por petición.`,
      action: 'Desconéctalos o actívalos solo en el proyecto donde hacen falta.',
    }),
    deadSkills: (d) => ({
      title: 'Skills instaladas que no usaste',
      evidence: `${int(d.unused)} de ${int(d.total)} skills no se invocaron; su lista pesa ${tok(d.tok)} en cada petición.`,
      action: 'Desinstala los paquetes de skills que no usas, o actívalos solo por proyecto.',
    }),
    deadAgents: (d) => ({
      title: 'Tipos de agente definidos que no lanzaste',
      evidence: `${int(d.unused)} de ${int(d.total)} tipos de agente sin uso; su lista pesa ${tok(d.tok)} en cada petición.`,
      action: 'Borra o mueve fuera de ~/.claude/agents los que no usas.',
    }),
    cacheBreaks: (d) => ({
      title: 'Caché rota: se volvió a pagar el contexto completo',
      evidence: `${int(d.n)} veces. ${int(d.pause)} por dejar la sesión quieta más de lo que dura la caché, ${int(d.model)} por cambiar de modelo a mitad de sesión, ${int(d.other)} por otra causa (por ejemplo editar CLAUDE.md o cambiar herramientas en plena sesión).`,
      action: 'Si vuelves a una sesión grande después de una pausa larga, es más barato abrir una nueva con un resumen. No cambies de modelo ni de servidores MCP a mitad de sesión.',
    }),
    giant: (d) => ({
      title: 'Resultados de herramienta gigantes que se quedan en el contexto',
      evidence: `${int(d.n)} resultados de más de 10 mil tokens (${tok(d.tok)} en total). Sobre todo: ${d.tools.map((t) => `${t.name} ×${t.n}`).join(', ')}.`,
      action: 'Pide salidas acotadas: límites de líneas al leer, filtrar con grep o head antes de imprimir, y capturas o páginas por partes.',
    }),
    rereads: (d) => ({
      title: 'El mismo archivo leído varias veces en la misma sesión',
      evidence: `${int(d.n)} relecturas (${tok(d.tok)}). Los más repetidos: ${d.files.map((f) => `${f.name} ×${f.n}`).join(', ')}.`,
      action: 'Suele pasar en sesiones largas, cuando lo leído ya quedó muy atrás. Sesiones más cortas lo corrigen solo.',
    }),
    mechanical: (d) => ({
      title: 'Pasos de solo leer y buscar hechos con un modelo caro',
      evidence: `${int(d.n)} de ${int(d.requests)} peticiones fueron solo lecturas o búsquedas, sin texto ni razonamiento visible.`,
      action: 'Delega la exploración (buscar archivos, leer para ubicarse) a un subagente con modelo pequeño; el modelo grande recibe solo la conclusión.',
    }),
    agentBoot: (d) => ({
      title: 'Subagentes que gastan más en arrancar que en trabajar',
      evidence: `${int(d.n)} de ${int(d.runs)} subagentes gastaron más del 60 % de su costo en cargar el contexto fijo.`,
      action: 'Para tareas cortas no lances un subagente: hazlas en la sesión. Si lo lanzas, que sea de un tipo con pocas herramientas.',
    }),
  },
};

const en = {
  ...es,
  lang: 'en',
  subtitle: 'Where your Claude Code tokens go',
  period: (d) => `last ${d} days`,
  verdict: 'Verdict',
  verdictText: (r) => `You spent ${usd(r.totals.usd)} (at API prices) across ${int(r.totals.requests)} requests. ` +
    `About ${Math.round(r.metrics.recoverablePct)}% is recoverable: roughly ${usd(r.metrics.recoverableUsd)}.`,
  noData: 'No usage found in that period. Try --days 90 or --all.',
  score: 'Invent Score',
  scoreHelp: '100 minus the % of spend that is recoverable',
  metrics: 'Invent metrics',
  m: {
    boot: ['Boot weight', 'tokens loaded before your first word'],
    bootUsd: ['Cost to open a session', 'what writing that boot to cache costs'],
    fixedTax: ['Fixed tax', 'of spend goes to re-sending that boot over and over'],
    ctx: ['Context per request', 'median · heaviest 10% · max'],
    cache: ['Cache read', 'of input came from cache (higher is better)'],
    breaks: ['Cache breaks', 'times nearly the whole context was rewritten'],
    perPrompt: ['Cost per prompt', 'each message you type triggers several requests'],
    dead: ['Dead weight', 'tokens per request for things you never used in the period'],
  },
  findings: 'What to cut, ranked by savings',
  noFindings: 'No waste worth cutting was found.',
  save: 'saves', cost: 'costs', ofTotal: 'of spend',
  confidence: { measured: 'measured', estimated: 'estimated', ceiling: 'ceiling' },
  severity: { high: 'HIGH', medium: 'MEDIUM', low: 'LOW' },
  sections: {
    fixed: 'Fixed context: what travels in every request', byDay: 'By day', byModel: 'By model', byProject: 'By project',
    sessions: 'Most expensive sessions', tools: 'Tools: weight of their results', agents: 'Subagents',
  },
  cols: {
    day: 'day', model: 'model', project: 'project', session: 'session', tool: 'tool', type: 'type',
    usd: 'USD', pct: '%', requests: 'requests', in: 'input', out: 'output', cw: 'cache write', cr: 'cache read',
    sessions: 'sessions', prompts: 'prompts', maxCtx: 'max context', compactions: 'compact.', agents: 'of which subagents',
    calls: 'calls', resultTokens: 'result tokens', avg: 'avg', max: 'max', runs: 'runs',
    perRun: 'USD/run', bootShare: '% on boot', component: 'component', tokens: 'tokens', share: '% of boot', perPeriod: 'USD in period',
  },
  fixedKinds: {
    system: 'Claude Code system prompt', builtin: 'Built-in tools', deferredBuiltin: 'Deferred built-in tool list',
    deferredHeader: 'Deferred tools header', skills: 'Skill list', agents: 'Agent type list',
    mcpInstructions: 'MCP server instructions', mcpStatus: 'MCP status notices', env: 'Environment', hooks: 'Hook output',
    other: 'Other', sessionCtx: 'Session context (git, date…)', mcp: 'MCP', instr: 'Instructions',
  },
  unused: 'unused', tools: 'tools',
  fixedNote: 'Measured on the most recent session; cost is what that component cost you over the period.',
  fixedMissing: 'Your Claude Code version does not record fixed context in transcripts; showing what was measured on disk.',
  footer: 'USD = equivalent cost at public API prices. On a subscription you do not pay this, but it is the yardstick for comparing weights.',
  assumptions: 'Assumptions',
  assumptionsText: (r) => `Calibration: ${r.metrics.charsPerToken.toFixed(2)} characters per token (${r.metrics.calibrated ? 'measured on this machine' : 'default value'}). ` +
    'Savings apply an "achievable" factor to each waste (see README).',
  unknownModels: (l) => `Models without their own price (family price used): ${l.join(', ')}.`,
  scanning: 'Reading transcripts', htmlSaved: 'HTML report', jsonSaved: 'JSON',
  f: {
    marathon: (d) => ({
      title: 'Sessions run too long: every request drags everything before it',
      evidence: `Sessions that went past ${tok(d.bootTok + 150000)} of context: ${int(d.sessions)}. Median per request ${tok(d.ctxMedian)}, heaviest 10% ${tok(d.ctxP90)}, max ${tok(d.ctxMax)}. Compactions: ${int(d.compactions)}.`,
      action: 'When a topic is done, start a new session or run /compact right then, instead of riding the same one until it auto-compacts. Save what you learned in a note and start clean.',
    }),
    instructions: (d) => ({
      title: 'Instructions loaded on every request that weigh too much',
      evidence: d.files.map((f) => `${f.file}: ${tok(f.tok)} (${usd(f.usd)})`).join(' · ') + `. That is ${Math.round((100 * d.tok) / d.bootTok)}% of boot.`,
      action: 'Keep only what helps in EVERY session. Move the rest to notes read on demand: one short line per topic, or a search, instead of the full text.',
    }),
    deadMcp: (d) => ({
      title: 'Connected MCP servers you never used',
      evidence: d.servers.map((s) => `${s.name} (${int(s.tools)} tools, ${tok(s.tok)})`).join(' · ') + (d.more ? ` · and ${d.more} more` : '') + `. ${tok(d.tok)} per request in total.`,
      action: 'Disconnect them, or enable them only in the project that needs them.',
    }),
    deadSkills: (d) => ({
      title: 'Installed skills you never used',
      evidence: `${int(d.unused)} of ${int(d.total)} skills were never invoked; their listing weighs ${tok(d.tok)} on every request.`,
      action: 'Uninstall skill packs you do not use, or enable them per project.',
    }),
    deadAgents: (d) => ({
      title: 'Agent types defined but never launched',
      evidence: `${int(d.unused)} of ${int(d.total)} agent types unused; their listing weighs ${tok(d.tok)} on every request.`,
      action: 'Delete the ones you do not use, or move them out of ~/.claude/agents.',
    }),
    cacheBreaks: (d) => ({
      title: 'Broken cache: the full context was paid for again',
      evidence: `${int(d.n)} times. ${int(d.pause)} from leaving the session idle past the cache lifetime, ${int(d.model)} from switching model mid-session, ${int(d.other)} from something else (such as editing CLAUDE.md or changing tools mid-session).`,
      action: 'Coming back to a big session after a long pause costs more than opening a new one with a summary. Do not switch model or MCP servers mid-session.',
    }),
    giant: (d) => ({
      title: 'Giant tool results that stay in context',
      evidence: `${int(d.n)} results over 10k tokens (${tok(d.tok)} total). Mostly: ${d.tools.map((t) => `${t.name} ×${t.n}`).join(', ')}.`,
      action: 'Ask for bounded output: line limits when reading, filter with grep or head before printing, and screenshots or pages in parts.',
    }),
    rereads: (d) => ({
      title: 'Same file read several times in one session',
      evidence: `${int(d.n)} re-reads (${tok(d.tok)}). Most repeated: ${d.files.map((f) => `${f.name} ×${f.n}`).join(', ')}.`,
      action: 'It usually happens in long sessions, once the earlier read is far behind. Shorter sessions fix it on their own.',
    }),
    mechanical: (d) => ({
      title: 'Read-and-search steps done by an expensive model',
      evidence: `${int(d.n)} of ${int(d.requests)} requests were only reads or searches, with no text or visible reasoning.`,
      action: 'Delegate exploration (finding files, reading to get oriented) to a subagent on a small model; the big model gets only the conclusion.',
    }),
    agentBoot: (d) => ({
      title: 'Subagents that spend more on booting than on working',
      evidence: `${int(d.n)} of ${int(d.runs)} subagents spent over 60% of their cost loading fixed context.`,
      action: 'For short tasks do not launch a subagent: do them in the session. If you do, pick a type with few tools.',
    }),
  },
};

export function texts(lang) {
  return lang === 'en' ? en : es;
}
export function detectLang() {
  const l = (process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || '').toLowerCase();
  return l.startsWith('es') ? 'es' : l ? 'en' : 'es';
}
export function fixedName(T, item) {
  if (item.kind === 'instr') return item.name;
  if (item.kind === 'mcp') return `MCP · ${item.name}`;
  return T.fixedKinds[item.kind] || item.kind;
}
