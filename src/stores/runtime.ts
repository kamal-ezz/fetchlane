import { api } from "@/lib/api";
import type { RuntimeInfo } from "@/lib/types";
import { createStore } from "./store";

export const runtime = createStore<RuntimeInfo | null>(null);
export async function refreshRuntime(): Promise<void> {
  runtime.set(await api.runtimeInfo());
}
