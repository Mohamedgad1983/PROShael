// npm "prepare" hook: install git hooks for local development only.
// Skips in CI, when HUSKY=0, and for production installs (npm ci --omit=dev,
// e.g. the Docker image), where husky is not installed and no .git exists.
const { spawnSync } = require('node:child_process');

const omit = String(process.env.npm_config_omit || '')
  .split(',')
  .map((value) => value.trim());

if (
  process.env.CI === 'true' ||
  process.env.HUSKY === '0' ||
  process.env.NODE_ENV === 'production' ||
  omit.includes('dev')
) {
  process.exit(0);
}

const result = spawnSync('husky', {
  stdio: 'inherit',
  shell: true
});

// husky missing (127) or not spawnable: never fail the install over git hooks.
if (result.error || result.status === 127) {
  process.exit(0);
}

process.exit(result.status ?? 0);
