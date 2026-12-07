import { build as esbuild } from "esbuild";
import { mkdir, readFile, rm, writeFile } from "fs/promises";
import { builtinModules } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { serverBuildOptions } from "./build";

/**
 * Builds the Cloud Run function that runs the external scheduler jobs (server/functions/scheduler.ts)
 * into dist-functions/scheduler: index.js plus a package.json pinning the exact installed version of
 * every package it loads at runtime, for `gcloud functions deploy --source dist-functions/scheduler`.
 * Same bundling rules as the app (script/build.ts), so both run the same code.
 */
export const SCHEDULER_FUNCTION_DIR = "dist-functions/scheduler";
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

export async function buildSchedulerFunction(): Promise<{ dir: string; dependencies: Record<string, string>; optional: string[] }> {
  await rm(SCHEDULER_FUNCTION_DIR, { recursive: true, force: true });
  await mkdir(SCHEDULER_FUNCTION_DIR, { recursive: true });
  const outfile = `${SCHEDULER_FUNCTION_DIR}/index.js`;
  // Readable stack traces in Cloud Logging matter more than a smaller upload.
  const result = await esbuild({ ...await serverBuildOptions(), entryPoints: ["server/functions/scheduler.ts"], outfile, minify: false, metafile: true });
  const output = result.metafile?.outputs[outfile];
  if (!output) throw new Error("esbuild did not report the function bundle");
  const dependencies: Record<string, string> = {};
  const optional: string[] = [];
  for (const name of runtimePackages(output.imports)) {
    // Pin what the app is tested with, not the semver range. A package that is not installed is an
    // optional require inside a bundled library (pg's pg-native): the app runs without it too.
    const manifest = await readFile(resolve("node_modules", name, "package.json"), "utf-8").catch(() => undefined);
    if (manifest) dependencies[name] = JSON.parse(manifest).version;
    else optional.push(name);
  }
  Object.assign(dependencies, FUNCTIONS_FRAMEWORK);
  await writeFile(`${SCHEDULER_FUNCTION_DIR}/package.json`, `${JSON.stringify({
    name: "tsp-scheduler-function", private: true, main: "index.js", dependencies,
  }, null, 2)}\n`);
  return { dir: SCHEDULER_FUNCTION_DIR, dependencies, optional };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  buildSchedulerFunction().then(({ dir, dependencies, optional }) => {
    console.log(`built ${dir} (${Object.keys(dependencies).length} runtime packages${optional.length ? `; not installed, left out: ${optional.join(", ")}` : ""})`);
  }).catch(error => {
    console.error(error);
    process.exit(1);
  });
}
