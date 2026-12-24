import { useId, type ReactNode } from 'react';
import { boatSvg, LOOKS } from '../../shared/boatSvg.ts';
import { photoUrl } from './api.ts';
import { cap, CONDITION, day, duration, time } from './format.ts';
import { useWhen } from './state.tsx';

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
  return <span className="stars" aria-label={`Arvosana ${text} / 5`}><b aria-hidden="true">★</b> {text}{count !== undefined && <span className="muted"> ({count})</span>}</span>;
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

const HOURS = [1, 2, 3, 4, 6, 8, 24, 48, 72, 168];
const pad = (n: number) => String(n).padStart(2, '0');
const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TIMES = Array.from({ length: 48 }, (_, i) => `${pad(i >> 1)}:${i % 2 ? '30' : '00'}`);

export function WhenPicker() {
  const [when, setWhen] = useWhen();
  const start = when.start;
  const later = () => {
    const d = new Date(Math.ceil((Date.now() + 1) / 3_600_000) * 3_600_000);
    setWhen({ ...when, start: d });
  };
  const set = (date: string, clock: string) => {
    const d = new Date(`${date}T${clock}`);
    if (!Number.isNaN(d.getTime())) setWhen({ ...when, start: d });
  };
  return (
    <div className="when">
      <div className="segmented" role="group" aria-label="Lähtöaika">
        <button type="button" aria-pressed={!start} onClick={() => setWhen({ ...when, start: null })}>Lähden nyt</button>
        <button type="button" aria-pressed={!!start} onClick={() => !start && later()}>Myöhemmin</button>
      </div>
      <label className="inline"><span>Kesto</span>
        <select value={when.hours} onChange={(e) => setWhen({ ...when, hours: Number(e.target.value) })}>
          {HOURS.map((h) => <option key={h} value={h}>{duration(h)}</option>)}
        </select>
      </label>
      {start && (
        <div className="when-later">
          <label className="inline"><span>Päivä</span><input type="date" min={localDate(new Date())} value={localDate(start)} onChange={(e) => set(e.target.value, `${pad(start.getHours())}:${pad(start.getMinutes())}`)} /></label>
          <label className="inline"><span>Kello</span>
            <select value={`${pad(start.getHours())}:${pad(start.getMinutes())}`} onChange={(e) => set(localDate(start), e.target.value)}>
              {TIMES.map((t) => <option key={t}>{t}</option>)}
            </select>
          </label>
          <p className="hint">{cap(day(start))} klo {time(start)}</p>
        </div>
      )}
    </div>
  );
}
