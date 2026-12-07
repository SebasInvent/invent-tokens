// Formato de números para el informe.
let K = " mil";
export function setLang(lang) { K = lang === "en" ? "k" : " mil"; }
export function usd(n) {
  if (!Number.isFinite(n)) return '$0';
  if (Math.abs(n) >= 1000) return '$' + Math.round(n).toLocaleString('en-US');
  if (Math.abs(n) >= 100) return '$' + n.toFixed(0);
  return '$' + n.toFixed(2);
}
export function tok(n) {
  n = Math.round(n || 0);
  if (n >= 1e9) return (n / 1e9).toFixed(2) + ' B';
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + ' M';
  if (n >= 1e4) return Math.round(n / 1e3) + K;
  if (n >= 1e3) return (n / 1e3).toFixed(1) + K;
  return String(n);
}
export function int(n) {
  return Math.round(n || 0).toLocaleString('en-US');
}
export function pct(n, d = 0) {
  return (n || 0).toFixed(d) + ' %';
}
export function bar(fraction, width = 20) {
  const f = Math.max(0, Math.min(1, fraction || 0));
  const full = Math.round(f * width);
  return '█'.repeat(full) + '░'.repeat(width - full);
}
