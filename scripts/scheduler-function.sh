#!/usr/bin/env bash
# The tsp-scheduler Cloud Run function and its Cloud Scheduler jobs (docs/production-cloud-run.md, "Scheduler function").
#
#   ACCOUNT=hello@thesocialpundit.com scripts/scheduler-function.sh setup            once: APIs, service accounts, secret access
#   ACCOUNT=... scripts/scheduler-function.sh deploy [--paused]                      build and deploy; create or update one trigger per job
#   ACCOUNT=... scripts/scheduler-function.sh run | pause | resume | status          run each job now; stop or restart the triggers; show state and logs
#
# Deploy from the same commit as the app release: the function runs the app's own job code.
set -euo pipefail

: "${ACCOUNT:?Set ACCOUNT to the gcloud account that deploys production}"
PROJECT="${PROJECT:-tsp-social-pundit}"
REGION="${REGION:-asia-south1}"
APP_SERVICE="${APP_SERVICE:-tsp-app}"
FUNCTION="${FUNCTION:-tsp-scheduler}"
RUNTIME_SA="tsp-scheduler-runtime@${PROJECT}.iam.gserviceaccount.com"
INVOKER_SA="tsp-scheduler-invoker@${PROJECT}.iam.gserviceaccount.com"
JOB_PREFIX="tsp-scheduler-"

g() { gcloud --account "$ACCOUNT" --project "$PROJECT" --quiet "$@"; }
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# Secrets, settings and the job list come from the live app, so the function never drifts from it.
app_config() {
  g run services describe "$APP_SERVICE" --region "$REGION" --format=json > "$work/service.json"
  npx tsx script/scheduler-function-config.ts "$work/service.json" "$work"
}

triggers() {
  g scheduler jobs list --location "$REGION" --format='value(name.basename())' | grep "^${JOB_PREFIX}" || true
}

setup() {
  g services enable cloudfunctions.googleapis.com cloudbuild.googleapis.com cloudscheduler.googleapis.com run.googleapis.com artifactregistry.googleapis.com
  for account in tsp-scheduler-runtime tsp-scheduler-invoker; do
    if ! g iam service-accounts describe "${account}@${PROJECT}.iam.gserviceaccount.com" >/dev/null 2>&1; then
      g iam service-accounts create "$account" --display-name "TSP scheduler (${account#tsp-scheduler-})"
    fi
  done
  app_config
  # The runtime account may read only the secrets the function uses.
  tr ',' '\n' < "$work/secrets.txt" | while IFS='=' read -r _ ref; do
    g secrets add-iam-policy-binding "${ref%%:*}" --member "serviceAccount:${RUNTIME_SA}" --role roles/secretmanager.secretAccessor >/dev/null
    echo "runtime account can read secret ${ref%%:*}"
  done
}

deploy() {
  local paused="${1:-}"
  app_config
  npm run build:scheduler-function
  g functions deploy "$FUNCTION" --gen2 --region "$REGION" --runtime nodejs22 \
    --source dist-functions/scheduler --entry-point scheduler --trigger-http --no-allow-unauthenticated \
    --service-account "$RUNTIME_SA" --memory 512Mi --cpu 1 --concurrency 10 --min-instances 0 --max-instances 1 --timeout 300s \
    --env-vars-file "$work/env.yaml" --set-secrets "$(cat "$work/secrets.txt")"
  local url
  url="$(g functions describe "$FUNCTION" --gen2 --region "$REGION" --format='value(serviceConfig.uri)')"
  g functions add-invoker-policy-binding "$FUNCTION" --region "$REGION" --member "serviceAccount:${INVOKER_SA}" >/dev/null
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

each_trigger() {
  for name in $(triggers); do g scheduler jobs "$1" "$name" --location "$REGION" >/dev/null; echo "$1: $name"; done
}

status() {
  g functions describe "$FUNCTION" --gen2 --region "$REGION" --format='value(state,serviceConfig.uri,updateTime)'
  g scheduler jobs list --location "$REGION" --format='table(name.basename(),schedule,state,lastAttemptTime,status.code)' | grep -E "NAME|^${JOB_PREFIX}" || true
  g logging read "resource.type=\"cloud_run_revision\" AND resource.labels.service_name=\"${FUNCTION}\" AND textPayload:\"[scheduler-fn]\"" \
    --freshness 1h --limit 20 --format='value(timestamp,textPayload)'
}

case "${1:-}" in
  setup) setup ;;
  deploy) deploy "${2:-}" ;;
  run) each_trigger run ;;
  pause) each_trigger pause ;;
  resume) each_trigger resume ;;
  status) status ;;
  *) sed -n '2,8p' "$0"; exit 2 ;;
esac
