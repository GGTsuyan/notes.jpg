import { createApp, getAppResources } from './app.js';
import { ConfigError, loadConfig } from './config.js';
import { loadEnvFiles } from './env.js';
import { applyServerTimeouts } from './http.js';

// Real environment > repo-root .env.local > .env (never overrides what is already set).
loadEnvFiles();

function main() {
  let config;
  try {
    config = loadConfig(process.env);
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }

  const app = createApp({ config });
  const onListening = () => {
    console.info(
      `notes.jpg server listening on http://${config.host ?? 'localhost'}:${config.port} ` +
        `(env=${config.nodeEnv}, ai=${[config.gemini.apiKey ? 'gemini' : '', config.cloudflare ? 'cloudflare' : '', config.microsoft ? 'microsoft' : ''].filter(Boolean).join('+') || 'not configured'}, ` +
        `exports=${config.concurrency.exportWorkers ? `${config.concurrency.export} worker(s)` : 'inline'}, ` +
        `trust proxy=${JSON.stringify(config.trustProxy)})`,
    );
  };
  const server = config.host
    ? app.listen(config.port, config.host, onListening)
    : app.listen(config.port, onListening);

  applyServerTimeouts(server, config);

  const shutdown = (signal: string) => {
    console.info(`Received ${signal}, shutting down.`);
    void getAppResources(app).close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 5_000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main();
