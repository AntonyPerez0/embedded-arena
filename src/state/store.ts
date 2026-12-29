// The learner's progress and settings, in localStorage, with a React hook.
import { useSyncExternalStore } from "react";

export type Theme = "system" | "dark" | "light";
export type State = {
  version: 1;
  settings: {
    theme: Theme;
    /** Text size multiplier: 1, 1.125, 1.25 or 1.4. */
    textScale: number;
  };
};

const KEY = "embedded-arena-v1";
const fresh = (): State => ({ version: 1, settings: { theme: "system", textScale: 1 } });

function load(): State {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<State>;
    const base = fresh();
    return { ...base, ...saved, settings: { ...base.settings, ...saved.settings } };
  } catch {
    return fresh();
  }
}

let state = load();
const listeners = new Set<() => void>();

export const getState = () => state;

export function update(change: (s: State) => State) {
  state = change(state);
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Storage is full or blocked, so progress lasts for this visit only.
  }
  listeners.forEach((listener) => listener());
}

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function useStore<T>(select: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => select(state), () => select(state));
}

export function patchSettings(patch: Partial<State["settings"]>) {
  update((s) => ({ ...s, settings: { ...s.settings, ...patch } }));
}
