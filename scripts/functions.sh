#!/usr/bin/env bash
# The app's background work in Cloud Run functions (docs/production-cloud-run.md, "Background work in Cloud Run functions"):
# tsp-scheduler (timed jobs, called by Cloud Scheduler) and tsp-worker (publishing and Compose generation, called by Cloud Tasks).
#
#   ACCOUNT=hello@thesocialpundit.com scripts/functions.sh setup             once (safe to repeat): APIs, service accounts, secret access, task queues
#   ACCOUNT=... scripts/functions.sh deploy [--paused]                      build and deploy both functions; create or update one trigger per job
#   ACCOUNT=... scripts/functions.sh run | pause | resume | status          run each timed job now; stop or restart the triggers; show state and logs
#   ACCOUNT=... scripts/functions.sh app-request-only                       tsp-app: no workers or timers, CPU only during requests, no idle instance
#   ACCOUNT=... scripts/functions.sh app-always-on                          tsp-app back to one always-on instance running its own workers
#
# Deploy from the same commit as the app release: the functions run the app's own code.
set -euo pipefail

: "${ACCOUNT:?Set ACCOUNT to the gcloud account that deploys production}"
PROJECT="${PROJECT:-tsp-social-pundit}"
REGION="${REGION:-asia-south1}"
APP_SERVICE="${APP_SERVICE:-tsp-app}"
SCHEDULER="${SCHEDULER:-tsp-scheduler}"
WORKER="${WORKER:-tsp-worker}"
SCHEDULER_SA="tsp-scheduler-runtime@${PROJECT}.iam.gserviceaccount.com"
WORKER_SA="tsp-worker-runtime@${PROJECT}.iam.gserviceaccount.com"
# Cloud Scheduler and Cloud Tasks call both functions with this account's token; nothing else may call them.
INVOKER_SA="tsp-scheduler-invoker@${PROJECT}.iam.gserviceaccount.com"
JOB_PREFIX="tsp-scheduler-"
# tsp-app when it bills per request: an instance only while requests run, at most this many.
APP_MAX_INSTANCES="${APP_MAX_INSTANCES:-2}"

g() { gcloud --account "$ACCOUNT" --project "$PROJECT" --quiet "$@"; }
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# Settings, secrets, jobs and queues come from the live app and the code, so the functions never drift from either.
app_config() {
  g run services describe "$APP_SERVICE" --region "$REGION" --format=json > "$work/service.json"
  npx tsx script/functions-config.ts "$work/service.json" "$work" "$@"
}

function_url() { g functions describe "$1" --gen2 --region "$REGION" --format='value(serviceConfig.uri)'; }

triggers() {
  g scheduler jobs list --location "$REGION" --format='value(name.basename())' | grep "^${JOB_PREFIX}" || true
}

grant_secrets() {
  local account="$1" names="$2"
  while read -r secret; do
    [[ -n "$secret" ]] || continue
    g secrets add-iam-policy-binding "$secret" --member "serviceAccount:${account}" --role roles/secretmanager.secretAccessor >/dev/null
    echo "${account%%@*} can read secret $secret"
  done < "$names"
}

setup() {
  g services enable cloudfunctions.googleapis.com cloudbuild.googleapis.com cloudscheduler.googleapis.com cloudtasks.googleapis.com \
    run.googleapis.com artifactregistry.googleapis.com
  for account in tsp-scheduler-runtime tsp-worker-runtime tsp-scheduler-invoker; do
    if ! g iam service-accounts describe "${account}@${PROJECT}.iam.gserviceaccount.com" >/dev/null 2>&1; then
      g iam service-accounts create "$account" --display-name "TSP functions (${account#tsp-})"
    fi
  done
  app_config
  local app_sa
  app_sa="$(cat "$work/app-account.txt")"
  # Each runtime account may read only the secrets its function uses.
  grant_secrets "$SCHEDULER_SA" "$work/scheduler-secret-names.txt"
  grant_secrets "$WORKER_SA" "$work/worker-secret-names.txt"
  while IFS='|' read -r queue attempts min_backoff max_backoff concurrent; do
    [[ -n "$queue" ]] || continue
    local settings=(--location "$REGION" --max-attempts "$attempts" --min-backoff "$min_backoff" --max-backoff "$max_backoff"
      --max-concurrent-dispatches "$concurrent" --max-dispatches-per-second 5)
    if g tasks queues describe "$queue" --location "$REGION" >/dev/null 2>&1; then
      g tasks queues update "$queue" "${settings[@]}" >/dev/null; echo "updated queue $queue"
    else
      g tasks queues create "$queue" "${settings[@]}" >/dev/null; echo "created queue $queue"
    fi
    # The app sends both kinds of task; the scheduler sends only publishing.
    local senders=("$app_sa")
    [[ "$queue" == "tsp-publish" ]] && senders+=("$SCHEDULER_SA")
    for sender in "${senders[@]}"; do
      g tasks queues add-iam-policy-binding "$queue" --location "$REGION" --member "serviceAccount:${sender}" --role roles/cloudtasks.enqueuer >/dev/null
      echo "${sender%%@*} can add tasks to $queue"
    done
  done < "$work/queues.txt"
  # A task carries the invoker's token, so whoever creates one must be allowed to act as the invoker.
  for sender in "$app_sa" "$SCHEDULER_SA"; do
    g iam service-accounts add-iam-policy-binding "$INVOKER_SA" --member "serviceAccount:${sender}" --role roles/iam.serviceAccountUser >/dev/null
    echo "${sender%%@*} can send tasks as ${INVOKER_SA%%@*}"
  done
}

deploy() {
  local paused="${1:-}"
  app_config
  npm run build:functions
  g functions deploy "$WORKER" --gen2 --region "$REGION" --runtime nodejs22 \
    --source dist-functions/worker --entry-point worker --trigger-http --no-allow-unauthenticated \
    --service-account "$WORKER_SA" --memory 1Gi --cpu 1 --concurrency 10 --min-instances 0 --max-instances 2 --timeout 360s \
    --env-vars-file "$work/worker-env.yaml" --set-secrets "$(cat "$work/worker-secrets.txt")"
  g functions add-invoker-policy-binding "$WORKER" --region "$REGION" --member "serviceAccount:${INVOKER_SA}" >/dev/null
  local worker_url
  worker_url="$(function_url "$WORKER")"
  # The scheduler sends each due post to the worker just deployed.
  app_config "$worker_url" "$INVOKER_SA" "$PROJECT" "$REGION"
  g functions deploy "$SCHEDULER" --gen2 --region "$REGION" --runtime nodejs22 \
    --source dist-functions/scheduler --entry-point scheduler --trigger-http --no-allow-unauthenticated \
    --service-account "$SCHEDULER_SA" --memory 512Mi --cpu 1 --concurrency 10 --min-instances 0 --max-instances 1 --timeout 300s \
    --env-vars-file "$work/scheduler-env.yaml" --set-secrets "$(cat "$work/scheduler-secrets.txt")"
  g functions add-invoker-policy-binding "$SCHEDULER" --region "$REGION" --member "serviceAccount:${INVOKER_SA}" >/dev/null
  sync_triggers "$paused"
  echo "worker: $worker_url"
}

# One Cloud Scheduler trigger per job in jobs.txt (from app_config), created or updated; a job no longer listed is paused.
sync_triggers() {
  local paused="${1:-}" url
  url="$(function_url "$SCHEDULER")"
  local wanted=" "
  while IFS='|' read -r job cron; do
    [[ -n "$job" ]] || continue
    local name="${JOB_PREFIX}${job}"
    wanted+="${name} "
    local args=(--location "$REGION" --schedule "$cron" --time-zone UTC --uri "$url" --http-method POST
      --message-body "{\"job\":\"${job}\"}" --oidc-service-account-email "$INVOKER_SA" --oidc-token-audience "$url" --attempt-deadline 300s)
    if g scheduler jobs describe "$name" --location "$REGION" >/dev/null 2>&1; then
      g scheduler jobs update http "$name" "${args[@]}" --update-headers Content-Type=application/json >/dev/null
      echo "updated trigger $name ($cron UTC)"
    else
      g scheduler jobs create http "$name" "${args[@]}" --headers Content-Type=application/json >/dev/null
      echo "created trigger $name ($cron UTC)"
      if [[ "$paused" == "--paused" ]]; then g scheduler jobs pause "$name" --location "$REGION" >/dev/null; echo "paused $name"; fi
    fi
  done < "$work/jobs.txt"
  # A job turned off on the app (admin-rollups without ADMIN_ROLLUPS_ENABLED) keeps no live trigger.
  for name in $(triggers); do
    if [[ "$wanted" != *" ${name} "* ]]; then g scheduler jobs pause "$name" --location "$REGION" >/dev/null; echo "paused $name (turned off on the app)"; fi
  done
}

# After the app changes mode, its job intervals change (hourly publish sweep and email backstop when it bills per
# request). The scheduler function counts each run in a slot of its own interval, so it must never think a job runs
# less often than its trigger fires, or it skips runs: slowing down, the triggers change first; speeding up, the function.
sync_cadence() {
  local direction="$1"
  app_config "$(function_url "$WORKER")" "$INVOKER_SA" "$PROJECT" "$REGION"
  if [[ "$direction" == slower ]]; then sync_triggers; fi
  # A settings-only revision of the scheduler function: its code and other settings stay as deployed.
  g run services update "$SCHEDULER" --region "$REGION" --update-env-vars "$(cat "$work/scheduler-cadence.txt")" >/dev/null
  echo "$SCHEDULER now runs with $(cat "$work/scheduler-cadence.txt")"
  if [[ "$direction" == faster ]]; then sync_triggers; fi
}

each_trigger() {
  for name in $(triggers); do g scheduler jobs "$1" "$name" --location "$REGION" >/dev/null; echo "$1: $name"; done
}

status() {
  for fn in "$WORKER" "$SCHEDULER"; do
    echo "$fn: $(g functions describe "$fn" --gen2 --region "$REGION" --format='value(state,serviceConfig.uri,updateTime)' 2>/dev/null || echo 'not deployed')"
  done
  g scheduler jobs list --location "$REGION" --format='table(name.basename(),schedule,state,lastAttemptTime,status.code)' | grep -E "NAME|^${JOB_PREFIX}" || true
  g tasks queues list --location "$REGION" --format='table(name.basename(),state,rateLimits.maxConcurrentDispatches,retryConfig.maxAttempts)' || true
  g run services describe "$APP_SERVICE" --region "$REGION" \
    --format='value(spec.template.metadata.annotations["autoscaling.knative.dev/minScale"],spec.template.metadata.annotations["run.googleapis.com/cpu-throttling"])' \
    | awk -F'\t' '{ print "tsp-app: min instances " ($1 == "" ? 0 : $1) ", CPU only during requests: " ($2 == "" ? "true" : $2) }'
  # Cloud Logging binds OR tighter than AND, so each side is bracketed.
  g logging read "resource.type=\"cloud_run_revision\" AND ((resource.labels.service_name=\"${SCHEDULER}\" AND textPayload:\"[scheduler-fn]\") OR (resource.labels.service_name=\"${WORKER}\" AND textPayload:\"[worker]\"))" \
    --freshness 1h --limit 30 --format='value(timestamp,resource.labels.service_name,textPayload)'
}

# A settings-only revision of the image already serving, sent all traffic by name (traffic is pinned per revision).
update_app() {
  g run services update "$APP_SERVICE" --region "$REGION" "$@"
  local revision
  revision="$(g run services describe "$APP_SERVICE" --region "$REGION" --format='value(status.latestCreatedRevisionName)')"
  g run services update-traffic "$APP_SERVICE" --region "$REGION" --to-revisions "${revision}=100" >/dev/null
  echo "tsp-app now serves from $revision"
}

app_request_only() {
  local worker_url
  worker_url="$(function_url "$WORKER")"
  [[ -n "$worker_url" ]] || { echo "Deploy the functions first: $0 deploy" >&2; exit 1; }
  # Every timed job and every queued job now runs in a function; nothing needs the app between requests. The app
  # sends each post to Cloud Tasks as it is scheduled, held until its time, so the publish sweep and the email
  # backstop run hourly and the database can sleep between them.
  update_app --cpu-throttling --min-instances 0 --max-instances "$APP_MAX_INSTANCES" \
    --update-env-vars "^@^CLOUD_TASKS_JOBS=editorial,publish@CLOUD_TASKS_PROJECT=${PROJECT}@CLOUD_TASKS_LOCATION=${REGION}@CLOUD_TASKS_WORKER_URL=${worker_url}@CLOUD_TASKS_INVOKER=${INVOKER_SA}@EXTERNAL_SCHEDULER=true@BACKGROUND_JOBS_ENABLED=false@CRON_SCHEDULER=false@CRON_PUBLISH_INTERVAL=60@CRON_EMAIL_INTERVAL=60"
  sync_cadence slower
}

app_always_on() {
  # The app's own workers and timers again; the scheduler function keeps its triggers and the app stands by for it.
  # Posts are no longer sent as they are scheduled, so the publish sweep goes back to every minute.
  update_app --no-cpu-throttling --min-instances 1 --max-instances 1 \
    --remove-env-vars CLOUD_TASKS_JOBS,CLOUD_TASKS_PROJECT,CLOUD_TASKS_LOCATION,CLOUD_TASKS_WORKER_URL,CLOUD_TASKS_INVOKER,CRON_PUBLISH_INTERVAL,CRON_EMAIL_INTERVAL \
    --update-env-vars BACKGROUND_JOBS_ENABLED=true,CRON_SCHEDULER=true,EXTERNAL_SCHEDULER=true
  if [[ -n "$(function_url "$SCHEDULER" 2>/dev/null)" ]]; then sync_cadence faster; fi
}

case "${1:-}" in
  setup) setup ;;
  deploy) deploy "${2:-}" ;;
  run) each_trigger run ;;
  pause) each_trigger pause ;;
  resume) each_trigger resume ;;
  status) status ;;
  app-request-only) app_request_only ;;
  app-always-on) app_always_on ;;
  *) sed -n '2,10p' "$0"; exit 2 ;;
esac
