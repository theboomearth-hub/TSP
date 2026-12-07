import { mkdir, readFile, writeFile } from "fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { externalJobSchedules } from "../server/jobs/scheduler-jobs";

/**
 * The scheduler function's configuration, copied from the live tsp-app service so the two never drift:
 * the same Secret Manager secrets and the same values for the settings the external jobs read.
 * Input: `gcloud run services describe tsp-app --format=json`. Used by scripts/deploy-scheduler-function.sh.
 */
type EnvEntry = { name: string; value?: string; valueFrom?: { secretKeyRef?: { name: string; key: string } } };
type Service = { spec?: { template?: { spec?: { containers?: { env?: EnvEntry[] }[] } } } };

/** Read from Secret Manager, never copied as plain values. */
export const FUNCTION_SECRETS = ["DATABASE_URL", "REDIS_URL", "RESEND_API_KEY"] as const;
/** Plain settings the publish, email and rollup paths read; copied when the app sets them. */
export const MIRRORED_SETTINGS = [
  "APP_URL", "RESEND_FROM_EMAIL", "PUBLISHING_MODE", "PLAN_LIMITS_ENABLED", "FREE_DAILY_GENERATIONS", "INVITATIONS_ENABLED",
  "EMAIL_WEEKLY_SUMMARY_ENABLED", "EMAIL_ANNOUNCEMENTS_ENABLED", "ADMIN_ROLLUPS_ENABLED", "CRON_PUBLISH_INTERVAL", "ARTICLE_SOURCING_ENABLED",
] as const;
/** Always set: production queue names and behaviour, and a small database pool (one instance, a few jobs). */
export const FIXED_SETTINGS = { NODE_ENV: "production", BACKGROUND_JOBS_ENABLED: "true", DB_POOL_MAX: "3" } as const;

export interface FunctionConfig {
  env: Record<string, string>;
  /** gcloud --set-secrets entries: KEY=secret:version. */
  secrets: string[];
  jobs: { name: string; cron: string }[];
}

export function functionConfig(service: Service): FunctionConfig {
  const entries = service.spec?.template?.spec?.containers?.[0]?.env;
  if (!entries) throw new Error("The service description has no container environment");
  const byName = new Map(entries.map(entry => [entry.name, entry]));
  const secrets = FUNCTION_SECRETS.map(name => {
    const ref = byName.get(name)?.valueFrom?.secretKeyRef;
    // A secret held as a plain value would be copied into the function's configuration in the clear.
    if (!ref) throw new Error(`${name} must come from Secret Manager on the app before the function can use it`);
    return `${name}=${ref.name}:${ref.key}`;
  });
  const env: Record<string, string> = {};
  const appEnv: NodeJS.ProcessEnv = {};
  for (const name of MIRRORED_SETTINGS) {
    const entry = byName.get(name);
    if (entry?.valueFrom) throw new Error(`${name} is a secret on the app; add it to FUNCTION_SECRETS if the function needs it`);
    if (entry?.value !== undefined) env[name] = appEnv[name] = entry.value;
  }
  if (!env.APP_URL) throw new Error("APP_URL is not set on the app; email links need it");
  Object.assign(env, FIXED_SETTINGS);
  return { env, secrets, jobs: externalJobSchedules(appEnv) };
}

/** gcloud --env-vars-file: JSON strings are valid YAML double-quoted scalars, so any value is safe. */
export function envYaml(env: Record<string, string>): string {
  return Object.entries(env).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join("\n") + "\n";
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [serviceJson, outDir] = process.argv.slice(2);
  if (!serviceJson || !outDir) { console.error("usage: scheduler-function-config.ts <service.json> <out-dir>"); process.exit(2); }
  (async () => {
    const config = functionConfig(JSON.parse(await readFile(serviceJson, "utf-8")));
    await mkdir(outDir, { recursive: true });
    await writeFile(`${outDir}/env.yaml`, envYaml(config.env));
    await writeFile(`${outDir}/secrets.txt`, config.secrets.join(","));
    await writeFile(`${outDir}/jobs.txt`, config.jobs.map(job => `${job.name}|${job.cron}`).join("\n") + "\n");
    console.log(`function settings: ${Object.keys(config.env).join(", ")}`);
    console.log(`secrets: ${config.secrets.map(entry => entry.split("=")[0]).join(", ")}`);
    console.log(`scheduler jobs: ${config.jobs.map(job => `${job.name} (${job.cron})`).join(", ")}`);
  })().catch(error => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
}
