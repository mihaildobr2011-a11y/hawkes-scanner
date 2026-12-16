// Интерфейс: сканер сигналов по 4ч и 1д, график по любому инструменту, список инструментов.
(function () {
  'use strict';
  const LC = window.LightweightCharts;
  const { TFS, run } = window.Strategy;
  const { DEFAULT, BENCH, GROUPS, share } = window.Instruments;

  const SCAN_TFS = ['4h', '1d'];
  const LAG = { bybit: 0, moex: 16 * 60e3 }; // ISS без подписки отдаёт данные с задержкой 15 минут
  const PANES = [
    { id: 'vol', label: 'Волатильность Хоукса', color: '#38bdf8' },
    { id: 'zp', label: 'Z-score цены', color: '#e8b44a' },
    { id: 'zv', label: 'Z-score волатильности', color: '#a78bfa' },
    { id: 'eq', label: 'Доходность, %', color: '#2fbf8a' },
  ];
  const C = { long: '#2fbf8a', short: '#ef5468', accent: '#e8b44a', muted: '#8592a3', line: '#242c37', grid: '#151a21', bg: '#0d1015' };

  // ---------- Настройки ----------
  const KEY = 'hawkes-scanner.v1';
  const defParams = (g, k) => { const t = TFS[g][k]; return { kappa: t.kappa, norm: t.norm, look: t.look, zPrice: t.zw, zVol: t.zw, fee: 0 }; };
  const allParams = () => Object.fromEntries(Object.keys(TFS).map(g => [g, Object.fromEntries(Object.keys(TFS[g]).map(k => [k, defParams(g, k)]))]));
  const defaults = () => ({
    view: 'scan', inst: 'bybit:BTCUSDT', tf: '4h', auto: false,
    panes: { vol: true, zp: true, zv: true, eq: true }, tab: 'stats',
    fGroup: 'all', fShow: 'all', fresh: 3, sort: { col: 'score', dir: 1 },
    custom: [], removed: [], params: allParams(),
  });
  let S;
  try { S = Object.assign(defaults(), JSON.parse(localStorage.getItem(KEY) || '{}')); } catch { S = defaults(); }
  const P0 = allParams();
  for (const g of Object.keys(P0)) { S.params[g] = S.params[g] || {}; for (const k of Object.keys(P0[g])) S.params[g][k] = Object.assign(P0[g][k], S.params[g][k] || {}); }
  const save = () => localStorage.setItem(KEY, JSON.stringify(S));

  // ---------- Инструменты ----------
  const iid = i => `${i.src}:${i.symbol}`;
  let INST = [];
  function rebuildList() {
    const seen = new Set();
    INST = [...DEFAULT.filter(i => !S.removed.includes(iid(i))), ...S.custom].filter(i => !seen.has(iid(i)) && seen.add(iid(i)));
  }
  rebuildList();
  const findInst = id => INST.find(i => iid(i) === id) || DEFAULT.find(i => iid(i) === id) || S.custom.find(i => iid(i) === id);
  const cur = () => findInst(S.inst) || INST[0];
  const tfsOf = i => Object.keys(TFS[i.group]);
  const bench = i => { const b = BENCH[i.group]; return findInst(`${i.src}:${b[0] === i.symbol ? b[1] : b[0]}`); };

  // ---------- Данные ----------
  const DATA = {};   // `${id}|${tf}` -> свечи
  const RES = {};    // тот же ключ -> расчёт
  const ERR = {};    // тот же ключ -> текст ошибки
  const key = (i, tf) => `${iid(i)}|${tf}`;
  const pending = {};

  function toCandles(rows, ms, lag) {
    const now = Date.now();
    rows = rows.filter(r => r[0] + ms + lag <= now); // только закрытые свечи
    const c = { ms: [], time: [], open: [], high: [], low: [], close: [], volume: [] };
    for (const r of rows) {
      c.ms.push(r[0]);
      c.time.push(Math.floor(r[0] / 1000) - new Date(r[0]).getTimezoneOffset() * 60); // местное время на шкале
      c.open.push(r[1]); c.high.push(r[2]); c.low.push(r[3]); c.close.push(r[4]); c.volume.push(r[5]);
    }
    return c;
  }

  function load(i, tf) {
    const k = key(i, tf);
    if (pending[k]) return pending[k];
    const t = TFS[i.group][tf];
    pending[k] = window.desk.klines({ key: k, src: i.src, symbol: i.symbol, engine: i.engine, market: i.market, board: i.board, tf, days: t.days })
      .then(rows => { DATA[k] = toCandles(rows, t.ms, LAG[i.src]); delete ERR[k]; compute(i, tf); return DATA[k]; })
      .catch(e => { ERR[k] = String(e && e.message || e).replace(/^Error invoking remote method 'klines': (Error: )?/, ''); throw e; })
      .finally(() => { delete pending[k]; });
    return pending[k];
  }
  window.desk.onProgress(d => {
    if (S.view === 'chart' && d.key === key(cur(), S.tf)) $('#loaderText').textContent = `Загружено ${d.n.toLocaleString('ru-RU')} свечей…`;
  });

  function compute(i, tf) {
    const k = key(i, tf);
    if (!DATA[k] || DATA[k].close.length < 10) { RES[k] = null; return; }
    RES[k] = run(DATA[k], S.params[i.group][tf]);
  }

  // Текущее состояние сигнала по инструменту и таймфрейму — для сканера.
  function info(i, tf) {
    const c = DATA[key(i, tf)], r = RES[key(i, tf)];
    if (!c || !r) return null;
    const n = c.close.length - 1, sig = r.sig;
    let j = n; while (j > 0 && sig[j - 1] === sig[n]) j--; // начало текущего состояния
    const since = n - j;
    const last = r.trades[r.trades.length - 1];
    const o = { sig: sig[n], since, close: c.close[n], ms: c.ms[n], zp: r.zPrice[n], zv: r.zVol[n], total: r.m.total, pf: r.m.pf, win: r.m.winRate, trades: r.m.trades, startMs: c.ms[j] };
    if (o.sig !== 0) { o.pnl = last && last.open ? last.pct : NaN; o.entry = last && last.entryPrice; }
    else if (j > 0 && sig[j - 1] !== 0) { o.exited = sig[j - 1]; o.pnl = last && !last.open ? last.pct : NaN; }
    o.fresh = since < S.fresh && (o.sig !== 0 || o.exited) && j > 0;
    return o;
  }

  // ---------- Помощники ----------
  const $ = s => document.querySelector(s);
  const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const pct = (v, d = 2) => Number.isFinite(v) ? (v >= 0 ? '+' : '') + (v * 100).toFixed(d) + '%' : '—';
  const pcls = v => !Number.isFinite(v) ? '' : v >= 0 ? 'pos' : 'neg';
  const num = (v, d = 2) => Number.isFinite(v) ? v.toLocaleString('ru-RU', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—';
  const decOf = v => !Number.isFinite(v) || v <= 0 ? 2 : v >= 1000 ? 1 : v >= 10 ? 2 : v >= 1 ? 3 : Math.min(8, Math.ceil(-Math.log10(v)) + 3);
  const price = v => num(v, decOf(v));
  const pad = n => String(n).padStart(2, '0');
  function fdate(ms, tf) {
    const d = new Date(ms);
    const day = `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${String(d.getFullYear()).slice(2)}`;
    return tf === '1d' ? day : `${day} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  function fshort(ms, tf) {
    const d = new Date(ms);
    return tf === '1d' ? `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${String(d.getFullYear()).slice(2)}` : `${pad(d.getDate())}.${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  const tfLabel = (i, tf) => TFS[i.group][tf].label;
  const pair = i => i.src === 'bybit' ? `${i.label}/USDT` : i.label;
  let toastT;
  function toast(text, err) { const t = $('#toast'); t.textContent = text; t.className = 'toast on' + (err ? ' err' : ''); clearTimeout(toastT); toastT = setTimeout(() => t.className = 'toast', 4500); }
  function status(kind, text) { $('#status').innerHTML = `<span class="dot ${kind === 'busy' ? 'busy' : kind === 'err' ? 'err' : ''}"></span>${text}`; }
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const stamp = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  function seg(el, items, cur, onPick) {
    el.innerHTML = items.map(i => `<button data-id="${i.id}" class="${i.id === cur ? 'on' : ''}">${i.label}</button>`).join('');
    el.onclick = e => { const b = e.target.closest('button'); if (b) onPick(b.dataset.id); };
  }

  // ---------- Верхняя панель ----------
  function renderTop() {
    seg($('#view'), [{ id: 'scan', label: 'Сканер' }, { id: 'chart', label: 'График' }], S.view, id => { S.view = id; save(); showView(); });
    document.body.classList.toggle('is-chart', S.view === 'chart');
    $('#viewScan').hidden = S.view !== 'scan';
    $('#viewChart').hidden = S.view !== 'chart';
    const i = cur();
    $('#pickLabel').textContent = pair(i);
    $('#pickName').textContent = i.name || '';
    seg($('#tf'), tfsOf(i).map(k => ({ id: k, label: TFS[i.group][k].label })), S.tf, id => { S.tf = id; save(); show(); });
    $('#paneToggles').innerHTML = PANES.map(p => `<button class="chip ${S.panes[p.id] ? 'on' : ''}" data-id="${p.id}"><i style="background:${p.color}"></i>${p.label}</button>`).join('');
  }
  $('#paneToggles').onclick = e => {
    const b = e.target.closest('.chip'); if (!b) return;
    S.panes[b.dataset.id] = !S.panes[b.dataset.id]; save(); renderTop(); drawChart(true);
  };
  $('#reload').onclick = () => { if (S.view === 'scan') scan(); else show(); };
  $('#auto').checked = S.auto;
  $('#auto').onchange = e => { S.auto = e.target.checked; save(); toast(S.auto ? 'Сканер будет обновляться каждые 5 минут, график — каждую минуту. О новых сигналах придёт уведомление.' : 'Автообновление выключено'); };

  function showView() {
    renderTop();
    if (S.view === 'chart') show();
    else { if (chart) { chart.remove(); chart = null; drawnKey = ''; } renderScan(); scanStatus(); }
  }

  // Выбор инструмента
  function renderPick() {
    const q = $('#pickSearch').value.trim().toLowerCase();
    const groups = Object.keys(GROUPS).map(g => {
      const items = INST.filter(i => i.group === g && (!q || (i.label + ' ' + i.symbol + ' ' + (i.name || '')).toLowerCase().includes(q)));
      if (!items.length) return '';
      return `<div class="menu-g">${GROUPS[g]}</div>` + items.map(i => {
        const inf = info(i, '4h');
        const dot = inf && inf.sig ? `<i class="sd ${inf.sig > 0 ? 'l' : 's'}"></i>` : '<i class="sd"></i>';
        return `<button data-id="${iid(i)}" class="${iid(i) === S.inst ? 'on' : ''}">${dot}<b>${esc(i.label)}</b><span>${esc(i.name || '')}</span></button>`;
      }).join('');
    }).join('');
    $('#pickList').innerHTML = groups || '<div class="note" style="padding:8px">Ничего не найдено</div>';
  }
  $('#pickBtn').onclick = e => {
    e.stopPropagation();
    const m = $('#pickMenu'); m.hidden = !m.hidden;
    if (!m.hidden) { $('#pickSearch').value = ''; renderPick(); $('#pickSearch').focus(); }
  };
  $('#pickSearch').oninput = renderPick;
  $('#pickSearch').onkeydown = e => {
    if (e.key === 'Escape') $('#pickMenu').hidden = true;
    if (e.key === 'Enter') { const b = $('#pickList button'); if (b) b.click(); }
  };
  $('#pickList').onclick = e => { const b = e.target.closest('button'); if (!b) return; $('#pickMenu').hidden = true; openChart(b.dataset.id, S.tf); };
  document.addEventListener('click', e => { if (!e.target.closest('.picker')) $('#pickMenu').hidden = true; });

  function openChart(id, tf) {
    S.inst = id;
    const i = cur();
    S.tf = tfsOf(i).includes(tf) ? tf : '4h';
    S.view = 'chart'; save(); showView();
  }

  // ---------- Сканер ----------
  let scanning = false, scanDone = 0, scanTotal = 0, scanAt = null, firstScan = true, prevFresh = null;

  function scanStatus() {
    if (scanning) status('busy', `Сканирую ${scanDone} из ${scanTotal}…`);
    else if (scanAt) {
      const errs = INST.filter(i => SCAN_TFS.some(tf => ERR[key(i, tf)])).length;
      status(errs ? 'err' : 'ok', `Сканер · ${INST.length} инструментов · ${stampOf(scanAt)}${errs ? ` · без данных: ${errs}` : ''}`);
    }
  }
  const stampOf = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

  async function scan(quiet) {
    if (scanning) return;
    scanning = true; scanDone = 0;
    // крипта и Мосбиржа вперемешку — у них разные очереди запросов, так быстрее
    const jobs = [], cr = INST.filter(i => i.src === 'bybit'), mx = INST.filter(i => i.src !== 'bybit');
    for (const tf of SCAN_TFS) for (let n = 0; n < Math.max(cr.length, mx.length); n++) {
      if (cr[n]) jobs.push([cr[n], tf]);
      if (mx[n]) jobs.push([mx[n], tf]);
    }
    scanTotal = jobs.length;
    $('#scanBtn').disabled = true; $('#scanProg').classList.add('on');
    const tick = () => { $('#scanBar').style.width = (scanDone / scanTotal * 100) + '%'; $('#scanText').textContent = `${scanDone} / ${scanTotal}`; scanStatus(); };
    const redraw = debounce(() => { if (S.view === 'scan') renderScan(); }, 250);
    tick();
    let p = 0;
    const worker = async () => {
      while (p < jobs.length) {
        const [i, tf] = jobs[p++];
        try { await load(i, tf); } catch {}
        scanDone++; tick(); redraw();
      }
    };
    await Promise.all(Array.from({ length: 8 }, worker));
    scanning = false; scanAt = new Date();
    $('#scanBtn').disabled = false; $('#scanProg').classList.remove('on');
    if (S.view === 'scan') renderScan();
    scanStatus();
    announce(quiet);
  }

  // Сообщить о новых свежих сигналах.
  function announce(quiet) {
    const ev = freshEvents();
    const keys = new Set(ev.map(e => e.k));
    if (firstScan) {
      firstScan = false;
      const n = ev.filter(e => e.o.sig !== 0).length;
      toast(n ? `Свежих сигналов: ${n} (не старше ${S.fresh} свечей)` : 'Свежих сигналов нет');
    } else if (prevFresh) {
      const news = ev.filter(e => !prevFresh.has(e.k) && e.o.sig !== 0 && e.o.since === 0);
      if (news.length) {
        const text = news.slice(0, 6).map(e => `${e.i.label} ${tfLabel(e.i, e.tf)} ${e.o.sig > 0 ? 'лонг' : 'шорт'}`).join(', ') + (news.length > 6 ? ` и ещё ${news.length - 6}` : '');
        toast('Новые сигналы: ' + text);
        try { if (quiet) new Notification('Hawkes Scanner — новые сигналы', { body: text }); } catch {}
      }
    }
    prevFresh = keys;
  }

  function freshEvents() {
    const out = [];
    for (const i of INST) for (const tf of SCAN_TFS) {
      const o = info(i, tf);
      if (o && o.fresh) out.push({ i, tf, o, k: `${iid(i)}|${tf}|${o.startMs}|${o.sig}` });
    }
    // сначала входы, потом выходы; внутри — от самых свежих
    return out.sort((a, b) => (!a.o.sig - !b.o.sig) || a.o.since - b.o.since || (a.tf === '1d' ? -1 : 1));
  }

  function renderFresh() {
    const ev = freshEvents().filter(e => S.fGroup === 'all' || e.i.group === S.fGroup);
    const ago = o => o.since === 0 ? 'последняя свеча' : `${o.since} св. назад`;
    $('#fresh').innerHTML = `
      <div class="fresh-h"><h3>Свежие сигналы</h3>
        <label class="sel">не старше <select id="freshN">${[1, 2, 3, 5, 10].map(v => `<option value="${v}" ${v === S.fresh ? 'selected' : ''}>${v}</option>`).join('')}</select> свечей</label>
      </div>
      <div class="fresh-list">${ev.length ? ev.map(({ i, tf, o }) => {
        const side = o.sig ? (o.sig > 0 ? 'l' : 's') : 'x';
        const what = o.sig > 0 ? '▲ Лонг' : o.sig < 0 ? '▼ Шорт' : `● Выход из ${o.exited > 0 ? 'лонга' : 'шорта'}`;
        return `<button class="ev ${side}" data-id="${iid(i)}" data-tf="${tf}" title="${esc(i.name || '')} · ${TFS[i.group][tf].name} · с ${fdate(o.startMs, tf)}">
          <b>${esc(i.label)}</b><span class="tfb">${tfLabel(i, tf)}</span><span class="what">${what}</span>
          <span class="ago">${ago(o)}</span>${Number.isFinite(o.pnl) ? `<span class="${pcls(o.pnl)}">${pct(o.pnl, 1)}</span>` : ''}</button>`;
      }).join('') : `<span class="note" style="margin:0">${scanAt || scanDone ? 'Свежих сигналов нет — все позиции открыты давно или рынок вне сигнала.' : 'Сканирование…'}</span>`}</div>`;
  }
  $('#fresh').addEventListener('change', e => { if (e.target.id === 'freshN') { S.fresh = +e.target.value; save(); renderScan(); } });
  $('#fresh').addEventListener('click', e => { const b = e.target.closest('.ev'); if (b) openChart(b.dataset.id, b.dataset.tf); });

  const COLS = [
    { id: 'name', label: 'Инструмент', get: (i) => i.label },
    { id: 'price', label: 'Цена', get: (i, a) => a && a.close },
    { id: 'chg', label: 'За день', get: (i, a, d) => dayChange(a, d), title: 'Изменение с закрытия прошлой дневной свечи' },
  ];
  const TCOLS = [
    { id: 'sig', label: 'Сигнал', get: o => o ? (o.sig ? (o.fresh ? 3 : 2) * o.sig : 0) : -9, title: 'Свежий выход тоже показывается, пока он не старше выбранного числа свечей' },
    { id: 'since', label: 'Вход', get: o => o && o.sig ? o.since : 1e9, title: 'Сколько свечей назад открыта позиция' },
    { id: 'pnl', label: 'P&L', get: o => o && o.sig && Number.isFinite(o.pnl) ? o.pnl : -1e9, title: 'Результат открытой позиции' },
    { id: 'zp', label: 'Z цены', get: o => o ? o.zp : NaN },
    { id: 'zv', label: 'Z волат.', get: o => o ? o.zv : NaN, title: 'Z-score волатильности Хоукса' },
    { id: 'tot', label: 'Стратегия', get: o => o ? o.total : NaN, title: 'Доходность стратегии на всей загруженной истории' },
  ];
  const dayChange = (a, d) => a && d && d.prevClose ? a.close / d.prevClose - 1 : NaN;

  function rowData(i) {
    const a = info(i, '4h'), d = info(i, '1d');
    const dc = DATA[key(i, '1d')];
    if (d && dc) d.prevClose = dc.close[dc.close.length - 1]; // последняя закрытая дневная свеча
    return { i, a, d };
  }
  function score(r) {
    // свежие сверху, потом в позиции, потом по силе отклонения волатильности
    const f = o => o ? (o.fresh && o.sig ? 3 - o.since / 100 : o.sig ? 2 : o.fresh ? 1 : 0) : -1;
    return Math.max(f(r.a), f(r.d) + 0.001) + (r.a && r.d && r.a.sig && r.a.sig === r.d.sig ? 0.5 : 0);
  }

  function renderScan() {
    seg($('#fGroup'), [{ id: 'all', label: 'Все' }, { id: 'crypto', label: 'Крипта' }, { id: 'moex', label: 'Мосбиржа' }], S.fGroup, id => { S.fGroup = id; save(); renderScan(); });
    seg($('#fShow'), [{ id: 'all', label: 'Все' }, { id: 'pos', label: 'В позиции' }, { id: 'fresh', label: 'Свежие' }, { id: 'both', label: '4ч = 1д' }], S.fShow, id => { S.fShow = id; save(); renderScan(); });
    renderFresh();
    const q = $('#fSearch').value.trim().toLowerCase();
    let rows = INST.filter(i => S.fGroup === 'all' || i.group === S.fGroup)
      .filter(i => !q || (i.label + ' ' + i.symbol + ' ' + (i.name || '')).toLowerCase().includes(q))
      .map(rowData)
      .filter(r => S.fShow === 'all'
        || (S.fShow === 'pos' && ((r.a && r.a.sig) || (r.d && r.d.sig)))
        || (S.fShow === 'fresh' && ((r.a && r.a.fresh) || (r.d && r.d.fresh)))
        || (S.fShow === 'both' && r.a && r.d && r.a.sig && r.a.sig === r.d.sig));
    const { col, dir } = S.sort;
    const val = r => {
      if (col === 'score') return score(r);
      const [tf, c] = col.split('.');
      if (c) return TCOLS.find(x => x.id === c).get(tf === '4h' ? r.a : r.d);
      return COLS.find(x => x.id === col).get(r.i, r.a, r.d);
    };
    rows.sort((x, y) => {
      let a = val(x), b = val(y);
      if (typeof a === 'string') return dir * a.localeCompare(b);
      a = Number.isFinite(a) ? a : -Infinity; b = Number.isFinite(b) ? b : -Infinity;
      return dir * (b - a) || x.i.label.localeCompare(y.i.label);
    });

    const th = (id, label, title, cls = '') => `<th class="${cls} ${col === id ? 'sorted' : ''}" data-sort="${id}" ${title ? `title="${title}"` : ''}>${label}${col === id ? (dir > 0 ? ' ↓' : ' ↑') : ''}</th>`;
    const zc = v => { if (!Number.isFinite(v)) return '<td class="z na">—</td>'; const t = Math.min(1, Math.abs(v) / 3); return `<td class="z" style="color:${v < 0 ? `rgb(${Math.round(150 - 60 * t)},${Math.round(170 - 30 * t)},255)` : `rgb(255,${Math.round(190 - 80 * t)},${Math.round(140 - 90 * t)})`};${Math.abs(v) >= 2 ? 'font-weight:600' : ''}">${(v > 0 ? '+' : '') + v.toFixed(2)}</td>`; };
    const tcells = (i, o, tf) => {
      const k = key(i, tf);
      if (!o) return `<td class="sigc" colspan="6">${ERR[k] ? `<span class="na" title="${esc(ERR[k])}">нет данных</span>` : pending[k] ? '<span class="na">загрузка…</span>' : '<span class="na">—</span>'}</td>`;
      const badge = o.sig > 0 ? '<span class="sb l">Лонг</span>' : o.sig < 0 ? '<span class="sb s">Шорт</span>' : o.fresh ? '<span class="sb x">Выход</span>' : '<span class="sb n">—</span>';
      const tip = `${TFS[i.group][tf].name}: сделок ${o.trades}, в плюс ${Number.isFinite(o.win) ? Math.round(o.win * 100) + '%' : '—'}, profit factor ${num(o.pf)}`;
      return `<td class="sigc" data-tf="${tf}" title="${tip}">${badge}${o.fresh && o.sig ? '<span class="new">новый</span>' : ''}</td>
        <td class="dim" data-tf="${tf}" title="${o.sig ? 'Вход ' + fdate(o.startMs, tf) : ''}">${o.sig ? (o.since === 0 ? 'сейчас' : o.since + ' св.') : ''}</td>
        <td data-tf="${tf}" class="${o.sig ? pcls(o.pnl) : ''}">${o.sig ? pct(o.pnl, 1) : ''}</td>
        ${zc(o.zp)}${zc(o.zv)}
        <td data-tf="${tf}" class="${pcls(o.total)} dim2">${pct(o.total, 0)}</td>`;
    };
    const head = `<thead>
      <tr class="g"><th colspan="3"></th><th colspan="6" class="gh">4 часа</th><th colspan="6" class="gh">1 день</th></tr>
      <tr>${th('score', '★', 'Сначала свежие сигналы', 'star')}${COLS.map(c => th(c.id, c.label, c.title, c.id === 'name' ? 'l' : '')).join('')}
      ${['4h', '1d'].map(tf => TCOLS.map((c, n) => th(tf + '.' + c.id, c.label, c.title, n === 0 ? 'gs' : '')).join('')).join('')}</tr></thead>`;
    const body = rows.map(r => {
      const { i, a, d } = r, both = a && d && a.sig && a.sig === d.sig;
      const ch = dayChange(a, d);
      return `<tr data-id="${iid(i)}" class="${both ? 'both' : ''}">
        <td class="star">${both ? `<span title="4ч и 1д в одну сторону" class="${a.sig > 0 ? 'pos' : 'neg'}">◆</span>` : ''}</td>
        <td class="l name"><b>${esc(i.label)}</b><span>${esc(i.name || '')}</span><em class="src ${i.group}">${i.group === 'crypto' ? 'Bybit' : 'MOEX'}</em></td>
        <td>${a ? price(a.close) : d ? price(d.close) : '—'}</td>
        <td class="${pcls(ch)}">${pct(ch)}</td>
        ${tcells(i, a, '4h')}${tcells(i, d, '1d')}</tr>`;
    }).join('');
    $('#scanTable').innerHTML = `<table class="st">${head}<tbody>${body || `<tr><td colspan="15" class="empty">Нет инструментов под фильтр</td></tr>`}</tbody></table>`;
  }
  $('#scanTable').onclick = e => {
    const h = e.target.closest('th[data-sort]');
    if (h) { const c = h.dataset.sort; S.sort = { col: c, dir: S.sort.col === c ? -S.sort.dir : (c === 'name' ? -1 : 1) }; save(); renderScan(); return; }
    const tr = e.target.closest('tr[data-id]'); if (!tr) return;
    const td = e.target.closest('td[data-tf]');
    openChart(tr.dataset.id, td ? td.dataset.tf : '4h');
  };
  $('#fSearch').oninput = debounce(renderScan, 120);
  $('#scanBtn').onclick = () => scan();

  // Список инструментов
  let addSrc = 'bybit';
  function renderList() {
    $('#instList').innerHTML = Object.keys(GROUPS).map(g => `<div class="menu-g">${GROUPS[g]}</div><div class="chips">` +
      INST.filter(i => i.group === g).map(i => `<span class="ichip" title="${esc(i.name || '')}">${esc(i.label)}<button data-id="${iid(i)}" title="Убрать">×</button></span>`).join('') + '</div>').join('');
  }
  $('#listBtn').onclick = () => { const d = $('#drawer'); d.hidden = !d.hidden; if (!d.hidden) { renderList(); $('#addSym').focus(); } };
  $('#drawerClose').onclick = () => { $('#drawer').hidden = true; };
  $('#addSrc').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    addSrc = b.dataset.id;
    $('#addSrc').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    $('#addSym').placeholder = addSrc === 'bybit' ? 'Тикер, например PENDLE' : 'Тикер, например SVCB';
    $('#addHint').textContent = addSrc === 'bybit' ? 'Фьючерсы Bybit к USDT. Можно писать без «USDT».' : 'Акции Мосбиржи (режим T+, TQBR), тикер как в терминале: SBER, GAZP…';
  };
  async function addInst() {
    let s = $('#addSym').value.trim().toUpperCase().replace(/[^A-Z0-9_.-]/g, '');
    if (!s) return;
    let it;
    if (addSrc === 'bybit') { if (!s.endsWith('USDT')) s += 'USDT'; it = { src: 'bybit', group: 'crypto', symbol: s, label: s.replace(/USDT$/, ''), name: '', quote: 'USDT' }; }
    else it = share(s, '');
    if (INST.some(i => iid(i) === iid(it))) { toast(`${it.label} уже в списке`); return; }
    $('#addBtn').disabled = true;
    const r = await window.desk.check(it);
    $('#addBtn').disabled = false;
    if (!r.ok) { toast(r.msg, true); return; }
    if (r.name) it.name = r.name;
    S.removed = S.removed.filter(x => x !== iid(it));
    if (!DEFAULT.some(i => iid(i) === iid(it))) S.custom.push(it);
    save(); rebuildList(); renderList(); $('#addSym').value = '';
    toast(`${it.label} добавлен, загружаю…`);
    await Promise.all(SCAN_TFS.map(tf => load(it, tf).catch(() => {})));
    renderScan();
  }
  $('#addBtn').onclick = addInst;
  $('#addSym').onkeydown = e => { if (e.key === 'Enter') addInst(); };
  $('#instList').onclick = e => {
    const b = e.target.closest('button[data-id]'); if (!b) return;
    const id = b.dataset.id;
    if (INST.length <= 1) return;
    if (DEFAULT.some(i => iid(i) === id)) S.removed.push(id); else S.custom = S.custom.filter(i => iid(i) !== id);
    if (S.inst === id) S.inst = iid(INST.find(i => iid(i) !== id));
    save(); rebuildList(); renderList(); renderScan();
  };
  $('#instReset').onclick = () => { S.removed = []; S.custom = []; save(); rebuildList(); renderList(); scan(); };

  // ---------- График ----------
  let chart, idx = new Map(), drawnKey = '';

  function seriesData(times, arr, f = v => v) {
    return times.map((t, i) => Number.isFinite(arr[i]) ? { time: t, value: f(arr[i]) } : { time: t });
  }
  function hline(s, p, color, style = 2) {
    s.createPriceLine({ price: p, color, lineWidth: 1, lineStyle: style, axisLabelVisible: false, lineVisible: true });
  }

  function drawChart(keepRange) {
    const inst = cur(), k = key(inst, S.tf);
    const c = DATA[k], r = RES[k];
    let range = null;
    if (chart) {
      if (keepRange && drawnKey === k) range = chart.timeScale().getVisibleLogicalRange();
      chart.remove(); chart = null;
    }
    if (!c || !r || S.view !== 'chart') return;
    drawnKey = k;
    const tf = S.tf, T = c.time, n = T.length;
    idx = new Map(T.map((t, i) => [t, i]));

    chart = LC.createChart($('#chart'), {
      autoSize: true,
      layout: {
        background: { type: 'solid', color: C.bg }, textColor: C.muted, fontSize: 11,
        fontFamily: '"Segoe UI", system-ui, sans-serif',
        panes: { separatorColor: C.line, separatorHoverColor: '#3a4757', enableResize: true },
      },
      grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
      crosshair: { mode: LC.CrosshairMode.Normal, vertLine: { color: '#3a4757', labelBackgroundColor: '#2a3240' }, horzLine: { color: '#3a4757', labelBackgroundColor: '#2a3240' } },
      rightPriceScale: { borderColor: C.line, minimumWidth: 74 },
      timeScale: { borderColor: C.line, timeVisible: tf !== '1d', secondsVisible: false, rightOffset: 8 },
      localization: { locale: 'ru-RU' },
    });

    // Панель цены: фон позиции, свечи, отметки сделок
    const pos = chart.addSeries(LC.AreaSeries, { priceScaleId: 'pos', lineVisible: false, lineWidth: 1, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false, lineType: 1, autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 1 } }) }, 0);
    pos.priceScale().applyOptions({ scaleMargins: { top: 0, bottom: 0 }, visible: false });
    pos.setData(T.map((t, i) => {
      const col = r.sig[i] === 1 ? 'rgba(47,191,138,0.08)' : r.sig[i] === -1 ? 'rgba(239,84,104,0.09)' : 'rgba(0,0,0,0)';
      return { time: t, value: 1, topColor: col, bottomColor: col, lineColor: 'rgba(0,0,0,0)' };
    }));

    const d = decOf(c.close[n - 1]);
    const candles = chart.addSeries(LC.CandlestickSeries, {
      upColor: C.long, downColor: C.short, wickUpColor: C.long, wickDownColor: C.short, borderVisible: false,
      priceFormat: { type: 'price', precision: d, minMove: Math.pow(10, -d) },
    }, 0);
    candles.setData(T.map((t, i) => ({ time: t, open: c.open[i], high: c.high[i], low: c.low[i], close: c.close[i] })));

    const marks = [];
    for (let i = 1; i < n; i++) {
      const s = r.sig[i], p = r.sig[i - 1];
      if (s === p) continue;
      if (s === 1) marks.push({ time: T[i], position: 'belowBar', color: C.long, shape: 'arrowUp', text: 'L' });
      else if (s === -1) marks.push({ time: T[i], position: 'aboveBar', color: C.short, shape: 'arrowDown', text: 'S' });
      else marks.push({ time: T[i], position: p === 1 ? 'aboveBar' : 'belowBar', color: C.accent, shape: 'circle', size: 0.6 });
    }
    LC.createSeriesMarkers(candles, marks);

    let pane = 0;
    const factors = [3];

    if (S.panes.vol) {
      pane++; factors.push(1);
      const vh = chart.addSeries(LC.LineSeries, { color: '#38bdf8', lineWidth: 2, priceLineVisible: false, lastValueVisible: true, priceFormat: { type: 'price', precision: 3, minMove: 0.001 } }, pane);
      vh.setData(seriesData(T, r.vh));
      const q95 = chart.addSeries(LC.LineSeries, { color: 'rgba(239,84,104,.7)', lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false }, pane);
      q95.setData(seriesData(T, r.q95));
      const q05 = chart.addSeries(LC.LineSeries, { color: 'rgba(47,191,138,.7)', lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false }, pane);
      q05.setData(seriesData(T, r.q05));
    }

    if (S.panes.zp) {
      pane++; factors.push(1);
      const other = bench(inst);
      const ro = other && RES[key(other, tf)], co = other && DATA[key(other, tf)];
      if (ro && co) {
        // только точки, которые есть на шкале текущего инструмента (у разных бирж разное время торгов)
        const zo = chart.addSeries(LC.LineSeries, { color: 'rgba(133,146,163,.55)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, title: other.label }, pane);
        zo.setData(co.time.map((t, i) => idx.has(t) && Number.isFinite(ro.zPrice[i]) ? { time: t, value: ro.zPrice[i] } : null).filter(Boolean));
      }
      const zp = chart.addSeries(LC.LineSeries, { color: '#e8b44a', lineWidth: 2, priceLineVisible: false, title: inst.label, priceFormat: { type: 'price', precision: 2, minMove: 0.01 } }, pane);
      zp.setData(seriesData(T, r.zPrice));
      hline(zp, 2, 'rgba(239,84,104,.6)'); hline(zp, -2, 'rgba(47,191,138,.6)'); hline(zp, 0, '#2a3240', 0);
    }

    if (S.panes.zv) {
      pane++; factors.push(1);
      const zv = chart.addSeries(LC.HistogramSeries, { priceLineVisible: false, lastValueVisible: true, priceFormat: { type: 'price', precision: 2, minMove: 0.01 } }, pane);
      zv.setData(T.map((t, i) => {
        const v = r.zVol[i];
        if (!Number.isFinite(v)) return { time: t };
        const a = Math.min(1, Math.abs(v) / 3) * 0.75 + 0.2;
        return { time: t, value: v, color: v >= 0 ? `rgba(167,139,250,${a})` : `rgba(76,141,255,${a * 0.7})` };
      }));
      hline(zv, 2, 'rgba(167,139,250,.6)'); hline(zv, -2, 'rgba(76,141,255,.5)');
    }

    if (S.panes.eq) {
      pane++; factors.push(1.2);
      const fmt = { type: 'custom', formatter: v => (v >= 0 ? '+' : '') + v.toFixed(Math.abs(v) < 10 ? 1 : 0) + '%', minMove: 0.1 };
      const hold = chart.addSeries(LC.LineSeries, { color: 'rgba(133,146,163,.6)', lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, title: 'Держать', priceFormat: fmt }, pane);
      hold.setData(T.map((t, i) => ({ time: t, value: (r.hold[i] - 1) * 100 })));
      const eq = chart.addSeries(LC.BaselineSeries, {
        baseValue: { type: 'price', price: 0 }, lineWidth: 2, priceLineVisible: false, title: 'Стратегия', priceFormat: fmt,
        topLineColor: C.long, topFillColor1: 'rgba(47,191,138,.22)', topFillColor2: 'rgba(47,191,138,.02)',
        bottomLineColor: C.short, bottomFillColor1: 'rgba(239,84,104,.02)', bottomFillColor2: 'rgba(239,84,104,.22)',
      }, pane);
      eq.setData(T.map((t, i) => ({ time: t, value: (r.equity[i] - 1) * 100 })));
    }

    chart.panes().forEach((p, i) => p.setStretchFactor(factors[i] || 1));
    if (range) chart.timeScale().setVisibleLogicalRange(range);
    else chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - 260), to: n + 6 });
    chart.subscribeCrosshairMove(p => legend(p && p.time !== undefined ? idx.get(p.time) : undefined));
    legend();
  }

  function legend(i) {
    const inst = cur(), k = key(inst, S.tf), c = DATA[k], r = RES[k];
    if (!c || !r) { $('#legend').innerHTML = ''; return; }
    if (i === undefined) i = c.close.length - 1;
    const ch = i > 0 ? c.close[i] / c.close[i - 1] - 1 : NaN;
    const sig = r.sig[i] === 1 ? '<b class="pos">Лонг</b>' : r.sig[i] === -1 ? '<b class="neg">Шорт</b>' : '<b>Вне рынка</b>';
    $('#legend').innerHTML = `
      <span><b>${esc(pair(inst))} · ${TFS[inst.group][S.tf].name}</b></span>
      <span>${fdate(c.ms[i], S.tf)}</span>
      <span>О <b>${price(c.open[i])}</b></span><span>М <b>${price(c.high[i])}</b></span>
      <span>Н <b>${price(c.low[i])}</b></span><span>З <b>${price(c.close[i])}</b> <span class="${pcls(ch)}">${pct(ch)}</span></span>
      <span>${sig}</span>
      <span>Хоукс <b>${num(r.vh[i], 3)}</b></span>
      <span>Z цены <b>${num(r.zPrice[i])}</b></span>
      <span>Z волат. <b>${num(r.zVol[i])}</b></span>
      <span>Капитал <b class="${pcls(r.equity[i] - 1)}">${pct(r.equity[i] - 1, 1)}</b></span>`;
  }

  // ---------- Боковая панель ----------
  function zColor(z) {
    if (!Number.isFinite(z)) return null;
    const t = Math.min(1, Math.abs(z) / 3);
    const a = [42, 50, 64], b = z < 0 ? [47, 111, 224] : [224, 97, 47];
    return `rgb(${a.map((x, j) => Math.round(x + (b[j] - x) * t)).join(',')})`;
  }

  function renderHeat() {
    const inst = cur(), tfs = tfsOf(inst), list = [inst, bench(inst)].filter(Boolean);
    $('#heat').style.gridTemplateColumns = `88px repeat(${tfs.length}, 1fr)`;
    let h = '<div></div>' + tfs.map(k => `<div class="h">${TFS[inst.group][k].label}</div>`).join('');
    list.forEach((a, ai) => {
      if (ai) h += '<div class="sep"></div>';
      for (const [name, f] of [['Цена', 'zPrice'], ['Волат.', 'zVol'], ['Сигнал', 'sig']]) {
        h += `<div class="rl"><b style="${name === 'Цена' ? '' : 'visibility:hidden'}">${esc(a.label)}</b>${name}</div>`;
        for (const tf of tfs) {
          const r = RES[key(a, tf)], id = iid(a);
          const c = id === S.inst && tf === S.tf ? ' cur' : '';
          if (!r) { h += `<div class="c na${c}" data-a="${id}" data-t="${tf}">${ERR[key(a, tf)] ? '×' : '…'}</div>`; continue; }
          const v = r[f][r[f].length - 1];
          if (f === 'sig') {
            const [txt, col] = v === 1 ? ['L', 'rgba(47,191,138,.28)'] : v === -1 ? ['S', 'rgba(239,84,104,.3)'] : ['—', '#1a2029'];
            h += `<div class="c${c}" style="background:${col}" data-a="${id}" data-t="${tf}" title="${esc(a.label)} ${TFS[a.group][tf].name}: ${v === 1 ? 'лонг' : v === -1 ? 'шорт' : 'вне рынка'}">${txt}</div>`;
          } else {
            const col = zColor(v), p = S.params[a.group][tf];
            h += `<div class="c${c}${col ? '' : ' na'}" style="${col ? 'background:' + col : ''}" data-a="${id}" data-t="${tf}" title="${esc(a.label)} ${TFS[a.group][tf].name}, окно ${f === 'zPrice' ? p.zPrice : p.zVol}">${Number.isFinite(v) ? (v > 0 ? '+' : '') + v.toFixed(1) : '—'}</div>`;
          }
        }
      }
    });
    $('#heat').innerHTML = h;
  }
  $('#heat').onclick = e => { const c = e.target.closest('.c'); if (c) openChart(c.dataset.a, c.dataset.t); };

  function renderNow() {
    const inst = cur(), k = key(inst, S.tf), c = DATA[k], r = RES[k];
    if (!c || !r) { $('#now').innerHTML = `<span class="label">${ERR[k] ? 'Нет данных: ' + esc(ERR[k]) : 'Нет данных'}</span>`; return; }
    const n = c.close.length - 1, s = r.sig[n];
    const ch = c.close[n] / c.close[n - 1] - 1;
    const last = r.trades[r.trades.length - 1];
    const tz = new Date().getTimezoneOffset() * 60e3;
    let sub = '';
    if (s !== 0 && last && last.open) sub = `С ${fdate(last.entryTime * 1000 + tz, S.tf)} по ${price(last.entryPrice)} · <span class="${pcls(last.pct)}">${pct(last.pct)}</span>`;
    else if (last) sub = `Последняя сделка: ${last.side === 1 ? 'лонг' : 'шорт'} <span class="${pcls(last.pct)}">${pct(last.pct)}</span>`;
    const st = s === 1 ? ['long', 'Лонг'] : s === -1 ? ['short', 'Шорт'] : ['flat', 'Вне рынка'];
    $('#now').innerHTML = `
      <span class="label">${esc(inst.label)} · ${TFS[inst.group][S.tf].name} · сигнал</span><span class="label" style="text-align:right">Закрытие свечи</span>
      <span class="state ${st[0]}">${st[1]}</span><span class="price">${price(c.close[n])}</span>
      <span class="sub">${sub}</span><span class="sub r ${pcls(ch)}">${pct(ch)}</span>
      <span class="sub" style="grid-column:1/-1">Волатильность ${num(r.vh[n], 3)} · вход выше ${num(r.q95[n], 3)} · выход ниже ${num(r.q05[n], 3)}</span>`;
  }

  function renderStats() {
    const inst = cur(), k = key(inst, S.tf), c = DATA[k], r = RES[k];
    if (!c || !r) { $('#tab-stats').innerHTML = ''; return; }
    const m = r.m, p = S.params[inst.group][S.tf];
    $('#tab-stats').innerHTML = `
      <div class="metrics">
        <div class="metric wide"><span>Доходность стратегии</span><b class="${pcls(m.total)}">${pct(m.total, 1)}</b></div>
        <div class="metric"><span>Купить и держать</span><b class="${pcls(m.hold)}">${pct(m.hold, 1)}</b></div>
        <div class="metric"><span>Profit factor</span><b>${num(m.pf)}</b></div>
        <div class="metric"><span>Макс. просадка</span><b class="neg">${pct(m.maxDD, 1)}</b></div>
        <div class="metric"><span>Сделок</span><b>${m.trades}</b> <span style="display:inline;margin-left:6px;font-size:12px">${Number.isFinite(m.winRate) ? Math.round(m.winRate * 100) + '% в плюс' : ''}</span></div>
      </div>
      <div class="rows">
        <div class="row"><span>Лонги</span><b>${m.longs} · ${Number.isFinite(m.longWin) ? Math.round(m.longWin * 100) + '%' : '—'} · <span class="${pcls(m.longAvg)}">${pct(m.longAvg)}</span></b></div>
        <div class="row"><span>Шорты</span><b>${m.shorts} · ${Number.isFinite(m.shortWin) ? Math.round(m.shortWin * 100) + '%' : '—'} · <span class="${pcls(m.shortAvg)}">${pct(m.shortAvg)}</span></b></div>
        <div class="row"><span>Средняя сделка</span><b class="${pcls(m.avg)}">${pct(m.avg)}</b></div>
        <div class="row"><span>Время в рынке</span><b>${Math.round(m.inMarket * 100)}%</b></div>
        <div class="row"><span>Период</span><b>${fdate(c.ms[0], '1d')} — ${fdate(c.ms[c.ms.length - 1], '1d')}</b></div>
        <div class="row"><span>Свечей</span><b>${c.close.length.toLocaleString('ru-RU')}</b></div>
      </div>
      <div class="note">Лонги и шорты: количество · доля прибыльных · средний результат. Доходность в обычных процентах, с реинвестированием, комиссия ${p.fee}% за сторону. Сигналы считаются только по закрытым свечам${inst.src === 'moex' ? ' (данные Мосбиржи — с задержкой 15 минут)' : ''}. Прошлые результаты не гарантируют будущих.</div>`;
  }

  const PARAMS = [
    { group: 'Сигнал' },
    { id: 'kappa', label: 'Затухание Хоукса (κ)', min: 0.01, max: 0.5, step: 0.01, hint: 'Меньше — волатильность «помнит» дольше и сигналов меньше. Больше — реагирует быстрее.' },
    { id: 'norm', label: 'Окно ATR, свечей', min: 10, max: 1500, step: 1, hint: 'За сколько свечей считать средний размах для нормализации.' },
    { id: 'look', label: 'Окно процентилей, свечей', min: 10, max: 1500, step: 1, hint: 'За сколько свечей искать 5-й и 95-й процентили волатильности.' },
    { group: 'Z-score' },
    { id: 'zPrice', label: 'Окно z-score цены', min: 5, max: 2000, step: 1, presets: [20, 50, 100, 200, 500] },
    { id: 'zVol', label: 'Окно z-score волатильности', min: 5, max: 2000, step: 1, presets: [20, 50, 100, 200, 500] },
    { group: 'Торговля' },
    { id: 'fee', label: 'Комиссия за сторону, %', min: 0, max: 0.2, step: 0.005, hint: 'Bybit: тейкер около 0,055% на фьючерсах. Мосбиржа: зависит от брокера, обычно 0,03–0,06%.' },
  ];
  function renderParams() {
    const inst = cur(), p = S.params[inst.group][S.tf], t = TFS[inst.group][S.tf];
    $('#tab-params').innerHTML = `
      <div class="card-h"><h3>Параметры · ${t.name}</h3><button class="btn ghost" id="resetP" style="padding:3px 9px;font-size:12px">Стандартные</button></div>
      ${PARAMS.map(d => d.group ? `<div class="group-t">${d.group}</div>` : `
        <div class="param">
          <div class="ph"><label for="p-${d.id}">${d.label}</label><input type="number" id="p-${d.id}" data-id="${d.id}" min="${d.min}" max="${d.max}" step="${d.step}" value="${p[d.id]}"></div>
          <input type="range" data-id="${d.id}" min="${d.min}" max="${d.max}" step="${d.step}" value="${p[d.id]}">
          ${d.presets ? `<div class="presets">${d.presets.map(v => `<button data-id="${d.id}" data-v="${v}" class="${+p[d.id] === v ? 'on' : ''}">${v}</button>`).join('')}<button data-id="${d.id}" data-v="${t.zw}" class="${+p[d.id] === t.zw ? 'on' : ''}">Стандарт ${t.zw}</button></div>` : ''}
          ${d.hint ? `<small>${d.hint}</small>` : ''}
        </div>`).join('')}
      <div class="note">Настройки сохраняются отдельно для каждого таймфрейма и применяются ко всем инструментам группы «${GROUPS[inst.group]}» — в том числе в сканере.</div>`;
  }
  const applyParams = debounce(() => {
    const g = cur().group;
    for (const i of INST) if (i.group === g) compute(i, S.tf);
    drawChart(true); renderSide();
  }, 150);
  function setParam(id, v) {
    const d = PARAMS.find(x => x.id === id);
    v = Math.min(d.max, Math.max(d.min, +v));
    if (!Number.isFinite(v)) return;
    if (d.step >= 1) v = Math.round(v);
    S.params[cur().group][S.tf][id] = v; save();
    document.querySelectorAll(`#tab-params [data-id="${id}"]`).forEach(el => {
      if (el.tagName === 'INPUT') { if (document.activeElement !== el) el.value = v; }
      else el.classList.toggle('on', +el.dataset.v === v);
    });
    applyParams();
  }
  $('#tab-params').addEventListener('input', e => { if (e.target.dataset.id) setParam(e.target.dataset.id, e.target.value); });
  $('#tab-params').addEventListener('click', e => {
    if (e.target.id === 'resetP') { const g = cur().group; S.params[g][S.tf] = defParams(g, S.tf); save(); renderParams(); applyParams(); return; }
    const b = e.target.closest('.presets button'); if (b) setParam(b.dataset.id, b.dataset.v);
  });

  function renderTrades() {
    const inst = cur(), r = RES[key(inst, S.tf)];
    if (!r) { $('#tab-trades').innerHTML = ''; return; }
    const tz = new Date().getTimezoneOffset() * 60e3;
    const list = r.trades.slice().reverse().slice(0, 300);
    $('#tab-trades').innerHTML = !list.length ? '<div class="note">Сделок нет. Попробуй уменьшить окна или изменить κ.</div>' : `
      <div class="tbl-wrap"><table class="trades">
        <thead><tr><th></th><th>Вход</th><th>Цена</th><th title="Сколько свечей длилась сделка">Св.</th><th style="text-align:right">Итог</th></tr></thead>
        <tbody>${list.map(t => `<tr data-t="${t.entryTime}">
          <td><span class="tag ${t.side === 1 ? 'l' : 's'}">${t.side === 1 ? 'L' : 'S'}</span></td>
          <td title="Выход: ${t.open ? 'сделка открыта' : fdate(t.exitTime * 1000 + tz, S.tf) + ' по ' + price(t.exitPrice)}">${fshort(t.entryTime * 1000 + tz, S.tf)}</td>
          <td>${price(t.entryPrice)}</td>
          <td>${t.bars}</td>
          <td style="text-align:right" class="${pcls(t.pct)}">${t.open ? '<span class="open-dot" title="Сделка открыта"></span>' : ''}${pct(t.pct)}</td></tr>`).join('')}</tbody>
      </table></div>
      <div class="note">Показаны последние ${list.length} из ${r.trades.length}. Нажми на сделку — график перейдёт к ней. Наведи на дату — увидишь выход.</div>`;
  }
  $('#tab-trades').onclick = e => {
    const tr = e.target.closest('tr[data-t]'); if (!tr || !chart) return;
    const i = idx.get(+tr.dataset.t); if (i === undefined) return;
    chart.timeScale().setVisibleLogicalRange({ from: i - 120, to: i + 120 });
  };

  $('#sideTabs').onclick = e => { const b = e.target.closest('button'); if (!b) return; S.tab = b.dataset.t; save(); tabs(); };
  function tabs() {
    document.querySelectorAll('#sideTabs button').forEach(b => b.classList.toggle('on', b.dataset.t === S.tab));
    for (const t of ['stats', 'params', 'trades']) $('#tab-' + t).hidden = t !== S.tab;
  }

  function renderSide() { renderNow(); renderHeat(); renderStats(); renderTrades(); }
  function updated() { const i = cur(); status('ok', `${i.src === 'bybit' ? 'Bybit · фьючерс' : 'Мосбиржа · задержка 15 мин'} · обновлено ${stamp()}`); }

  // ---------- Показ графика ----------
  let showId = 0;
  async function show() {
    const my = ++showId;
    const inst = cur();
    if (!tfsOf(inst).includes(S.tf)) S.tf = '4h';
    renderTop(); renderParams(); tabs();
    const k = key(inst, S.tf);
    if (!DATA[k]) { $('#loader').classList.add('on'); $('#loaderText').textContent = `Загрузка ${pair(inst)}…`; }
    status('busy', `Загрузка ${pair(inst)} ${tfLabel(inst, S.tf)}…`);
    if (DATA[k]) { drawChart(false); renderSide(); }
    try {
      await load(inst, S.tf);
      if (my !== showId) return;
      $('#loader').classList.remove('on');
      drawChart(drawnKey === k); renderSide(); updated();
      const b = bench(inst);
      if (b) { await load(b, S.tf).catch(() => {}); if (my === showId) { drawChart(true); renderSide(); } }
      // остальные таймфреймы для таблицы z-score
      for (const tf of tfsOf(inst)) for (const a of [inst, b].filter(Boolean)) {
        if (my !== showId) return;
        if (!DATA[key(a, tf)]) { await load(a, tf).catch(() => {}); if (my === showId) renderHeat(); }
      }
    } catch (e) {
      if (my !== showId) return;
      $('#loader').classList.remove('on');
      status('err', `Нет связи с ${inst.src === 'bybit' ? 'Bybit' : 'Мосбиржей'}`);
      toast(`Не удалось загрузить ${pair(inst)}: ${ERR[k] || e.message || e}. Проверь интернет и нажми «Обновить».`, true);
      renderSide();
    }
  }

  // ---------- Автообновление ----------
  setInterval(() => {
    if (!S.auto || S.view !== 'chart') return;
    const inst = cur(), k = key(inst, S.tf), before = DATA[k] ? DATA[k].ms.length : 0;
    Promise.all([inst, bench(inst)].filter(Boolean).map(a => load(a, S.tf))).then(() => {
      if (S.view !== 'chart') return;
      if (DATA[k] && DATA[k].ms.length !== before) drawChart(true);
      renderSide(); updated();
    }).catch(() => {});
  }, 60e3);
  setInterval(() => { if (S.auto) scan(true); }, 5 * 60e3);
  if (window.Notification && Notification.permission === 'default') try { Notification.requestPermission(); } catch {}

  // ---------- Старт: сразу сканируем 4ч и 1д ----------
  showView();
  scan();
  window.__hs = { S, DATA, RES, ERR, INST: () => INST, info, scan, isScanning: () => scanning };
})();
