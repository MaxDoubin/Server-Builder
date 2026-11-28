// Prints what WebGL a given Chromium launch configuration exposes.
const { chromium } = require('playwright');
const configs = {
  'software (default for our screenshots)': ['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist'],
  'webgl disabled (--disable-webgl --disable-3d-apis)': ['--disable-webgl','--disable-3d-apis'],
  'gpu off (--disable-gpu --disable-software-rasterizer)': ['--disable-gpu','--disable-software-rasterizer'],
};
(async () => {
  for (const [name, args] of Object.entries(configs)) {
    const b = await chromium.launch({ args });
    const p = await b.newPage();
    await p.setContent('<canvas id=c></canvas>');
    const r = await p.evaluate(() => {
      const c = document.getElementById('c');
      const out = {};
      for (const k of ['webgl2','webgl','experimental-webgl','2d']) {
        try { out[k] = !!c.getContext(k); } catch (e) { out[k] = 'throws'; }
        const n = document.createElement('canvas');
        try { out[k] = !!n.getContext(k); } catch (e) { out[k] = 'throws'; }
      }
      return out;
    });
    console.log(name, JSON.stringify(r));
    await b.close();
  }
})().catch(e => { console.error('FAILED', e.message); process.exit(1); });
