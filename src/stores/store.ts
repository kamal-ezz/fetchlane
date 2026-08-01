import { useStore as useZustandStore } from "zustand";
import {
  createStore as createZustandStore,
  type StoreApi,
} from "zustand/vanilla";

export interface Store<T> extends StoreApi<T> {
  getSnapshot(): T;
  set(value: T): void;
  update(fn: (value: T) => T): void;
}

export function createStore<T>(initialValue: T): Store<T> {
  const store = createZustandStore<T>()(() => initialValue);
  return Object.assign(store, {
    getSnapshot: store.getState,
    set: (value: T) => store.setState(value, true),
    update: (fn: (value: T) => T) => store.setState(fn, true),
  });
}

export function useStore<T>(store: Store<T>): T {
  return useZustandStore(store);
}
