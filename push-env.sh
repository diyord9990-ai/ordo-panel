#!/bin/bash
# Загружает ключи из .env.local в Vercel, пересобирает сайт и подключает бота.
cd "$(dirname "$0")"
while IFS= read -r line; do
  case "$line" in ''|\#*) continue;; esac
  k="${line%%=*}"; v="${line#*=}"
  [ -z "$v" ] && { echo "✗ $k пустой — пропускаю"; continue; }
  printf '%s' "$v" | npx --yes vercel env add "$k" production --force >/dev/null 2>&1 \
    && echo "✓ $k" || echo "✗ $k — не загрузился"
done < .env.local
echo ""
echo "Пересобираю сайт…"
npx --yes vercel --prod --yes >/dev/null 2>&1 && echo "✓ сайт пересобран" || echo "✗ ошибка сборки"
echo ""
echo "Подключаю бота:"
SECRET=$(grep '^TELEGRAM_WEBHOOK_SECRET=' .env.local | cut -d= -f2-)
curl -s "https://ordo-panel-lake.vercel.app/api/telegram/setup?key=$SECRET"
echo ""
