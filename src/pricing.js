// Precios por millón de tokens (USD), tarifa pública de la API de Anthropic.
// Fuente: tabla de modelos de Anthropic consultada el 2026-11-03.
// Se pueden sobrescribir con --prices <archivo.json> (mismo formato que PRICES).
//
// in    = entrada sin caché
// out   = salida
// read  = lectura de caché
// La escritura de caché se deriva: 1,25 × in (5 min) y 2 × in (1 hora).

export const PRICES = {
  'claude-fable-5-2': { in: 8, out: 40, read: 0.2 },
  'claude-mythos-5-2': { in: 8, out: 40, read: 0.2 },
  'claude-fable-5-1': { in: 10, out: 50, read: 1 },
  'claude-fable-5': { in: 10, out: 50, read: 1 },
  'claude-opus-5-5': { in: 4, out: 20, read: 0.2 },
  'claude-opus-5': { in: 5, out: 25, read: 0.5 },
  'claude-opus-4-8': { in: 5, out: 25, read: 0.5 },
  'claude-opus-4-7': { in: 5, out: 25, read: 0.5 },
  'claude-opus-4-6': { in: 5, out: 25, read: 0.5 },
  'claude-opus-4-5': { in: 5, out: 25, read: 0.5 },
  'claude-opus-4-1': { in: 15, out: 75, read: 1.5 },
  'claude-opus-4': { in: 15, out: 75, read: 1.5 },
  'claude-sonnet-5-5': { in: 2, out: 10, read: 0.1 },
  'claude-sonnet-5': { in: 2, out: 10, read: 0.2 },
  'claude-sonnet-4-6': { in: 3, out: 15, read: 0.3 },
  'claude-sonnet-4-5': { in: 3, out: 15, read: 0.3 },
  'claude-sonnet-4': { in: 3, out: 15, read: 0.3 },
  'claude-3-7-sonnet': { in: 3, out: 15, read: 0.3 },
  'claude-3-5-sonnet': { in: 3, out: 15, read: 0.3 },
  'claude-haiku-5-5': { in: 0.1, out: 0.5, read: 0.01 },
  'claude-haiku-4-5': { in: 1, out: 5, read: 0.1 },
  'claude-3-5-haiku': { in: 0.8, out: 4, read: 0.08 },
};

// Si aparece un modelo que no está en la tabla, se usa el de su familia.
const FAMILY_FALLBACK = [
  ['fable', 'claude-fable-5-2'],
  ['mythos', 'claude-mythos-5-2'],
  ['opus', 'claude-opus-5-5'],
  ['sonnet', 'claude-sonnet-5-5'],
  ['haiku', 'claude-haiku-5-5'],
];

export const WRITE_5M = 1.25;
export const WRITE_1H = 2;

export function makePricer(overrides = {}) {
  const table = { ...PRICES, ...overrides };
  const keys = Object.keys(table).sort((a, b) => b.length - a.length);
  const memo = new Map();
  const unknown = new Set();

  function priceOf(model) {
    if (memo.has(model)) return memo.get(model);
    let p = null;
    const m = String(model || '').toLowerCase();
    for (const k of keys) {
      if (m.startsWith(k)) { p = table[k]; break; }
    }
    if (!p) {
      for (const [fam, k] of FAMILY_FALLBACK) {
        if (m.includes(fam)) { p = table[k]; unknown.add(model); break; }
      }
    }
    if (!p) { p = null; if (model) unknown.add(model); }
    memo.set(model, p);
    return p;
  }

  // Costo en USD de la parte de entrada de una petición (todo menos la salida).
  function inputSide(model, u) {
    const p = priceOf(model);
    if (!p) return 0;
    return (u.in * p.in + u.cw5 * p.in * WRITE_5M + u.cw1 * p.in * WRITE_1H + u.cr * p.read) / 1e6;
  }
  function outputSide(model, u) {
    const p = priceOf(model);
    if (!p) return 0;
    return (u.out * p.out) / 1e6;
  }
  function cost(model, u) {
    return inputSide(model, u) + outputSide(model, u);
  }
  // El modelo vigente más barato de la tabla: referencia para «trabajo mecánico».
  function cheapest() {
    return table['claude-haiku-5-5'] || Object.values(table).sort((a, b) => a.in - b.in)[0];
  }
  return { priceOf, inputSide, outputSide, cost, cheapest, unknown };
}
