import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { boatSvg, LOOKS } from '../../shared/boatSvg.ts';
import { photoUrl } from './api.ts';
import { cap, CONDITION, day, duration, time } from './format.ts';
import { HOURS } from './plan.ts';
import type { When } from './state.tsx';

const icons = {
  map: 'M9 4 3 6.5v13L9 17l6 3 6-2.5v-13L15 7 9 4Zm0 0v13m6-10v13',
  ticket: 'M4 7h16v3.5a1.5 1.5 0 0 0 0 3V17H4v-3.500a1.500 1.500 0 0 0 0-3V7Zm10 0v10',
  boat: 'M3 12c3 5 5 6 9 6s6-1 9-6H3Zm9 0V5m-5 7 5-7 5 7',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-8 8c1-4 4-5 8-5s7 1 8 5',
};
export const Icon = ({ name }: { name: keyof typeof icons }) => (
  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round"><path d={icons[name]} /></svg>
);

const drawings = LOOKS.map((look) => `data:image/svg+xml,${encodeURIComponent(boatSvg(look))}`);
export function BoatImage({ photoId, boatId, alt = '' }: { photoId: number | null | undefined; boatId: number; alt?: string }) {
  return <img src={photoId ? photoUrl(photoId) : drawings[boatId % drawings.length]} alt={alt} loading="lazy" />;
}

export function Stars({ value, count }: { value: number | null; count?: number }) {
  if (value === null) return <span className="muted">Ei vielä arvosteluja</span>;
  const text = value.toLocaleString('fi-FI', { maximumFractionDigits: 1 });
  return <span className="stars" aria-label={`Arvosana ${text} / 5`}><b aria-hidden="true">★</b>{`\u00a0${text}`}{count !== undefined && <span className="muted"> ({count})</span>}</span>;
}

/** Kunto viiden lankun palkkina, luku ja sana mukana, ettei tieto jää värin varaan. */
export function Condition({ value, label }: { value: number; label: string }) {
  const rounded = Math.round(value);
  return (
    <div className="condition">
      <span className="muted">{label}</span>
      <span className="planks" aria-hidden="true">{[1, 2, 3, 4, 5].map((n) => <i key={n} className={n <= rounded ? 'on' : ''} />)}</span>
      <span>{CONDITION[rounded]} <span className="muted">{value.toLocaleString('fi-FI')}/5</span></span>
    </div>
  );
}

export function Score({ label, value, onChange, words }: { label: string; value: number; onChange: (n: number) => void; words?: string[] }) {
  const name = useId();
  return (
    <fieldset className="score">
      <legend>{label}</legend>
      <div>
        {[1, 2, 3, 4, 5].map((n) => (
          <label key={n}><input type="radio" name={name} value={n} checked={value === n} onChange={() => onChange(n)} required /><span>{n}</span></label>
        ))}
      </div>
      {words && <p className="hint">{value ? words[value] : '1 = välttävä, 5 = erinomainen'}</p>}
    </fieldset>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small className="hint">{hint}</small>}</label>;
}

const pad = (n: number) => String(n).padStart(2, '0');
const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TIMES = Array.from({ length: 48 }, (_, i) => `${pad(i >> 1)}:${i % 2 ? '30' : '00'}`);
export const nextHour = () => new Date(Math.ceil((Date.now() + 1) / 3_600_000) * 3_600_000);

export function DateFields({ start, onChange }: { start: Date; onChange: (d: Date) => void }) {
  const clock = `${pad(start.getHours())}:${pad(start.getMinutes())}`;
  const set = (date: string, time: string) => {
    const d = new Date(`${date}T${time}`);
    if (!Number.isNaN(d.getTime())) onChange(d);
  };
  return (
    <div className="when-later">
      <label className="inline"><span>Päivä</span><input type="date" min={localDate(new Date())} value={localDate(start)} onChange={(e) => set(e.target.value, clock)} /></label>
      <label className="inline"><span>Kello</span>
        <select value={clock} onChange={(e) => set(localDate(start), e.target.value)}>{(TIMES.includes(clock) ? TIMES : [clock, ...TIMES]).map((t) => <option key={t}>{t}</option>)}</select>
      </label>
    </div>
  );
}

export function WhenPicker({ value: { start, hours }, onChange: change }: { value: When; onChange: (next: Partial<When>) => void }) {
  return (
    <div className="when">
      <div className="segmented" role="group" aria-label="Lähtöaika">
        <button type="button" aria-pressed={!start} onClick={() => change({ start: null })}>Lähden nyt</button>
        <button type="button" aria-pressed={!!start} onClick={() => !start && change({ start: nextHour() })}>Myöhemmin</button>
      </div>
      <label className="inline"><span>Kesto</span>
        <select value={hours} onChange={(e) => change({ hours: Number(e.target.value) })}>
          {HOURS.map((h) => <option key={h} value={h}>{duration(h)}</option>)}
        </select>
      </label>
      {start && <><DateFields start={start} onChange={(d) => change({ start: d })} /><p className="hint">{cap(day(start))} klo {time(start)}</p></>}
    </div>
  );
}

const HOLD_MS = 900;
/**
 * Lukko avautuu ja sulkeutuu pitämällä sitä painettuna, ettei se tapahdu taskussa vahingossa.
 * Näppäimistö ja ruudunlukija toimivat ilman pitoa, ja lyhyt painallus tuo esiin tavallisen painikkeen.
 */
export function HoldLock({ open, label, busy, onDone }: { open: boolean; label: string; busy: boolean; onDone: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const frame = useRef(0);
  const [short, setShort] = useState(false);
  const show = (part: number) => ref.current?.style.setProperty('--held', String(part));
  const stop = () => {
    if (!frame.current) return;
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    show(0);
    setShort(true);
  };
  const begin = () => {
    if (busy || frame.current) return;
    const from = performance.now();
    const step = (now: number) => {
      const part = (now - from) / HOLD_MS;
      if (part < 1) { show(Math.max(0, part)); frame.current = requestAnimationFrame(step); return; }
      frame.current = 0;
      show(0);
      navigator.vibrate?.(40);
      onDone();
    };
    frame.current = requestAnimationFrame(step);
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  return (
    <>
      <button ref={ref} type="button" className={`hold${open ? ' open' : ''}`} aria-label={label} disabled={busy}
        onPointerDown={begin} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
        onClick={(e) => { if (e.detail === 0) onDone(); }} onContextMenu={(e) => e.preventDefault()}>
        <svg viewBox="0 0 78 92" aria-hidden="true"><path className="shackle" d="M19 46V27a20 20 0 0 1 40 0v19" /><rect x="5" y="42" width="68" height="48" rx="10" /><path className="slot" d="M39 59v13" /></svg>
      </button>
      {short && <button type="button" className="btn wide" disabled={busy} onClick={onDone}>{label}</button>}
    </>
  );
}
