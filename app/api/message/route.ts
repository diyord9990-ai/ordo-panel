import { admin } from "@/lib/supabaseAdmin";
import { requireUser } from "@/lib/auth";
import { tg, humanizeTgError } from "@/lib/telegram";

export const maxDuration = 30;

const H48 = 48 * 60 * 60 * 1000;
const bad = (error: string, status = 400) => Response.json({ error }, { status });

async function load(req: Request) {
  const user = await requireUser(req);
  if (!user) return { err: bad("Сессия истекла — войдите снова", 401) };
  const body = await req.json().catch(() => null);
  const id = Number(body?.message_id);
  if (!id) return { err: bad("Нет message_id") };
  const db = admin();
  const { data: m } = await db.from("messages").select("*").eq("id", id).single();
  if (!m) return { err: bad("Сообщение не найдено", 404) };
  if (m.direction !== "out" || m.author_id !== user.id) return { err: bad("Можно менять только свои сообщения", 403) };
  const { data: d } = await db.from("dialogs").select("telegram_chat_id").eq("id", m.dialog_id).single();
  return { db, m, body, chatId: d?.telegram_chat_id as number };
}

// Правка своего сообщения (пункт 26): editMessageText / editMessageCaption
export async function PATCH(req: Request) {
  const r = await load(req);
  if ("err" in r) return r.err;
  const { db, m, body, chatId } = r;
  const text = String(body?.text ?? "").trim();
  if (!text) return bad("Пустой текст");
  if (m.type !== "note") {
    if (!m.telegram_message_id) return bad("Сообщение ещё не доставлено в Telegram");
    const res =
      m.type === "text"
        ? await tg("editMessageText", { chat_id: chatId, message_id: m.telegram_message_id, text })
        : await tg("editMessageCaption", { chat_id: chatId, message_id: m.telegram_message_id, caption: text });
    if (!res.ok && !/not modified/i.test(res.description || "")) return bad(humanizeTgError(res), 502);
  }
  await db.from("messages").update({ text, edited: true }).eq("id", m.id);
  return Response.json({ ok: true });
}

// Удаление своего сообщения (пункт 26): deleteMessage, только в течение 48 часов
export async function DELETE(req: Request) {
  const r = await load(req);
  if ("err" in r) return r.err;
  const { db, m, chatId } = r;
  if (m.type !== "note" && m.telegram_message_id) {
    if (Date.now() - new Date(m.created_at).getTime() > H48)
      return bad("Telegram позволяет боту удалять сообщения только в течение 48 часов");
    const res = await tg("deleteMessage", { chat_id: chatId, message_id: m.telegram_message_id });
    if (!res.ok) return bad(humanizeTgError(res), 502);
  }
  await db.from("messages").update({ deleted: true }).eq("id", m.id);
  return Response.json({ ok: true });
}
