#!/usr/bin/env node
// Sobe o ambiente de desenvolvimento inteiro: Postgres (Docker), API e interface.
// Uso: npm run dev      (Ctrl+C encerra API e interface; o Postgres continua: npm run dev:down)
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const envFile = join(root, 'apps/api/.env');
const PG_PORT = 55433;
const log = (m) => console.log(`\x1b[36m[dev]\x1b[0m ${m}`);

// 1) .env: gera segredos na primeira vez
if (!existsSync(envFile)) {
  const password = randomBytes(12).toString('base64url');
  writeFileSync(
    envFile,
    [
      '# Desenvolvimento local — gerado por `npm run dev`. NÃO versionar.',
      `DATABASE_URL=postgres://gz:gz_pass@127.0.0.1:${PG_PORT}/gz`,
      `GZ_SECRET_KEY=${randomBytes(32).toString('base64')}`,
      `GZ_JWT_SECRET=${randomBytes(32).toString('hex')}`,
      'GZ_ADMIN_EMAIL=admin@example.com',
      `GZ_ADMIN_PASSWORD=${password}`,
      '',
    ].join('\n'),
    { mode: 0o600 },
  );
  log(`apps/api/.env criado (admin@example.com / ${password})`);
}

// 2) Postgres: usa o que já estiver na porta; senão sobe via Docker Compose
const portOpen = () =>
  new Promise((resolve) => {
    const s = net.connect(PG_PORT, '127.0.0.1');
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('error', () => resolve(false));
  });

if (await portOpen()) {
  log(`Postgres já está respondendo na porta ${PG_PORT}`);
} else {
  log('Subindo o Postgres (docker compose)…');
  const r = spawnSync('docker', ['compose', '-f', 'deploy/docker-compose.dev.yml', 'up', '-d', '--wait'], { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) {
    console.error('\nNão consegui subir o Postgres. Confira se o Docker Desktop está aberto e respondendo (`docker info`).');
    process.exit(1);
  }
}

// 3) API e interface
const children = [
  ['api', spawn('npm', ['run', 'dev', '-w', 'apps/api'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] }), '\x1b[35m'],
  ['web', spawn('npm', ['run', 'dev', '-w', 'apps/web', '--', '--host', '127.0.0.1', '--port', '5173', '--strictPort'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] }), '\x1b[33m'],
];

let stopping = false;
const stop = (code = 0) => {
  if (stopping) return;
  stopping = true;
  for (const [, c] of children) c.kill('SIGTERM');
  setTimeout(() => process.exit(code), 3000).unref();
};
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

let remaining = children.length;
for (const [name, child, color] of children) {
  const prefix = `${color}[${name}]\x1b[0m `;
  for (const stream of [child.stdout, child.stderr]) {
    let buf = '';
    stream.on('data', (d) => {
      buf += d;
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const l of lines) {
        if (l.trim()) console.log(prefix + l);
        if (name === 'web' && /Local:/.test(l)) log('\x1b[1mPronto → http://127.0.0.1:5173\x1b[0m');
      }
    });
  }
  child.on('exit', (code) => {
    if (!stopping) console.error(`${prefix}encerrou (código ${code}); parando o resto.`);
    if (--remaining === 0) process.exit(code ?? 0);
    stop(code ?? 1);
  });
}
