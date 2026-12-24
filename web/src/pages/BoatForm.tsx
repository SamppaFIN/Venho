import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { validHome, type LatLng } from '../../../shared/geo.ts';
import { api, photoUrl, shrinkPhoto, type BoatInput, type MyBoat } from '../api.ts';
import { CONDITION, meters } from '../format.ts';
import { useScene } from '../shell.tsx';
import { useAction, useNotice } from '../state.tsx';
import { Field, Score } from '../ui.tsx';
import { useMyBoats } from './MyBoats.tsx';

const MAX_PHOTOS = 8;
const cents = (s: string) => Math.round(Number(s.replace(',', '.')) * 100);
const amount = (c: number | null) => (c === null ? '' : (c / 100).toLocaleString('fi-FI', { useGrouping: false }));

export function BoatForm() {
  const id = useParams().id;
  const { data } = useMyBoats();
  if (!id) return <Form />;
  if (!data) return <p className="muted">Haetaan venettä…</p>;
  const boat = data.boats.find((b) => b.id === Number(id));
  return boat ? <Form boat={boat} /> : <p>Venettä ei löytynyt. <Link to="/omat">Omat veneet</Link></p>;
}

function Form({ boat }: { boat?: MyBoat }) {
  const navigate = useNavigate();
  const queries = useQueryClient();
  const notice = useNotice();
  const [run, busy] = useAction();
  const [f, setF] = useState({
    name: boat?.name ?? '', place: boat?.place ?? '', description: boat?.description ?? '', seats: String(boat?.seats ?? 4),
    length: boat?.lengthCm ? amount(boat.lengthCm) : '', lifeJackets: String(boat?.lifeJackets ?? 0), conditionNote: boat?.conditionNote ?? '',
    hourly: boat ? amount(boat.hourlyCents) : '', daily: amount(boat?.dailyCents ?? null), paymentInfo: boat?.paymentInfo ?? '',
  });
  const [condition, setCondition] = useState(boat?.condition ?? 0);
  const [radiusM, setRadius] = useState(boat?.radiusM ?? 2000);
  const [listed, setListed] = useState(boat?.listed ?? true);
  const [home, setHome] = useState<LatLng | null>(boat ? { lat: boat.homeLat, lng: boat.homeLng } : null);
  const [files, setFiles] = useState<File[]>([]);
  const previews = useMemo(() => files.map((file) => URL.createObjectURL(file)), [files]);
  useEffect(() => () => previews.forEach((url) => URL.revokeObjectURL(url)), [previews]);

  useScene(
    {
      onPick: (at) => {
        if (!validHome(at)) return notice('Valitse paikka Pyhäjärven rannalta. Pilotti toimii toistaiseksi vain siellä.', true);
        setHome({ lat: Number(at.lat.toFixed(6)), lng: Number(at.lng.toFixed(6)) });
      },
      ...(home ? { area: { ...home, radiusM } } : {}),
      ...(boat ? { focus: { key: `edit-${boat.id}`, points: [{ lat: boat.homeLat, lng: boat.homeLng }], radiusM: boat.radiusM } } : {}),
    },
    [home, radiusM],
  );

  const text = (key: keyof typeof f) => ({ value: f[key], onChange: (e: { target: { value: string } }) => setF({ ...f, [key]: e.target.value }) });
  const photoCount = (boat?.photoIds.length ?? 0) + files.length;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!home) return notice('Merkitse veneen kotiranta kartalle.', true);
    if (!condition) return notice('Arvioi veneen kunto.', true);
    if (!Number.isFinite(cents(f.hourly)) || !Number.isFinite(cents(f.daily)) || !Number.isFinite(cents(f.length))) return notice('Tarkista hinnat ja pituus. Käytä vain numeroita.', true);
    const input: BoatInput = {
      name: f.name, place: f.place, description: f.description, seats: Number(f.seats), lengthCm: f.length ? cents(f.length) : null,
      lifeJackets: Number(f.lifeJackets), condition, conditionNote: f.conditionNote, hourlyCents: cents(f.hourly),
      dailyCents: f.daily ? cents(f.daily) : null, paymentInfo: f.paymentInfo, homeLat: home.lat, homeLng: home.lng, radiusM, listed,
    };
    let saved = false;
    const ok = await run(async () => {
      const { id } = await api<{ id: number }>(boat ? 'PUT' : 'POST', boat ? `/boats/${boat.id}` : '/boats', input);
      saved = true;
      for (const file of files) await api('POST', `/boats/${id}/photos`, await shrinkPhoto(file));
    }, boat ? 'Muutokset tallennettu' : 'Vene tallennettu. Seuraavaksi tarvitset lukon.');
    await queries.invalidateQueries({ queryKey: ['my-boats'] });
    // Jos vain kuvan lähetys epäonnistui, vene on jo tallessa: palataan listaan, ettei synny kaksoiskappaletta.
    if (ok || saved) navigate('/omat');
  };
  const removePhoto = async (photoId: number) => {
    if (!confirm('Poistetaanko kuva?')) return;
    await run(() => api('DELETE', `/boats/${boat!.id}/photos/${photoId}`));
    await queries.invalidateQueries({ queryKey: ['my-boats'] });
  };

  return (
    <form onSubmit={submit} className="boat-form">
      <Link to="/omat" className="back">← Omat veneet</Link>
      <h1>{boat ? `Muokkaa: ${boat.name}` : 'Ilmoita vene'}</h1>

      <h2>Kotiranta</h2>
      <p className={home ? 'done' : 'cue'}>{home ? 'Kotiranta merkitty. Siirrä napauttamalla karttaa.' : 'Napauta karttaa siitä kohdasta, missä vene on laiturissa.'}</p>
      <Field label="Rannan nimi" hint="Esimerkiksi Eteläpuisto, laiturin eteläpää"><input required minLength={2} maxLength={80} {...text('place')} /></Field>
      <Field label={`Sallittu alue: ${meters(radiusM)} kotirannasta`} hint="Saat hälytyksen, jos vene poistuu alueelta.">
        <input type="range" min={500} max={8000} step={250} value={radiusM} onChange={(e) => setRadius(Number(e.target.value))} />
      </Field>

      <h2>Vene</h2>
      <Field label="Veneen nimi"><input required minLength={2} maxLength={60} {...text('name')} /></Field>
      <div className="row">
        <Field label="Paikkoja"><input required type="number" min={1} max={12} {...text('seats')} /></Field>
        <Field label="Pituus, m"><input inputMode="decimal" {...text('length')} /></Field>
        <Field label="Pelastusliivejä"><input required type="number" min={0} max={20} {...text('lifeJackets')} /></Field>
      </div>
      <Field label="Kuvaus"><textarea rows={3} maxLength={2000} {...text('description')} /></Field>

      <h2>Kunto ja kuvat</h2>
      <Score label="Oma arviosi kunnosta" value={condition} onChange={setCondition} words={CONDITION} />
      <Field label="Tarkennus kuntoon" hint="Kerro viat etukäteen, niin arvostelut pysyvät hyvinä."><input maxLength={500} {...text('conditionNote')} /></Field>
      <div className="photos">
        {boat?.photoIds.map((p) => <div key={p}><img src={photoUrl(p)} alt="" /><button type="button" className="btn small" onClick={() => removePhoto(p)}>Poista</button></div>)}
        {previews.map((url, i) => <div key={url}><img src={url} alt="" /><button type="button" className="btn small" onClick={() => setFiles(files.filter((_, j) => j !== i))}>Poista</button></div>)}
      </div>
      {photoCount < MAX_PHOTOS && (
        <Field label="Lisää valokuvia" hint={`Enintään ${MAX_PHOTOS} kuvaa. Ensimmäinen näkyy hakutuloksissa.`}>
          <input type="file" accept="image/*" multiple onChange={(e) => { setFiles([...files, ...(e.target.files ?? [])].slice(0, MAX_PHOTOS - (boat?.photoIds.length ?? 0))); e.target.value = ''; }} />
        </Field>
      )}

      <h2>Hinta ja maksu</h2>
      <div className="row">
        <Field label="Tuntihinta, €"><input required inputMode="decimal" {...text('hourly')} /></Field>
        <Field label="Enintään / vrk, €"><input inputMode="decimal" {...text('daily')} /></Field>
      </div>
      <Field label="Maksuohje vuokraajalle" hint="Näkyy vain varauksen tehneille. Saat vuokran suoraan itsellesi."><input maxLength={300} placeholder="MobilePay-numero tai tilinumero" {...text('paymentInfo')} /></Field>

      <label className="check"><input type="checkbox" checked={listed} onChange={(e) => setListed(e.target.checked)} /><span>Näytä vene vuokraajille</span></label>
      <button className="btn primary wide" disabled={busy}>{busy ? 'Tallennetaan…' : boat ? 'Tallenna muutokset' : 'Tallenna vene'}</button>
    </form>
  );
}
