// Окно программы и загрузка свечей: Bybit (крипта) и Московская биржа (ISS). Публичные API, ключи не нужны.
const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const https = require('https');
const tls = require('tls');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const cacheDir = () => { const d = path.join(app.getPath('userData'), 'cache'); fs.mkdirSync(d, { recursive: true }); return d; };

// Не больше n запросов к одному источнику одновременно.
function limiter(n) {
  let active = 0; const queue = [];
  const next = () => { if (active >= n || !queue.length) return; active++; const { fn, res, rej } = queue.shift(); fn().then(res, rej).finally(() => { active--; next(); }); };
  return fn => new Promise((res, rej) => { queue.push({ fn, res, rej }); next(); });
}
const limit = { bybit: limiter(4), moex: limiter(4) };

// ---------- Bybit ----------
const BYBIT = 'https://api.bybit.com/v5/market';

async function bybitJson(url) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'hawkes-scanner' } });
      const j = await r.json();
      if (j.retCode === 0) return j.result;
      if (j.retCode === 10006) { await sleep(1500); continue; } // слишком часто — подождать
      const err = new Error(j.retMsg || 'Bybit: ошибка ' + j.retCode); err.fatal = true; throw err;
    } catch (e) {
      if (e.fatal || attempt === 3) throw e;
      await sleep(800 * (attempt + 1));
    }
  }
}

// Свечи в промежутке [start, end], от конца к началу по 1000 штук.
async function bybitRange(symbol, interval, start, end, onPage) {
  const rows = new Map();
  let cursor = end;
  while (cursor >= start) {
    const res = await limit.bybit(() => bybitJson(`${BYBIT}/kline?category=linear&symbol=${symbol}&interval=${interval}&start=${start}&end=${cursor}&limit=1000`));
    const list = res && res.list;
    if (!list || !list.length) break;
    for (const k of list) rows.set(+k[0], [+k[0], +k[1], +k[2], +k[3], +k[4], +k[5]]);
    const oldest = Math.min(...list.map(k => +k[0]));
    if (onPage) onPage(rows.size);
    if (oldest <= start || list.length < 1000) break;
    cursor = oldest - 1;
  }
  return [...rows.values()];
}

// ---------- Московская биржа (ISS) ----------
// Сертификат iss.moex.com выдан Russian Trusted Root CA (Минцифры). Его нет в стандартном списке Node,
// поэтому он лежит в certs/ и добавляется к стандартным корневым сертификатам только для запросов к ISS.
const MOEX_CA = [...tls.rootCertificates, fs.readFileSync(path.join(__dirname, 'certs', 'russian_trusted_root_ca.pem'), 'utf8')];
const moexAgent = new https.Agent({ ca: MOEX_CA, keepAlive: true, maxSockets: 4 });
const MSK = 3 * 3600e3; // Москва — UTC+3 круглый год

function moexGet(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { agent: moexAgent, headers: { 'User-Agent': 'hawkes-scanner' }, timeout: 20000 }, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', c => body += c);
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error('Мосбиржа: HTTP ' + res.statusCode));
        try { resolve(JSON.parse(body)); } catch (e) { reject(new Error('Мосбиржа: неверный ответ')); }
      });
    });
    req.on('timeout', () => req.destroy(new Error('Мосбиржа: нет ответа')));
    req.on('error', reject);
  });
}
async function moexJson(url) {
  for (let attempt = 0; ; attempt++) {
    try { return await limit.moex(() => moexGet(url)); }
    catch (e) { if (attempt === 3) throw e; await sleep(800 * (attempt + 1)); }
  }
}

const mskDate = ms => new Date(ms + MSK).toISOString().slice(0, 10);
const mskParse = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10), +s.slice(11, 13), +s.slice(14, 16)) - MSK;

// Свечи ISS с даты from (по Москве) до сегодня. ISS отдаёт по 500 строк — листаем через start.
async function moexRange(q, interval, fromMs, onPage) {
  const base = `https://iss.moex.com/iss/engines/${q.engine}/markets/${q.market}/boards/${q.board}/securities/${encodeURIComponent(q.symbol)}/candles.json`;
  const rows = [];
  for (let start = 0; ; start += 500) {
    const j = await moexJson(`${base}?from=${mskDate(fromMs)}&interval=${interval}&iss.meta=off&start=${start}`);
    const c = j.candles, col = Object.fromEntries(c.columns.map((n, i) => [n, i]));
    for (const r of c.data) {
      if (r[col.open] == null) continue;
      rows.push([mskParse(r[col.begin]), r[col.open], r[col.high], r[col.low], r[col.close], r[col.volume] || r[col.value] || 0]);
    }
    if (onPage) onPage(rows.length);
    if (c.data.length < 500) break;
  }
  return rows;
}

// Часовые свечи → 4-часовые. Корзины по московскому времени: 06–10, 10–14, 14–18, 18–22, 22–24
// (основная сессия начинается в 10:00, поэтому границы сдвинуты на 2 часа от полуночи).
function toH4(rows) {
  const out = new Map();
  for (const r of rows) {
    const m = r[0] + MSK, day = Math.floor(m / 864e5) * 864e5, h = (m - day) / 3600e3;
    const b = h < 2 ? -2 : Math.floor((h - 2) / 4) * 4 + 2; // часы 00–01 относятся к корзине прошлого дня 22–02
    const t = day + b * 3600e3 - MSK;
    const o = out.get(t);
    if (!o) out.set(t, [t, r[1], r[2], r[3], r[4], r[5]]);
    else { o[2] = Math.max(o[2], r[2]); o[3] = Math.min(o[3], r[3]); o[4] = r[4]; o[5] += r[5]; }
  }
  return [...out.values()].sort((a, b) => a[0] - b[0]);
}

// ---------- Кэш и общая загрузка ----------
const readCache = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return []; } };
const writeCache = (f, rows) => { try { fs.writeFileSync(f, JSON.stringify(rows)); } catch {} };
const inflight = new Map();

// Загрузить свечи и дописать в кэш. raw — интервал источника, ms — его длительность.
async function loadRaw(q, raw, ms, days, progress) {
  const file = path.join(cacheDir(), `${q.src}_${q.symbol.replace(/[^\w.-]/g, '_')}_${raw}.json`);
  const id = file + ':' + days;
  if (inflight.has(id)) return inflight.get(id);
  const job = (async () => {
    const now = Date.now(), start = now - days * 864e5;
    const cached = readCache(file);
    const map = new Map(cached.map(k => [k[0], k]));
    const first = cached.length ? cached[0][0] : Infinity;
    const last = cached.length ? cached[cached.length - 1][0] : -Infinity;
    const parts = [];
    if (q.src === 'bybit') {
      if (!cached.length) parts.push(await bybitRange(q.symbol, raw, start, now, progress));
      else {
        if (first > start + ms * 2) parts.push(await bybitRange(q.symbol, raw, start, first - 1, progress));
        parts.push(await bybitRange(q.symbol, raw, last, now, progress)); // последняя сохранённая свеча могла быть незакрытой
      }
    } else {
      if (!cached.length || first > start + 7 * 864e5) { map.clear(); parts.push(await moexRange(q, raw, start, progress)); }
      else parts.push(await moexRange(q, raw, last, progress)); // с начала дня последней свечи
    }
    for (const list of parts) for (const k of list) map.set(k[0], k);
    const all = [...map.values()].filter(k => k[0] >= start - ms).sort((a, b) => a[0] - b[0]);
    writeCache(file, all);
    return all;
  })().finally(() => inflight.delete(id));
  inflight.set(id, job);
  return job;
}

// q: { key, src: 'bybit'|'moex', symbol, engine, market, board, tf, days }
ipcMain.handle('klines', async (e, q) => {
  const progress = n => { if (!e.sender.isDestroyed()) e.sender.send('klines:progress', { key: q.key, n }); };
  if (q.src === 'bybit') {
    const iv = { '5m': ['5', 5], '15m': ['15', 15], '1h': ['60', 60], '4h': ['240', 240], '1d': ['D', 1440] }[q.tf];
    return loadRaw(q, iv[0], iv[1] * 60e3, q.days, progress);
  }
  if (q.tf === '1d') return loadRaw(q, 24, 864e5, q.days, progress);
  const hourly = await loadRaw(q, 60, 3600e3, q.days, progress); // 1ч и 4ч используют одни часовые свечи
  return q.tf === '4h' ? toH4(hourly) : hourly;
});

// Проверка своего инструмента перед добавлением в список.
ipcMain.handle('check', async (_e, q) => {
  try {
    if (q.src === 'bybit') {
      const r = await bybitJson(`${BYBIT}/instruments-info?category=linear&symbol=${encodeURIComponent(q.symbol)}`);
      const it = r && r.list && r.list[0];
      return it && it.status === 'Trading' ? { ok: true } : { ok: false, msg: `${q.symbol} не найден среди фьючерсов Bybit` };
    }
    const j = await moexJson(`https://iss.moex.com/iss/engines/${q.engine}/markets/${q.market}/boards/${q.board}/securities/${encodeURIComponent(q.symbol)}.json?iss.meta=off&iss.only=securities&securities.columns=SECID,SHORTNAME`);
    const row = j.securities.data[0];
    return row ? { ok: true, name: row[1] } : { ok: false, msg: `${q.symbol} не найден на Мосбирже (режим T+, ${q.board})` };
  } catch (e) { return { ok: false, msg: 'Нет связи: ' + (e.message || e) }; }
});

ipcMain.handle('open', (_e, url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); });

function createWindow() {
  const win = new BrowserWindow({
    width: 1520, height: 940, minWidth: 1150, minHeight: 700,
    backgroundColor: '#0e1116',
    title: 'Hawkes Scanner',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, spellcheck: false },
  });
  win.setMenuBarVisibility(false);
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (ev, url) => { if (!url.startsWith('file:')) { ev.preventDefault(); if (/^https:/.test(url)) shell.openExternal(url); } });
  win.loadFile(path.join(__dirname, 'app', 'index.html'));
  return win;
}

if (process.platform === 'win32') app.setAppUserModelId('ru.pelmen.hawkesscanner'); // для уведомлений Windows
app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

module.exports = { toH4, moexRange, bybitRange, mskParse };
