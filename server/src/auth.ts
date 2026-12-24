import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { parseCookie } from 'cookie';
import type { NextFunction, Request, Response } from 'express';
import { config } from './config.ts';
import { one, pool, type Db } from './db.ts';
import { HttpError } from './http.ts';

export interface User { id: number; email: string; name: string; phone: string | null }

declare global {
  namespace Express {
    interface Request { user?: User }
  }
}

const COOKIE = 'venho_session';
const SESSION_MS = 30 * 24 * 3_600_000;
const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

export const sha256 = (value: string) => createHash('sha256').update(value).digest();

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString('base64')}.${(await scryptAsync(password, salt, 64)).toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt = '', hash = ''] = stored.split('.');
  const expected = Buffer.from(hash, 'base64');
  const actual = await scryptAsync(password, Buffer.from(salt, 'base64'), 64);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: config.production, path: '/' } as const;

export async function startSession(db: Db, res: Response, userId: number): Promise<void> {
  const token = randomBytes(32).toString('base64url');
  await db.query('insert into sessions (token_hash, user_id, expires_at) values ($1, $2, $3)', [
    sha256(token), userId, new Date(Date.now() + SESSION_MS),
  ]);
  res.cookie(COOKIE, token, { ...cookieOptions, maxAge: SESSION_MS });
}

const sessionToken = (req: Request) => parseCookie(req.headers.cookie ?? '')[COOKIE];

export async function endSession(req: Request, res: Response): Promise<void> {
  const token = sessionToken(req);
  if (token) await pool.query('delete from sessions where token_hash = $1', [sha256(token)]);
  res.clearCookie(COOKIE, cookieOptions);
}

export async function loadUser(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const token = sessionToken(req);
  if (token) {
    req.user = await one<User>(
      pool,
      `select u.id, u.email, u.name, u.phone from sessions s join users u on u.id = s.user_id
       where s.token_hash = $1 and s.expires_at > now()`,
      [sha256(token)],
    );
  }
  next();
}

export function requireUser(req: Request): User {
  if (!req.user) throw new HttpError(401, 'Kirjaudu ensin sisään.');
  return req.user;
}
