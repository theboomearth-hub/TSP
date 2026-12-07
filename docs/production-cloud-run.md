# Production on Cloud Run

Verified 2026-10-11. This replaces the Vercel + Render setup described in older
documents, which has been retired.

## Topology

- `www.thesocialpundit.com` and `thesocialpundit.com` resolve to a Google Cloud
  HTTPS load balancer (`34.117.52.220`, forwarding rule `tsp-app-https-rule`).
  DNS is hosted at GoDaddy (`domaincontrol.com`); mail is Google Workspace.
  `www` is canonical: the app answers page requests (GET/HEAD, outside `/api/`,
  `/healthz` and `/readyz`) on the bare domain with a 301 to the same path on
  `www` (`server/middlewares/canonicalHost.ts`).
- The load balancer fronts the Cloud Run service **`tsp-app`**
  (project `tsp-social-pundit`, region `asia-south1`). The same container
  serves the API and the built frontend. `pnpm run build` prerenders every
  sitemap page into `dist/prerender.json` (`script/prerender.ts`), and the
  server inlines it into the initial HTML, Brotli/gzip-compressed, so crawlers
  read real headings, copy and links without running JavaScript. The build
  fails if a public page renders without exactly one `<h1>`.
- Configuration comes from Secret Manager and plain service environment
  variables. `DATABASE_URL` points to Neon project `bitter-queen-12361026`
  (endpoint `ep-wandering-haze-b3gbbgun`, pooled). `REDIS_URL` points to the
  Redis Cloud database `tsp-production`.
- Service settings: minimum and maximum 1 instance, CPU always allocated,
  `BACKGROUND_JOBS_ENABLED=true`, `CRON_SCHEDULER=true`. With one instance
  there is exactly one scheduler. `EMAIL_DIGEST_ENABLED` is unset, so digest
  emails are off. With `EXTERNAL_SCHEDULER=true`, the publishing, email and
  rollup jobs run in the `tsp-scheduler` Cloud Run function instead (see
  [Scheduler function](#scheduler-function)).
- The shared article index crawl (`jobs/pool-crawl.ts`) runs under the same
  scheduler every `POOL_CRAWL_INTERVAL` minutes (default 15) unless
  `POOL_CRAWL_ENABLED=false`, and only with `ARTICLE_SOURCING_ENABLED=true`. Its log line is `[pool-crawl] N publications
  (F failed), S new stories, R readable + U unreadable bodies, P pruned`.
  Migration 0045 creates its tables (`publications`, `pooled_articles`); 0046 adds
  discovery (`discovered_sites`, `watch_terms`) and WebSub columns. Related settings,
  all optional: `GDELT_ENABLED=false`, `WEBSUB_ENABLED=false`, `INDEX_ONLY_THRESHOLD`
  (default 40; index candidates above which the search engines are skipped). WebSub
  hubs call back at `${APP_URL}/api/websub/:id`. A delivery to a subscription the app
  no longer holds (no row or no secret) gets `410 Gone`, which lets the hub drop it;
  a 404 made hubs retry it hundreds of times a day. `GET /api/admin/index` shows counts.
- `PLAN_LIMITS_ENABLED=false` (set 2026-09-24 at the user's request): Free
  accounts get Pro access (unlimited generations, publishing, scheduling and
  analytics). Remove the variable, or set it to `true`, to restore Free-plan
  limits. The per-hour anti-abuse rate limits still apply.

CPU must stay always allocated. With request-only CPU, an idle instance cannot
keep its Redis connections alive, so background jobs stall and scheduled posts
do not publish.

## Deploy

Cloud Build is not enabled; images are built locally for `linux/amd64`.

### Protected GitHub release workflow

The preferred release path is the manually dispatched
[`Cloud Run release`](../.github/workflows/cloud-run-release.yml) workflow. It
never deploys on push and separates the release into three explicit operations:

- `candidate` builds an immutable full-SHA image and deploys a tagged,
  no-traffic revision with background workers and the scheduler disabled.
- `promote` requires the protected `production` environment, verifies the exact
  candidate image, validates production configuration, runs migration dry-run /
  apply / dry-run, and promotes the same image. If readiness verification fails,
  traffic is automatically restored to the previously active revision.
- `rollback` requires the protected `production` environment, the exact existing
  revision name, and the `ROLLBACK` confirmation.

Configure these GitHub environments before the first run:

| Environment | Variables | Secrets |
| --- | --- | --- |
| `release-candidate` | `GCP_PROJECT_ID`, `GCP_REGION`, `GCP_CLOUD_RUN_SERVICE`, `GCP_ARTIFACT_REPOSITORY`, `VITE_SENTRY_DSN` | `GCP_WORKLOAD_IDENTITY_PROVIDER`, `GCP_DEPLOY_SERVICE_ACCOUNT` |
| `live-acceptance` | None | `E2E_TEST_EMAIL`, `E2E_TEST_PASSWORD` for a dedicated verified password account |
| `production` | All candidate variables plus `PRODUCTION_URL`, `PRODUCTION_ALLOWED_ORIGINS`, `RESEND_FROM_EMAIL` | Candidate secrets plus `DATABASE_URL`, `OWNER_DATABASE_URL`, `BETTER_AUTH_SECRET`, `WEBHOOK_ENCRYPTION_SECRET`, `DIAGNOSTICS_TOKEN`, `OAUTH_STATE_SECRET`, `RESEND_API_KEY`, `REDIS_URL`, Razorpay secrets, and the configured AI provider key |

Set required reviewers on the `production` environment. The deploy service
account needs only Artifact Registry push, Cloud Run deploy/traffic, and revision
read permissions. Workload Identity Federation is required; do not add a
long-lived Google service-account JSON key.

Run `candidate` with the exact 40-character release SHA, then run the separate
`Live acceptance` workflow against the candidate URL recorded in the job
summary. The candidate job also sends a request with the candidate browser
`Origin` and fails unless that exact origin is allowed by CORS and Better Auth.
If it fails at that gate, follow the candidate-only `ALLOWED_ORIGINS` procedure
below and rerun; the tag URL remains stable while each attempt gets a distinct
revision. The authenticated route checks sign in with the dedicated test account,
wait for the first-run tour's Integrations redirect and target, dismiss the tour
with the keyboard in the fresh browser context, and verify the intended
workspace destinations and legacy redirects. Keyboard dismissal avoids a pointer
race if the tour moves while connection statuses load.

Use `pnpm live:provision-account` with `OWNER_DATABASE_URL`,
`LIVE_ACCEPTANCE_EMAIL`, and a randomly generated `LIVE_ACCEPTANCE_PASSWORD` to
create or rotate the dedicated verified account. Store that email and password
only in the `live-acceptance` environment secrets. Do not reuse a human
employee's account; the automated principal should remain isolated and
independently revocable.

Only after CI and live acceptance pass should an approver run `promote` with
the same SHA, the exact candidate revision from the successful candidate job,
the successful Live acceptance run ID, the confirmation `PROMOTE`, and
`BACKUP VERIFIED`. Promotion verifies that both CI and the specified
live-acceptance run passed for that exact commit; an acceptance run from another
commit cannot authorize the release.

The LinkedIn-first entry flow is intentionally short: sign in with LinkedIn,
tell Pundit in one sentence what you do and who you want to reach, and the
workspace opens with your feed set up. Google is hidden from the auth UI; email
remains an explicit recovery fallback. Registration completes on its own from
the sign-up name; Pundit's quick setup (`POST /api/onboarding/quick-setup`)
picks and saves sources, topics, people and companies, then the first feed
refresh starts. Users can refine all of it from their workspace settings
without repeating onboarding. `e2e/onboarding-live.spec.ts` covers this flow
for an account that has not finished setup.

The commands below remain the owner-operated fallback when GitHub environments
or Workload Identity Federation are unavailable.

```bash
SHA=$(git rev-parse --short HEAD)
IMAGE=asia-south1-docker.pkg.dev/tsp-social-pundit/tsp-repo/tsp-app:$SHA
CANDIDATE=tsp-app-rc-$SHA
FINAL=tsp-app-r-$SHA
# The browser DSN is public and is inlined by Vite at build time.
DSN=$(gcloud run services describe tsp-app --region asia-south1 --format=json \
  | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const e=JSON.parse(d).spec.template.spec.containers[0].env.find(x=>x.name==="VITE_SENTRY_DSN");process.stdout.write(e?.value??"")})')
docker buildx build --platform linux/amd64 --build-arg VITE_SENTRY_DSN="$DSN" -t "$IMAGE" --push .

# Tagged candidates must not start a second scheduler against production.
gcloud run deploy tsp-app --region asia-south1 --image "$IMAGE" --no-traffic --tag "rc-$SHA" \
  --revision-suffix "rc-$SHA" \
  --update-env-vars BACKGROUND_JOBS_ENABLED=false,CRON_SCHEDULER=false
```

Test the tagged URL (`https://rc-<sha>---tsp-app-yxmmzfzara-el.a.run.app`):
`/readyz` must return `"status":"ok"`. Cloud Run reserves `/healthz` on
`*.run.app` URLs, so it returns a Google 404 there; check it through the
domain instead. Also open the candidate in a browser: anonymous HTTP smoke does
not exercise module loading or browser `Origin` headers.

The tagged origin is not automatically in the production CORS allowlist. For
browser QA, add that exact HTTPS origin to a **candidate-only** `ALLOWED_ORIGINS`
binding while retaining the production origins. First record the existing
binding from the currently serving revision, including whether it is a literal
or a Secret Manager reference. Do not modify a shared secret's latest version.
If the existing binding is a secret, Cloud Run CLI update flags reject changing
it to a literal; a declarative service replacement or the regional Cloud Run API
can make that change atomically. Preserve the existing production traffic
allocation and both disabled-worker flags during the replacement.
Verify JavaScript and CSS return 200 with the candidate `Origin` header.

Once candidate checks and CI pass, move traffic to the checked
candidate, then restore workers in a production revision of the same image.
Scheduled dispatch briefly pauses during this handover rather than running a
candidate scheduler alongside the live scheduler. Keep the previous production
revision available for rollback, and remove the temporary candidate tag:

Require CI on the exact release commit, including the Linux browser/text-zoom
regressions. Database tests still require a loopback client URL, the designated
test database, and the restricted role with no RLS bypass. On GitHub Actions,
the PostgreSQL service may report a Docker bridge address rather than loopback;
the shared test guard permits that only for the explicitly authorized CI target.

An explicit `BACKGROUND_JOBS_ENABLED=false` disables inbox, publishing,
editorial-generation, and email queue consumers, plus email recovery maintenance.
Queue producers remain available so requests can be admitted without a second
worker in the candidate. Unset retains the existing local/legacy worker behavior;
use explicit flags for both candidate and production revisions. Check candidate
startup logs for the worker-disabled messages before promotion.

Relevance scoring reuses each article field's Unicode span projection and only
advances it through matched text. Batch scoring yields between articles so HTTP
requests and Bull lock-renewal timers remain responsive during large refreshes.
Check for missed-cron and lost-queue-heartbeat warnings as well as HTTP readiness;
a successful readiness response alone does not prove responsiveness.

Feed parsing uses an independent XML parser per operation, including WebSub,
shared-index crawling, and Google/Bing discovery. Reusing the underlying XML
parser can leave rootless responses pending or mix concurrent feed results.
After deployment, check signed WebSub delivery latency as well as readiness:
healthy database probes do not detect a stalled feed parser.

If validation created a configuration-only successor, update `CANDIDATE` to
that exact checked revision before moving traffic. Before automated promotion,
restore the original `ALLOWED_ORIGINS` binding, including its type and value, in
the service template while preserving the validated candidate and production
traffic. The final revision inherits that template; `PRODUCTION_ALLOWED_ORIGINS`
is a validation input and does not update Cloud Run. Do not carry the
candidate-only allowlist into production.

```bash
gcloud run services update-traffic tsp-app --region asia-south1 --to-revisions "$CANDIDATE=100"
gcloud run deploy tsp-app --region asia-south1 --image "$IMAGE" --no-traffic \
  --revision-suffix "r-$SHA" \
  --update-env-vars BACKGROUND_JOBS_ENABLED=true,CRON_SCHEDULER=true
gcloud run services update-traffic tsp-app --region asia-south1 --to-revisions "$FINAL=100"
gcloud run services update-traffic tsp-app --region asia-south1 --remove-tags "rc-$SHA"
E2E_BASE_URL=https://www.thesocialpundit.com E2E_API_BASE_URL=https://www.thesocialpundit.com \
  pnpm exec playwright test --config=playwright.deployment.config.ts
```

## Scheduler function

The publishing, email and rollup jobs run in a Cloud Run function,
**`tsp-scheduler`** (asia-south1), not in the `tsp-app` container. Cloud
Scheduler calls it once per job, on the job's UTC schedule:

| Cloud Scheduler job | Schedule (UTC) | What the run does |
| --- | --- | --- |
| `tsp-scheduler-publish` | every minute (`CRON_PUBLISH_INTERVAL`) | Queues the posts that are due |
| `tsp-scheduler-email-communications` | every minute | Billing and account emails, delivery recovery |
| `tsp-scheduler-admin-rollups` | every 15 minutes, only with `ADMIN_ROLLUPS_ENABLED=true` | Admin statistics |

The function finds due work and queues it. The publishing workers still run in
`tsp-app`, so the service keeps its one always-on instance. `admin-operations`
and `email-planning` stay in the app: admin-operations reports the AI health
that only the app's own process sees. The story jobs (`active`, `top`,
`pool-crawl`, `email-digest`) run in the app, and only with
`ARTICLE_SOURCING_ENABLED=true`.

- **Code.** The function runs the app's own job code
  (`server/functions/scheduler.ts`; the job list is `server/jobs/scheduler-jobs.ts`),
  built by `npm run build:scheduler-function`. Deploy it from the same commit
  as the app release.
- **Configuration.** `scripts/scheduler-function.sh` copies it from the live
  `tsp-app` service: the `DATABASE_URL`, `REDIS_URL` and `RESEND_API_KEY`
  secrets, and the plain settings the jobs read (`APP_URL`, `RESEND_FROM_EMAIL`,
  `PUBLISHING_MODE` and the job flags). Run `deploy` again after changing any of
  them on the app.
- **Access.** The function refuses unauthenticated calls; only the
  `tsp-scheduler-invoker` service account may call it. It runs as
  `tsp-scheduler-runtime`, which can read only those three secrets.
- **Limits.** One instance at most (an instance holds 3 of the Redis Cloud
  plan's 30 connections), 10 concurrent requests, 300 s timeout, 1 vCPU, 512 MiB.
- **No double runs.** Every run takes the same Postgres lock and Redis slot
  marker as an in-app run, so a retried or duplicate trigger, or the app running
  the same job, never runs a slot twice.
- **Standby.** `EXTERNAL_SCHEDULER=true` on `tsp-app` hands these jobs to the
  function, and the app keeps them on standby. Each function run that does not
  fail leaves a mark in Redis (`bull:scheduler:function:<job>`) for three
  intervals, at least five minutes. If the mark lapses because the function
  stopped, failed or its triggers were paused, the app runs the job itself and
  logs `the Cloud Run function has not run it lately; running it here`, then
  `the Cloud Run function is running it again` once it recovers.
- **Health.** Runs record the same scheduler health as before, so the admin
  page is unchanged; `/api/diagnostics` shows `externalScheduler`. The function
  logs `[scheduler-fn] publish ran in 58ms`, `skipped` (another run had the
  slot), `disabled`, or `failed` with HTTP 500.

### One-time setup

Billing must be on. Functions are built by Cloud Build, so this enables it:

```bash
ACCOUNT=hello@thesocialpundit.com scripts/scheduler-function.sh setup
```

It enables the Cloud Functions, Cloud Build, Cloud Scheduler, Cloud Run and
Artifact Registry APIs, creates the two service accounts and lets the runtime
account read the three secrets.

### First rollout

1. With a release of this code ready (candidate checked, migrations applied),
   deploy the function with its triggers paused, run each job once, and check
   the logs say `ran` or `skipped`:
   ```bash
   ACCOUNT=hello@thesocialpundit.com scripts/scheduler-function.sh deploy --paused
   ACCOUNT=hello@thesocialpundit.com scripts/scheduler-function.sh run
   ACCOUNT=hello@thesocialpundit.com scripts/scheduler-function.sh status
   ```
2. `resume` the triggers. The app is still running the same jobs; the locks
   let only one run each slot.
3. Promote the release with `EXTERNAL_SCHEDULER=true` added to the final
   deploy's `--update-env-vars`. Later deploys keep it, because
   `--update-env-vars` changes only the variables it names.
4. Check that a scheduled test post publishes on time, and that the app logs
   `publish, email-communications, admin-rollups run in the Cloud Run function`
   without standby warnings.

### Each release

After migrations and before promoting, run `deploy` (without `--paused`;
existing triggers keep their state) from the release commit. During the
handover the function keeps queueing due posts; they publish as soon as the
final revision's workers start.

### Roll back

Run `scripts/scheduler-function.sh pause`. Within five minutes (45 for
rollups) the app's standby is running the jobs again. To return them to the app
for good, deploy with `EXTERNAL_SCHEDULER=false`, then leave the triggers
paused. To roll back only the function's code, run `deploy` from the previous
release commit.

## Analytics (Google Analytics 4 + Tag Manager)

The site loads GA4 (`G-D5K9DSSFW2`) and GTM (`GTM-P4Z2QFPV`) only after cookie
consent (`client/src/lib/analytics-consent.ts`). The app sends page views only
after the destination has rendered, including lazy routes and transitions.
URL query parameters are allowlisted (campaign/click attribution and tab/view);
other parameters, nested redirects, credentials and fragments are discarded.
Custom events reject email-bearing parameters. Do not put personal data in
paths, campaign labels, titles or event parameters. Automatic events and
container tags still require account-side review and payload validation.
Withdrawal disables GA measurement, updates consent, clears analytics cookies,
and stops app events without a reload; changes in another tab are also applied.
Advertising consent and Google advertising signals are disabled.

Required account settings:
match the code, or data is wrong:

- Data stream → Enhanced measurement → **"Page changes based on browser history
  events" OFF.** The app already sends a page view per client-side navigation;
  leaving this on counts every navigation twice.
- Data stream → Configure tag settings → **Data redaction ON** for email and the
  query parameters `token, text, email, code, state, draft` (belt and braces for
  `link_url` and anything the code does not see).
- Audit the published GTM container: the application owns GA4 configuration.
  Remove/pause any second configuration for `G-D5K9DSSFW2`; do not rely on
  implicit deduplication. Other tags must also honour consent.
- Review key-event definitions before using them for acquisition decisions.
  Retire the old `newsletter_subscribe` and `publish_post` conversion labels;
  their replacements distinguish requests from outcomes.

| Event | Meaning |
| --- | --- |
| `sign_up` | Successful email account creation; social signups are not inferred from account age |
| `login` | Successful authentication after a recorded sign-in attempt |
| `registration_complete` | Successful product registration form, for email or social accounts |
| `onboarding_complete` | Onboarding preferences saved |
| `generate_post` | Generation result received, not necessarily approved or published |
| `newsletter_signup_requested` | Confirmation requested, not a confirmed subscriber |
| `publish_requested` | Direct publication request accepted, not proof of delivery |
| `post_scheduled` / `posts_scheduled` | Scheduling request succeeded |
| `content_copied` | Clipboard copy succeeded, not proof of publication |
| `begin_checkout` | Checkout opened |
| `purchase` | Verification returned a captured payment; amount/currency come from the recorded payment |

GA4 purchase events use the provider payment ID as `transaction_id` for
deduplication. Client events may be absent due to consent, blockers, closed tabs
or later capture; they do not cover renewals/refunds. Use authoritative account,
publishing and billing records for business totals and retention, not GA alone.
Social account creation, confirmed newsletter subscriptions and eventual
publishing outcomes require their own authoritative measurement before being
reported as conversions. Do not bypass analytics consent to fill those gaps.

Validate events in GA4 DebugView/Realtime and inspect outgoing requests as well
as the local event queue. Collection may be batched; request observation alone
does not prove account-side ingestion. Keep developer/test traffic excluded.

## Public pricing and document delivery

Public marketing pages remain prerendered. `/pricing` is the exception: its
initial HTML is rendered from the same allowlisted billing catalogue as
`/api/public/billing/plans`, on each request. The build retains `dist/ssr/`
for this purpose; deploy the entire `dist` directory. No database is needed
during the build.

Pricing responses use `Cache-Control: no-store`. Safe JSON seeds the browser's
query cache so handoff does not replace prices with a loading placeholder;
the client then revalidates the catalogue. Database or rendering failures
produce HTTP 503 with `Retry-After` and an explicit unavailable page, never
invented or stale prices. Monitor pricing latency and 503s after deployment.
The static full-text discovery export does not contain live numeric prices;
the canonical pricing page is the source for them.

Unknown public routes return HTTP 404 and noindex, using the prerendered
not-found page. Known account routes and dashboard/admin route trees retain
their application shell and noindex headers. The internal 404 render is not
added to the sitemap or discovery export.

After changing public copy or metadata, regenerate the checked-in discovery
files with `pnpm exec tsx script/generate-search-files.ts`. The production
build also regenerates them. After deploying, check that `/sitemap.xml` lists
only canonical, indexable URLs that return HTTP 200, and that `/pricing` and
`/api/public/billing/plans` both respond successfully. If pricing returns 503,
check the serving revision's logs and billing database before submitting the
updated sitemap in Google Search Console or Bing Webmaster Tools.

## Global SEO and indexing

- Pages declare `hreflang="en"` and `x-default` pointing at their canonical URL (static `client/index.html`, the `<SEO>` component and `renderInitialSeo` in `server/public-seo.ts` must stay in sync). The Organization schema sets `areaServed: "Worldwide"`.
- `client/public/robots.txt` allows major global search engines (Baidu, Yandex, Naver, Seznam, DuckDuckGo) and AI crawlers. `llms.txt` is generated: edit `script/discovery-files.ts` and run `npx tsx script/generate-search-files.ts`.
- After each deploy, run `scripts/indexnow-submit.ts` to notify Bing, Yandex and other IndexNow engines, then request re-indexing in Google Search Console and Bing Webmaster Tools.

## Roll back

Previous revisions stay deployed. Send traffic back to one:

```bash
gcloud run revisions list --service tsp-app --region asia-south1
gcloud run services update-traffic tsp-app --region asia-south1 --to-revisions <revision>=100
```

## Database migrations

The saved-document editor requires `0051_creation_sessions.sql` before its
revision receives traffic. The release preflight also checks any earlier
pending migrations, including `0049_friend_invitations.sql` and
`0050_tenant_invitations.sql`; do not skip dependencies or bypass ledger checks.
Run the migration tool's read-only `--dry` check first, apply the reviewed
additive migrations, and repeat it to verify zero pending migrations.

The production database was fully migrated on 2026-09-23 (39 files, 0 pending).
Run migrations with the migration tool against the direct (non-pooler)
endpoint, with an explicit `:5432` and only `sslmode=require` in the URL. The
tool rejects other parameters and needs a session-level connection:

```bash
OWNER_DATABASE_URL='postgresql://neondb_owner:<password>@ep-wandering-haze-b3gbbgun.c-4.ap-southeast-1.aws.neon.tech:5432/neondb?sslmode=require' \
  pnpm run db:migrate:dry
```

### 0041: empty duplicate personal workspaces

A race on a user's first sign-in could create two personal workspaces (one production
user was affected; their data is in the newer one). Code from `fix(tenancy)` onward
serialises creation and looks up the personal workspace deterministically, so **apply
0041 before sending traffic to a revision with that code**: 0041 deletes only duplicates
holding no data (besides the membership and an untouched pending profile) and leaves
users whose duplicates both hold data unchanged, with a NOTICE. Rehearsed on the local
dev database on 2026-09-24 (5 users repaired, no data rows changed).

## Security settings (2026-09-23)

- The app connects as the restricted `tsp_app` role through secret
  `DATABASE_URL_APP`, so row-level security isolates tenants. The owner
  credentials in secret `DATABASE_URL` are kept only for migrations and for
  rolling back to revisions older than `tsp-app-00013`.
- `TRUSTED_PROXY_CIDRS=169.254.0.0/16,34.117.52.220,35.191.0.0/16,130.211.0.0/22`
  trusts Cloud Run's internal proxy (the container sees `169.254.169.126`),
  the load balancer and Google front ends. Express therefore resolves the
  real visitor IP, which rate limits and sessions depend on.
- Stored provider credentials are encrypted with their own secret,
  `WEBHOOK_ENCRYPTION_SECRET`. Without it they fall back to
  `BETTER_AUTH_SECRET`. To rotate the key, keep old values in
  `WEBHOOK_ENCRYPTION_PREVIOUS_SECRETS`.

## Billing (2026-09-23)

- Razorpay runs in live mode from revision `tsp-app-00019`: `RAZORPAY_KEY_ID`,
  `RAZORPAY_KEY_SECRET` and `RAZORPAY_WEBHOOK_SECRET` reference the
  `RAZORPAY_LIVE_*` secrets. The unprefixed secrets still hold the test keys
  that older revisions use. Rolling back past `tsp-app-00019` therefore returns
  checkout to test mode, where the live plan IDs in the catalog don't exist.
- Migration 0039 sets the catalog to $20/month and $200/year, with ₹999/month
  and ₹9,999/year for India. Razorpay plan IDs are linked per environment
  (`billing_plans.razorpay_plan_id`), not in migrations. Live plans:
  `pro_monthly_inr` → `plan_TfQTPZIQY7fzvp`, `pro_yearly_inr` →
  `plan_TfQTPip40kjwRD`.
- The USD plans (`pro_monthly`, `pro_yearly`) are inactive because Razorpay
  rejects USD until International Payments is enabled on the live account.
  While only INR is active, every visitor sees INR and the currency switch is
  hidden.

## Monitoring

Uptime check `TSP readyz` requests `/readyz` every 5 minutes from six regions.
Alert policies email `hello@thesocialpundit.com` when the site is down, on
HTTP 5xx errors, on ERROR logs, and on Redis or queue connection failures.

## Open follow-ups

- LinkedIn publishing is configured (revision `tsp-app-00017`).
  `LINKEDIN_CLIENT_ID` and `LINKEDIN_CLIENT_SECRET` reference the same secrets
  as sign-in (`LINKEDIN_AUTH_CLIENT_ID`, `LINKEDIN_AUTH_CLIENT_SECRET`). That
  LinkedIn app is authorized for `w_member_social` and has
  `/auth/linkedin/analytics/callback` registered: LinkedIn accepted both, and
  it rejected an unregistered redirect and an unauthorized scope in control
  requests. No customer has connected an account yet.
- From revision `tsp-app-00024`, Create generates one post per click (one
  platform, one tone), X counts each link as 23 characters, and the length
  retry states exact numbers. LinkedIn, Threads and Substack generate reliably;
  X succeeded in 2 of 3 checks. The remaining failure is Gemini latency: one AI
  call and its OpenRouter fallback share a 20-second budget
  (`AI_REQUEST_TIMEOUT_MS`), so when Gemini stalls the fallback never runs and
  the user sees "AI generation timed out".
- From revision `tsp-app-00050`, onboarding is one workspace: Pundit's
  conversation on the left, "Your setup" filling in live on the right (tabs on
  phones). The user describes their work in the chat box;
  `POST /api/onboarding/understand` (one short Gemini call) returns the
  editable summary. "Build my setup" opens a server-sent event stream,
  `POST /api/onboarding/agent`, which researches sources, then topics, then
  people from Google News (last 30 days), streams real progress, and
  pre-selects 6 sources, 8 topics, 4 people and 4 companies with reasons,
  evidence, a note and up to three suggested follow-up requests. A full build
  takes about 25 seconds and roughly 6 Gemini calls; steering one section takes
  about 7 seconds. `/api/onboarding/suggestions` serves "more like your picks"
  and the finish-screen headlines (no AI call). "Write a post" on a headline
  opens Create with the story link (`history.state.createFromUrl`). All three
  routes share 60 requests per user per hour. Answers are cached for 6 hours in
  Redis (`onboarding:suggestions:v<N>:`, `onboarding:understand:v<N>:`); bump
  the `CACHE_VERSION` constants when prompts change. A 402/429 from Gemini
  starts a provider cooldown of at least a minute (`server/services/openRouter.ts`);
  the agent then says "The AI service is busy right now" and logs
  `[onboarding-agent] <step> failed: <code>`.
- To offer USD once Razorpay enables International Payments: create a live
  plan for USD 2000 monthly and USD 20000 yearly (interval 1), set each plan's
  ID in `razorpay_plan_id`, and set `is_active = true` for `pro_monthly` and
  `pro_yearly`. Checkout refuses a plan whose Razorpay amount, currency or
  period differ from the catalog.
- Reddit is not configured (`REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET`). Its
  redirect URL is `https://www.thesocialpundit.com/auth/reddit/callback`.
- The X app must register `https://www.thesocialpundit.com/auth/twitter/connect/callback`.
- Redis Cloud has TLS off, `volatile-lru` eviction and no persistence. Bull
  needs `noeviction`. The plan allows 30 connections and each app instance uses
  about 10 (three Bull queues at three connections each, plus one shared), so a
  deploy briefly needs about 20. On 2026-09-24 the retired Render service still
  held the rest, and new revisions failed `/readyz` with `ERR max number of
  clients reached` until it was suspended. Nothing else may connect to this
  database. After switching traffic, remove every `rc-*` tag: a tagged revision
  can keep its own instance, scheduler and Redis connections alive.
- Production's `GEMINI_API_KEY` (secret version 2, pinned on the service since
  revision `tsp-app-00036`) is the `TSPAIPRO` key from the AI Studio project
  `TSPAI` (`gen-lang-client-0282627825`), which bills to "TSP Google Billing
  Account" (014828-788CA6-B9FDD3). Version 1 was a free-tier key (20 requests
  a day) from another Google account's project; local `.env` still uses it.
  To check a key's tier, make one small request and read
  `error.details[].violations[].quotaId`: a `-FreeTier` suffix means unbilled.
