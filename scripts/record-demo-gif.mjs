import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

/**
 * Records the ClickFlow signature demo as docs/demo.gif.
 * Requires the console (default http://127.0.0.1:3000) and mock portal
 * (default http://127.0.0.1:4010) to be running.
 */
const APP = (process.env.CLICKFLOW_DEMO_URL ?? 'http://127.0.0.1:3000').replace(/\/$/, '');
const PORTAL = (process.env.CLICKFLOW_PORTAL_URL ?? 'http://127.0.0.1:4010').replace(/\/$/, '');
const OUT = path.resolve(process.cwd(), 'docs', 'demo.gif');
const channel = process.env.PLAYWRIGHT_CHANNEL?.trim() || 'chrome';
const ffmpeg = process.env.FFMPEG_PATH ?? 'ffmpeg';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clickflow-gif-'));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function post(url, body = {}) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => null) };
}

function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`${command} failed:\n${result.stderr || result.stdout}`);
  return result;
}

async function main() {
  await post(`${PORTAL}/api/admin/reset`);
  const start = await post(`${APP}/api/batches`, {
    scenarioId: 'excel-to-form',
    faults: { dropResponseAfterWriteAtKey: 'ORD-2026-0018' },
    headless: true,
  });
  if (start.status !== 202) throw new Error(`Could not start batch: ${JSON.stringify(start.body)}`);
  const batchId = start.body.batchId;

  const browser = await chromium.launch({ channel, headless: true });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    recordVideo: { dir: tmp, size: { width: 1440, height: 900 } },
  });
  const page = await context.newPage();

  await page.goto(`${APP}/batches/${batchId}`, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('log-panel').scrollIntoViewIfNeeded();
  await sleep(1800);

  // Initial run halts on UNKNOWN.
  await page.getByTestId('status-banner').filter({ hasText: 'Run halted safely' }).waitFor({ timeout: 30_000 });
  await page.getByTestId('log-panel').scrollIntoViewIfNeeded();
  await sleep(2600);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
  await sleep(2800);
  await page.getByTestId('evidence-panel').scrollIntoViewIfNeeded();
  await sleep(2600);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
  await sleep(900);

  // One-click reconciliation recovery.
  await page.getByTestId('recover-button').click();
  await page.getByTestId('status-banner').filter({ hasText: 'Batch completed and reconciled' }).waitFor({ timeout: 45_000 });
  await sleep(1200);
  await page.getByTestId('report-card').scrollIntoViewIfNeeded();
  await sleep(3200);
  await page.getByTestId('runs-card').scrollIntoViewIfNeeded();
  await sleep(2600);

  const video = page.video();
  await context.close();
  const videoPath = await video.path();
  await browser.close();

  const attempts = [
    { width: 960, fps: 10, colors: 160 },
    { width: 900, fps: 9, colors: 128 },
    { width: 840, fps: 8, colors: 96 },
  ];
  let chosen = null;
  let size = 0;
  for (const attempt of attempts) {
    run(ffmpeg, [
      '-y',
      '-i', videoPath,
      '-filter_complex',
      `fps=${attempt.fps},scale=${attempt.width}:-1:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=${attempt.colors}:stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`,
      '-loop', '0',
      OUT,
    ]);
    size = fs.statSync(OUT).size;
    chosen = attempt;
    console.log(`gif attempt ${JSON.stringify(attempt)} -> ${(size / 1024 / 1024).toFixed(2)} MB`);
    if (size <= 5 * 1024 * 1024) break;
  }
  const probe = run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', videoPath]);
  console.log(`[demo:gif] ${path.relative(process.cwd(), OUT)} · ${(size / 1024).toFixed(0)} KB · ${Number(probe.stdout.trim()).toFixed(1)}s · ${JSON.stringify(chosen)}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });
