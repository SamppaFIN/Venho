export const HOUR = 3_600_000;
export const MAX_BOOKING_DAYS = 14;

export interface Price { hourlyCents: number; dailyCents: number | null }

/**
 * Tuntihinta alkavilta puolilta tunneilta. Jos omistaja on antanut päivähinnan,
 * se on katto jokaiselle alkavalle vuorokaudelle.
 */
export function totalCents(price: Price, startsAt: Date, endsAt: Date): number {
  const hours = Math.ceil((endsAt.getTime() - startsAt.getTime()) / (HOUR / 2)) / 2;
  if (price.dailyCents === null) return Math.round(hours * price.hourlyCents);
  const days = Math.floor(hours / 24);
  const rest = Math.round((hours - days * 24) * price.hourlyCents);
  const fullDay = Math.min(price.dailyCents, 24 * price.hourlyCents);
  return days * fullDay + Math.min(rest, fullDay);
}
