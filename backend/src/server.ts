import { resolve } from 'node:path';

import { config as loadDotenv } from 'dotenv';

import { createRuntime } from './composition';
import { loadConfig } from './config/environment';

loadLocalEnvironment(__dirname);

const config = loadConfig();
const runtimePromise = createRuntime(config);

/**
 * Starts the HTTP server and installs signal handlers for graceful shutdown.
 * The application object is created in the composition root so tests do not need this file.
 */
async function start(): Promise<void> {
  const runtime = await runtimePromise;
  const server = runtime.app.listen(runtime.config.port, '0.0.0.0', () => {
    runtime.logger.info({ event: 'startup', port: runtime.config.port }, 'application listening');
  });

  const shutdown = (signal: string) => {
    runtime.logger.info({ event: 'shutdown_started', signal }, 'shutdown started');
    server.close(() => {
      void runtime.close().then(() => {
        runtime.logger.info({ event: 'shutdown_completed' }, 'shutdown completed');
        process.exit(0);
      });
    });

    setTimeout(() => {
      runtime.logger.error({ event: 'shutdown_timeout' }, 'shutdown timed out');
      process.exit(1);
    }, 10_000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

/**
 * Loads the repository and backend env files without overriding variables already set.
 * Compiled and tsx runs both resolve the repository root from this file's directory.
 *
 * @param moduleDirectory Directory containing the executing server module.
 */
function loadLocalEnvironment(moduleDirectory: string): void {
  loadDotenv({ path: resolve(moduleDirectory, '../../.env') });
  loadDotenv({ path: resolve(moduleDirectory, '../.env') });
}

void start().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'Application startup failed.';
  process.stderr.write(`${message}\n`);
  process.exit(1);
});
