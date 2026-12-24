/** Lukko katsotaan tavoittamattomaksi, jos se ei ole ilmoittautunut tässä ajassa. */
export const LOCK_OFFLINE_MIN = 60;
/** Palautus vaatii tuoreen sijainnin ja veneen kotirannassa. */
export const RETURN_FIX_MAX_MIN = 10;
export const RETURN_RADIUS_M = 100;
/** Lukittu vene, joka on näin kaukana kotirannasta ilman vuokrausta, on luvatta liikkeellä. */
export const MOVED_RADIUS_M = 150;
/** Vuokraajien reittipisteet poistetaan tämän ajan jälkeen. */
export const TRACK_RETENTION_DAYS = 30;
