import { tg } from "@/lib/telegram";


// Один раз после деплоя открыть в браузере:
// https://<ваш-домен>.vercel.app/api/telegram/setup?key=<TELEGRAM_WEBHOOK_SECRET>
export async function GET(req: Request) {
  const url = new URL(req.url);
  if (!process.env.TELEGRAM_WEBHOOK_SECRET || url.searchParams.get("key") !== process.env.TELEGRAM_WEBHOOK_SECRET) {
    return Response.json({ error: "Неверный key" }, { status: 401 });
  }
  const hook = `${url.origin}/api/telegram/webhook`;
  const set = await tg("setWebhook", {
    url: hook,
    secret_token: process.env.TELEGRAM_WEBHOOK_SECRET,
    allowed_updates: ["message", "edited_message"],
  });
  const info = await tg("getWebhookInfo", {});
  return Response.json({ webhook: hook, setWebhook: set, info: info.result });
}
