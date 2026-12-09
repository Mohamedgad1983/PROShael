import { fileURLToPath } from 'node:url';
import path from 'node:path';

const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

export const waitForHealth = async ({
  url,
  timeoutMs = 30000,
  intervalMs = 250,
  fetchImpl = fetch,
}) => {
  const deadline = Date.now() + timeoutMs;
  let lastError;

  while (Date.now() < deadline) {
    try {
      const response = await fetchImpl(url, {
        signal: AbortSignal.timeout(Math.min(5000, timeoutMs))
      });
      if (response.ok) {
        const body = await response.json();
        if (
          body?.service === 'Al-Shuail Backend API' &&
          ['healthy', 'degraded'].includes(body.status)
        ) {
          return body;
        }
        lastError = new Error('Health endpoint returned an unexpected payload');
      } else {
        lastError = new Error(`Health endpoint returned HTTP ${response.status}`);
      }
    } catch (error) {
      lastError = error;
    }

    await pause(intervalMs);
  }

  throw new Error(`Health endpoint did not become ready: ${lastError?.message || 'timeout'}`);
};

const isDirectExecution = process.argv[1] && (
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
);

if (isDirectExecution) {
  const url = process.argv[2] || 'http://127.0.0.1:3001/api/health';
  const timeoutMs = Number(process.argv[3] || 30000);

  waitForHealth({ url, timeoutMs })
    .then((health) => {
      console.log(`Health check ready: ${health.status}`);
    })
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
