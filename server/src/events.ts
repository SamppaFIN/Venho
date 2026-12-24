import type { Request, Response } from 'express';

/** Reaaliaikaiset päivitykset selaimille (Server-Sent Events). Yksi palvelinprosessi. */
const clients = new Map<Response, number | undefined>();

export function openStream(req: Request, res: Response): void {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.write('retry: 3000\n\n');
  clients.set(res, req.user?.id);
  const heartbeat = setInterval(() => res.write(': ok\n\n'), 25_000);
  req.on('close', () => {
    clearInterval(heartbeat);
    clients.delete(res);
  });
}

/** Ilman userIds-listaa tapahtuma lähtee kaikille, muuten vain mainituille käyttäjille. */
export function publish(event: string, data: unknown, userIds?: number[]): void {
  const message = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const [res, userId] of clients) {
    if (!userIds || (userId !== undefined && userIds.includes(userId))) res.write(message);
  }
}

export function closeStreams(): void {
  for (const res of clients.keys()) res.end();
  clients.clear();
}
