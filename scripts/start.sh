#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

VERSION="$(sed -n 's/^export const APP_VERSION = "\(.*\)";/\1/p' server/version.ts | head -1)"
IMAGE="${LAN_OPS_CLUSTER_IMAGE:-lan-ops-cluster:${VERSION}}"

if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
  echo "[start] 镜像 $IMAGE 不存在，先执行构建"
  bash scripts/build-image.sh
fi

if [[ -f server.pid ]]; then
  legacy_pid="$(cat server.pid 2>/dev/null || true)"
  if [[ -n "$legacy_pid" ]] && kill -0 "$legacy_pid" 2>/dev/null; then
    if tr '\0' ' ' < "/proc/$legacy_pid/cmdline" 2>/dev/null | grep -q 'server/index.ts'; then
      echo "[start] 停止旧的本机 Node 进程 pid=$legacy_pid"
      kill "$legacy_pid" || true
      for _ in $(seq 1 20); do
        kill -0 "$legacy_pid" 2>/dev/null || break
        sleep 0.25
      done
    fi
  fi
  rm -f server.pid
fi

mkdir -p data
export LAN_OPS_CLUSTER_IMAGE="$IMAGE"

docker compose up -d --no-build

echo "[start] 等待容器就绪…"
ready=0
for _ in $(seq 1 40); do
  if docker exec lan-ops-cluster node /app/docker/healthcheck.mjs >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 1
done
if [[ "$ready" -ne 1 ]]; then
  echo "[start] 容器未在 40 秒内就绪" >&2
  docker logs --tail 80 lan-ops-cluster >&2 || true
  exit 1
fi

echo "[start] 等待 Docker 健康检查通过…"
health=""
for _ in $(seq 1 30); do
  health="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' lan-ops-cluster 2>/dev/null || true)"
  [[ "$health" == "healthy" ]] && break
  sleep 1
done
if [[ "$health" != "healthy" ]]; then
  echo "[start] 健康检查未通过：$health" >&2
  docker logs --tail 80 lan-ops-cluster >&2 || true
  exit 1
fi

docker ps --filter 'name=^/lan-ops-cluster$' --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}'
echo "[start] 已启动：http://127.0.0.1:5195"
echo "[start] 自动重启策略：$(docker inspect --format '{{.HostConfig.RestartPolicy.Name}}' lan-ops-cluster)"
echo "[start] 管理员 Token：$ROOT/data/admin-token"
