import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { distanceM } from '../../../shared/geo.ts';
import { totalCents } from '../../../shared/pricing.ts';
import { suggestLoop } from '../../../shared/trip.ts';
import { windAdvice, windAt } from '../../../shared/wind.ts';
import { useAgentTool } from '../agent.ts';
import { api, type Boat, type Booking } from '../api.ts';
import { CONDITION, duration, euros, meters, STATUS } from '../format.ts';
import { HOURS, hoursWord, LIMITS, limitWord, MAX_PEOPLE, peopleWord, PREFS, rankBoats, startChoices, startWord, sunAdvice, understand, withinLimit, type Plan, type Pref } from '../plan.ts';
import { useMyPlace, useScene } from '../shell.tsx';
import { useBook, useMe, useNow, usePlan, useWind, windowOf } from '../state.tsx';
import { BoatImage, DateFields, nextHour, Stars } from '../ui.tsx';

type Part = 'boat' | 'start' | 'hours' | 'people' | 'price';

export function Browse() {
  const [plan, change] = usePlan();
  const [open, setOpen] = useState<Part | null>(null);
  const [heard, setHeard] = useState('');
  const [skipped, setSkipped] = useState<number[]>([]);
  const { user } = useMe();
  const me = useMyPlace();
  const wind = useWind();
  useNow(30_000);

  const { data, error, isPending } = useQuery({
    queryKey: ['boats', plan.start?.getTime() ?? 'now', plan.hours],
    queryFn: () => {
      const { from, to } = windowOf(plan);
      return api<{ boats: Boat[] }>('GET', `/boats?from=${from.toISOString()}&to=${to.toISOString()}`);
    },
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
  const all = useMemo(() => data?.boats.filter((b) => b.ownerId !== user?.id), [data, user?.id]);
  const ranked = useMemo(() => rankBoats(all ?? [], plan, me), [all, plan, me]);
  const wanted = plan.boatId === null ? undefined : all?.find((b) => b.id === plan.boatId);
  const boat = ranked.find((b) => b.id === plan.boatId) ?? ranked.find((b) => !skipped.includes(b.id)) ?? ranked[0];
  const [book, busy] = useBook(boat);
  const { from, to } = windowOf(plan);
  const hour = windAt(wind, from);

  const loop = useMemo(
    () => (boat ? suggestLoop({ lat: boat.homeLat, lng: boat.homeLng }, boat.radiusM, plan.hours, hour?.from ?? null) : null),
    [boat?.id, boat?.homeLat, boat?.homeLng, boat?.radiusM, plan.hours, hour?.from],
  );
  useScene(
    {
      boats: all?.filter((b) => b.seats >= plan.people) ?? [],
      // Kartalta valittu vene kelpaa, vaikka se ylittäisi hintarajan.
      onSelect: (id) => { const b = all?.find((x) => x.id === id); change({ boatId: id, ...(b && !withinLimit(b, plan) ? { max: null } : {}) }); setOpen(null); setHeard(''); },
      ...(boat ? {
        selectedId: boat.id, area: { lat: boat.homeLat, lng: boat.homeLng, radiusM: boat.radiusM }, ...(loop ? { route: loop.points } : {}),
        focus: { key: `plan-${boat.id}`, points: [{ lat: boat.homeLat, lng: boat.homeLng }], radiusM: boat.radiusM * 0.75 },
      } : {}),
    },
    [all, plan, boat, loop],
  );

  const set = (next: Partial<Plan>) => { change({ boatId: null, ...next }); setSkipped([]); setHeard(''); };
  const propose = (text: string): string => {
    const got = understand(text, all ?? []);
    if (got === 'past') return 'Se aika on jo mennyt. Kerro uusi lähtöaika.';
    if (!got) return 'En saanut tästä kiinni. Kerro esimerkiksi aika, kesto tai montako teitä on.';
    if (got.plan.pref === 'near' && !me) got.words.push('mutta tarvitsen sijaintisi: paina kartalta Oma sijainti');
    change({ boatId: null, pref: '', max: null, ...got.plan });
    setSkipped([]);
    setOpen(null);
    return [`Ymmärsin: ${got.words.join(', ')}.`, ...got.notes].join(' ');
  };
  useAgentTool((text) => { const reply = propose(text); setHeard(reply); return reply.startsWith('Ymmärsin') ? `${reply} Ehdotus näkyy nyt sivulla käyttäjälle.` : reply; });
  const ask = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const input = e.currentTarget.elements.namedItem('toive') as HTMLInputElement;
    if (!input.value.trim()) return;
    const reply = propose(input.value);
    setHeard(reply);
    window.scrollTo(0, 0);
    if (reply.startsWith('Ymmärsin')) { input.value = ''; input.blur(); }
  };

  // Vain se, mikä vaikuttaa päätökseen juuri nyt.
  const advice = boat ? [
    boat.lifeJackets < plan.people && (boat.lifeJackets ? `Liivejä on mukana ${boat.lifeJackets}, ota loput itse.` : 'Veneessä ei ole liivejä, ota omat mukaan.'),
    hour && windAdvice(hour),
    sunAdvice(from, to),
  ].filter(Boolean) : [];
  const missed = wanted && boat && wanted.id !== boat.id
    ? wanted.seats < plan.people ? `${wanted.name} on liian pieni ${peopleWord(plan.people)}. `
      : wanted.status === 'available' ? `${wanted.name} maksaa ${euros(totalCents(wanted, from, to))}. ` : `${wanted.name} ei ole silloin vapaana. ` : '';

  const word = (part: Part, text: string) => (
    <button type="button" id={`sana-${part}`} className="word" aria-expanded={open === part} onClick={() => setOpen(open === part ? null : part)}>{text}</button>
  );
  /** Valinta sulkee vaihtoehdot, jotta varausnappi tulee heti näkyviin. Kohdistus palaa sanaan. */
  const choice = (key: string, label: string, on: boolean, pick: () => void, stay = false) => (
    <button key={key} type="button" aria-pressed={on} onClick={() => {
      pick();
      if (stay) return;
      setOpen(null);
      setTimeout(() => document.getElementById(`sana-${open}`)?.focus({ preventScroll: true }));
    }}>{label}</button>
  );
  const sentence = <>{word('start', startWord(plan.start))} {word('hours', hoursWord(plan.hours))} <span className="keep">{word('people', peopleWord(plan.people))}{plan.max ? ',' : '.'}</span>{plan.max && <> <span className="keep">{word('price', limitWord(plan.max))}.</span></>}</>;
  const cheapest = !boat && plan.max ? rankBoats(all ?? [], { ...plan, max: null, pref: 'cheap' }, me)[0] : undefined;
  const biggest = Math.max(0, ...(all ?? []).map((b) => b.seats));
  const custom = plan.start !== null && !startChoices(new Date()).some((d) => d?.getTime() === plan.start!.getTime());

  return (
    <>
      <Ongoing />
      <h1 className="say" aria-live="polite">
        {isPending ? 'Katsotaan, mikä vene on vapaana…'
          : boat ? <>{word('boat', boat.name)} on vapaana {sentence}</>
          : <>Yhtään venettä ei ole vapaana {sentence}</>}
      </h1>

      {open && (
        <div className="choices" role="group" aria-label="Vaihda">
          {open === 'boat' && (Object.keys(PREFS) as Pref[]).filter((p) => p !== 'near' || me).map((p) => choice(p, PREFS[p], plan.pref === p, () => set({ pref: p })))}
          {open === 'start' && startChoices(new Date()).map((d) => choice(String(d?.getTime() ?? 0), startWord(d), d?.getTime() === plan.start?.getTime(), () => set({ start: d })))}
          {open === 'start' && choice('custom', custom ? startWord(plan.start) : 'Muu aika', custom, () => set({ start: custom ? plan.start : new Date(nextHour().getTime() + 1_800_000) }), true)}
          {open === 'hours' && HOURS.map((h) => choice(String(h), duration(h), plan.hours === h, () => set({ hours: h })))}
          {open === 'people' && Array.from({ length: MAX_PEOPLE }, (_, i) => i + 1).map((n) => choice(String(n), String(n), plan.people === n, () => set({ people: n })))}
          {open === 'price' && choice('none', 'Ei hintarajaa', false, () => set({ max: null }))}
          {open === 'price' && LIMITS.map((cents) => choice(String(cents), euros(cents), plan.max?.cents === cents && !plan.max.hourly && !plan.max.strict, () => set({ max: { cents, hourly: false, strict: false } })))}
        </div>
      )}
      {open === 'start' && custom && <DateFields start={plan.start!} onChange={(d) => set({ start: d })} />}

      {heard && <p className="hint" role="status">{heard}</p>}
      {error && <p className="error">{error.message}</p>}
      {!boat && !open && biggest > 0 && (plan.people > biggest
        ? <><p className="muted">Suurimpaan veneeseen mahtuu {biggest}. Isompi porukka tarvitsee useamman veneen.</p><div className="actions main"><button className="btn big" onClick={() => set({ people: biggest })}>Näytä {peopleWord(biggest)}</button></div></>
        : cheapest ? <div className="actions main"><button className="btn big" onClick={() => set({ max: null, boatId: cheapest.id })}>Näytä halvin: {cheapest.name}, {euros(totalCents(cheapest, from, to))}</button></div>
        : <p className="muted">Vaihda aikaa, kestoa tai porukan kokoa napauttamalla sanoja.</p>)}
      {boat && (
        <>
          {!open && <p className="muted">
            {missed && <b>{missed}</b>}{boat.place}{me && `, ${meters(distanceM(me, boat))} sinusta`}. Kunto {CONDITION[boat.condition]!.toLowerCase()}{boat.lifeJackets >= plan.people && ', liivit mukana'}{boat.rating !== null && <>, <Stars value={boat.rating} /></>}.
            {advice.map((a) => ` ${a}`)}
          </p>}
          <div className={open ? 'actions' : 'actions main'}>
            <button className="btn primary big" disabled={busy} onClick={() => { change({ boatId: boat.id }); void book(plan); }}>{plan.start ? 'Varaa' : 'Varaa nyt'} · {euros(totalCents(boat, from, to))}</button>
            {ranked.length > 1 && <button className="btn big" onClick={() => { setSkipped(skipped.length + 1 >= ranked.length ? [] : [...skipped, boat.id]); change({ boatId: null }); setHeard(''); }}>Toinen vene</button>}
          </div>
          <p className="hint">Maksat suoraan omistajalle. <Link to={`/vene/${boat.id}`}>Kuvat ja arvostelut</Link></p>
        </>
      )}

      {!open && (
        <form className="ask" onSubmit={ask}>
          <input name="toive" autoComplete="off" enterKeyHint="go" aria-label="Kerro omin sanoin, mitä tarvitset" placeholder="Huomenna viisi henkeä, halpa" />
          <button>Kerro</button>
        </form>
      )}

      {all && all.length > 0 && (
        <details>
          <summary>Kaikki veneet</summary>
          <ul className="boat-list">
            {[...ranked, ...all.filter((b) => !ranked.includes(b))].map((b) => (
              <li key={b.id} className={b.status}>
                <Link to={`/vene/${b.id}`}>
                  <BoatImage photoId={b.photoIds[0]} boatId={b.id} />
                  <div>
                    <h2>{b.name}</h2>
                    <p className="muted">{b.place}{me && `, ${meters(distanceM(me, b))}`}</p>
                    <p className="facts">{b.seats} paikkaa · Kunto {CONDITION[b.condition]!.toLowerCase()}</p>
                    <p><Stars value={b.rating} count={b.reviewCount} /></p>
                  </div>
                  <div className="price">
                    {b.status === 'available'
                      ? <><strong>{euros(totalCents(b, from, to))}</strong><span className="muted">{duration(plan.hours)}</span></>
                      : <span className="badge">{STATUS[b.status]}</span>}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}
      {data?.boats.length === 0 && <p>Yhtään venettä ei ole vielä ilmoitettu. <Link to="/omat/uusi">Ilmoita ensimmäinen</Link></p>}
      {hour && <p className="hint">Tuuliennuste: Ilmatieteen laitos</p>}
    </>
  );
}

/** Kesken oleva tai pian alkava reissu nousee etusivulla ensimmäiseksi. */
function Ongoing() {
  const { user } = useMe();
  const { data } = useQuery({ queryKey: ['bookings'], queryFn: () => api<{ bookings: Booking[] }>('GET', '/bookings'), enabled: !!user });
  const now = Date.now();
  const k = data?.bookings.find((b) => b.status === 'active' || (b.status === 'confirmed' && new Date(b.startsAt).getTime() - now < 3 * 3_600_000));
  if (!k) return null;
  return <Link className="btn wide" to={`/varaukset/${k.id}`}>{k.status === 'active' ? `${k.boatName} on vesillä. Jatka` : `${k.boatName} odottaa. Avaa lukko`}</Link>;
}
