import { describe, expect, it } from "vitest";
import { appServiceAccount, envYaml, queueLines, schedulerConfig, secretNames, workerConfig } from "./functions-config";

const secret = (name: string, key = "latest") => ({ valueFrom: { secretKeyRef: { name, key } } });
const service = (env: object[], serviceAccountName?: string) => ({ spec: { template: { spec: { serviceAccountName, containers: [{ env }] } } } });
// Shaped like production: the database URL reads the restricted role's secret, APP_URL is a secret too.
const app = [
  { name: "DATABASE_URL", ...secret("DATABASE_URL_APP", "4") }, { name: "REDIS_URL", ...secret("REDIS_URL") }, { name: "RESEND_API_KEY", ...secret("RESEND_API_KEY") },
  { name: "APP_URL", ...secret("APP_URL") }, { name: "RESEND_FROM_EMAIL", value: "Pundit <hello@example.test>" },
  { name: "PUBLISHING_MODE", value: "live" }, { name: "ADMIN_ROLLUPS_ENABLED", value: "true" },
  { name: "OAUTH_STATE_SECRET", ...secret("OAUTH_STATE_SECRET") }, { name: "GEMINI_API_KEY", ...secret("GEMINI_API_KEY", "2") },
  { name: "GEMINI_MODEL", value: "gemini-test" }, { name: "CRON_SCHEDULER", value: "true" }, { name: "BACKGROUND_JOBS_ENABLED", value: "true" },
  { name: "VITE_SENTRY_DSN", value: "https://public@example.test/1" }, { name: "CLOUD_TASKS_JOBS", value: "editorial,publish" },
];
const tasks = { project: "p", location: "asia-south1", workerUrl: "https://tsp-worker.example.test", invoker: "invoker@p.iam.gserviceaccount.com" };

describe("scheduler function configuration", () => {
  it("uses the app's own secrets and settings, in the form the app holds them, and a trigger per enabled external job", () => {
    const config = schedulerConfig(service(app));
    expect(config.secrets).toEqual(["DATABASE_URL=DATABASE_URL_APP:4", "REDIS_URL=REDIS_URL:latest", "RESEND_API_KEY=RESEND_API_KEY:latest", "APP_URL=APP_URL:latest"]);
    expect(config.env).toEqual({ RESEND_FROM_EMAIL: "Pundit <hello@example.test>", PUBLISHING_MODE: "live",
      ADMIN_ROLLUPS_ENABLED: "true", NODE_ENV: "production", BACKGROUND_JOBS_ENABLED: "true", DB_POOL_MAX: "3",
      CRON_PUBLISH_INTERVAL: "1", CRON_EMAIL_INTERVAL: "1" });
    expect(config.jobs).toEqual([{ name: "publish", cron: "*/1 * * * *" }, { name: "email-communications", cron: "*/1 * * * *" },
      { name: "admin-rollups", cron: "*/15 * * * *" }, { name: "invitations", cron: "0 */1 * * *" }]);
  });

  it("sends due posts to the worker function once it is deployed", () => {
    expect(schedulerConfig(service(app), tasks).env).toMatchObject({ CLOUD_TASKS_JOBS: "publish", CLOUD_TASKS_PROJECT: "p",
      CLOUD_TASKS_LOCATION: "asia-south1", CLOUD_TASKS_WORKER_URL: "https://tsp-worker.example.test", CLOUD_TASKS_INVOKER: "invoker@p.iam.gserviceaccount.com" });
    expect(schedulerConfig(service(app)).env).not.toHaveProperty("CLOUD_TASKS_JOBS");
  });

  it("leaves out the rollup trigger when the app has rollups off, and adds the Monday plan when it is on", () => {
    expect(schedulerConfig(service(app.filter(entry => entry.name !== "ADMIN_ROLLUPS_ENABLED"))).jobs.map(job => job.name))
      .toEqual(["publish", "email-communications", "invitations"]);
    expect(schedulerConfig(service([...app, { name: "EMAIL_PLANNING_ENABLED", value: "true" }])).jobs.map(job => job.name))
      .toContain("email-planning");
  });

  it("runs the publish sweep and email backstop hourly when the app sends each post to Cloud Tasks, and tells the function so", () => {
    const hourly = [...app, { name: "CRON_PUBLISH_INTERVAL", value: "60" }, { name: "CRON_EMAIL_INTERVAL", value: "60" }];
    const config = schedulerConfig(service(hourly), tasks);
    expect(config.jobs).toEqual(expect.arrayContaining([{ name: "publish", cron: "0 */1 * * *" }, { name: "email-communications", cron: "0 */1 * * *" }]));
    expect(config.env).toMatchObject({ CRON_PUBLISH_INTERVAL: "60", CRON_EMAIL_INTERVAL: "60", CLOUD_TASKS_JOBS: "publish" });
  });

  it("refuses an hourly publish sweep while the app does not send posts at their time", () => {
    const always = app.filter(entry => entry.name !== "CLOUD_TASKS_JOBS");
    expect(() => schedulerConfig(service([...always, { name: "CRON_PUBLISH_INTERVAL", value: "60" }]))).toThrow("delays posts");
    expect(schedulerConfig(service([...always, { name: "CRON_PUBLISH_INTERVAL", value: "5" }])).env.CRON_PUBLISH_INTERVAL).toBe("5");
    // Email may slow down in either mode: payment-failure emails go out when the webhook arrives.
    expect(schedulerConfig(service([...always, { name: "CRON_EMAIL_INTERVAL", value: "60" }])).env.CRON_EMAIL_INTERVAL).toBe("60");
  });

  it("refuses to copy a credential held as a plain value, or to run without APP_URL", () => {
    expect(() => schedulerConfig(service([...app.filter(entry => entry.name !== "REDIS_URL"), { name: "REDIS_URL", value: "rediss://x" }])))
      .toThrow("REDIS_URL must come from Secret Manager");
    expect(() => schedulerConfig(service(app.filter(entry => entry.name !== "APP_URL")))).toThrow("APP_URL is not set");
    expect(() => schedulerConfig({})).toThrow("no container environment");
  });
});

describe("worker function configuration", () => {
  it("takes every app setting and secret, but never the app's job routing, worker or timer flags, or build-time values", () => {
    const config = workerConfig(service(app));
    expect(config.secrets).toEqual(["DATABASE_URL=DATABASE_URL_APP:4", "REDIS_URL=REDIS_URL:latest", "RESEND_API_KEY=RESEND_API_KEY:latest",
      "APP_URL=APP_URL:latest", "OAUTH_STATE_SECRET=OAUTH_STATE_SECRET:latest", "GEMINI_API_KEY=GEMINI_API_KEY:2"]);
    expect(config.env).toEqual({ RESEND_FROM_EMAIL: "Pundit <hello@example.test>", PUBLISHING_MODE: "live", ADMIN_ROLLUPS_ENABLED: "true",
      GEMINI_MODEL: "gemini-test", NODE_ENV: "production", BACKGROUND_JOBS_ENABLED: "false", CRON_SCHEDULER: "false", DB_POOL_MAX: "5" });
  });

  it("copies a variable the app lists without a value as empty, as Cloud Run sets it", () => {
    expect(workerConfig(service([...app, { name: "AI_FALLBACK_PROVIDER" }])).env.AI_FALLBACK_PROVIDER).toBe("");
  });

  it("lists each secret to grant once, and names the account the app runs as", () => {
    expect(secretNames(["A=one:1", "B=two:latest", "C=one:2"])).toEqual(["one", "two"]);
    expect(appServiceAccount(service(app, "app@p.iam.gserviceaccount.com"))).toBe("app@p.iam.gserviceaccount.com");
    expect(() => appServiceAccount(service(app))).toThrow("names no service account");
  });
});

describe("deploy files", () => {
  it("writes values gcloud reads back exactly, commas and quotes included", () => {
    expect(envYaml({ A: "x,y", B: 'say "hi"' })).toBe('A: "x,y"\nB: "say \\"hi\\""\n');
  });
  it("describes one queue per kind of task, with its retry policy", () => {
    expect(queueLines()).toBe("tsp-publish|3|10s|120s|4\ntsp-editorial|1|10s|10s|10\n");
  });
});
