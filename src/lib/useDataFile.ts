import { useEffect, useState } from 'react';

const base = import.meta.env.BASE_URL + 'data/';

export function useDataFile<T>(name: string, parse: (raw: unknown) => T | null, refresh = false) {
  const [result, setResult] = useState<{file: string; value: T | null; failed: boolean} | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(base + name, {signal:controller.signal, ...(refresh ? {cache:'no-cache' as const} : {})});
        if (!response.ok) throw Error('Unavailable');
        const value = parse(await response.json());
        if (!value) throw Error('Invalid data');
        if (!controller.signal.aborted) setResult({file:name, value, failed:false});
      } catch {
        if (!controller.signal.aborted) setResult(previous => ({file:name, value:previous?.file===name ? previous.value : null, failed:true}));
      }
    }
    void load();
    const timer = refresh ? window.setInterval(() => setAttempt(n => n+1), 900_000) : undefined;
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [name, parse, refresh, attempt]);
  return {data:result?.file === name ? result.value : null, failed:result?.file === name && result.failed,
    retry:() => setAttempt(n => n+1)};
}
