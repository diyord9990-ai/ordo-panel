import { admin } from "./supabaseAdmin";
import { tg, humanizeTgError, type TgResult } from "./telegram";

type Msg = {
  id: number;
  dialog_id: number;
  direction: string;
  type: string;
  text: string | null;
  file_path: string | null;
  file_name: string | null;
  reply_to: number | null;
};

export function preview(m: { type: string; text: string | null; file_name: string | null }) {
  if (m.text) return m.text.slice(0, 200);
  if (m.type === "photo") return "📷 Фото";
  if (m.type === "voice") return "🎤 Голосовое";
  return `📎 ${m.file_name ?? "Файл"}`;
}

// Отправляет уже записанное в БД исходящее сообщение в Telegram.
// Используется и при первой отправке, и для кнопки «Повторить».
export async function deliver(messageId: number): Promise<{ ok: boolean; error?: string }> {
  const db = admin();
  const { data: m } = await db.from("messages").select("*").eq("id", messageId).single<Msg>();
  if (!m || m.direction !== "out" || m.type === "note") return { ok: false, error: "Сообщение не найдено" };

  const { data: dialog } = await db.from("dialogs").select("telegram_chat_id").eq("id", m.dialog_id).single();
  if (!dialog) return { ok: false, error: "Диалог не найден" };
  const chat_id = dialog.telegram_chat_id;

  await db.from("messages").update({ status: "sending", error: null }).eq("id", m.id);

  let reply: Record<string, unknown> | undefined;
  if (m.reply_to) {
    const { data: r } = await db.from("messages").select("telegram_message_id").eq("id", m.reply_to).single();
    if (r?.telegram_message_id) reply = { message_id: r.telegram_message_id, allow_sending_without_reply: true };
  }

  let res: TgResult;
  if (m.type === "text") {
    res = await tg("sendMessage", { chat_id, text: m.text, reply_parameters: reply });
  } else {
    const { data: blob, error } = await db.storage.from("files").download(m.file_path!);
    if (error || !blob) {
      res = { ok: false, description: "Файл не найден в хранилище" };
    } else {
      const fd = new FormData();
      fd.append("chat_id", String(chat_id));
      // Голосовые: sendVoice принимает OGG/Opus, MP3, M4A; остальное (webm) — документом
      const name = (m.file_name || "file").toLowerCase();
      const voiceOk = m.type === "voice" && /\.(ogg|oga|opus|mp3|m4a)$/.test(name);
      const [method, field] =
        m.type === "photo" ? ["sendPhoto", "photo"] : voiceOk ? ["sendVoice", "voice"] : ["sendDocument", "document"];
      fd.append(field, blob, m.file_name || "file");
      if (m.text) fd.append("caption", m.text);
      if (reply) fd.append("reply_parameters", JSON.stringify(reply));
      res = await tg(method, fd);
    }
  }

  if (res.ok) {
    await db
      .from("messages")
      .update({ status: "sent", error: null, telegram_message_id: res.result?.message_id ?? null })
      .eq("id", m.id);
    await db
      .from("dialogs")
      .update({
        last_message_text: preview(m),
        last_message_at: new Date().toISOString(),
        waiting_reply: false,
        bot_blocked: false,
      })
      .eq("id", m.dialog_id);
    return { ok: true };
  }

  const err = res.description === "Файл не найден в хранилище" ? res.description : humanizeTgError(res);
  await db.from("messages").update({ status: "error", error: err }).eq("id", m.id);
  if (res.error_code === 403) await db.from("dialogs").update({ bot_blocked: true }).eq("id", m.dialog_id);
  return { ok: false, error: err };
}
