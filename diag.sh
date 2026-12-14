#!/bin/bash
cd "$(dirname "$0")"
get() { grep "^$1=" .env.local | cut -d= -f2-; }
T=$(get TELEGRAM_BOT_TOKEN); U=$(get NEXT_PUBLIC_SUPABASE_URL); S=$(get SUPABASE_SERVICE_ROLE_KEY)
echo "=== 1. Telegram webhook ==="
curl -s "https://api.telegram.org/bot$T/getWebhookInfo" | python3 -c '
import sys,json; r=json.load(sys.stdin).get("result",{})
print("url:", r.get("url")); print("ждут доставки:", r.get("pending_update_count"))
print("последняя ошибка:", r.get("last_error_message","нет"))'
echo ""
echo "=== 2. База: диалоги ==="
curl -s "$U/rest/v1/dialogs?select=id,client_name,status,unread_count" -H "apikey: $S"
echo ""; echo "=== 3. База: сообщения ==="
curl -s "$U/rest/v1/messages?select=id,dialog_id,direction,text&order=id.desc&limit=5" -H "apikey: $S"
echo ""; echo "=== 4. Сайт отвечает ==="
curl -s -o /dev/null -w "webhook без секрета: HTTP %{http_code} (ожидается 401)\n" -X POST https://ordo-panel-lake.vercel.app/api/telegram/webhook
