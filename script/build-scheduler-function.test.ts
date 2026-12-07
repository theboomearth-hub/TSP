import { describe, expect, it } from "vitest";
import { packageName, runtimePackages } from "./build-scheduler-function";

describe("scheduler function packaging", () => {
  it("lists each external package once, by package name, without Node built-ins", () => {
    expect(runtimePackages([
      { path: "bull", external: true }, { path: "@sentry/node", external: true }, { path: "@sentry/node/preload", external: true },
      { path: "react-dom/server", external: true }, { path: "node:fs", external: true }, { path: "crypto", external: true },
      { path: "fs/promises", external: true }, { path: "server/jobs/queue.ts" },
    ])).toEqual(["@sentry/node", "bull", "react-dom"]);
  });
  it("keeps the scope of scoped packages", () => {
    expect(packageName("@google-cloud/functions-framework/build/x")).toBe("@google-cloud/functions-framework");
    expect(packageName("ioredis")).toBe("ioredis");
  });
});
