import {useEffect, useState} from 'react';
import {AppState} from 'react-native';
import {nextHeat, readTemperature, type Heat} from '../lib/heat';

const EVERY_MS = 5_000;

/** La temperatura del teléfono mientras `active`, o null (ver lib/heat). */
export function useHeat(active: boolean): Heat | null {
  const [heat, setHeat] = useState<Heat | null>(null);
  useEffect(() => {
    if (!active) {
      setHeat(null);
      return;
    }
    let alive = true;
    const read = async () => {
      const celsius = await readTemperature();
      if (alive) {
        setHeat(prev => nextHeat(prev, celsius));
      }
    };
    read();
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') {
        read();
      }
    }, EVERY_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [active]);
  return heat;
}
