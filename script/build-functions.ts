import { build as esbuild } from "esbuild";
import { mkdir, readFile, rm, writeFile } from "fs/promises";
import { builtinModules } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { serverBuildOptions } from "./build";

/**
 * Builds the Cloud Run functions that do the app's background work (docs/production-cloud-run.md,
 * "Background work in Cloud Run functions") into dist-functions/<name>: index.js plus a package.json
 * pinning the exact installed version of every package it loads at runtime, for
 * `gcloud functions deploy --source dist-functions/<name>`. Same bundling rules as the app
 * (script/build.ts), so the functions and the app run the same code.
 */
export const FUNCTIONS = {
  /** Timed jobs, called by Cloud Scheduler. */
  scheduler: { entry: "server/functions/scheduler.ts", packageName: "tsp-scheduler-function" },
  /** Publishing and Compose generation, called by Cloud Tasks. */
  worker: { entry: "server/functions/worker.ts", packageName: "tsp-worker-function" },
} as const;
export type FunctionName = keyof typeof FUNCTIONS;
export const functionDir = (name: FunctionName) => `dist-functions/${name}`;
const FUNCTIONS_FRAMEWORK = { "@google-cloud/functions-framework": "^3.4.0" };

/** "@scope/name/sub" -> "@scope/name"; "name/sub" -> "name". */
export function packageName(specifier: string): string {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

export function runtimePackages(imports: { path: string; external?: boolean }[]): string[] {
  const builtins = new Set(builtinModules);
  return [...new Set(imports.filter(entry => entry.external)
    .map(entry => entry.path)
    .filter(path => !path.startsWith("node:") && !builtins.has(path) && !builtins.has(path.split("/")[0]))
    .map(packageName))].sort();
}

export async function buildFunction(name: FunctionName): Promise<{ dir: string; dependencies: Record<string, string>; optional: string[] }> {
  const dir = functionDir(name);
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const outfile = `${dir}/index.js`;
  // Readable stack traces in Cloud Logging matter more than a smaller upload.
  const result = await esbuild({ ...await serverBuildOptions(), entryPoints: [FUNCTIONS[name].entry], outfile, minify: false, metafile: true });
  const output = result.metafile?.outputs[outfile];
  if (!output) throw new Error(`esbuild did not report the ${name} function bundle`);
  const dependencies: Record<string, string> = {};
  const optional: string[] = [];
  for (const pkg of runtimePackages(output.imports)) {
    // Pin what the app is tested with, not the semver range. A package that is not installed is an
    // optional require inside a bundled library (pg's pg-native): the app runs without it too.
    const manifest = await readFile(resolve("node_modules", pkg, "package.json"), "utf-8").catch(() => undefined);
    if (manifest) dependencies[pkg] = JSON.parse(manifest).version;
    else optional.push(pkg);
  }
  Object.assign(dependencies, FUNCTIONS_FRAMEWORK);
  await writeFile(`${dir}/package.json`, `${JSON.stringify({
    name: FUNCTIONS[name].packageName, private: true, main: "index.js", dependencies,
  }, null, 2)}\n`);
  return { dir, dependencies, optional };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const requested = process.argv.slice(2);
  const unknown = requested.filter(name => !(name in FUNCTIONS));
  if (unknown.length) { console.error(`unknown function: ${unknown.join(", ")} (known: ${Object.keys(FUNCTIONS).join(", ")})`); process.exit(2); }
  const names = (requested.length ? requested : Object.keys(FUNCTIONS)) as FunctionName[];
  (async () => {
    for (const name of names) {
      const { dir, dependencies, optional } = await buildFunction(name);
      console.log(`built ${dir} (${Object.keys(dependencies).length} runtime packages${optional.length ? `; not installed, left out: ${optional.join(", ")}` : ""})`);
    }
  })().catch(error => {
    console.error(error);
    process.exit(1);
  });
}
