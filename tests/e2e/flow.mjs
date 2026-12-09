// End-to-end run in real Chromium: open video -> analyse -> review all risks -> export -> verify.
// Usage: node tests/e2e/flow.mjs <video> <outDir> [mobile|desktop]
import { createRequire } from 'node:module';
import { writeFileSync, mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { pw = require(require('node:child_process').execSync('npm root -g').toString().trim() + '/playwright'); }

const [video, outDir, mode = 'desktop'] = process.argv.slice(2);
const URL = process.env.APP_URL ?? 'http://localhost:4173/';
mkdirSync(outDir, { recursive: true });
const browser = await pw.chromium.launch();
const ctx = mode === 'mobile'
  ? await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
  : await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const logs = [];
page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
const shot = (name) => page.screenshot({ path: `${outDir}/${mode}-${name}.png` });

try {
  await page.goto(URL);
  await shot('1-home');
  await page.setInputFiles('input[type=file][accept="video/*"]', video);
  await page.getByText('영상 정보').waitFor({ timeout: 30000 });
  await shot('2-info');
  await page.getByRole('button', { name: '얼굴 분석 시작' }).click();
  await page.waitForTimeout(3000);
  await shot('3-analyze');
  await page.getByText('누구를 가릴까요?').waitFor({ timeout: 600000 });
  await page.waitForTimeout(500);
  await shot('4-people');
  await page.getByRole('button', { name: '검수 시작' }).click();
  await page.waitForTimeout(1500);
  await shot('5-review');

  // Review every risk segment.
  for (let i = 0; i < 300; i++) {
    const next = mode === 'mobile' ? page.getByRole('button', { name: '다음', exact: true }) : page.getByRole('button', { name: '내보내기 →' });
    if (await next.count() && await next.isEnabled()) break;
    await page.getByRole('button', { name: mode === 'mobile' ? '다음 ▶' : '다음 위험 ▶' }).click();
    await page.waitForTimeout(150);
    if (i === 0) await shot('6-risk');
    const ok = page.getByRole('button', { name: '✓ 확인 완료' });
    if (await ok.isEnabled()) await ok.click();
    await page.waitForTimeout(100);
  }
  await shot('7-reviewed');
  if (mode === 'mobile') await page.getByRole('button', { name: '다음', exact: true }).click();
  else await page.getByRole('button', { name: '내보내기 →' }).click();
  await page.getByRole('button', { name: '영상 만들기' }).waitFor();
  await shot('8-export');
  await page.getByRole('button', { name: '영상 만들기' }).click();
  await page.waitForTimeout(2000);
  await shot('9-encoding');
  await page.getByText(/완성됐어요|확인이 필요한 장면/).waitFor({ timeout: 600000 });
  await page.waitForTimeout(800);
  await shot('10-done');
  const b64 = await page.evaluate(async () => {
    const v = document.querySelector('video.result-video');
    const buf = await (await fetch(v.src)).arrayBuffer();
    let s = '';
    const u = new Uint8Array(buf);
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
    return btoa(s);
  });
  writeFileSync(`${outDir}/${mode}-output.mp4`, Buffer.from(b64, 'base64'));
  const summary = await page.locator('main').innerText();
  writeFileSync(`${outDir}/${mode}-summary.txt`, summary);
  console.log('OK');
} catch (e) {
  console.error('FAILED', e.message);
  await shot('error');
  process.exitCode = 1;
} finally {
  writeFileSync(`${outDir}/${mode}-console.log`, logs.join('\n'));
  await browser.close();
}
