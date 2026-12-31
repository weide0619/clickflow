import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const dbPath = process.env.MOCK_PORTAL_DB ?? path.join(root, 'data', 'mock-portal.db');
if (process.env.MOCK_PORTAL_KEEP_DB !== '1') {
  for (const suffix of ['', '-wal', '-shm']) {
    const target = `${dbPath}${suffix}`;
    if (fs.existsSync(target)) fs.rmSync(target);
  }
}

const env = {
  ...process.env,
  MOCK_PORTAL_DB: dbPath,
  MOCK_PORTAL_PORT: process.env.MOCK_PORTAL_PORT ?? '4010',
};

const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const child = spawn(process.execPath, [tsxCli, path.join(root, 'mock-portal', 'server.ts')], {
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
