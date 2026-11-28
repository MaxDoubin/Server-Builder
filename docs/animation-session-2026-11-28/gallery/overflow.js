const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 390, height: 844 } });
  await p.goto('file://' + process.cwd() + '/animations-gallery.html');
  const r = await p.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const out = [];
    document.querySelectorAll('body *').forEach(e => {
      const r = e.getBoundingClientRect();
      if (r.right > vw + 1 && r.width > 0) out.push(e.tagName + '.' + (e.className||'') + ' right=' + Math.round(r.right) + ' w=' + Math.round(r.width) + ' ' + (e.textContent||'').slice(0,40).replace(/\s+/g,' '));
    });
    return { sw: document.documentElement.scrollWidth, vw, out: out.slice(0, 15) };
  });
  console.log(JSON.stringify(r, null, 1));
  await b.close();
})();
