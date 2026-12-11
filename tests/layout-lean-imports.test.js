// tests/layout-lean-imports.test.js
// The root layout's client components ship on every page, the content pages
// included. They read the device through lib/local-store and lib/draft, never
// lib/storage, which carries the programme, sync and trainer code.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const staticImports = (src) => [...src.matchAll(/^\s*import\s[^;]*?from\s+["']([^"']+)["']/gm)].map((m) => m[1]);

describe("root layout stays lean", () => {
  it("layout client components never import lib/storage", () => {
    for (const f of ["ThemeFollower", "ServiceWorkerRegistrar", "AnalyticsScrubbed", "ErrorBoundary", "PressPoint"]) {
      const imports = staticImports(read(`components/${f}.jsx`));
      expect(imports.filter((i) => /lib\/storage(\.js)?$/.test(i)), f).toEqual([]);
    }
  });

  it("storage still loads on every route, after idle, for the #42 lifecycle flushes", () => {
    expect(read("components/ServiceWorkerRegistrar.jsx")).toMatch(/import\("@\/lib\/storage"\)/);
  });

  it("the lean modules reach storage only through a dynamic import", () => {
    for (const f of ["lib/local-store.js", "lib/draft.js"]) {
      expect(staticImports(read(f)).filter((i) => /storage(\.js)?$/.test(i)), f).toEqual([]);
    }
  });

  it("lib/storage re-exports the same LS and D", async () => {
    const storage = await import("../lib/storage.js");
    expect(storage.LS).toBe((await import("../lib/local-store.js")).LS);
    expect(storage.D).toBe((await import("../lib/draft.js")).D);
  });
});
