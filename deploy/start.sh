#!/usr/bin/env bash
set -eu

: "${CUE_DEMO_PASSWORD:?Set the shared demo password in Render}"
CUE_PASSWORD_HASH=$(printf '%s' "$CUE_DEMO_PASSWORD" | caddy hash-password)
export CUE_PASSWORD_HASH
unset CUE_DEMO_PASSWORD

export PREPARE_SPEECH=0
if [[ -n "${OPENAI_API_KEY:-}" ]]; then
  export PRESENTATION_MODE=openai VOICE_PROVIDER=openai
else
  export PATIENT_DIALOGUE_PROVIDER=authored EVALUATION_PROVIDER=authored
fi

PORT=3001 node server/index.js &
voice=$!
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 &
cases=$!
caddy run --config deploy/Caddyfile &
web=$!
trap 'kill "$voice" "$cases" "$web" 2>/dev/null || true' EXIT
trap 'exit 0' TERM INT
wait -n "$voice" "$cases" "$web"
exit 1
