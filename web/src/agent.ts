import { useEffect, useRef } from 'react';

interface ModelContext { registerTool(tool: object, options: { signal: AbortSignal }): unknown }

/**
 * WebMCP (Chromen kokeilu): selaimen tekoälyavustaja voi ehdottaa reissua omin sanoin.
 * Avustaja vain täyttää suunnitelman. Varauksen vahvistaa aina ihminen.
 */
export function useAgentTool(propose: (text: string) => string): void {
  const latest = useRef(propose);
  useEffect(() => { latest.current = propose; });
  useEffect(() => {
    const context = (document as { modelContext?: ModelContext }).modelContext;
    if (!context) return;
    const stop = new AbortController();
    const tool = {
      name: 'ehdota_soutureissua',
      description: 'Etsii vapaan soutuveneen Pyhäjärveltä Tampereelta ja näyttää ehdotuksen käyttäjälle. Ei tee varausta: käyttäjä vahvistaa sen itse sivulla.',
      inputSchema: {
        type: 'object',
        properties: { toive: { type: 'string', description: 'Toive suomeksi: aika, kesto, montako henkeä, hintaraja ja esimerkiksi halpa. Esimerkki: huomenna klo 12 kahdeksi tunniksi neljälle' } },
        required: ['toive'],
      },
      execute: ({ toive }: { toive: string }) => latest.current(String(toive)),
    };
    try {
      void Promise.resolve(context.registerTool(tool, { signal: stop.signal })).catch(() => {});
    } catch { /* kokeellinen rajapinta: sivu toimii ilman sitäkin */ }
    return () => stop.abort();
  }, []);
}
