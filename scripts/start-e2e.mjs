import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const port = 3100;
const dbPath = path.join(root, 'data', 'clickflow-e2e.db');
const artifactDir = path.join(root, 'data', 'e2e-artifacts');

for (const suffix of ['', '-wal', '-shm']) {
  const target = `${dbPath}${suffix}`;
  if (fs.existsSync(target)) fs.rmSync(target);
}
if (fs.existsSync(artifactDir)) fs.rmSync(artifactDir, { recursive: true, force: true });

const env = {
  ...process.env,
  CLICKFLOW_DB_PATH: dbPath,
  CLICKFLOW_ARTIFACT_DIR: artifactDir,
  CLICKFLOW_PORTAL_URL: process.env.CLICKFLOW_PORTAL_URL ?? 'http://127.0.0.1:4010',
  CLICKFLOW_HEADLESS: '1',
  NODE_ENV: 'production',
};

const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const migrate = spawnSync(process.execPath, [tsxCli, path.join(root, 'scripts', 'migrate.ts')], {
  cwd: root,
  env,
  stdio: 'inherit',
});
if (migrate.status !== 0) process.exit(migrate.status ?? 1);

const nextBin = path.join(root, 'node_modules', 'next', 'dist', 'bin', 'next');
const child = spawn(process.execPath, [nextBin, 'start', '-p', String(port), '-H', '127.0.0.1'], {
  cwd: root,
  env,
  stdio: 'inherit',
});

const shutdown = (signal) => {
  if (!child.killed) child.kill(signal);
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
child.on('exit', (code) => process.exit(code ?? 0));
