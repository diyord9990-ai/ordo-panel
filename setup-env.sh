#!/bin/bash
# Создаёт .env.local: спрашивает ключи и записывает файл.
cd "$(dirname "$0")"
clean() { printf '%s' "$1" | tr -d ' \r\n"'"'"; }
echo ""
echo "Вставьте значение (Cmd+V) и нажмите Enter. Пустой Enter — оставить прежнее."
old() { [ -f .env.local ] && grep -E "^$1=" .env.local | head -1 | cut -d= -f2-; }
echo ""
read -r -p "1/3  Токен бота от @BotFather: " TOKEN
read -r -p "2/3  Supabase anon / publishable key: " ANON
read -r -p "3/3  Supabase service_role / secret key: " SERVICE
TOKEN=$(clean "$TOKEN"); ANON=$(clean "$ANON"); SERVICE=$(clean "$SERVICE")
[ -z "$TOKEN" ] && TOKEN=$(old TELEGRAM_BOT_TOKEN)
[ -z "$ANON" ] && ANON=$(old NEXT_PUBLIC_SUPABASE_ANON_KEY)
[ -z "$SERVICE" ] && SERVICE=$(old SUPABASE_SERVICE_ROLE_KEY)
cat > .env.local <<ENV
TELEGRAM_BOT_TOKEN=$TOKEN
TELEGRAM_WEBHOOK_SECRET=ordo_wh_k7m2p9x4q8
NEXT_PUBLIC_SUPABASE_URL=https://piukhpfhpefdzczehajc.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=$ANON
SUPABASE_SERVICE_ROLE_KEY=$SERVICE
ENV
echo ""
ok=1
[[ "$TOKEN" =~ ^[0-9]+:[A-Za-z0-9_-]{30,}$ ]] && echo "✓ токен бота" || { echo "✗ токен бота выглядит неверно"; ok=0; }
[[ "$ANON" == eyJ* || "$ANON" == sb_publishable_* ]] && echo "✓ anon key" || { echo "✗ anon key выглядит неверно (должен начинаться с eyJ или sb_publishable_)"; ok=0; }
[[ "$SERVICE" == eyJ* || "$SERVICE" == sb_secret_* ]] && echo "✓ service key" || { echo "✗ service key выглядит неверно (должен начинаться с eyJ или sb_secret_)"; ok=0; }
[[ "$ANON" == "$SERVICE" ]] && { echo "✗ anon и service одинаковые — нужны два разных ключа"; ok=0; }
[ $ok = 1 ] && echo "" && echo "Готово! Перезапустите npm run dev." || echo "Запустите скрипт ещё раз: bash setup-env.sh"
