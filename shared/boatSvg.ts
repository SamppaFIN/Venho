/** Piirretty vene ylhäältä päin. Käytetään demodatassa ja silloin, kun veneellä ei ole vielä valokuvaa. */
export interface BoatLook { hull: string; inside: string; thwart: string }

export const LOOKS: [BoatLook, ...BoatLook[]] = [
  { hull: '#7a4a24', inside: '#c99a62', thwart: '#8d5a30' },
  { hull: '#1f4e6b', inside: '#e8dfc9', thwart: '#b98a55' },
  { hull: '#8f2f24', inside: '#e3c9a0', thwart: '#a36c3c' },
  { hull: '#2f5d43', inside: '#dccfa8', thwart: '#97683a' },
  { hull: '#33383d', inside: '#a87b4b', thwart: '#6d4524' },
  { hull: '#d8d3c4', inside: '#f3eee0', thwart: '#a77a49' },
];

/** Pelkkä vene. Keula osoittaa oikealle, mitat noin 480 × 200 (airot mukana 420). */
function boatShape(look: BoatLook): string {
  const planks = [-34, -17, 0, 17, 34]
    .map((y) => `<path d="M-190 ${y} C-60 ${y * 1.35} 90 ${y * 1.25} 205 ${y * 0.12}" fill="none" stroke="#000" stroke-opacity=".16" stroke-width="2"/>`).join('');
  const thwarts = [-128, -18, 88]
    .map((x, i) => { const h = [58, 68, 54][i]!; return `<rect x="${x}" y="${-h}" width="30" height="${h * 2}" rx="3" fill="${look.thwart}"/><path d="M${x + 10} ${-h + 4}V${h - 4}M${x + 20} ${-h + 4}V${h - 4}" stroke="#000" stroke-opacity=".18" stroke-width="1.5"/>`; }).join('');
  const oar = (s: 1 | -1) => `<g transform="translate(26 ${s * 70}) rotate(${s * 104})"><rect x="-46" y="-4" width="180" height="8" rx="4" fill="#d9b27a"/><path d="M116 -4 C132 -15 178 -14 184 -8 V8 C178 14 132 15 116 4Z" fill="#d9b27a"/><path d="M164 -12.6 L184 -8V8L164 12.6Z" fill="${look.hull}"/><circle r="6" fill="#39434a"/></g>`;
  return `<path d="M-214 -52 C-150 -92 60 -98 252 12 C60 118 -150 112 -214 72Z" fill="#0d3247" fill-opacity=".22"/><path d="M-222 -60 C-150 -96 70 -100 250 0 C70 100 -150 96 -222 60Z" fill="${look.hull}"/><path d="M-208 -51 C-140 -82 66 -85 226 0 C66 85 -140 82 -208 51Z" fill="${look.inside}"/>${planks}${thwarts}${oar(1)}${oar(-1)}`;
}

/** Karttamerkki: vene osoittaa annettuun ilmansuuntaan (asteina pohjoisesta). */
export const boatMark = (look: BoatLook, heading: number, size: number) =>
  `<svg viewBox="-260 -260 520 520" width="${size}" height="${size}" aria-hidden="true"><g transform="rotate(${Math.round(heading) - 90})"><path d="M-222 -60 C-150 -96 70 -100 250 0 C70 100 -150 96 -222 60Z" fill="none" stroke="#fff" stroke-width="26" stroke-linejoin="round"/>${boatShape(look)}</g></svg>`;

export function boatSvg(look: BoatLook, angle = -24): string {
  const ripple = (r: number, o: number) => `<ellipse rx="${250 + r}" ry="${112 + r * 0.85}" fill="none" stroke="#fff" stroke-opacity="${o}" stroke-width="5"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 520" preserveAspectRatio="xMidYMid slice"><rect width="800" height="520" fill="#a9d0e4"/><g transform="translate(400 262) rotate(${angle})">${ripple(150, 0.22)}${ripple(92, 0.35)}${ripple(40, 0.5)}${boatShape(look)}</g></svg>`;
}
