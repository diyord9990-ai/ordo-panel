#!/bin/bash
# Создаёт git-репозиторий и коммитит работу логичными шагами.
cd "$(dirname "$0")"

if [ -z "$(git config --global user.name)" ]; then
  read -r -p "Ваше имя для коммитов (латиницей): " N; git config --global user.name "$N"
fi
if [ -z "$(git config --global user.email)" ]; then
  read -r -p "Ваш email (тот же, что в GitHub): " E; git config --global user.email "$E"
fi
[ -d .git ] || git init -q -b main
c() { msg="$1"; shift; for f in "$@"; do [ -e "$f" ] && git add -- "$f" 2>/dev/null; done; git diff --cached --quiet || git commit -q -m "$msg" && echo "✓ $msg"; }
c "Каркас Next.js 16 + Tailwind" package.json package-lock.json tsconfig.json next.config.ts eslint.config.mjs postcss.config.mjs app/layout.tsx app/globals.css app/favicon.ico public AGENTS.md .gitignore
c "Схема БД: диалоги, сообщения, защита от дублей, RLS, Realtime, Storage" supabase/schema.sql .env.example
c "Клиенты Supabase и Telegram, проверка сессии сотрудника" lib/supabaseAdmin.ts lib/supabaseBrowser.ts lib/auth.ts lib/telegram.ts
c "Webhook Telegram: приём текста и файлов, новые диалоги, дубли" app/api/telegram/webhook/route.ts app/api/telegram/setup/route.ts
c "Отправка сообщений и файлов, статусы, повтор, блокировка бота" lib/deliver.ts app/api/send/route.ts app/api/retry/route.ts
c "Интерфейс: вход, диалоги, история, Realtime, файлы, взять диалог, фильтры, поиск, быстрые ответы, заметки" app/page.tsx
c "Скрипты настройки ключей, деплоя и диагностики" setup-env.sh push-env.sh diag.sh commit.sh
c "Отчёт: стек, схема, запуск, таблица 28 пунктов" README.md
git add -A && (git diff --cached --quiet || git commit -q -m "Прочие файлы" && echo "✓ Прочие файлы")
echo ""; echo "Проверка, что ключей нет в репозитории:"
git ls-files | grep -E '^\.env' || true
git log --oneline
