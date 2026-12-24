import { createApp } from './app.ts';
import { config } from './config.ts';
import { migrate, pool } from './db.ts';
import { closeStreams } from './events.ts';
import { sweepNow } from './locks/service.ts';
import { startSimulator } from './locks/simulator.ts';

await migrate();
const server = createApp().listen(config.port, () => {
  console.log(`Venho käynnissä: http://localhost:${config.port}${config.demo ? ' (demotila)' : ''}`);
});
const sweeper = setInterval(sweepNow, 60_000);
const stopSimulator = config.demo ? startSimulator() : () => {};

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    clearInterval(sweeper);
    stopSimulator();
    closeStreams();
    server.close(() => void pool.end().then(() => process.exit(0)));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
