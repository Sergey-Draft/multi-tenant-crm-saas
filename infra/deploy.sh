#!/bin/sh
# Деплой на сервер. Запускается из GitHub Actions по SSH:
# ключ пользователя deploy в authorized_keys привязан к этому скрипту
# (command="..."), поэтому по нему нельзя выполнить ничего другого.
# Аргумент — SHA коммита из main, который прошёл CI.
set -eu

SHA="${SSH_ORIGINAL_COMMAND:-${1:-}}"
case "$SHA" in
  *[!0-9a-f]* | "") echo "usage: deploy.sh <40-char sha>"; exit 2 ;;
esac
[ ${#SHA} -eq 40 ] || { echo "sha must be 40 chars"; exit 2; }

REPO=/opt/crm
SITE=https://draftcrm.dev
COMPOSE="docker compose -f docker-compose.prod.yml"
SERVICES="backend worker frontend"
# worker использует образ backend, собираем его один раз.
BUILD="backend frontend"

# Два деплоя одновременно не запускаем.
exec 9>/tmp/crm-deploy.lock
flock -n 9 || { echo "another deploy is running"; exit 1; }

cd "$REPO"
git fetch --quiet origin main
git merge-base --is-ancestor "$SHA" origin/main || { echo "$SHA is not in main"; exit 1; }
PREV=$(git rev-parse HEAD)
echo "deploy $PREV -> $SHA"

git checkout --quiet --force "$SHA"
cd infra

# Сборка идёт, пока работают старые контейнеры. Если она упала,
# сайт не тронут: просто возвращаем код и выходим.
if ! $COMPOSE build $BUILD; then
  echo "build failed, site untouched"
  git -C "$REPO" checkout --quiet --force "$PREV"
  exit 1
fi

# Новые образы уже собраны под теми же именами, старые остались
# под тегом previous: на них откатимся, если проверка не пройдёт.
$COMPOSE up -d $SERVICES

check() {
  # Фронт отдаёт страницу логина, бэкенд отвечает 401 без токена:
  # значит, он поднялся, прошёл миграции и guard работает.
  front=$(curl -s -o /dev/null -w '%{http_code}' "$SITE/login" || true)
  api=$(curl -s -o /dev/null -w '%{http_code}' "$SITE/api/leads" || true)
  [ "$front" = 200 ] && [ "$api" = 401 ]
}

i=0
until check; do
  i=$((i + 1))
  if [ $i -ge 30 ]; then
    echo "health check failed (front=$front api=$api), rolling back to $PREV"
    docker tag crm-backend:previous crm-backend:latest
    docker tag infra-frontend:previous infra-frontend:latest
    git -C "$REPO" checkout --quiet --force "$PREV"
    $COMPOSE up -d $SERVICES
    exit 1
  fi
  sleep 5
done

# Успех: текущие образы становятся точкой отката для следующего деплоя.
docker tag crm-backend:latest crm-backend:previous
docker tag infra-frontend:latest infra-frontend:previous
docker image prune -f >/dev/null
echo "deployed $SHA"
