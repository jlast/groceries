#!/bin/bash
set -euo pipefail
umask 077
: "${AppSecretArn:?Missing app secret ARN}" "${OriginSecretArn:?Missing origin secret ARN}"
: "${AWS_REGION:?Missing AWS region}" "${APP_IMAGE:?Missing app image}"

for ((attempt = 0; attempt < 120; attempt++)); do
  if [ -f /var/lib/weektable-ready ]; then break; fi
  sleep 5
done
test -f /var/lib/weektable-ready
mountpoint -q /srv/weektable

# Retrieve credentials using the instance role. Values never enter SSM command arguments.
aws secretsmanager get-secret-value --region "$AWS_REGION" --secret-id "$AppSecretArn" \
  --query SecretString --output text > /srv/weektable/settings.json
aws secretsmanager get-secret-value --region "$AWS_REGION" --secret-id "$OriginSecretArn" \
  --query SecretString --output text > /srv/weektable/origin-key
python3 - <<'PY'
import json
from pathlib import Path
base = Path('/srv/weektable')
settings = json.loads((base / 'settings.json').read_text())
if len(settings.get('AUTH_SECRET', '')) < 32 or not settings.get('HOUSEHOLD_INVITE_CODE'):
    raise SystemExit('Missing production authentication settings.')
settings.update(NODE_ENV='production', DATABASE_PATH='/app/data/weektable.sqlite')
with (base / 'runtime.env').open('w') as target:
    for name in ('AUTH_SECRET', 'HOUSEHOLD_INVITE_CODE', 'OPENAI_API_KEY', 'OPENAI_MODEL',
                 'AI_MONTHLY_INPUT_TOKENS', 'AI_MONTHLY_OUTPUT_TOKENS', 'NODE_ENV', 'DATABASE_PATH'):
        if name in settings:
            value = str(settings[name])
            if '\n' in value or '\r' in value:
                raise SystemExit(f'{name} must be a single line.')
            target.write(f'{name}={value}\n')
origin = (base / 'origin-key').read_text().strip()
with (base / 'proxy.env').open('w') as target:
    target.write(f'ORIGIN_VERIFY={origin}\n')
(base / 'settings.json').unlink()
(base / 'origin-key').unlink()
PY

cat > /srv/weektable/Caddyfile <<'CADDY'
:80 {
  @allowed header X-Origin-Verify {$ORIGIN_VERIFY}
  handle @allowed {
    encode zstd gzip
    reverse_proxy weektable-app:3000 {
      header_up -X-Origin-Verify
      header_up X-Forwarded-Proto https
    }
    header {
      X-Content-Type-Options nosniff
      Referrer-Policy strict-origin-when-cross-origin
      X-Frame-Options DENY
    }
  }
  handle {
    respond "Forbidden" 403
  }
}
CADDY

REGISTRY="${APP_IMAGE%%/*}"
aws ecr get-login-password --region "$AWS_REGION" | docker login --username AWS --password-stdin "$REGISTRY"
trap 'docker logout "$REGISTRY" >/dev/null 2>&1 || true' EXIT
docker pull "$APP_IMAGE"
docker pull caddy:2-alpine
docker network inspect weektable >/dev/null 2>&1 || docker network create weektable
PREVIOUS_IMAGE=$(docker inspect --format '{{.Config.Image}}' weektable-app 2>/dev/null || true)

start_app() {
  docker run -d --name weektable-app --restart unless-stopped --init \
    --network weektable --env-file /srv/weektable/runtime.env \
    --mount type=bind,source=/srv/weektable/db,target=/app/data \
    --log-opt max-size=10m --log-opt max-file=3 "$1"
}
docker rm -f weektable-app >/dev/null 2>&1 || true
start_app "$APP_IMAGE"
HEALTHY=false
for ((attempt = 0; attempt < 60; attempt++)); do
  STATUS=$(docker inspect --format '{{.State.Health.Status}}' weektable-app)
  if [ "$STATUS" = healthy ]; then HEALTHY=true; break; fi
  if [ "$STATUS" = unhealthy ]; then break; fi
  sleep 3
done
if [ "$HEALTHY" != true ]; then
  docker logs --tail 50 weektable-app
  docker rm -f weektable-app
  if [ -n "$PREVIOUS_IMAGE" ]; then start_app "$PREVIOUS_IMAGE"; fi
  echo 'The new image failed its health check; the previous image was restarted if available.' >&2
  exit 1
fi

docker rm -f weektable-proxy >/dev/null 2>&1 || true
docker run -d --name weektable-proxy --restart unless-stopped \
  --network weektable --publish 80:80 --env-file /srv/weektable/proxy.env \
  --mount type=bind,source=/srv/weektable/Caddyfile,target=/etc/caddy/Caddyfile,readonly \
  --log-opt max-size=10m --log-opt max-file=3 caddy:2-alpine
docker image prune -af --filter until=168h
echo 'Weektable deployed successfully.'
