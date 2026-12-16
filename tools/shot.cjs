// Снимки экрана настоящей программы (для проверки и README). Запуск: xvfb-run -s "-screen 0 1600x1000x24" npx electron tools/shot.cjs
const { app } = require('electron');
const fs = require('fs');
const out = process.env.SHOTS || '.';
let cleared = false;
app.on('browser-window-created', (_e, win) => {
  win.webContents.on('console-message', ev => { if (ev.level !== 'info' || /ERR|FAIL/.test(ev.message)) console.log('[page]', ev.message); });
  win.webContents.on('did-finish-load', async () => {
    const js = s => win.webContents.executeJavaScript(s);
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const snap = async n => fs.writeFileSync(`${out}/${n}.png`, (await win.webContents.capturePage()).toPNG());
    if (!cleared) { cleared = true; await js('localStorage.clear()'); win.webContents.reload(); return; }
    try {
      const t0 = Date.now();
      for (let i = 0; i < 600; i++) { await wait(1000); if (!(await js('window.__hs.isScanning()'))) break; }
      console.log('SCAN_SECONDS', Math.round((Date.now() - t0) / 1000));
      console.log('STATUS', await js(`document.querySelector('#status').textContent`));
      console.log('ERRORS', await js(`JSON.stringify(window.__hs.ERR)`));
      console.log('FRESH', await js(`[...document.querySelectorAll('#fresh .ev')].map(e=>e.textContent.replace(/\\s+/g,' ').trim()).join(' | ')`));
      console.log('ROWS', await js(`document.querySelectorAll('#scanTable tbody tr').length`));
      await wait(800); await snap('scanner');
      await js(`document.querySelector('#fGroup [data-id=moex]').click()`); await wait(500); await snap('scanner-moex');
      await js(`document.querySelector('#fGroup [data-id=all]').click(); document.querySelector('#fShow [data-id=pos]').click()`); await wait(500); await snap('scanner-pos');
      await js(`document.querySelector('#fShow [data-id=all]').click(); document.querySelector('#listBtn').click()`); await wait(500); await snap('list');
      await js(`document.querySelector('#drawerClose').click(); document.querySelector('#scanTable tr[data-id="moex:SBER"] td').click()`);
      for (let i = 0; i < 90; i++) { await wait(1000); if (await js(`!document.querySelector('#loader').classList.contains('on') && document.querySelectorAll('#heat .c.na').length === 0`)) break; }
      await wait(1200); await snap('chart-sber');
      console.log('LEGEND', await js(`document.querySelector('#legend').textContent.replace(/\\s+/g,' ')`));
      await js(`document.querySelector('#pickBtn').click()`); await wait(300);
      await js(`document.querySelector('#pickSearch').value='sol'; document.querySelector('#pickSearch').dispatchEvent(new Event('input'))`); await wait(300); await snap('picker');
      await js(`document.querySelector('#pickList button').click()`);
      for (let i = 0; i < 90; i++) { await wait(1000); if (await js(`!document.querySelector('#loader').classList.contains('on') && document.querySelectorAll('#heat .c.na').length === 0`)) break; }
      await wait(1200); await snap('chart-sol');
      await js(`document.querySelector('#tf [data-id="1d"]').click()`); await wait(2500); await snap('chart-sol-1d');
      console.log('STATUS2', await js(`document.querySelector('#status').textContent`));
    } catch (e) { console.log('FAIL', e.message); }
    app.quit();
  });
});
require('../main.js');
