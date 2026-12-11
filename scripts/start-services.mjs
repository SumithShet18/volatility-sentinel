#!/usr/bin/env node
// Starts the whole application stack for a local run.
//
// The API serves the built web app, so the stack is one origin: the web app
// on http://127.0.0.1:3001 and the API under /api. The agents service is
// part of this command, because its consumer has to be active for alerts to
// become investigations.
//
// Usage:
//   npm start                 build the web app, then start every service
//   npm start -- --no-build   start every service without rebuilding the web
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const skipBuild = process.argv.includes('--no-build');

const services = [
  { name: 'producer', workspace: '@volsentry/producer', colour: '[36m' },
  { name: 'processor', workspace: '@volsentry/processor', colour: '[35m' },
  { name: 'sink', workspace: '@volsentry/sink', colour: '[32m' },
  { name: 'agents', workspace: '@volsentry/agents', colour: '[33m' },
  { name: 'api', workspace: '@volsentry/api', colour: '[34m' },
];

const RESET = '[0m';

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: 'inherit', shell: true });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ${args.join(' ')} exited with ${code}`));
    });
  });
}

function prefix(name, colour, stream) {
  const label = `${colour}[${name}]${RESET} `;
  return {
    write(chunk) {
      for (const line of String(chunk).split('\n')) {
        if (line.length > 0) stream.write(`${label}${line}\n`);
      }
    },
  };
}

async function main() {
  if (!skipBuild) {
    process.stdout.write('Building the web app...\n');
    await run('npm', ['run', 'build:web']);
  } else if (!existsSync(join(root, 'apps', 'web', 'dist', 'index.html'))) {
    throw new Error('the web app is not built; run "npm start" without --no-build');
  }

  const children = services.map((service) => {
    const child = spawn('npm', ['run', 'start', '-w', service.workspace], {
      cwd: root,
      env: process.env,
      shell: true,
    });
    child.stdout.on('data', (chunk) =>
      prefix(service.name, service.colour, process.stdout).write(chunk),
    );
    child.stderr.on('data', (chunk) =>
      prefix(service.name, service.colour, process.stderr).write(chunk),
    );
    return { service, child };
  });

  const stop = () => {
    for (const { child } of children) child.kill();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  for (const { service, child } of children) {
    child.on('exit', (code) => {
      if (code !== 0 && code !== null) {
        process.stderr.write(`${service.name} exited with ${code}\n`);
        stop();
      }
    });
  }

  process.stdout.write(
    'The stack is starting. Open http://127.0.0.1:3001 once the API reports that it is listening.\n',
  );
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
});
