// The SWE-plosion: interactive monthly "skyline" of SWE-named works.
// Data lives in data/swe_papers.json; this script lays out and renders it.
(function () {
  const DATA_URL = 'data/swe_papers.json';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  // Color = category family (validated 3-slot palette, see css/swe-plosion.css).
  // Each category has its own hue (4 slots, validated with the dataviz palette checker).
  const CATS = {
    evaluation: { label: 'Evaluation', color: 'var(--swe-eval)', ring: false },
    data: { label: 'Data & environments', color: 'var(--swe-data)', ring: false },
    training: { label: 'Training', color: 'var(--swe-train)', ring: false },
    agents: { label: 'Agents & inference', color: 'var(--swe-method)', ring: false },
  };
  const CAT_ORDER = ['evaluation', 'data', 'training', 'agents'];

  const root = document.getElementById('swe-plosion');
  if (!root) return;
  const $ = (s) => root.querySelector(s);
  const chartWrap = $('.swe-chart');
  const tooltip = $('.swe-tooltip');
  const legendEl = $('.swe-legend');
  const searchEl = $('.swe-search');
  const playBtn = $('.swe-play');
  const randomBtn = $('.swe-random');
  const slider = $('.swe-slider');
  const sliderLabel = $('.swe-slider-label');
  const card = $('.swe-card');
  const statTotal = $('[data-stat="total"]');
  const statTotalLabel = $('[data-stat="total-label"]');
  const statYear = $('[data-stat="year"]');
  const statYearLabel = $('[data-stat="year-label"]');
  const statPeak = $('[data-stat="peak"]');
  const statPeakLabel = $('[data-stat="peak-label"]');
  const tableBody = $('.swe-table tbody');

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const hidden = new Set();
  let query = '';
  let papers = [];
  let months = [];      // ['2023-10', ...] contiguous
  let throughMonth = 0; // slider position (index into months)
  let selected = null;  // paper index
  let playing = null;

  // ---------- helpers ----------
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const fmtMonth = (ym) => `${MONTHS[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`;
  const fmtDate = (s) => `${MONTHS[+s.slice(5, 7) - 1]} ${+s.slice(8, 10)}, ${s.slice(0, 4)}`;

  function el(tag, attrs, parent) {
    const n = document.createElementNS(SVG_NS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }

  function h(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function swatch(cat, size = 12) {
    const c = CATS[cat];
    const r = size / 2 - 1.5;
    const fill = c.ring ? 'var(--color-background)' : c.color;
    return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="${fill}" stroke="${c.color}" stroke-width="${c.ring ? 2 : 0}"/></svg>`;
  }

  // Works sharing a name root ("SWE-Pruner" / "SWE-Pruner Pro", the SWE-bench family, ...)
  function familyKey(name) {
    const toks = name.toLowerCase().replace(/\(.*?\)/g, '').split(/[\s-]+/).map((t) => t.replace(/[^a-z0-9]/g, '')).filter(Boolean);
    return toks[0] === 'swe' && toks.length > 1 ? `swe-${toks[1]}` : toks[0];
  }

  function monthsBetween(a, b) {
    const out = [];
    let y = +a.slice(0, 4), m = +a.slice(5, 7);
    const ey = +b.slice(0, 4), em = +b.slice(5, 7);
    while (y < ey || (y === ey && m <= em)) {
      out.push(`${y}-${String(m).padStart(2, '0')}`);
      if (++m > 12) { m = 1; y++; }
    }
    return out;
  }

  // ---------- layout + render ----------
  let dots = []; // per paper: {g, x, y}

  function render() {
    const width = Math.max(320, chartWrap.clientWidth);
    const padL = 8, padR = 8;
    const colW = (width - padL - padR) / months.length;
    // Dot pitch: pack 2 per row when columns are wide enough, else 1.
    const perRow = colW >= 18 ? 2 : 1;
    const pitch = Math.min(13, Math.max(7, (colW - 2) / perRow));
    const r = pitch / 2 - 1;

    // Stack each month: evaluation at the bottom, then data, training, agents.
    const byMonth = months.map(() => []);
    papers.forEach((p, i) => byMonth[p.mi].push(i));
    byMonth.forEach((list) => list.sort((a, b) =>
      CAT_ORDER.indexOf(papers[a].category) - CAT_ORDER.indexOf(papers[b].category) || papers[a].date.localeCompare(papers[b].date)));
    const maxRows = Math.max(...byMonth.map((l) => Math.ceil(l.length / perRow)));

    // Landmark labels sit above their column, bumped up a level on collision.
    const labelH = 15;
    const stackH = maxRows * pitch;
    const pos = new Array(papers.length);
    byMonth.forEach((list, mi) => {
      const cx = padL + (mi + 0.5) * colW;
      list.forEach((pi, k) => {
        const row = Math.floor(k / perRow);
        const col = k % perRow;
        pos[pi] = { x: cx + (col - (perRow - 1) / 2) * pitch, row, top: Math.ceil(list.length / perRow) };
      });
    });
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = `600 12px ${getComputedStyle(root).fontFamily}`;
    const placed = [];
    const labels = papers.map((p, i) => ({ p, i })).filter((o) => o.p.highlight).map((o) => {
      const w = ctx.measureText(o.p.name).width + 10;
      const x = Math.min(width - padR - w / 2, Math.max(padL + w / 2, pos[o.i].x));
      let lvl = 0;
      const base = pos[o.i].top * pitch; // height of its column
      while (placed.some((q) => Math.abs(q.x - x) < (q.w + w) / 2 && Math.abs(q.h - (base + lvl * labelH)) < labelH)) lvl++;
      const lab = { i: o.i, x, w, h: base + 10 + lvl * labelH };
      placed.push(lab);
      return lab;
    });
    const labelTop = Math.max(stackH, ...labels.map((l) => l.h + labelH));
    const top = 8;
    const baseline = top + labelTop + 4;
    const height = baseline + 34;

    chartWrap.innerHTML = '';
    const svg = el('svg', { width, height, viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': `Monthly count of ${papers.length} SWE-named works, ${fmtMonth(months[0])} to ${fmtMonth(months[months.length - 1])}` }, chartWrap);

    // Year bands + labels
    months.forEach((ym, mi) => {
      const x = padL + mi * colW;
      if (ym.endsWith('-01')) {
        el('line', { class: 'swe-grid', x1: x, x2: x, y1: top, y2: baseline + 6 }, svg);
        el('text', { class: 'swe-year', x: x + 4, y: baseline + 22 }, svg).textContent = ym.slice(0, 4);
      } else if (mi === 0) {
        el('text', { class: 'swe-year swe-year-muted', x: x + 2, y: baseline + 22 }, svg).textContent = fmtMonth(ym);
      }
    });
    el('line', { class: 'swe-axis', x1: padL, x2: width - padR, y1: baseline, y2: baseline }, svg);

    // Landmark leaders + labels
    const lg = el('g', { class: 'swe-landmarks' }, svg);
    labels.forEach((l) => {
      const p = pos[l.i];
      const dotY = baseline - pitch / 2 - p.row * pitch;
      const ly = baseline - l.h;
      const g = el('g', { class: 'swe-landmark', 'data-i': l.i }, lg);
      el('line', { class: 'swe-leader', x1: p.x, x2: p.x, y1: ly + 3, y2: dotY - r - 1 }, g);
      el('text', { class: 'swe-landmark-label', x: l.x, y: ly, 'text-anchor': 'middle' }, g).textContent = papers[l.i].name;
    });

    // Dots
    const g = el('g', { class: 'swe-dots' }, svg);
    dots = papers.map((p, i) => {
      const c = CATS[p.category];
      const x = pos[i].x;
      const y = baseline - pitch / 2 - pos[i].row * pitch;
      const dg = el('g', { class: 'swe-dot', 'data-i': i, transform: `translate(${x},${y})`, tabindex: -1 }, g);
      el('circle', { class: 'swe-hit', r: pitch / 2 + 0.5 }, dg);
      const v = el('circle', { class: 'swe-vis', r: c.ring ? r - 0.75 : r, fill: c.ring ? 'var(--color-background)' : c.color, stroke: c.color, 'stroke-width': c.ring ? 1.75 : 0 }, dg);
      v.style.transitionDelay = '0ms';
      return { g: dg, x, y, landmark: lg.querySelector(`.swe-landmark[data-i="${i}"]`) };
    });
    applyState(false);
  }

  // ---------- state ----------
  function matches(p) {
    if (hidden.has(p.category)) return false;
    if (!query) return true;
    return `${p.name} ${p.title} ${p.authors.join(' ')}`.toLowerCase().includes(query);
  }

  function applyState(stagger) {
    let visible = 0;
    let lastNew = 0;
    papers.forEach((p, i) => {
      const d = dots[i];
      if (!d) return;
      const future = p.mi > throughMonth;
      const wasFuture = d.g.classList.contains('is-future');
      if (!future) visible++;
      if (stagger && wasFuture && !future) {
        d.g.querySelector('.swe-vis').style.transitionDelay = `${(lastNew++ % 24) * 12}ms`;
      }
      d.g.classList.toggle('is-future', future);
      d.g.classList.toggle('is-dim', !matches(p));
      d.g.classList.toggle('is-selected', i === selected);
      if (d.landmark) d.landmark.classList.toggle('is-future', future);
    });
    const ym = months[throughMonth];
    statTotal.textContent = visible;
    statTotalLabel.textContent = throughMonth === months.length - 1 ? `SWE-named works since ${fmtMonth(months[0])}` : `works by ${fmtMonth(ym)}`;
    slider.value = throughMonth;
    sliderLabel.textContent = fmtMonth(ym);
    slider.setAttribute('aria-valuetext', fmtMonth(ym));
  }

  function setMonth(mi, stagger) {
    throughMonth = Math.max(0, Math.min(months.length - 1, mi));
    applyState(stagger);
  }

  function stop() {
    if (playing) clearInterval(playing);
    playing = null;
    playBtn.classList.remove('is-playing');
    playBtn.querySelector('span').textContent = 'Replay';
    playBtn.querySelector('i').className = 'fa-solid fa-rotate-left';
  }

  function play() {
    stop();
    setMonth(0);
    playBtn.classList.add('is-playing');
    playBtn.querySelector('span').textContent = 'Pause';
    playBtn.querySelector('i').className = 'fa-solid fa-pause';
    playing = setInterval(() => {
      if (throughMonth >= months.length - 1) { stop(); return; }
      setMonth(throughMonth + 1, true);
    }, 140);
  }

  // ---------- detail card ----------
  function select(i, opts = {}) {
    selected = i;
    const p = papers[i];
    if (p.mi > throughMonth) setMonth(months.length - 1);
    applyState(false);
    const c = CATS[p.category];
    card.innerHTML = '';

    const head = h('div', 'swe-card-head');
    const chip = h('span', 'swe-chip');
    chip.innerHTML = swatch(p.category);
    chip.append(c.label);
    head.append(chip, h('span', 'swe-card-meta', `${fmtDate(p.date)} · ${p.source}`));

    const nav = h('div', 'swe-card-nav');
    const prev = h('button', 'swe-icon-btn');
    prev.type = 'button';
    prev.innerHTML = '<i class="fa-solid fa-arrow-left"></i>';
    prev.setAttribute('aria-label', 'Previous work');
    prev.disabled = i === 0;
    prev.addEventListener('click', () => select(i - 1, { focus: true }));
    const next = h('button', 'swe-icon-btn');
    next.type = 'button';
    next.innerHTML = '<i class="fa-solid fa-arrow-right"></i>';
    next.setAttribute('aria-label', 'Next work');
    next.disabled = i === papers.length - 1;
    next.addEventListener('click', () => select(i + 1, { focus: true }));
    nav.append(h('span', 'swe-card-index', `${i + 1} / ${papers.length}`), prev, next);
    head.append(nav);

    const name = h('h3', 'swe-card-name', p.name);
    const title = h('div', 'swe-card-title', p.title);
    const authors = h('div', 'swe-card-authors', p.authors.length > 6 ? `${p.authors.slice(0, 5).join(', ')}, and ${p.authors.length - 5} more` : p.authors.join(', '));
    const abs = h('p', 'swe-card-abstract', p.abstract);

    const actions = h('div', 'swe-card-actions');
    const link = h('a', 'swe-btn swe-btn-primary');
    link.href = p.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.innerHTML = `Read on ${p.source} <i class="fa-solid fa-arrow-up-right-from-square"></i>`;
    actions.append(link);

    card.append(head, name, title, authors, abs, actions);

    const fam = papers.map((q, j) => ({ q, j })).filter((o) => o.j !== i && o.q.family === p.family);
    if (fam.length) {
      const famWrap = h('div', 'swe-card-family');
      famWrap.append(h('span', 'swe-card-family-label', `Same family (${fam.length})`));
      fam.forEach(({ q, j }) => {
        const b = h('button', 'swe-family-chip');
        b.type = 'button';
        b.innerHTML = swatch(q.category, 10);
        b.append(q.name);
        b.addEventListener('click', () => select(j, { focus: true }));
        famWrap.append(b);
      });
      card.append(famWrap);
    }
    card.hidden = false;
    if (opts.focus) card.focus({ preventScroll: true });
    if (opts.scroll) card.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'nearest' });
  }

  // ---------- hover ----------
  function dotFromEvent(e) {
    const g = e.target.closest && e.target.closest('.swe-dot, .swe-landmark');
    return g ? +g.dataset.i : null;
  }

  function hover(i) {
    const svg = chartWrap.querySelector('svg');
    if (i == null) {
      svg && svg.classList.remove('has-hover');
      dots.forEach((d) => d.g.classList.remove('is-family', 'is-hover'));
      tooltip.hidden = true;
      return;
    }
    const p = papers[i];
    svg.classList.add('has-hover');
    dots.forEach((d, j) => {
      d.g.classList.toggle('is-family', papers[j].family === p.family);
      d.g.classList.toggle('is-hover', j === i);
    });
    tooltip.innerHTML = '';
    const t = h('div', 'swe-tip-name', p.name);
    const m = h('div', 'swe-tip-meta');
    m.innerHTML = swatch(p.category, 10);
    m.append(`${CATS[p.category].label} · ${fmtMonth(p.date.slice(0, 7))}`);
    tooltip.append(t, m);
    tooltip.hidden = false;
    const frame = $('.swe-chart-frame').getBoundingClientRect();
    const svgR = svg.getBoundingClientRect();
    const x = svgR.left - frame.left + dots[i].x;
    const y = svgR.top - frame.top + dots[i].y;
    const tw = tooltip.offsetWidth;
    tooltip.style.left = `${Math.max(4, Math.min(frame.width - tw - 4, x - tw / 2))}px`;
    tooltip.style.top = `${y - tooltip.offsetHeight - 12}px`;
  }

  chartWrap.addEventListener('mouseover', (e) => { const i = dotFromEvent(e); if (i != null && !dots[i].g.classList.contains('is-future')) hover(i); });
  chartWrap.addEventListener('mouseout', (e) => { if (!e.relatedTarget || !chartWrap.contains(e.relatedTarget) || dotFromEvent({ target: e.relatedTarget }) == null) hover(null); });
  chartWrap.addEventListener('click', (e) => {
    const i = dotFromEvent(e);
    if (i == null) return;
    stop();
    select(i, { scroll: true });
  });

  document.addEventListener('keydown', (e) => {
    if (selected == null || e.target.matches('input, textarea')) return;
    if (!root.contains(document.activeElement) && document.activeElement !== document.body) return;
    if (e.key === 'ArrowRight' && selected < papers.length - 1) { e.preventDefault(); select(selected + 1); }
    if (e.key === 'ArrowLeft' && selected > 0) { e.preventDefault(); select(selected - 1); }
  });

  // ---------- controls ----------
  function buildLegend() {
    CAT_ORDER.forEach((key) => {
      const c = CATS[key];
      const n = papers.filter((p) => p.category === key).length;
      const b = h('button', 'swe-legend-item');
      b.type = 'button';
      b.setAttribute('aria-pressed', 'true');
      b.innerHTML = swatch(key);
      b.append(h('span', null, c.label), h('span', 'swe-legend-count', n));
      b.addEventListener('click', () => {
        if (hidden.has(key)) hidden.delete(key); else hidden.add(key);
        b.setAttribute('aria-pressed', String(!hidden.has(key)));
        applyState(false);
      });
      legendEl.appendChild(b);
    });
  }

  function buildStats() {
    const lastYear = months[months.length - 1].slice(0, 4);
    const inYear = papers.filter((p) => p.date.startsWith(lastYear)).length;
    const counts = months.map((ym) => papers.filter((p) => p.date.startsWith(ym)).length);
    const peak = counts.indexOf(Math.max(...counts));
    statYear.textContent = inYear;
    statYearLabel.textContent = `in ${lastYear} alone`;
    statPeak.textContent = counts[peak];
    statPeakLabel.textContent = `new in ${fmtMonth(months[peak])}, the busiest month`;
  }

  function buildTable() {
    [...papers].reverse().forEach((p) => {
      const tr = document.createElement('tr');
      const td = (txt, cls) => { const c = h('td', cls, txt); tr.appendChild(c); return c; };
      td(fmtDate(p.date), 'swe-td-date');
      const a = h('a', null, p.name);
      a.href = p.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
      td('', 'swe-td-name').appendChild(a);
      td(p.title, 'swe-td-title');
      td(CATS[p.category].label, 'swe-td-cat');
      tableBody.appendChild(tr);
    });
  }

  searchEl.addEventListener('input', () => {
    query = searchEl.value.trim().toLowerCase();
    applyState(false);
  });
  slider.addEventListener('input', () => { stop(); setMonth(+slider.value); });
  playBtn.addEventListener('click', () => (playing ? stop() : play()));
  randomBtn.addEventListener('click', () => {
    stop();
    const pool = papers.map((p, i) => i).filter((i) => matches(papers[i]) && i !== selected);
    if (pool.length) select(pool[Math.floor(Math.random() * pool.length)], { scroll: true });
  });

  let resizeTimer;
  let lastWidth = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (chartWrap.clientWidth === lastWidth) return;
      lastWidth = chartWrap.clientWidth;
      hover(null);
      render();
    }, 150);
  });

  fetch(DATA_URL)
    .then((r) => r.json())
    .then((data) => {
      papers = data.papers.slice().sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
      months = monthsBetween(papers[0].date.slice(0, 7), papers[papers.length - 1].date.slice(0, 7));
      papers.forEach((p) => {
        p.mi = months.indexOf(p.date.slice(0, 7));
        p.family = familyKey(p.name);
      });
      slider.max = months.length - 1;
      throughMonth = months.length - 1;
      buildLegend();
      buildStats();
      buildTable();
      lastWidth = chartWrap.clientWidth;
      render();
      // Re-measure landmark labels once the web font has loaded
      if (document.fonts) document.fonts.ready.then(() => { render(); applyState(false); });
      select(0);

      // Play the explosion once when the chart first scrolls into view.
      if (!reduceMotion && 'IntersectionObserver' in window) {
        setMonth(0);
        const io = new IntersectionObserver((entries) => {
          if (entries.some((e) => e.isIntersecting)) { io.disconnect(); play(); }
        }, { threshold: 0.4 });
        io.observe(chartWrap);
      }
    })
    .catch((err) => {
      chartWrap.textContent = 'Could not load the paper index.';
      console.error(err);
    });
})();
