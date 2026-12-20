#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

PKG_VERSION="$(node -e 'console.log(JSON.parse(require("fs").readFileSync("package.json","utf8")).version)')"
SRC_VERSION="$(sed -n 's/^export const APP_VERSION = "\(.*\)";/\1/p' server/version.ts | head -1)"
if [[ -z "$PKG_VERSION" || "$PKG_VERSION" != "$SRC_VERSION" ]]; then
  echo "[build-image] 版本不一致：package.json=$PKG_VERSION server/version.ts=$SRC_VERSION" >&2
  exit 1
fi

BASE_IMAGE="${NODE_BASE_IMAGE:-node:24-slim}"
if ! docker image inspect "$BASE_IMAGE" >/dev/null 2>&1; then
  echo "[build-image] 缺少本地基础镜像 $BASE_IMAGE；按离线优先策略不自动拉取" >&2
  exit 1
fi

IMAGE_TAG="${IMAGE_TAG:-lan-ops-cluster:${PKG_VERSION}}"
echo "[build-image] 基础镜像：$BASE_IMAGE（本地）"
echo "[build-image] 构建镜像：$IMAGE_TAG / lan-ops-cluster:latest（版本 $PKG_VERSION）"

docker build --pull=false \
  --build-arg "APP_VERSION=${PKG_VERSION}" \
  -t "$IMAGE_TAG" \
  -t "lan-ops-cluster:latest" \
  -f Dockerfile .

docker image inspect "$IMAGE_TAG" \
  --format 'image={{.Id}} created={{.Created}} size={{.Size}}'
echo "[build-image] 完成：$IMAGE_TAG"
