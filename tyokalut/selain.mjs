#!/usr/bin/env node
/**
 * Selain, jota käyttötestaaja ohjaa askel kerrallaan komentoriviltä.
 *   node tyokalut/selain.mjs palvele &          käynnistä kerran
 *   node tyokalut/selain.mjs <istunto> <komento> [arvot]
 * Komennot: node tyokalut/selain.mjs ohje
 * Tarvitsee Playwrightin (npm i -g playwright && npx playwright install chromium).
 */
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = Number(process.env.SELAIN_PORTTI ?? 4177);
const KUVAT = process.env.SELAIN_KUVAT ?? join(tmpdir(), 'kayttotesti');
const OHJE = `avaa <osoite> [laite=puhelin|pieni|tabletti|kone] [kello=2027-07-10T16:00] [teksti=1.5]
katso                 ottaa kuvan näkyvästä osasta ja listaa, mitä ruudulla lukee ja mitä voi napauttaa
napauta <teksti>      napauttaa näkyvää tekstiä tai painiketta, tai kohtaa: napauta 120 340
pida <teksti|x y>     painaa ja pitää 1,2 s
kirjoita <teksti>     kirjoittaa kenttään, joka on valittuna
nappain <Tab|Enter|…> painaa näppäintä
vierita <pikselit>    vierittää, miinus ylöspäin
kelaa <minuutit>      siirtää kelloa eteenpäin (vain jos avattu kello=…)
odota <sekunnit>
takaisin              selaimen takaisin-painike
mittaa                kontrastit, napautuskohteiden koot, leveys ja latausaika
sulje`;

const [istunto, komento, ...arvot] = process.argv.slice(2);
if (!istunto || istunto === 'ohje') console.log(OHJE);
else if (istunto === 'palvele') palvele();
else {
  const res = await fetch(`http://127.0.0.1:${PORT}`, { method: 'POST', body: JSON.stringify({ istunto, komento, arvot }) })
    .catch(() => { console.error('Selain ei ole käynnissä. Aja ensin: node tyokalut/selain.mjs palvele &'); process.exit(1); });
  console.log(await res.text());
  process.exit(res.ok ? 0 : 1);
}

async function palvele() {
  // kello=… tarkoittaa Suomen aikaa, vaikka kone olisi muualla.
  process.env.TZ = 'Europe/Helsinki';
  const { chromium } = createRequire(import.meta.url)('playwright');
  mkdirSync(KUVAT, { recursive: true });
  const selain = await chromium.launch();
  const istunnot = new Map();
  const LAITTEET = {
    puhelin: { viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
    pieni: { viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
    tabletti: { viewport: { width: 820, height: 1106 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 },
    kone: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 },
  };

  async function kohta(s, arvot) {
    if (arvot.length === 2 && arvot.every((a) => /^\d+$/.test(a))) return { x: Number(arvot[0]), y: Number(arvot[1]) };
    const t = arvot.join(' ');
    const ehdokkaat = [s.p.getByRole('button', { name: t }), s.p.getByRole('link', { name: t }), s.p.getByLabel(t), s.p.getByPlaceholder(t), s.p.getByText(t)];
    for (const e of ehdokkaat) {
      for (const el of await e.all()) {
        const box = await el.boundingBox();
        const { width, height } = s.p.viewportSize();
        if (!box) continue;
        const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        if (at.x < 0 || at.y < 0 || at.x > width || at.y > height) continue;
        const osuu = await el.evaluate((n, p) => { const h = document.elementFromPoint(p.x, p.y); return !!h && (n.contains(h) || h.contains(n)); }, at);
        if (osuu) return at;
      }
    }
    throw new Error(`"${t}" ei ole nyt ruudulla napautettavissa. Se voi olla näkymän ulkopuolella tai toisen osan alla. Vieritä tai katso.`);
  }

  const nakyma = (p) => p.evaluate(() => {
    const { innerWidth: w, innerHeight: h } = window;
    const nakyy = (r) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < h && r.right > 0 && r.left < w;
    const osat = [...document.querySelectorAll('button, a[href], input, select, textarea, summary, [role=button]')].filter((e) => {
      const r = e.getBoundingClientRect();
      if (!nakyy(r)) return false;
      const hit = document.elementFromPoint(Math.min(w - 1, Math.max(0, r.x + r.width / 2)), Math.min(h - 1, Math.max(0, r.y + r.height / 2)));
      return hit && (e.contains(hit) || hit.contains(e));
    }).map((e) => {
      const r = e.getBoundingClientRect();
      const nimi = (e.getAttribute('aria-label') || e.innerText || e.placeholder || e.labels?.[0]?.innerText || e.name || '').replace(/\s+/g, ' ').trim();
      return `  [${e.tagName.toLowerCase()}] ${nimi.slice(0, 70)}${e.disabled ? ' (ei käytössä)' : ''}  @${Math.round(r.x + r.width / 2)},${Math.round(r.y + r.height / 2)}  ${Math.round(r.width)}×${Math.round(r.height)}`;
    });
    const tekstit = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const t = walk.currentNode.textContent.trim();
      const e = walk.currentNode.parentElement;
      if (t && nakyy(e.getBoundingClientRect()) && getComputedStyle(e).visibility !== 'hidden') tekstit.push(t);
    }
    return `Osoite: ${location.pathname}  Vieritys: ${Math.round(scrollY)}/${document.documentElement.scrollHeight - h}\nTeksti: ${tekstit.join(' ').replace(/\s+/g, ' ').slice(0, 1500)}\nNapautettavat:\n${osat.join('\n')}`;
  });

  const mittaukset = (p) => p.evaluate(() => {
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const rgba = (c) => { canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = c; canvas.fillRect(0, 0, 1, 1); return [...canvas.getImageData(0, 0, 1, 1).data]; };
    const lum = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
    const tausta = (e) => { for (let n = e; n; n = n.parentElement) { const c = rgba(getComputedStyle(n).backgroundColor); if (c[3] > 250) return c; } return [255, 255, 255, 255]; };
    const heikot = new Map(); const pienet = new Set(); let pienin = 99;
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const t = walk.currentNode.textContent.trim(); const e = walk.currentNode.parentElement; const r = e.getBoundingClientRect();
      if (!t || !r.width || e.closest('svg, script, style, :disabled')) continue;
      const cs = getComputedStyle(e); const koko = parseFloat(cs.fontSize); pienin = Math.min(pienin, koko);
      const [a, b] = [lum(rgba(cs.color)), lum(tausta(e))]; const suhde = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      const raja = koko >= 24 || (koko >= 18.66 && Number(cs.fontWeight) >= 700) ? 3 : 4.5;
      if (suhde < raja) heikot.set(t.slice(0, 40), suhde.toFixed(1));
    }
    for (const e of document.querySelectorAll('button, a[href], input, select, summary')) {
      const r = e.getBoundingClientRect(); if (r.width && (r.height < 44 || r.width < 44)) pienet.add(`${(e.innerText || e.ariaLabel || e.name || e.tagName).trim().slice(0, 30)} ${Math.round(r.width)}×${Math.round(r.height)}`);
    }
    const nav = performance.getEntriesByType('navigation')[0];
    const fcp = performance.getEntriesByName('first-contentful-paint')[0];
    return [`Sivuttainen ylivuoto: ${document.documentElement.scrollWidth - innerWidth} px`, `Pienin teksti: ${pienin} px`, fcp?.startTime ? `Ensimmäinen sisältö: ${Math.round(fcp.startTime)} ms, lataus ${Math.round(nav?.loadEventEnd ?? 0)} ms` : 'Latausaika: ei mitattavissa, kun kello on asetettu',
      `Heikko kontrasti (alle WCAG AA, karkea arvio, kartan tekstit epävarmoja): ${[...heikot].map(([t, s]) => `"${t}" ${s}:1`).join('; ') || 'ei löytynyt'}`,
      `Alle 44 px napautuskohteet: ${[...pienet].join('; ') || 'ei ole'}`].join('\n');
  });

  const komennot = {
    async avaa(nimi, arvot) {
      const [osoite, ...loput] = arvot;
      const o = Object.fromEntries(loput.map((x) => x.split('=')));
      await istunnot.get(nimi)?.c.close();
      const c = await selain.newContext({ ...(LAITTEET[o.laite ?? 'puhelin'] ?? LAITTEET.puhelin), locale: 'fi-FI', timezoneId: 'Europe/Helsinki' });
      const p = await c.newPage();
      const s = { c, p, kosketus: o.laite !== 'kone', askel: 0, kuva: 0, virheet: [] };
      p.setDefaultTimeout(8000);
      p.on('pageerror', (e) => s.virheet.push(e.message));
      p.on('dialog', (d) => { s.virheet.push(`Selaimen kysymys: "${d.message()}" (hyväksyttiin)`); void d.accept(); });
      if (o.kello) await p.clock.install({ time: new Date(o.kello) });
      istunnot.set(nimi, s);
      await p.goto(osoite, { timeout: 30_000 });
      if (o.teksti) await p.addStyleTag({ content: `html { font-size: ${Number(o.teksti) * 100}% !important }` });
      await p.waitForTimeout(1800);
      return s;
    },
    async napauta(s, a) { const k = await kohta(s, a); s.askel++; await (s.kosketus ? s.p.touchscreen.tap(k.x, k.y) : s.p.mouse.click(k.x, k.y)); await s.p.waitForTimeout(900); },
    async pida(s, a) { const k = await kohta(s, a); s.askel++; await s.p.mouse.move(k.x, k.y); await s.p.mouse.down(); await s.p.waitForTimeout(1200); await s.p.mouse.up(); await s.p.waitForTimeout(900); },
    async kirjoita(s, a) { s.askel++; await s.p.keyboard.type(a.join(' '), { delay: 15 }); await s.p.waitForTimeout(200); },
    async nappain(s, a) { s.askel++; await s.p.keyboard.press(a[0]); await s.p.waitForTimeout(700); },
    async vierita(s, a) { const { width, height } = s.p.viewportSize(); await s.p.mouse.move(Math.min(200, width / 4), height * 0.8); await s.p.mouse.wheel(0, Number(a[0])); await s.p.waitForTimeout(500); },
    async kelaa(s, a) { await s.p.clock.fastForward(Number(a[0]) * 60_000); await s.p.waitForTimeout(1200); },
    async odota(s, a) { await s.p.waitForTimeout(Math.min(60, Number(a[0])) * 1000); },
    async takaisin(s) { s.askel++; await s.p.goBack(); await s.p.waitForTimeout(900); },
    async katso() {},
  };

  createServer(async (req, res) => {
    let raw = '';
    for await (const osa of req) raw += osa;
    try {
      const { istunto: nimi, komento: k, arvot: a } = JSON.parse(raw);
      let s = istunnot.get(nimi);
      if (k === 'avaa') s = await komennot.avaa(nimi, a);
      else if (!s) throw new Error(`Istuntoa "${nimi}" ei ole. Avaa se ensin.`);
      else if (k === 'sulje') { await s.c.close(); istunnot.delete(nimi); return void res.end(`Suljettu. Askelia yhteensä ${s.askel}.`); }
      else if (k === 'mittaa') return void res.end(await mittaukset(s.p));
      else if (!komennot[k]) throw new Error(`Tuntematon komento "${k}".\n${OHJE}`);
      else await komennot[k](s, a);
      const kuva = join(KUVAT, `${nimi}-${String(++s.kuva).padStart(2, '0')}.png`);
      await s.p.screenshot({ path: kuva });
      const viat = s.virheet.splice(0);
      res.end(`Kuva: ${kuva}\nAskelia: ${s.askel}\n${await nakyma(s.p)}${viat.length ? `\nHuomaa: ${viat.join(' | ')}` : ''}`);
    } catch (e) {
      res.statusCode = 400;
      res.end(`Ei onnistunut: ${e.message.split('\n')[0]}`);
    }
  }).listen(PORT, '127.0.0.1', () => console.log(`Selain valmiina, kuvat: ${KUVAT}`));
  for (const merkki of ['SIGTERM', 'SIGINT']) process.on(merkki, () => process.exit(0));
}
