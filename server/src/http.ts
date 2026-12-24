import type { ErrorRequestHandler, Request } from 'express';
import { z } from 'zod';

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function idParam(req: Request, name = 'id'): number {
  const id = Number(req.params[name]);
  if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(404, 'Ei löytynyt.');
  return id;
}

export function parse<S extends z.ZodType>(schema: S, data: unknown): z.infer<S> {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const custom = issue && !/^(Invalid|Too|Unrecognized|Expected)/.test(issue.message);
  throw new HttpError(400, custom ? issue.message : `Tarkista kenttä: ${issue?.path.join('.') || 'lomake'}.`);
}

export const errorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof HttpError) return void res.status(err.status).json({ error: err.message });
  if (err?.type === 'entity.too.large') return void res.status(413).json({ error: 'Tiedosto on liian suuri.' });
  if (err?.type?.startsWith?.('entity.')) return void res.status(400).json({ error: 'Virheellinen pyyntö.' });
  console.error(err);
  res.status(500).json({ error: 'Jokin meni vikaan. Yritä hetken päästä uudelleen.' });
};
