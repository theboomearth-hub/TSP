import { describe, expect, it } from "vitest";
import { envYaml, functionConfig } from "./scheduler-function-config";

const secret = (name: string, key = "latest") => ({ valueFrom: { secretKeyRef: { name, key } } });
const service = (env: object[]) => ({ spec: { template: { spec: { containers: [{ env }] } } } });
const app = [
  { name: "DATABASE_URL", ...secret("database-url", "4") }, { name: "REDIS_URL", ...secret("redis-url") }, { name: "RESEND_API_KEY", ...secret("resend-api-key") },
  { name: "APP_URL", value: "https://www.example.test" }, { name: "RESEND_FROM_EMAIL", value: "Pundit <hello@example.test>" },
  { name: "PUBLISHING_MODE", value: "live" }, { name: "ADMIN_ROLLUPS_ENABLED", value: "true" },
  { name: "OAUTH_STATE_SECRET", ...secret("oauth-state") }, { name: "CRON_SCHEDULER", value: "true" },
];

describe("scheduler function configuration", () => {
  it("uses the app's own secrets and settings, and a trigger for each enabled external job", () => {
    const config = functionConfig(service(app));
    expect(config.secrets).toEqual(["DATABASE_URL=database-url:4", "REDIS_URL=redis-url:latest", "RESEND_API_KEY=resend-api-key:latest"]);
    expect(config.env).toEqual({ APP_URL: "https://www.example.test", RESEND_FROM_EMAIL: "Pundit <hello@example.test>", PUBLISHING_MODE: "live",
      ADMIN_ROLLUPS_ENABLED: "true", NODE_ENV: "production", BACKGROUND_JOBS_ENABLED: "true", DB_POOL_MAX: "3" });
    expect(config.jobs).toEqual([{ name: "publish", cron: "*/1 * * * *" }, { name: "email-communications", cron: "*/1 * * * *" }, { name: "admin-rollups", cron: "*/15 * * * *" }]);
  });

  it("leaves out the rollup trigger when the app has rollups off", () => {
    const config = functionConfig(service(app.filter(entry => entry.name !== "ADMIN_ROLLUPS_ENABLED")));
    expect(config.jobs.map(job => job.name)).toEqual(["publish", "email-communications"]);
  });

  it("refuses to copy a secret held as a plain value, or to run without APP_URL", () => {
    expect(() => functionConfig(service([...app.filter(entry => entry.name !== "REDIS_URL"), { name: "REDIS_URL", value: "rediss://x" }])))
      .toThrow("REDIS_URL must come from Secret Manager");
    expect(() => functionConfig(service(app.filter(entry => entry.name !== "APP_URL")))).toThrow("APP_URL is not set");
    expect(() => functionConfig({})).toThrow("no container environment");
  });

  it("writes values gcloud reads back exactly, commas and quotes included", () => {
    expect(envYaml({ A: "x,y", B: 'say "hi"' })).toBe('A: "x,y"\nB: "say \\"hi\\""\n');
  });
});
