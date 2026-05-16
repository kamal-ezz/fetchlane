import type { ExtractionBackendModule, SiteAdapter, ExtractionContext, ExtractionResult } from "../types";

const adapters: SiteAdapter[] = [];

export function registerSiteAdapter(adapter: SiteAdapter): void {
  adapters.push(adapter);
}

export function registeredSiteAdapters(): readonly SiteAdapter[] {
  return adapters;
}

export class AdapterRegistryBackend implements ExtractionBackendModule {
  readonly id = "adapter" as const;

  constructor(private readonly adapterList: readonly SiteAdapter[]) {}

  canHandle(url: URL): boolean {
    return this.adapterList.some((adapter) => {
      try {
        return !!adapter.match(url);
      } catch {
        return false;
      }
    });
  }

  async probe(url: string, ctx: ExtractionContext): Promise<ExtractionResult | null> {
    const parsed = new URL(url);
    for (const adapter of this.adapterList) {
      if (!(await adapter.match(parsed))) continue;
      const result = await adapter.probe(url, ctx);
      if (result) {
        return {
          ...result,
          backend: "adapter",
          warnings: [`Handled by site adapter: ${adapter.id}`, ...result.warnings],
        };
      }
    }
    return null;
  }
}
