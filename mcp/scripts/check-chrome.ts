// Checks that Chrome, started the way the server starts it, can do what the
// Glass Studio renderer needs. Exits non-zero when it cannot.
import { createServer } from 'node:http';
import { chromium } from 'playwright-core';
import { CHROME_LAUNCH } from '../src/chrome.ts';

// WebCodecs only exists in a secure context, and about:blank is not one.
// A page on localhost is, and that is also how the server loads the app.
const web = createServer((_req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>check</title>'));
await new Promise<void>((resolve) => web.listen(0, '127.0.0.1', resolve));
const address = web.address();
const port = typeof address === 'object' && address ? address.port : 0;

const browser = await chromium.launch(CHROME_LAUNCH);
try {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  const result = await page.evaluate(async () => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const info = gl?.getExtension('WEBGL_debug_renderer_info');
    let h264 = false;
    try {
      const support = await VideoEncoder.isConfigSupported({ codec: 'avc1.640028', width: 1920, height: 1080, bitrate: 4_500_000, framerate: 30 });
      h264 = support.supported === true;
    } catch {
      h264 = false;
    }
    return {
      webgl2: !!gl,
      halfFloat: !!gl && gl.getExtension('EXT_color_buffer_half_float') !== null,
      renderer: gl && info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '',
      h264,
    };
  });
  console.log(JSON.stringify({ ...result, launch: CHROME_LAUNCH }, null, 2));
  const software = /swiftshader|llvmpipe|software/i.test(result.renderer);
  process.exitCode = result.webgl2 && result.halfFloat && result.h264 && !software ? 0 : 1;
} finally {
  await browser.close();
  web.close();
}
