// Small dependency-free SVG charts. Tapping a mark shows its value in the nearest .chart-tip;
// marks with data-act/data-id also trigger view actions (e.g. open a category's transactions).
import { fmt } from './money.js';
import { esc } from './ui.js';

const attrs = (o) => Object.entries(o).filter(([, v]) => v != null).map(([k, v]) => `${k}="${esc(v)}"`).join(' ');

export function donut(data, { center = '', sub = '', act = null, thickness = 22 } = {}) {
  const total = data.reduce((t, d) => t + Math.max(0, d.value), 0);
  const R = 80, r = R - thickness, cx = 90, cy = 90;
  let a0 = -Math.PI / 2;
  const segs = [];
  if (total <= 0) segs.push(`<circle cx="${cx}" cy="${cy}" r="${R - thickness / 2}" fill="none" stroke="var(--card2)" stroke-width="${thickness}"/>`);
  else for (const d of data) {
    if (d.value <= 0) continue;
    const frac = d.value / total;
    const a1 = a0 + frac * Math.PI * 2;
    const tip = `${d.label}: ${fmt(d.value)} (${(frac * 100).toFixed(1)}%)`;
    const common = attrs({ fill: d.color, 'data-tip': tip, 'data-act': act, 'data-id': d.id });
    if (frac > 0.9999) segs.push(`<path d="M${cx} ${cy - R}A${R} ${R} 0 1 1 ${cx - 0.01} ${cy - R}L${cx - 0.01} ${cy - r}A${r} ${r} 0 1 0 ${cx} ${cy - r}Z" ${common}/>`);
    else {
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const p = (ang, rad) => `${(cx + rad * Math.cos(ang)).toFixed(2)} ${(cy + rad * Math.sin(ang)).toFixed(2)}`;
      segs.push(`<path d="M${p(a0, R)}A${R} ${R} 0 ${large} 1 ${p(a1, R)}L${p(a1, r)}A${r} ${r} 0 ${large} 0 ${p(a0, r)}Z" ${common} stroke="var(--card)" stroke-width="1.5"/>`);
    }
    a0 = a1;
  }
  return `<svg class="chart" viewBox="0 0 180 180" role="img" aria-label="Donut chart">${segs.join('')}
    <text x="90" y="${sub ? 88 : 95}" text-anchor="middle" style="font-size:17px;font-weight:700;fill:var(--text)">${esc(center)}</text>
    ${sub ? `<text x="90" y="106" text-anchor="middle" style="font-size:10.5px">${esc(sub)}</text>` : ''}</svg>`;
}

/** points: [{label, value, color?, tip?, id?}] ; opts: {height, act, line (budget reference), labelEvery} */
export function bars(points, { height = 160, act = null, line = null, labelEvery = 0, color = 'var(--accent)', negColor = 'var(--danger)' } = {}) {
  const W = 320, H = height, top = 10, bottom = 20, left = 4;
  const max = Math.max(1, ...points.map((p) => Math.abs(p.value)), line || 0);
  const n = Math.max(1, points.length);
  const bw = (W - left) / n;
  const every = labelEvery || Math.ceil(n / 8);
  const y = (v) => top + (H - top - bottom) * (1 - v / max);
  const parts = [];
  parts.push(`<line class="grid-l" x1="0" x2="${W}" y1="${H - bottom}" y2="${H - bottom}"/>`);
  points.forEach((p, i) => {
    const v = Math.max(0, p.value);
    const x = left + i * bw + bw * 0.15;
    const h = Math.max(v > 0 ? 2 : 0, H - bottom - y(v));
    parts.push(`<rect x="${x.toFixed(1)}" y="${(H - bottom - h).toFixed(1)}" width="${(bw * 0.7).toFixed(1)}" height="${h.toFixed(1)}" rx="3" ${attrs({ fill: p.color || (p.value < 0 ? negColor : color), 'data-tip': p.tip || `${p.label}: ${fmt(p.value)}`, 'data-act': act, 'data-id': p.id })}/>`);
    if (i % every === 0) parts.push(`<text x="${(left + i * bw + bw / 2).toFixed(1)}" y="${H - 5}" text-anchor="middle">${esc(p.label)}</text>`);
  });
  if (line) parts.push(`<line x1="0" x2="${W}" y1="${y(line)}" y2="${y(line)}" stroke="var(--warn)" stroke-dasharray="4 3" stroke-width="1.5"/><text x="${W}" y="${y(line) - 3}" text-anchor="end">${esc(fmt(line, { noCents: true }))}</text>`);
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="height:${H}px">${parts.join('')}</svg>`;
}

/** series: [{name, color, dashed, points:[{x:label, y:cents, tip?}]}] (all same length) */
export function lines(series, { height = 170, zero = true, labelEvery = 0 } = {}) {
  const W = 320, H = height, top = 12, bottom = 20, left = 2, right = 2;
  const all = series.flatMap((s) => s.points.map((p) => p.y));
  let min = Math.min(0, ...all), max = Math.max(1, ...all);
  if (max === min) max = min + 1;
  const n = Math.max(2, series[0]?.points.length || 2);
  const x = (i) => left + (i * (W - left - right)) / (n - 1);
  const y = (v) => top + (H - top - bottom) * (1 - (v - min) / (max - min));
  const out = [];
  if (zero && min < 0) out.push(`<line x1="0" x2="${W}" y1="${y(0)}" y2="${y(0)}" stroke="var(--danger)" stroke-width="1" stroke-dasharray="3 3"/>`);
  out.push(`<line class="grid-l" x1="0" x2="${W}" y1="${H - bottom}" y2="${H - bottom}"/>`);
  out.push(`<text x="2" y="${top + 2}" >${esc(fmt(max, { compact: true }))}</text>`);
  if (min < 0) out.push(`<text x="2" y="${H - bottom - 3}">${esc(fmt(min, { compact: true }))}</text>`);
  const every = labelEvery || Math.ceil(n / 6);
  (series[0]?.points || []).forEach((p, i) => { if (i % every === 0) out.push(`<text x="${x(i)}" y="${H - 5}" text-anchor="${i === 0 ? 'start' : 'middle'}">${esc(p.x)}</text>`); });
  for (const s of series) {
    const d = s.points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.y).toFixed(1)}`).join('');
    out.push(`<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2.2" ${s.dashed ? 'stroke-dasharray="5 4"' : ''} stroke-linejoin="round"/>`);
    s.points.forEach((p, i) => out.push(`<circle cx="${x(i).toFixed(1)}" cy="${y(p.y).toFixed(1)}" r="9" fill="transparent" data-tip="${esc(p.tip || `${s.name} · ${p.x}: ${fmt(p.y)}`)}"/>`));
  }
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" style="height:${H}px">${out.join('')}</svg>`;
}

export const chartBox = (svg, hint = 'Tap the chart for details') => `<div class="chart-box">${svg}<div class="chart-tip">${esc(hint)}</div></div>`;
