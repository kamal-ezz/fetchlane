import { createStore as createZustandStore } from "zustand/vanilla";

export function createStore<T>(initialValue: T) {
  const store = createZustandStore<T>()(() => initialValue);
  return Object.assign(store, {
    replace: (value: T | ((previous: T) => T)) => store.setState(value, true),
  });
}
