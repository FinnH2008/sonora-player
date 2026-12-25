import { parseEnvConfig } from '@sonora/core';
import { startSonora } from './runtime.js';

async function main(): Promise<void> {
  const runtime = await startSonora(parseEnvConfig(process.env));
  const { log } = runtime.app;
  let shuttingDown = false;

  const closeGracefully = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    log.info({ signal }, 'Shutting down server');

    const forceTimer = setTimeout(() => {
      log.error('Forced exit after graceful shutdown timeout');
      process.exit(1);
    }, 10_000);
    forceTimer.unref();

    const isClean = await runtime.close();
    clearTimeout(forceTimer);
    process.exit(isClean ? 0 : 1);
  };

  process.on('SIGINT', () => {
    void closeGracefully('SIGINT');
  });
  process.on('SIGTERM', () => {
    void closeGracefully('SIGTERM');
  });
}

main().catch((err: unknown) => {
  process.stderr.write(
    `Fatal startup error: ${err instanceof Error ? err.message : String(err)}\n`,
  );
  process.exit(1);
});
