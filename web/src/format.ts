import { HOUR } from '../../shared/pricing.ts';
import type { AlertKind } from './api.ts';

export const euros = (cents: number) =>
  `${(cents / 100).toLocaleString('fi-FI', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}\u00a0€`;

const dayFmt = new Intl.DateTimeFormat('fi-FI', { weekday: 'short', day: 'numeric', month: 'numeric' });
const timeFmt = new Intl.DateTimeFormat('fi-FI', { hour: '2-digit', minute: '2-digit' });
export const time = (d: Date | string) => timeFmt.format(new Date(d));
export const day = (d: Date | string) => {
  const date = new Date(d);
  const diff = Math.round((new Date(date).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / (24 * HOUR));
  return diff === 0 ? 'tänään' : diff === 1 ? 'huomenna' : diff === -1 ? 'eilen' : dayFmt.format(date);
};
export function range(from: Date | string, to: Date | string): string {
  const sameDay = new Date(from).toDateString() === new Date(to).toDateString();
  return `${day(from)} klo ${time(from)} – ${sameDay ? '' : `${day(to)} klo `}${time(to)}`;
}
export function duration(hours: number): string {
  if (hours >= 24 && hours % 24 === 0) return `${hours / 24} vrk`;
  return `${hours.toLocaleString('fi-FI')} h`;
}
export function span(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  if (min < 60) return `${min} min`;
  if (min < 48 * 60) return `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`;
  return `${Math.floor(min / 1440)} vrk`;
}
export const ago = (iso: string, now: number) => (now - new Date(iso).getTime() < 60_000 ? 'juuri nyt' : `${span(now - new Date(iso).getTime())} sitten`);
export const meters = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toLocaleString('fi-FI', { maximumFractionDigits: 1 })} km`);
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const CONDITION = ['', 'Välttävä', 'Kulunut', 'Tyydyttävä', 'Hyvä', 'Erinomainen'];
export const STATUS = { available: 'Vapaa', rented: 'Varattu', unavailable: 'Ei käytössä' };
export const ALERT: Record<AlertKind, string> = {
  outside: 'Vene on sovitun alueen ulkopuolella',
  moved: 'Vene liikkuu ilman vuokrausta',
  late: 'Palautus on myöhässä',
  open: 'Lukko jäi auki',
};
