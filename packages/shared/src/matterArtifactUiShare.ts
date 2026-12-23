export const uiShareStyles = `
:root{
  --ui-bg:#ffffff;--ui-surface:#ffffff;--ui-subtle:#f6f6f8;--ui-line:rgba(24,24,27,.10);
  --ui-ink:#18181b;--ui-muted:#63636b;--ui-accent:#3478f6;--ui-accent-fg:#ffffff;
  --ui-success:#1f8a4c;--ui-success-bg:rgba(31,138,76,.10);
  --ui-warning:#b45309;--ui-warning-bg:rgba(180,83,9,.10);
  --ui-danger:#d9383e;--ui-danger-bg:rgba(217,56,62,.10);
  --ui-info:#2563eb;--ui-info-bg:rgba(37,99,235,.10);
  --ui-c1:#3478f6;--ui-c2:#2f9e5a;--ui-c3:#c7782a;--ui-c4:#8b5cf6;--ui-c5:#e5484d;--ui-c6:#0891b2;
}
@media(prefers-color-scheme:dark){
  :root{
    --ui-bg:#141415;--ui-surface:#1a1a1d;--ui-subtle:#222226;--ui-line:rgba(255,255,255,.10);
    --ui-ink:#f4f4f6;--ui-muted:#9a9aa3;--ui-accent:#5294ff;--ui-accent-fg:#0b1220;
    --ui-success:#4ade80;--ui-success-bg:rgba(74,222,128,.14);
    --ui-warning:#fbbf24;--ui-warning-bg:rgba(251,191,36,.14);
    --ui-danger:#f87171;--ui-danger-bg:rgba(248,113,113,.15);
    --ui-info:#60a5fa;--ui-info-bg:rgba(96,165,250,.15);
    --ui-c1:#5294ff;--ui-c2:#4ade80;--ui-c3:#fbbf24;--ui-c4:#a78bfa;--ui-c5:#f87171;--ui-c6:#22d3ee;
  }
}
main.ui-stage{max-width:1040px;margin:clamp(20px,4vw,44px) auto 80px;padding:0 clamp(14px,3vw,28px)}
.jr-page{display:flex;flex-direction:column;gap:20px}
.jr-page-head{display:flex;flex-direction:column;gap:6px;padding-bottom:14px;border-bottom:1px solid var(--ui-line)}
.jr-page-title-row{display:flex;flex-wrap:wrap;align-items:center;gap:10px}
.jr-page-title{margin:0;font-size:clamp(22px,3vw,28px);font-weight:650;letter-spacing:-.03em;line-height:1.2}
.jr-page-sub{margin:0;font-size:14px;color:var(--ui-muted)}
.jr-section{display:flex;flex-direction:column;gap:12px}
.jr-section-head{display:flex;flex-direction:column;gap:2px}
.jr-section-title{margin:0;font-size:16px;font-weight:600;letter-spacing:-.015em}
.jr-section-desc{margin:0;font-size:13px;color:var(--ui-muted)}
.jr-stack{display:flex;flex-direction:column;gap:12px}
.jr-stack.jr-row{flex-direction:row;align-items:center}
.jr-stack.jr-wrap{flex-wrap:wrap}
.jr-gap-xs{gap:6px}.jr-gap-sm{gap:10px}.jr-gap-md{gap:16px}.jr-gap-lg{gap:24px}
.jr-align-start{align-items:flex-start}.jr-align-center{align-items:center}.jr-align-end{align-items:flex-end}.jr-align-stretch{align-items:stretch}
.jr-justify-start{justify-content:flex-start}.jr-justify-center{justify-content:center}.jr-justify-end{justify-content:flex-end}.jr-justify-between{justify-content:space-between}
.jr-grid{display:grid;gap:14px;grid-template-columns:1fr}
@media(min-width:640px){.jr-cols-2,.jr-cols-3,.jr-cols-4{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(min-width:900px){.jr-cols-3{grid-template-columns:repeat(3,minmax(0,1fr))}.jr-cols-4{grid-template-columns:repeat(4,minmax(0,1fr))}}
.jr-card{background:var(--ui-surface);border:1px solid var(--ui-line);border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:12px;min-width:0}
.jr-card.jr-pad-sm{padding:12px}.jr-card.jr-pad-lg{padding:20px}
.jr-card-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}
.jr-card-title{margin:0;font-size:14.5px;font-weight:600;line-height:1.35}
.jr-card-desc{margin:2px 0 0;font-size:12.5px;color:var(--ui-muted)}
.jr-metric{background:var(--ui-surface);border:1px solid var(--ui-line);border-radius:12px;padding:14px 16px;display:flex;flex-direction:column;gap:4px;min-width:0}
.jr-metric-label{font-size:12px;font-weight:500;color:var(--ui-muted)}
.jr-metric-val-row{display:flex;align-items:baseline;justify-content:space-between;gap:8px;flex-wrap:wrap}
.jr-metric-val{font-size:24px;font-weight:650;letter-spacing:-.03em;font-variant-numeric:tabular-nums}
.jr-metric-delta{font-size:12px;font-weight:600;font-variant-numeric:tabular-nums;padding:2px 7px;border-radius:999px}
.jr-trend-up{color:var(--ui-success);background:var(--ui-success-bg)}
.jr-trend-down{color:var(--ui-danger);background:var(--ui-danger-bg)}
.jr-trend-flat{color:var(--ui-muted);background:var(--ui-subtle)}
.jr-metric-helper{font-size:12px;color:var(--ui-muted)}
.jr-badge{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:6px;font-size:11.5px;font-weight:550;line-height:1.4;white-space:nowrap;border:1px solid transparent}
.jr-badge-default{background:var(--ui-ink);color:var(--ui-bg)}
.jr-badge-secondary{background:var(--ui-subtle);color:var(--ui-ink)}
.jr-badge-outline{background:transparent;border-color:var(--ui-line);color:var(--ui-ink)}
.jr-badge-info{background:var(--ui-info-bg);color:var(--ui-info)}
.jr-badge-success{background:var(--ui-success-bg);color:var(--ui-success)}
.jr-badge-warning{background:var(--ui-warning-bg);color:var(--ui-warning)}
.jr-badge-error,.jr-badge-destructive{background:var(--ui-danger-bg);color:var(--ui-danger)}
.jr-tabs{display:flex;flex-direction:column;gap:14px}
.jr-tablist{display:inline-flex;flex-wrap:wrap;gap:4px;padding:4px;background:var(--ui-subtle);border:1px solid var(--ui-line);border-radius:10px;align-self:flex-start}
.jr-tab{border:0;background:transparent;color:var(--ui-muted);font:500 13px/1.2 inherit;padding:6px 12px;border-radius:7px;cursor:pointer;display:inline-flex;align-items:center;gap:6px}
.jr-tab[aria-selected="true"]{background:var(--ui-surface);color:var(--ui-ink);box-shadow:0 1px 2px rgba(0,0,0,.08)}
.jr-divider{display:flex;align-items:center;gap:10px;color:var(--ui-muted);font-size:12px}
.jr-divider::before,.jr-divider::after{content:"";flex:1;height:1px;background:var(--ui-line)}
.jr-divider.jr-plain::after{display:none}
.jr-table-wrap{overflow:auto;border:1px solid var(--ui-line);border-radius:10px;background:var(--ui-surface)}
.jr-table{width:100%;border-collapse:collapse;font-size:13px;font-variant-numeric:tabular-nums}
.jr-table th,.jr-table td{padding:9px 12px;border-bottom:1px solid var(--ui-line);text-align:left;vertical-align:middle}
.jr-table.jr-compact th,.jr-table.jr-compact td{padding:6px 10px}
.jr-table th{background:var(--ui-subtle);font-weight:600;color:var(--ui-muted);white-space:nowrap}
.jr-table tbody tr:last-child td{border-bottom:0}
.jr-table .jr-right{text-align:right}.jr-table .jr-center{text-align:center}
.jr-sort-btn{border:0;background:transparent;color:inherit;font:inherit;padding:0;cursor:pointer;display:inline-flex;align-items:center;gap:4px}
.jr-table-empty{padding:24px 12px;text-align:center;color:var(--ui-muted)}
.jr-kv{display:grid;gap:8px;grid-template-columns:1fr}
@media(min-width:640px){.jr-kv-2{grid-template-columns:repeat(2,minmax(0,1fr))}}
.jr-kv-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 12px;border-radius:8px;background:var(--ui-subtle)}
.jr-kv-label{font-size:12.5px;color:var(--ui-muted)}
.jr-kv-val{font-size:13.5px;font-weight:600;font-variant-numeric:tabular-nums;display:inline-flex;align-items:center;gap:6px}
.jr-progress{display:flex;flex-direction:column;gap:6px}
.jr-progress-head{display:flex;justify-content:space-between;gap:8px;font-size:12.5px}
.jr-progress-val{font-variant-numeric:tabular-nums;color:var(--ui-muted)}
.jr-progress-svg{display:block;width:100%;height:8px;border-radius:999px;overflow:hidden}
.jr-callout{padding:12px 14px;border-radius:10px;border:1px solid var(--ui-line);display:flex;flex-direction:column;gap:3px;font-size:13.5px}
.jr-callout-info{background:var(--ui-info-bg);border-color:var(--ui-info)}
.jr-callout-success{background:var(--ui-success-bg);border-color:var(--ui-success)}
.jr-callout-warning{background:var(--ui-warning-bg);border-color:var(--ui-warning)}
.jr-callout-destructive{background:var(--ui-danger-bg);border-color:var(--ui-danger)}
.jr-callout-title{font-weight:600}
.jr-field{display:flex;flex-direction:column;gap:6px;min-width:0}
.jr-label{font-size:12.5px;font-weight:550;color:var(--ui-ink)}
.jr-input,.jr-select{height:34px;padding:0 11px;border-radius:8px;border:1px solid var(--ui-line);background:var(--ui-surface);color:var(--ui-ink);font:13.5px/1.2 inherit}
.jr-toggle{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 12px;border:1px solid var(--ui-line);border-radius:10px;background:var(--ui-surface);cursor:pointer}
.jr-toggle input{width:16px;height:16px;accent-color:var(--ui-accent)}
.jr-slider-row{display:flex;align-items:center;gap:10px}
.jr-slider-row input{flex:1;accent-color:var(--ui-accent)}
.jr-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:34px;padding:0 13px;border-radius:8px;border:1px solid var(--ui-line);background:var(--ui-surface);color:var(--ui-ink);font:500 13px/1 inherit;cursor:pointer}
.jr-btn-sm{height:28px;padding:0 10px;font-size:12px}
.jr-btn-default{background:var(--ui-accent);color:var(--ui-accent-fg);border-color:transparent}
.jr-btn-secondary{background:var(--ui-subtle);border-color:transparent}
.jr-btn-ghost{background:transparent;border-color:transparent}
.jr-btn-destructive{background:var(--ui-danger);color:#fff;border-color:transparent}
.jr-btn:disabled{opacity:.5;cursor:not-allowed}
.jr-heading{margin:0;font-weight:650;letter-spacing:-.02em;line-height:1.25}
.jr-h1{font-size:24px}.jr-h2{font-size:19px}.jr-h3{font-size:16px}.jr-h4{font-size:14px}
.jr-text{margin:0;font-size:14px;line-height:1.6}
.jr-text-muted{color:var(--ui-muted);font-size:13px}
.jr-text-lead{font-size:16px;color:var(--ui-muted)}
.jr-text-mono{font-family:ui-monospace,"SFMono-Regular",Consolas,monospace;font-size:12.5px}
.jr-link{display:inline-flex;align-items:center;gap:6px;color:var(--ui-accent);font-weight:500;text-decoration:none;font-size:13.5px}
.jr-link:hover{text-decoration:underline}
.jr-list{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:8px}
.jr-list-item{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding:8px 10px;border-radius:8px;background:var(--ui-subtle);font-size:13.5px}
.jr-timeline{display:flex;gap:12px;padding:8px 0;border-bottom:1px solid var(--ui-line)}
.jr-timeline:last-child{border-bottom:0}
.jr-timeline-dot{width:10px;height:10px;border-radius:999px;margin-top:6px;flex:none;background:var(--ui-muted)}
.jr-timeline-done{background:var(--ui-success)}.jr-timeline-active{background:var(--ui-accent)}
.jr-chart-svg{display:block;width:100%;height:auto}
.jr-legend{display:flex;flex-wrap:wrap;gap:12px;font-size:12px;color:var(--ui-muted)}
.jr-legend-item{display:inline-flex;align-items:center;gap:6px}
.jr-legend-swatch{width:10px;height:10px;border-radius:3px;flex:none}
`;

export const uiShareScript = `
(() => {
  const dataEl = document.getElementById('matter-ui-spec');
  const rootEl = document.getElementById('matter-ui-root');
  if (!dataEl || !rootEl) return;
  let spec;
  try { spec = JSON.parse(dataEl.textContent || '{}'); } catch { return; }
  const initialState = structuredClone(spec.state || {});
  const state = structuredClone(initialState);
  const localTabs = new Map();
  const tableSorts = new Map();
  const PALETTE = ['var(--ui-c1)','var(--ui-c2)','var(--ui-c3)','var(--ui-c4)','var(--ui-c5)','var(--ui-c6)'];
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const CLASSES = new Set(${JSON.stringify([...new Set(uiShareStyles.match(/(?<=\.)jr-[\w-]+/g))])});

  const getPath = (obj, path) => {
    if (!path || typeof path !== 'string') return undefined;
    const parts = path.replace(/^\\//, '').split('/').filter(Boolean);
    let cur = obj;
    for (const p of parts) {
      if (cur == null || typeof cur !== 'object') return undefined;
      cur = cur[p];
    }
    return cur;
  };
  const setPath = (obj, path, value) => {
    if (!path || typeof path !== 'string') return;
    const parts = path.replace(/^\\//, '').split('/').filter(Boolean);
    if (!parts.length) return;
    let cur = obj;
    for (let i = 0; i < parts.length - 1; i++) {
      const k = parts[i];
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') return;
      if (cur[k] == null || typeof cur[k] !== 'object') cur[k] = {};
      cur = cur[k];
    }
    const last = parts[parts.length - 1];
    if (last === '__proto__' || last === 'constructor' || last === 'prototype') return;
    cur[last] = value;
  };

  const evalCond = (cond, ctx) => {
    if (cond === undefined || cond === true) return true;
    if (cond === false) return false;
    if (Array.isArray(cond)) return cond.every((c) => evalCond(c, ctx));
    if (typeof cond !== 'object' || !cond) return true;
    if ('$and' in cond) return Array.isArray(cond.$and) && cond.$and.every((c) => evalCond(c, ctx));
    if ('$or' in cond) return Array.isArray(cond.$or) && cond.$or.some((c) => evalCond(c, ctx));
    let val;
    if ('$state' in cond) val = getPath(state, cond.$state);
    else if ('$item' in cond) val = cond.$item ? getPath(ctx.item, cond.$item) : ctx.item;
    else if ('$index' in cond) val = ctx.index;
    else return true;
    if ('eq' in cond) return val === cond.eq;
    if ('neq' in cond) return val !== cond.neq;
    if ('gt' in cond) return Number(val) > Number(cond.gt);
    if ('gte' in cond) return Number(val) >= Number(cond.gte);
    if ('lt' in cond) return Number(val) < Number(cond.lt);
    if ('lte' in cond) return Number(val) <= Number(cond.lte);
    if (cond.not) return !val;
    return Boolean(val);
  };

  const resolveVal = (v, ctx) => {
    if (v == null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map((x) => resolveVal(x, ctx));
    if ('$state' in v) return getPath(state, v.$state);
    if ('$bindState' in v) return getPath(state, v.$bindState);
    if ('$item' in v) return v.$item ? getPath(ctx.item, v.$item) : ctx.item;
    if ('$bindItem' in v) return v.$bindItem ? getPath(ctx.item, v.$bindItem) : ctx.item;
    if ('$index' in v) return ctx.index;
    if ('$template' in v && typeof v.$template === 'string') {
      return v.$template.replace(/\\$\\{([^}]+)\\}/g, (_, ref) => {
        const res = ref.startsWith('/') ? getPath(state, ref) : getPath(ctx.item, ref) ?? getPath(state, '/' + ref);
        return res == null ? '' : String(res);
      });
    }
    if ('$cond' in v) return resolveVal(evalCond(v.$cond, ctx) ? v.$then : v.$else, ctx);
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = resolveVal(val, ctx);
    return out;
  };

  const getBindPath = (raw, ctx) => {
    if (!raw || typeof raw !== 'object') return null;
    if (typeof raw.$bindState === 'string') return raw.$bindState;
    if (typeof raw.$bindItem === 'string' && ctx.basePath) {
      return raw.$bindItem ? ctx.basePath + '/' + raw.$bindItem : ctx.basePath;
    }
    return null;
  };

  const runAction = (binding, ctx) => {
    const list = Array.isArray(binding) ? binding : [binding];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const p = resolveVal(item.params || {}, ctx);
      if (item.action === 'setState' && typeof p.statePath === 'string') {
        setPath(state, p.statePath, p.value);
      } else if (item.action === 'toggleState' && typeof p.statePath === 'string') {
        setPath(state, p.statePath, !getPath(state, p.statePath));
      } else if (item.action === 'resetState') {
        if (typeof p.statePath === 'string') setPath(state, p.statePath, structuredClone(getPath(initialState, p.statePath)));
        else {
          for (const k of Object.keys(state)) delete state[k];
          Object.assign(state, structuredClone(initialState));
        }
      } else if (item.action === 'pushState' && typeof p.statePath === 'string') {
        const arr = getPath(state, p.statePath);
        setPath(state, p.statePath, Array.isArray(arr) ? [...arr, p.value] : [p.value]);
      } else if (item.action === 'removeState' && typeof p.statePath === 'string') {
        const arr = getPath(state, p.statePath);
        if (Array.isArray(arr)) setPath(state, p.statePath, arr.filter((_, i) => i !== Number(p.index)));
      }
    }
    render();
  };

  // A variant ends up in a class. Only ones the style sheet knows get there, so nothing here can
  // take the look of what Matter puts around it.
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    const known = (cls || '').split(' ').filter((name) => CLASSES.has(name));
    if (known.length) n.className = known.join(' ');
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  };
  const svgEl = (tag, attrs) => {
    const n = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, String(v));
    return n;
  };
  const isSafeUrl = (u) => {
    try { const p = new URL(String(u)); return p.protocol === 'https:' || p.protocol === 'http:'; } catch { return false; }
  };

  const renderBadge = (label, variant) => el('span', 'jr-badge jr-badge-' + (variant || 'secondary'), label);

  const renderChart = (type, p) => {
    const card = el('div', 'jr-card');
    if (p.title || p.description) {
      const h = el('div', 'jr-card-head');
      const g = el('div');
      if (p.title) g.append(el('h3', 'jr-card-title', p.title));
      if (p.description) g.append(el('p', 'jr-card-desc', p.description));
      h.append(g);
      card.append(h);
    }
    const W = 560;
    const H = Math.min(360, Math.max(160, Number(p.height) || 220));
    const svg = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'jr-chart-svg', role: 'img', 'aria-label': p.title || type });
    if (type === 'PieChart') {
      const data = Array.isArray(p.data) ? p.data : [];
      const total = data.reduce((s, d) => s + Math.max(0, Number(d.value) || 0), 0) || 1;
      const cx = W / 2, cy = H / 2, r = Math.min(W, H) * 0.38, ir = p.donut ? r * 0.55 : 0;
      let angle = -Math.PI / 2;
      data.forEach((d, i) => {
        const v = Math.max(0, Number(d.value) || 0);
        const sweep = (v / total) * Math.PI * 2;
        const a1 = angle, a2 = angle + sweep;
        angle = a2;
        const large = sweep > Math.PI ? 1 : 0;
        const x1 = cx + r * Math.cos(a1), y1 = cy + r * Math.sin(a1);
        const x2 = cx + r * Math.cos(a2), y2 = cy + r * Math.sin(a2);
        const path = ir > 0
          ? 'M ' + x1 + ' ' + y1 + ' A ' + r + ' ' + r + ' 0 ' + large + ' 1 ' + x2 + ' ' + y2 + ' L ' + (cx + ir * Math.cos(a2)) + ' ' + (cy + ir * Math.sin(a2)) + ' A ' + ir + ' ' + ir + ' 0 ' + large + ' 0 ' + (cx + ir * Math.cos(a1)) + ' ' + (cy + ir * Math.sin(a1)) + ' Z'
          : 'M ' + cx + ' ' + cy + ' L ' + x1 + ' ' + y1 + ' A ' + r + ' ' + r + ' 0 ' + large + ' 1 ' + x2 + ' ' + y2 + ' Z';
        svg.append(svgEl('path', { d: path, fill: d.color || PALETTE[i % PALETTE.length] }));
      });
      card.append(svg);
      if (p.showLegend !== false && data.length) {
        const leg = el('div', 'jr-legend');
        data.forEach((d, i) => {
          const item = el('span', 'jr-legend-item');
          const sw = svgEl('svg', { width: 10, height: 10, viewBox: '0 0 10 10' });
          sw.append(svgEl('rect', { width: 10, height: 10, rx: 2, fill: d.color || PALETTE[i % PALETTE.length] }));
          item.append(sw, el('span', '', d.name + ' (' + d.value + ')'));
          leg.append(item);
        });
        card.append(leg);
      }
      return card;
    }
    const data = Array.isArray(p.data) ? p.data : [];
    const series = Array.isArray(p.series) ? p.series : [];
    const padL = 44, padR = 16, padT = 14, padB = 30;
    const cw = W - padL - padR, ch = H - padT - padB;
    let maxVal = 0;
    for (const d of data) {
      if (p.stacked && (type === 'BarChart' || type === 'AreaChart')) {
        const sum = series.reduce((s, sr) => s + Math.max(0, Number(d[sr.key]) || 0), 0);
        if (sum > maxVal) maxVal = sum;
      } else {
        for (const sr of series) {
          const v = Number(d[sr.key]) || 0;
          if (v > maxVal) maxVal = v;
        }
      }
    }
    if (maxVal <= 0) maxVal = 1;
    for (let t = 0; t <= 4; t++) {
      const y = padT + ch - (ch * t) / 4;
      if (p.showGrid !== false) svg.append(svgEl('line', { x1: padL, y1: y, x2: W - padR, y2: y, stroke: 'var(--ui-line)', 'stroke-width': 1 }));
      const lbl = svgEl('text', { x: padL - 6, y: y + 4, 'text-anchor': 'end', fill: 'var(--ui-muted)', 'font-size': 10 });
      lbl.textContent = String(Math.round((maxVal * t) / 4));
      svg.append(lbl);
    }
    const n = Math.max(1, data.length);
    const step = cw / n;
    data.forEach((d, idx) => {
      const xCenter = padL + step * idx + step / 2;
      const xl = svgEl('text', { x: xCenter, y: H - 8, 'text-anchor': 'middle', fill: 'var(--ui-muted)', 'font-size': 10 });
      xl.textContent = String(d[p.xKey] ?? '');
      svg.append(xl);
      if (type === 'BarChart') {
        const bw = Math.max(6, (step * 0.68) / (p.stacked ? 1 : Math.max(1, series.length)));
        let acc = 0;
        series.forEach((sr, si) => {
          const v = Math.max(0, Number(d[sr.key]) || 0);
          const bh = (v / maxVal) * ch;
          const x = p.stacked ? xCenter - bw / 2 : xCenter - (bw * series.length) / 2 + si * bw;
          const y = padT + ch - bh - (p.stacked ? (acc / maxVal) * ch : 0);
          acc += v;
          svg.append(svgEl('rect', { x, y, width: Math.max(2, bw - 2), height: bh, rx: 3, fill: sr.color || PALETTE[si % PALETTE.length] }));
        });
      }
    });
    if (type === 'LineChart' || type === 'AreaChart') {
      series.forEach((sr, si) => {
        const pts = data.map((d, idx) => {
          const x = padL + (data.length === 1 ? cw / 2 : (cw * idx) / (data.length - 1));
          const y = padT + ch - ((Math.max(0, Number(d[sr.key]) || 0)) / maxVal) * ch;
          return [x, y];
        });
        if (!pts.length) return;
        const lineD = pts.map(([x, y], i) => (i === 0 ? 'M ' : 'L ') + x + ' ' + y).join(' ');
        const color = sr.color || PALETTE[si % PALETTE.length];
        if (type === 'AreaChart') {
          const areaD = lineD + ' L ' + pts[pts.length - 1][0] + ' ' + (padT + ch) + ' L ' + pts[0][0] + ' ' + (padT + ch) + ' Z';
          svg.append(svgEl('path', { d: areaD, fill: color, 'fill-opacity': 0.16 }));
        }
        svg.append(svgEl('path', { d: lineD, fill: 'none', stroke: color, 'stroke-width': 2.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
      });
    }
    card.append(svg);
    if (p.showLegend !== false && series.length > 1) {
      const leg = el('div', 'jr-legend');
      series.forEach((sr, si) => {
        const item = el('span', 'jr-legend-item');
        const sw = svgEl('svg', { width: 10, height: 10, viewBox: '0 0 10 10' });
        sw.append(svgEl('rect', { width: 10, height: 10, rx: 2, fill: sr.color || PALETTE[si % PALETTE.length] }));
        item.append(sw, el('span', '', sr.label || sr.key));
        leg.append(item);
      });
      card.append(leg);
    }
    return card;
  };

  const renderNode = (key, ctx) => {
    const node = spec.elements && spec.elements[key];
    if (!node) return null;
    if (!evalCond(node.visible, ctx)) return null;
    const rawProps = node.props || {};
    const p = resolveVal(rawProps, ctx);
    const renderChildren = (childCtx) => {
      const frag = document.createDocumentFragment();
      for (const ck of node.children || []) {
        const rendered = renderNode(ck, childCtx);
        if (rendered) frag.append(rendered);
      }
      return frag;
    };
    const renderBody = (childCtx) => {
      if (node.repeat && node.repeat.statePath) {
        const path = typeof node.repeat.statePath === 'string' ? node.repeat.statePath : '';
        const arr = getPath(state, path);
        const frag = document.createDocumentFragment();
        if (Array.isArray(arr)) {
          arr.forEach((item, index) => {
            frag.append(renderChildren({ ...childCtx, item, index, basePath: path + '/' + index }));
          });
        }
        return frag;
      }
      return renderChildren(childCtx);
    };

    switch (node.type) {
      case 'Page': {
        const wrap = el('div', 'jr-page');
        if (p.title || p.subtitle || p.badge) {
          const head = el('div', 'jr-page-head');
          const row = el('div', 'jr-page-title-row');
          if (p.title) row.append(el('h1', 'jr-page-title', p.title));
          if (p.badge) row.append(renderBadge(p.badge, p.badgeVariant || 'secondary'));
          head.append(row);
          if (p.subtitle) head.append(el('p', 'jr-page-sub', p.subtitle));
          wrap.append(head);
        }
        wrap.append(renderBody(ctx));
        return wrap;
      }
      case 'Section': {
        const wrap = el('section', 'jr-section');
        if (p.title || p.description) {
          const head = el('div', 'jr-section-head');
          if (p.title) head.append(el('h2', 'jr-section-title', p.title));
          if (p.description) head.append(el('p', 'jr-section-desc', p.description));
          wrap.append(head);
        }
        wrap.append(renderBody(ctx));
        return wrap;
      }
      case 'Stack': {
        const cls = ['jr-stack', p.direction === 'horizontal' ? 'jr-row' : '', p.wrap ? 'jr-wrap' : '', 'jr-gap-' + (p.gap || 'md'), p.align ? 'jr-align-' + p.align : '', p.justify ? 'jr-justify-' + p.justify : ''].filter(Boolean).join(' ');
        const wrap = el('div', cls);
        wrap.append(renderBody(ctx));
        return wrap;
      }
      case 'Grid': {
        const cols = p.columns || 2;
        const wrap = el('div', 'jr-grid jr-cols-' + cols + ' jr-gap-' + (p.gap || 'md'));
        wrap.append(renderBody(ctx));
        return wrap;
      }
      case 'Tabs': {
        const tabs = Array.isArray(p.tabs) ? p.tabs : [];
        const bindPath = getBindPath(rawProps.value, ctx);
        const active = (bindPath ? getPath(state, bindPath) : localTabs.get(key)) ?? p.value ?? p.defaultValue ?? tabs[0]?.value ?? '';
        const wrap = el('div', 'jr-tabs');
        const list = el('div', 'jr-tablist');
        list.setAttribute('role', 'tablist');
        for (const t of tabs) {
          const btn = el('button', 'jr-tab');
          btn.type = 'button';
          btn.setAttribute('role', 'tab');
          btn.setAttribute('aria-selected', String(t.value === active));
          btn.append(el('span', '', t.label));
          if (t.badge) btn.append(renderBadge(t.badge, 'secondary'));
          btn.addEventListener('click', () => {
            if (bindPath) setPath(state, bindPath, t.value);
            else localTabs.set(key, t.value);
            if (node.on && node.on.change) runAction(node.on.change, ctx);
            else render();
          });
          list.append(btn);
        }
        wrap.append(list, renderBody({ ...ctx, activeTab: active }));
        return wrap;
      }
      case 'TabPanel': {
        if (ctx.activeTab !== undefined && p.value !== ctx.activeTab) return null;
        const wrap = el('div', 'jr-stack');
        wrap.setAttribute('role', 'tabpanel');
        wrap.append(renderBody(ctx));
        return wrap;
      }
      case 'Divider': {
        return el('div', p.label ? 'jr-divider' : 'jr-divider jr-plain', p.label || '');
      }
      case 'Card': {
        const card = el('div', 'jr-card' + (p.padding ? ' jr-pad-' + p.padding : ''));
        if (p.title || p.description || p.badge) {
          const head = el('div', 'jr-card-head');
          const g = el('div');
          if (p.title) g.append(el('h3', 'jr-card-title', p.title));
          if (p.description) g.append(el('p', 'jr-card-desc', p.description));
          head.append(g);
          if (p.badge) head.append(renderBadge(p.badge, p.badgeVariant || 'secondary'));
          card.append(head);
        }
        card.append(renderBody(ctx));
        return card;
      }
      case 'Metric': {
        const box = el('div', 'jr-metric');
        box.append(el('div', 'jr-metric-label', p.label));
        const row = el('div', 'jr-metric-val-row');
        row.append(el('span', 'jr-metric-val', p.value));
        if (p.delta) row.append(el('span', 'jr-metric-delta jr-trend-' + (p.trend || 'flat'), p.delta));
        box.append(row);
        if (p.helper) box.append(el('div', 'jr-metric-helper', p.helper));
        return box;
      }
      case 'Table': {
        const cols = Array.isArray(p.columns) ? p.columns : [];
        const rawRows = Array.isArray(p.rows) ? p.rows : [];
        const q = String(p.filterQuery || '').trim().toLowerCase();
        const filterCols = Array.isArray(p.filterColumns) && p.filterColumns.length ? p.filterColumns : cols.map((c) => c.key);
        let rows = q
          ? rawRows.filter((r) => filterCols.some((ck) => String(r[ck] ?? '').toLowerCase().includes(q)))
          : [...rawRows];
        const sort = tableSorts.get(key) || (p.defaultSortKey ? { key: p.defaultSortKey, dir: p.defaultSortDir || 'asc' } : null);
        if (sort) {
          rows.sort((a, b) => {
            const av = a[sort.key], bv = b[sort.key];
            const cmp = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av ?? '').localeCompare(String(bv ?? ''));
            return sort.dir === 'desc' ? -cmp : cmp;
          });
        }
        const wrap = el('div', 'jr-table-wrap');
        const tbl = el('table', 'jr-table' + (p.compact ? ' jr-compact' : ''));
        if (p.caption) tbl.append(el('caption', 'jr-card-desc', p.caption));
        const thead = el('thead'), tr = el('tr');
        for (const c of cols) {
          const th = el('th', c.align ? 'jr-' + c.align : '');
          if (c.sortable) {
            const btn = el('button', 'jr-sort-btn', c.label + (sort && sort.key === c.key ? (sort.dir === 'asc' ? ' ↑' : ' ↓') : ''));
            btn.type = 'button';
            btn.addEventListener('click', () => {
              const nextDir = sort && sort.key === c.key && sort.dir === 'asc' ? 'desc' : 'asc';
              tableSorts.set(key, { key: c.key, dir: nextDir });
              render();
            });
            th.append(btn);
          } else th.textContent = c.label;
          tr.append(th);
        }
        thead.append(tr);
        tbl.append(thead);
        const tbody = el('tbody');
        if (!rows.length) {
          const er = el('tr'), ed = el('td', 'jr-table-empty', p.emptyText || 'No matching rows');
          ed.colSpan = Math.max(1, cols.length);
          er.append(ed);
          tbody.append(er);
        } else {
          for (const r of rows) {
            const btr = el('tr');
            for (const c of cols) {
              const td = el('td', c.align ? 'jr-' + c.align : '');
              const val = r[c.key];
              if (c.format === 'badge' && val != null && val !== '') td.append(renderBadge(String(val), 'secondary'));
              else td.textContent = val == null ? '-' : String(val);
              btr.append(td);
            }
            tbody.append(btr);
          }
        }
        tbl.append(tbody);
        wrap.append(tbl);
        return wrap;
      }
      case 'KeyValue': {
        const wrap = el('div', 'jr-kv' + (p.columns === 2 ? ' jr-kv-2' : ''));
        for (const item of p.items || []) {
          const row = el('div', 'jr-kv-row');
          row.append(el('span', 'jr-kv-label', item.label));
          const val = el('span', 'jr-kv-val', item.value);
          if (item.badge) val.append(renderBadge(item.badge, item.badgeVariant || 'secondary'));
          row.append(val);
          wrap.append(row);
        }
        return wrap;
      }
      case 'Badge': return renderBadge(p.label, p.variant);
      case 'Progress': {
        const max = Number(p.max) > 0 ? Number(p.max) : 100;
        const pct = Math.max(0, Math.min(100, (Number(p.value) / max) * 100));
        const wrap = el('div', 'jr-progress');
        if (p.label || p.showValue !== false) {
          const head = el('div', 'jr-progress-head');
          head.append(el('span', '', p.label || ''));
          if (p.showValue !== false) head.append(el('span', 'jr-progress-val', Math.round(pct) + '%'));
          wrap.append(head);
        }
        const bar = svgEl('svg', { viewBox: '0 0 100 8', preserveAspectRatio: 'none', class: 'jr-progress-svg' });
        const fillColor = p.variant === 'success' ? 'var(--ui-success)' : p.variant === 'warning' ? 'var(--ui-warning)' : p.variant === 'error' ? 'var(--ui-danger)' : 'var(--ui-accent)';
        bar.append(svgEl('rect', { x: 0, y: 0, width: 100, height: 8, rx: 4, fill: 'var(--ui-subtle)' }));
        bar.append(svgEl('rect', { x: 0, y: 0, width: pct, height: 8, rx: 4, fill: fillColor }));
        wrap.append(bar);
        return wrap;
      }
      case 'Callout': {
        const box = el('div', 'jr-callout jr-callout-' + (p.variant || 'info'));
        if (p.title) box.append(el('div', 'jr-callout-title', p.title));
        box.append(el('div', '', p.body));
        return box;
      }
      case 'BarChart':
      case 'LineChart':
      case 'AreaChart':
      case 'PieChart':
        return renderChart(node.type, p);
      case 'Select': {
        const field = el('label', 'jr-field');
        if (p.label) field.append(el('span', 'jr-label', p.label));
        const sel = el('select', 'jr-select');
        const bindPath = getBindPath(rawProps.value, ctx);
        const cur = bindPath ? getPath(state, bindPath) : p.value;
        for (const opt of p.options || []) {
          const o = el('option', '', opt.label);
          o.value = opt.value;
          if (opt.value === cur) o.selected = true;
          sel.append(o);
        }
        sel.addEventListener('change', () => {
          if (bindPath) setPath(state, bindPath, sel.value);
          if (node.on && node.on.change) runAction(node.on.change, ctx);
          else render();
        });
        field.append(sel);
        return field;
      }
      case 'SegmentedControl': {
        const field = el('div', 'jr-field');
        if (p.label) field.append(el('span', 'jr-label', p.label));
        const list = el('div', 'jr-tablist');
        const bindPath = getBindPath(rawProps.value, ctx);
        const cur = bindPath ? getPath(state, bindPath) : p.value;
        for (const opt of p.options || []) {
          const btn = el('button', 'jr-tab', opt.label);
          btn.type = 'button';
          btn.setAttribute('aria-selected', String(opt.value === cur));
          btn.addEventListener('click', () => {
            if (bindPath) setPath(state, bindPath, opt.value);
            if (node.on && node.on.change) runAction(node.on.change, ctx);
            else render();
          });
          list.append(btn);
        }
        field.append(list);
        return field;
      }
      case 'SearchInput': {
        const field = el('label', 'jr-field');
        if (p.label) field.append(el('span', 'jr-label', p.label));
        const input = el('input', 'jr-input');
        input.type = 'search';
        input.placeholder = p.placeholder || 'Search…';
        const bindPath = getBindPath(rawProps.value, ctx);
        input.value = String((bindPath ? getPath(state, bindPath) : p.value) ?? '');
        input.dataset.jrFocusKey = key;
        input.addEventListener('input', () => {
          const pos = input.selectionStart;
          if (bindPath) setPath(state, bindPath, input.value);
          if (node.on && node.on.change) runAction(node.on.change, ctx);
          else render();
          const next = rootEl.querySelector('[data-jr-focus-key="' + CSS.escape(key) + '"]');
          if (next instanceof HTMLInputElement) {
            next.focus();
            if (pos != null) next.setSelectionRange(pos, pos);
          }
        });
        field.append(input);
        return field;
      }
      case 'Toggle': {
        const row = el('label', 'jr-toggle');
        const text = el('span');
        text.append(el('div', 'jr-label', p.label));
        if (p.description) text.append(el('div', 'jr-card-desc', p.description));
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        const bindPath = getBindPath(rawProps.checked, ctx);
        cb.checked = Boolean(bindPath ? getPath(state, bindPath) : p.checked);
        cb.addEventListener('change', () => {
          if (bindPath) setPath(state, bindPath, cb.checked);
          if (node.on && node.on.change) runAction(node.on.change, ctx);
          else render();
        });
        row.append(text, cb);
        return row;
      }
      case 'Slider': {
        const field = el('label', 'jr-field');
        const bindPath = getBindPath(rawProps.value, ctx);
        const cur = Number((bindPath ? getPath(state, bindPath) : p.value) ?? p.min ?? 0);
        if (p.label) field.append(el('span', 'jr-label', p.label + ': ' + cur + (p.unit || '')));
        const row = el('div', 'jr-slider-row');
        const input = document.createElement('input');
        input.type = 'range';
        input.min = String(p.min ?? 0);
        input.max = String(p.max ?? 100);
        input.step = String(p.step ?? 1);
        input.value = String(cur);
        input.addEventListener('input', () => {
          if (bindPath) setPath(state, bindPath, Number(input.value));
          if (node.on && node.on.change) runAction(node.on.change, ctx);
          else render();
        });
        row.append(input);
        field.append(row);
        return field;
      }
      case 'Button': {
        const btn = el('button', 'jr-btn jr-btn-' + (p.variant || 'default') + (p.size === 'sm' ? ' jr-btn-sm' : ''), p.label);
        btn.type = 'button';
        btn.disabled = Boolean(p.disabled);
        btn.addEventListener('click', () => {
          if (node.on && node.on.press) runAction(node.on.press, ctx);
        });
        return btn;
      }
      case 'Heading': {
        const lvl = Math.min(4, Math.max(1, Number(p.level) || 2));
        return el('h' + lvl, 'jr-heading jr-h' + lvl, p.text);
      }
      case 'Text':
        return el('p', 'jr-text' + (p.variant && p.variant !== 'body' ? ' jr-text-' + p.variant : ''), p.text);
      case 'Link': {
        if (!isSafeUrl(p.href)) return el('span', 'jr-text jr-text-muted', p.label);
        const a = el('a', 'jr-link', p.label);
        a.href = p.href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        return a;
      }
      case 'List': {
        const list = el(p.ordered ? 'ol' : 'ul', 'jr-list');
        for (const item of p.items || []) {
          const li = el('li', 'jr-list-item');
          if (typeof item === 'string') {
            li.textContent = item;
          } else {
            const left = el('div');
            left.append(el('div', 'jr-label', (item.checked === true ? '✓ ' : item.checked === false ? '○ ' : '') + item.title));
            if (item.description) left.append(el('div', 'jr-card-desc', item.description));
            li.append(left);
            if (item.badge) li.append(renderBadge(item.badge, item.badgeVariant || 'secondary'));
          }
          list.append(li);
        }
        return list;
      }
      case 'TimelineItem': {
        const row = el('div', 'jr-timeline');
        row.append(el('span', 'jr-timeline-dot' + (p.status ? ' jr-timeline-' + p.status : '')));
        const body = el('div', 'jr-stack jr-gap-xs');
        if (p.time) body.append(el('span', 'jr-card-desc', p.time));
        const head = el('div', 'jr-stack jr-row jr-gap-xs jr-wrap');
        head.append(el('span', 'jr-label', p.title));
        if (p.badge) head.append(renderBadge(p.badge, p.badgeVariant || 'secondary'));
        body.append(head);
        if (p.description) body.append(el('div', 'jr-card-desc', p.description));
        row.append(body);
        return row;
      }
      default:
        return null;
    }
  };

  const render = () => {
    const rendered = renderNode(spec.root, {});
    rootEl.replaceChildren();
    if (rendered) rootEl.append(rendered);
  };
  render();

  const toggle = document.querySelector('[data-toggle]');
  const stage = document.getElementById('ui-stage');
  const source = document.getElementById('source');
  if (toggle && stage && source) {
    toggle.addEventListener('click', () => {
      const showSource = source.hidden;
      source.hidden = !showSource;
      stage.hidden = showSource;
      toggle.setAttribute('aria-pressed', String(showSource));
      const span = toggle.querySelector('span');
      if (span) span.textContent = showSource ? 'Preview' : 'Source';
    });
  }
})();
`;

const LINK = "        const a = el('a', 'jr-link', p.label);\n";
/** For a page Matter hosts, which opens nothing: a link is its words and its address. */
export const hostedUiShareScript = uiShareScript.replace(
  LINK,
  `        return el('span', 'jr-text', p.label === p.href ? p.href : p.label + ' (' + p.href + ')');\n${LINK}`,
);
