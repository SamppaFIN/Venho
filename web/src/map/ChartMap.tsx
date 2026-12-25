import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Circle, CircleMarker, MapContainer, Marker, Pane, Polygon, Polyline, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import { boatMark, LOOKS } from '../../../shared/boatSvg.ts';
import type { LatLng } from '../../../shared/geo.ts';
import type { Boat } from '../api.ts';
import { euros, STATUS } from '../format.ts';
import { useNotice } from '../state.tsx';

export interface Scene {
  boats?: Boat[];
  selectedId?: number;
  onSelect?: (id: number) => void;
  /** Sovittu alue kotirannan ympärillä. */
  area?: LatLng & { radiusM: number };
  /** Elävä sijainti: oma vuokravene tai omistajan veneet. */
  live?: (LatLng & { id: number; name: string; alarm: boolean; heading?: number })[];
  track?: LatLng[];
  /** Ehdotettu lenkki. */
  route?: LatLng[];
  /** Tältä etäisyydeltä ehtii vielä ajoissa kotirantaan. */
  reachM?: number;
  /** Vesillä kartta saa enemmän tilaa, lukkoa avatessa vähemmän. */
  size?: 'big' | 'small';
  /** Vene, joka pidetään näkyvissä yhdessä kotirannan kanssa. Kiireinen näytetään, vaikka karttaa olisi siirretty. */
  follow?: LatLng & { urgent: boolean };
  /** Kotirannan valinta venettä ilmoitettaessa. */
  onPick?: (at: LatLng) => void;
  /** Kartta kohdistetaan uudelleen vain, kun avain vaihtuu. */
  focus?: { key: string; points: LatLng[]; radiusM?: number };
}

type Ring = [number, number][];
interface Basemap { waters: Ring[][]; major: Ring[]; minor: Ring[]; piers: Ring[]; labels: { t: string; k: string; p: [number, number] }[] }

const BOUNDS = L.latLngBounds([61.26, 23.15], [61.64, 24.15]);
const FRAME: Ring = [[60.9, 22.2], [62.0, 22.2], [62.0, 25.1], [60.9, 25.1]];
const TILES = import.meta.env.VITE_TILE_URL ?? 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const TILE_CREDIT = import.meta.env.VITE_TILE_ATTRIBUTION ?? '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
const CHART_CREDIT = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, Overture Maps';
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const MAGENTA = 'var(--magenta)';

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

function useZoom() {
  const map = useMap();
  const [zoom, setZoom] = useState(map.getZoom());
  useMapEvents({ zoomend: () => setZoom(map.getZoom()) });
  return zoom;
}

/** Oma merikarttatyylinen pohja: toimii ilman ulkoista karttapalvelua. */
function Chart() {
  const map = useMap();
  const zoom = useZoom();
  const [base, setBase] = useState<Basemap | null>(null);
  useEffect(() => void import('./basemap.json').then((m) => setBase(m.default as unknown as Basemap)), []);
  useEffect(() => {
    map.attributionControl.addAttribution(CHART_CREDIT);
    return () => void map.attributionControl.removeAttribution(CHART_CREDIT);
  }, [map]);
  const land = useMemo(() => base && [FRAME, ...base.waters.flat()], [base]);
  if (!base || !land) return null;
  const shallow = zoom >= 15 ? 44 : zoom >= 14 ? 26 : zoom >= 13 ? 16 : 9;
  return (
    <>
      <Pane name="chart-water" style={{ zIndex: 110 }}>
        <Polygon positions={base.waters} interactive={false} pathOptions={{ stroke: true, color: 'var(--c-shallow)', weight: shallow, fillColor: 'var(--c-water)', fillOpacity: 1 }} />
      </Pane>
      <Pane name="chart-land" style={{ zIndex: 120 }}>
        <Polygon positions={land} interactive={false} pathOptions={{ color: 'var(--c-shore)', weight: 1, fillColor: 'var(--c-land)', fillOpacity: 1 }} />
      </Pane>
      <Pane name="chart-lines" style={{ zIndex: 130 }}>
        {zoom >= 13 && <Polyline positions={base.minor} interactive={false} pathOptions={{ color: 'var(--c-minor)', weight: zoom >= 14 ? 2 : 1.2 }} />}
        <Polyline positions={base.major} interactive={false} pathOptions={{ color: 'var(--c-major)', weight: zoom >= 14 ? 3.5 : 2 }} />
        {zoom >= 13 && <Polyline positions={base.piers} interactive={false} pathOptions={{ color: 'var(--ink)', weight: zoom >= 15 ? 3 : 1.5 }} />}
      </Pane>
      {base.labels.filter((l) => zoom >= 13 || l.k === 'lake' || l.k === 'city').map((l) => (
        <Marker key={l.t} position={l.p} interactive={false} keyboard={false} zIndexOffset={-2000}
          icon={L.divIcon({ className: `chart-label ${l.k}`, html: `<span>${escape(l.t)}</span>`, iconSize: [0, 0] })} />
      ))}
    </>
  );
}

function View({ scene }: { scene: Scene }) {
  const map = useMap();
  const { focus, onPick, follow, area } = scene;
  const moved = useRef(false);
  useEffect(() => {
    const observer = new ResizeObserver(() => map.invalidateSize({ animate: false }));
    observer.observe(map.getContainer());
    return () => {
      observer.disconnect();
      // Leaflet 1.9 päättää zoomauksen viiveellä myös poistetulle kartalle ja kaatuisi siihen.
      (map as unknown as { _animatingZoom: boolean })._animatingZoom = false;
    };
  }, [map]);
  useEffect(() => {
    if (!focus || focus.points.length === 0) return;
    const bounds = L.latLngBounds(focus.points.map((p) => [p.lat, p.lng]));
    if (focus.radiusM) for (const p of focus.points) bounds.extend(L.latLng(p.lat, p.lng).toBounds(focus.radiusM * 2));
    map.invalidateSize({ animate: false });
    const fit = () => void map.fitBounds(bounds, { paddingTopLeft: [36, focus.radiusM ? 72 : 104], paddingBottomRight: [36, focus.radiusM ? 28 : 52], maxZoom: 15, animate: !calm() });
    // Leaflet ohittaa uuden kohdistuksen, jos edellinen zoomaus on vielä kesken.
    if ((map as unknown as { _animatingZoom?: boolean })._animatingZoom) {
      map.once('zoomend', fit);
      return () => void map.off('zoomend', fit);
    }
    fit();
  }, [map, focus?.key]);
  useEffect(() => {
    const el = map.getContainer();
    const mark = () => { moved.current = true; };
    el.addEventListener('pointerdown', mark);
    el.addEventListener('wheel', mark, { passive: true });
    return () => { el.removeEventListener('pointerdown', mark); el.removeEventListener('wheel', mark); };
  }, [map]);
  useEffect(() => { moved.current = false; }, [focus?.key, follow?.urgent]);
  useEffect(() => {
    if (!follow || !area) return;
    // Katsotaan vasta, kun mahdollinen uusi kohdistus on ehtinyt perille.
    let timer: ReturnType<typeof setTimeout>;
    const later = () => { clearTimeout(timer); timer = setTimeout(keep, 350); };
    const keep = () => {
      if (moved.current) return;
      if ((map as unknown as { _animatingZoom?: boolean })._animatingZoom) return later();
      const { x, y } = map.latLngToContainerPoint(follow);
      const size = map.getSize();
      // Ylhäällä ovat kartan napit ja alhaalla lähdetiedot. Matalassa kartassa ylätilasta tingitään.
      const top = Math.max(20, Math.min(92, size.y - 144));
      if (x > 44 && x < size.x - 44 && y > top - 20 && y < size.y - 64) return;
      map.fitBounds(L.latLngBounds([area, follow]), { paddingTopLeft: [70, top], paddingBottomRight: [70, 84], maxZoom: 15, animate: !calm() });
    };
    later();
    map.on('resize', later);
    return () => { clearTimeout(timer); map.off('resize', later); };
  }, [map, follow?.lat, follow?.lng, follow?.urgent, focus?.key]);
  useEffect(() => { map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>'); }, [map]);
  useMapEvents({ click: (e) => onPick?.({ lat: e.latlng.lat, lng: e.latlng.lng }) });
  useEffect(() => { map.getContainer().classList.toggle('picking', !!onPick); }, [map, onPick]);
  return null;
}

const look = (id: number) => LOOKS[id % LOOKS.length]!;

type Box = [left: number, top: number, right: number, bottom: number];
const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
const hullBox = (p: L.Point, size: number): Box => [p.x - size * 0.3, p.y - size * 0.42, p.x + size * 0.3, p.y + size * 0.42];
const tagBox = (p: L.Point, below = false): Box => (below ? [p.x - 34, p.y, p.x + 34, p.y + 38] : [p.x - 34, p.y - 38, p.x + 34, p.y]);

/** Nimilappu veneen alle, päälle tai sivulle: ensimmäinen paikka, jossa se ei osu muihin. */
function namePlace(name: string, p: L.Point, size: number, others: Box[]) {
  const [w, r] = [name.length * 8 + 16, size / 2];
  const spots = ([[0, r - 5], [0, -r - 6], [r + w / 2 - 4, 0], [-r - w / 2 + 4, 0]] as const).map(([dx, dy]) => {
    const box: Box = [p.x + dx - w / 2, p.y + dy - 11, p.x + dx + w / 2, p.y + dy + 11];
    return { dx, dy, box, bad: others.reduce((sum, o) => sum + overlap(box, o), 0) };
  });
  return spots.reduce((best, s) => (s.bad < best.bad ? s : best));
}
const markIcon = (id: number, name: string, at: { dx: number; dy: number }, { size = 76, heading = 200, alarm = false } = {}) => L.divIcon({
  className: '', iconSize: [0, 0],
  html: `<div class="mark${alarm ? ' outside' : ''}" style="width:${size}px">${boatMark(look(id), heading, size)}<span style="left:${size / 2 + at.dx}px;top:${size / 2 + at.dy}px">${escape(name)}</span></div>`,
});
const tagIcon = (boat: Boat, below: boolean) => L.divIcon({
  className: '', iconSize: [0, 0],
  html: `<div class="tag ${boat.status}${below ? ' below' : ''}">${escape(boat.status === 'available' ? `${euros(boat.hourlyCents)}/h` : STATUS[boat.status])}</div>`,
});

/** Vuokrattavat veneet: valittu piirretään, muista näkyy hinta. */
function ForRent({ boats, selectedId, onSelect }: { boats: Boat[]; selectedId: number | undefined; onSelect: Scene['onSelect'] }) {
  const map = useMap();
  const zoom = useZoom();
  const px = (b: LatLng) => map.project([b.lat, b.lng], zoom);
  const picked = boats.find((b) => b.id === selectedId);
  const hull = picked && hullBox(px(picked), 76);
  // Hintalappu kääntyy pisteensä alapuolelle, jos se muuten peittäisi valitun veneen.
  const isBelow = (b: Boat) => !!hull && overlap(tagBox(px(b), true), hull) < overlap(tagBox(px(b)), hull);
  return boats.map((b) => {
    const chosen = b === picked;
    const icon = chosen ? markIcon(b.id, b.name, namePlace(b.name, px(b), 76, boats.filter((o) => o !== b).map((o) => tagBox(px(o), isBelow(o))))) : tagIcon(b, isBelow(b));
    return (
      <Marker key={b.id} position={[b.lat, b.lng]} icon={icon} title={`${b.name}, ${b.place}`} alt={`${b.name}, ${b.place}: ${STATUS[b.status]}`}
        zIndexOffset={chosen ? 2000 : b.status === 'available' ? 1000 : 0}
        eventHandlers={{
          click: () => onSelect?.(b.id),
          keydown: ({ originalEvent: e }) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect?.(b.id); } },
          // Sarkaimella valittu lappu kokonaan näkyviin, ei vain sen piste.
          keyup: () => void map.panInside([b.lat, b.lng], { paddingTopLeft: [60, 100], paddingBottomRight: [60, 60] }),
        }} />
    );
  });
}

/** Elävät veneet. Hälyttävä vene on suurin ja päällimmäisenä, ja sen nimi saa paikan ensin. */
function Live({ boats }: { boats: NonNullable<Scene['live']> }) {
  const map = useMap();
  const zoom = useZoom();
  const all = [...boats].sort((a, b) => Number(b.alarm) - Number(a.alarm)).map((b) => ({ ...b, size: b.alarm || boats.length === 1 ? 76 : 54, p: map.project([b.lat, b.lng], zoom) }));
  const names: Box[] = [];
  return all.map((b) => {
    const at = namePlace(b.name, b.p, b.size, [...names, ...all.filter((o) => o !== b).map((o) => hullBox(o.p, o.size))]);
    names.push(at.box);
    return <Marker key={b.id} position={[b.lat, b.lng]} icon={markIcon(b.id, b.name, at, b)} zIndexOffset={b.alarm ? 6000 : 3000} interactive={false} keyboard={false} />;
  });
}

const pinIcon = L.divIcon({ className: '', html: '<div class="home-pin"></div>', iconSize: [0, 0] });

function Controls({ streets, onStreets, me, onMe }: { streets: boolean; onStreets: () => void; me: LatLng | null; onMe: (p: LatLng) => void }) {
  const map = useMap();
  const notice = useNotice();
  const locate = () => {
    if (!navigator.geolocation) return notice('Selain ei tue paikannusta.', true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const at = { lat: coords.latitude, lng: coords.longitude };
        onMe(at);
        if (BOUNDS.contains([at.lat, at.lng])) map.setView([at.lat, at.lng], Math.max(map.getZoom(), 14), { animate: !calm() });
        else notice('Olet pilottialueen ulkopuolella. Veneet ovat Pyhäjärvellä Tampereella.');
      },
      () => notice('Sijaintia ei saatu. Salli paikannus selaimen asetuksista.', true),
      { timeout: 10_000, maximumAge: 60_000 },
    );
  };
  return (
    <div className="map-controls" ref={(el) => { if (el) L.DomEvent.disableClickPropagation(el); }}>
      <button type="button" aria-pressed={streets} onClick={onStreets}>Kadut</button>
      <button type="button" aria-pressed={me !== null} onClick={locate}>Oma sijainti</button>
    </div>
  );
}

export function ChartMap({ scene, me, onMe }: { scene: Scene; me: LatLng | null; onMe: (p: LatLng) => void }) {
  const [streets, setStreets] = useState(false);
  const notice = useNotice();
  const { area } = scene;
  return (
    <MapContainer center={[61.48, 23.69]} zoom={13} minZoom={11} maxZoom={18} zoomSnap={0.5} maxBounds={BOUNDS} maxBoundsViscosity={1} zoomControl={false} className="map">
      {streets
        ? <TileLayer url={TILES} attribution={TILE_CREDIT} maxZoom={19} eventHandlers={{
            tileerror: () => { setStreets(false); notice('Katukartta ei lataudu juuri nyt. Näytetään järvikartta.', true); },
          }} />
        : <Chart />}
      <View scene={scene} />
      <Controls streets={streets} onStreets={() => setStreets((s) => !s)} me={me} onMe={onMe} />
      {area && (
        <>
          <Circle center={area} radius={area.radiusM} interactive={false} pathOptions={{ color: MAGENTA, weight: 2, dashArray: '10 6', fillColor: MAGENTA, fillOpacity: 0.04 }} />
          <Marker position={area} icon={pinIcon} interactive={false} keyboard={false} />
        </>
      )}
      {scene.track && scene.track.length > 1 && <Polyline positions={scene.track} interactive={false} pathOptions={{ color: 'var(--ink)', weight: 2.5, opacity: 0.75 }} />}
      {scene.route && <Polyline positions={scene.route} interactive={false} pathOptions={{ color: 'var(--ink)', weight: 2.5, opacity: 0.7, dashArray: '1 8' }} />}
      {area && scene.reachM !== undefined && <Circle center={area} radius={scene.reachM} interactive={false} pathOptions={{ color: 'var(--ink)', weight: 2, dashArray: '3 7', fill: false }} />}
      {scene.boats && <ForRent boats={scene.boats} selectedId={scene.selectedId} onSelect={scene.onSelect} />}
      {scene.live && <Live boats={scene.live} />}
      {me && <CircleMarker center={me} radius={7} interactive={false} pathOptions={{ color: '#fff', weight: 3, fillColor: '#1668b8', fillOpacity: 1 }} />}
    </MapContainer>
  );
}

