// Lisää uuden lukon varastoon: npm run lock:provision [sarjanumero]
import { migrate, pool } from '../db.ts';
import { createLock } from './service.ts';

await migrate();
const serial = process.argv[2];
const lock = await createLock(pool, { simulated: false, ...(serial ? { serial } : {}) });
console.log(`Sarjanumero:        ${lock.serial}`);
console.log(`Asiakkaan koodi:    ${lock.pairingCode}   (toimitetaan lukon mukana)`);
console.log(`Laitteen avain:     ${lock.deviceKey}   (asetetaan lukon laiteohjelmistoon)`);
console.log('Avaimia ei voi näyttää uudelleen, vain tiivisteet tallennettiin.');
await pool.end();
