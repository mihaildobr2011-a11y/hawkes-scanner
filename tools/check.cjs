// Проверка загрузки Мосбиржи без окна: node tools/check.cjs
const Module = require('module');
const orig = Module._load;
Module._load = function (req, ...a) {
  if (req === 'electron') return { app: { getPath: () => require('os').tmpdir(), whenReady: () => new Promise(() => {}), on() {}, setAppUserModelId() {} }, ipcMain: { handle() {} }, BrowserWindow: {}, shell: {} };
  return orig.call(this, req, ...a);
};
const { moexRange, toH4, bybitRange } = require('../main.js');
const S = require('../app/strategy.js');
(async () => {
  const q = { engine: 'stock', market: 'shares', board: 'TQBR', symbol: 'SBER' };
  const h = await moexRange(q, 60, Date.now() - 20 * 864e5);
  const h4 = toH4(h);
  const fmt = ms => new Date(ms + 3 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') + ' МСК';
  console.log('SBER 1ч:', h.length, 'свечей; 4ч:', h4.length);
  console.log('последние 4ч:', h4.slice(-6).map(r => fmt(r[0]) + ' ' + r.slice(1, 5).join('/')).join('\n  '));
  const d = await moexRange(q, 24, Date.now() - 2200 * 864e5);
  console.log('SBER 1д:', d.length, fmt(d[0][0]), '→', fmt(d[d.length - 1][0]));
  const c = { time: d.map(r => r[0] / 1000), open: d.map(r => r[1]), high: d.map(r => r[2]), low: d.map(r => r[3]), close: d.map(r => r[4]) };
  const t = S.TFS.moex['1d'];
  const r = S.run(c, { kappa: t.kappa, norm: t.norm, look: t.look, zPrice: t.zw, zVol: t.zw, fee: 0 });
  console.log('1д сигнал:', r.sig[r.sig.length - 1], 'сделок:', r.m.trades, 'итог:', (r.m.total * 100).toFixed(1) + '%');
  const ix = await moexRange({ engine: 'stock', market: 'index', board: 'SNDX', symbol: 'IMOEX' }, 60, Date.now() - 3 * 864e5);
  const cny = await moexRange({ engine: 'currency', market: 'selt', board: 'CETS', symbol: 'CNYRUB_TOM' }, 24, Date.now() - 30 * 864e5);
  console.log('IMOEX 1ч:', ix.length, ' CNYRUB 1д:', cny.length);
  const b = await bybitRange('1000PEPEUSDT', '240', Date.now() - 10 * 864e5, Date.now());
  console.log('Bybit 1000PEPE 4ч:', b.length);
})().catch(e => { console.error('ОШИБКА', e); process.exit(1); });
