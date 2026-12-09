// Best score & mute persistence, with graceful fallback when storage is unavailable.

const BEST_KEY = 'stack-tower.best';
const MUTE_KEY = 'stack-tower.muted';
const MOTION_KEY = 'stack-tower.motion';
const HAPTICS_KEY = 'stack-tower.haptics';

export interface Store {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** localStorage wrapper that never throws (private mode, disabled storage, tests). */
export function safeLocalStore(): Store {
  return {
    getItem(key: string): string | null {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    setItem(key: string, value: string): void {
      try {
        localStorage.setItem(key, value);
      } catch {
        /* ignore */
      }
    },
  };
}

export function loadBest(store: Store): number {
  try {
    const raw = store.getItem(BEST_KEY);
    if (raw === null) return 0;
    const n = Number.parseInt(raw, 10);
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

export function saveBest(store: Store, score: number): void {
  try {
    store.setItem(BEST_KEY, String(Math.max(0, Math.floor(score))));
  } catch {
    /* ignore */
  }
}

export function loadMuted(store: Store): boolean {
  try {
    return store.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveMuted(store: Store, muted: boolean): void {
  try {
    store.setItem(MUTE_KEY, muted ? '1' : '0');
  } catch {
    /* ignore */
  }
}

/** Reduce-motion preference; `fallback` applies when nothing was saved. */
export function loadMotion(store: Store, fallback: boolean): boolean {
  const raw = store.getItem(MOTION_KEY);
  return raw === null ? fallback : raw === '1';
}

export function saveMotion(store: Store, on: boolean): void {
  try {
    store.setItem(MOTION_KEY, on ? '1' : '0');
  } catch {
    /* ignore */
  }
}

/** Haptics preference; `fallback` applies when nothing was saved. */
export function loadHaptics(store: Store, fallback: boolean): boolean {
  const raw = store.getItem(HAPTICS_KEY);
  return raw === null ? fallback : raw === '1';
}

export function saveHaptics(store: Store, on: boolean): void {
  try {
    store.setItem(HAPTICS_KEY, on ? '1' : '0');
  } catch {
    /* ignore */
  }
}

const BEST_FLOOR_KEY = 'stack-tower.bestFloor';

/** Best run height in floors; 0 when unset. */
export function loadBestFloor(store: Store): number {
  const raw = store.getItem(BEST_FLOOR_KEY);
  const v = raw === null ? 0 : Number(raw);
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
}

export function saveBestFloor(store: Store, floors: number): void {
  try {
    store.setItem(BEST_FLOOR_KEY, String(floors));
  } catch {
    /* ignore */
  }
}