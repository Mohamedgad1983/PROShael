import { spawnSync } from 'node:child_process';

const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const steps = [
  ['Unit tests', ['run', 'test:unit', '--', '--ci', '--maxWorkers=2']],
  ['Reset integration database', ['run', 'db:test:setup']],
  ['Integration tests', ['run', 'test:integration', '--', '--runInBand']],
  ['Reset security-test database', ['run', 'db:test:setup']],
  ['Security tests', ['run', 'test:security', '--', '--runInBand']],
  ['Reset end-to-end database', ['run', 'db:test:setup']],
  ['End-to-end tests', ['run', 'test:e2e', '--', '--runInBand']],
];

for (const [label, args] of steps) {
  console.log(`\n[quality-gate] ${label}`);
  const result = spawnSync(npmCommand, args, {
    cwd: process.cwd(),
    env: process.env,
    stdio: 'inherit',
  });

  if (result.error) {
    console.error(`[quality-gate] ${label} could not start: ${result.error.message}`);
    process.exit(1);
  }

  if (result.status !== 0) {
    console.error(`[quality-gate] ${label} failed with exit code ${result.status}.`);
    process.exit(result.status || 1);
  }
}

console.log('\n[quality-gate] All backend test suites passed.');
