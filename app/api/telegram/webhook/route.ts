/* eslint-disable @typescript-eslint/no-explicit-any */
import { admin } from "@/lib/supabaseAdmin";
import { downloadTgFile, LIMITS, safeName } from "@/lib/telegram";
import { preview } from "@/lib/deliver";

export const maxDuration = 60;

// Telegram → сюда. Проверяем секрет, сохраняем сообщение, всегда отвечаем 200,
// чтобы Telegram не повторял доставку бесконечно.
export async function POST(req: Request) {
  if (req.headers.get("x-telegram-bot-api-secret-token") !== process.env.TELEGRAM_WEBHOOK_SECRET) {
    return new Response("forbidden", { status: 401 });
  }
  const update = await req.json().catch(() => null);
  try {
    if (update) await handle(update);
  } catch (e) {
    console.error("webhook error", e);
  }
  return Response.json({ ok: true });
}

async function handle(u: any) {
  const db = admin();
  const edited = u.edited_message;
  const msg = u.message ?? edited;
  if (!msg || msg.chat?.type !== "private") return;

  const chatId = msg.chat.id;
  const name =
    [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(" ") || msg.from?.username || "Клиент";

  // Диалог: найти или создать (уникальность по telegram_chat_id)
  let { data: dialog } = await db.from("dialogs").select("*").eq("telegram_chat_id", chatId).maybeSingle();
  if (!dialog) {
    const ins = await db.from("dialogs").insert({ telegram_chat_id: chatId, client_name: name }).select().single();
    dialog = ins.error
      ? (await db.from("dialogs").select("*").eq("telegram_chat_id", chatId).single()).data
      : ins.data;
  }
  if (!dialog) return;

  // Клиент отредактировал сообщение
  if (edited) {
    await db
      .from("messages")
      .update({ text: msg.text ?? msg.caption ?? null, edited: true })
      .eq("dialog_id", dialog.id)
      .eq("telegram_message_id", msg.message_id)
      .eq("direction", "in");
    return;
  }

  // Защита от дублей (Telegram повторяет доставку) — до скачивания файла
  const { data: exists } = await db
    .from("messages")
    .select("id")
    .eq("dialog_id", dialog.id)
    .eq("telegram_message_id", msg.message_id)
    .eq("direction", "in")
    .maybeSingle();
  if (exists) return;

  let type = "text";
  let text: string | null = msg.text ?? msg.caption ?? null;
  let fileId: string | null = null;
  let fileSize = 0;
  let fileName: string | null = null;
  let mime = "application/octet-stream";

  if (msg.photo?.length) {
    const p = msg.photo[msg.photo.length - 1];
    type = "photo"; fileId = p.file_id; fileSize = p.file_size ?? 0;
    fileName = `photo_${msg.message_id}.jpg`; mime = "image/jpeg";
  } else if (msg.document) {
    type = "document"; fileId = msg.document.file_id; fileSize = msg.document.file_size ?? 0;
    fileName = msg.document.file_name ?? "file"; mime = msg.document.mime_type ?? mime;
  } else if (msg.voice) {
    type = "voice"; fileId = msg.voice.file_id; fileSize = msg.voice.file_size ?? 0;
    fileName = `voice_${msg.message_id}.ogg`; mime = "audio/ogg";
  } else if (msg.video || msg.audio || msg.video_note) {
    const v = msg.video ?? msg.audio ?? msg.video_note;
    type = "document"; fileId = v.file_id; fileSize = v.file_size ?? 0;
    fileName = v.file_name ?? `media_${msg.message_id}`; mime = v.mime_type ?? mime;
  } else if (msg.sticker) {
    text = `${msg.sticker.emoji ?? ""} (стикер)`.trim();
  } else if (!text) {
    text = "(сообщение этого типа пока не поддерживается)";
  }

  let filePath: string | null = null;
  if (fileId) {
    if (fileSize > LIMITS.download) {
      text = `${text ? text + "\n" : ""}⚠️ Клиент прислал файл «${fileName}» больше 20 МБ — Telegram не даёт боту его скачать. Попросите прислать меньше.`;
      type = "text";
    } else {
      try {
        const bytes = await downloadTgFile(fileId);
        const path = `${dialog.id}/in_${msg.message_id}_${safeName(fileName!)}`;
        const up = await db.storage.from("files").upload(path, bytes, { contentType: mime, upsert: true });
        if (up.error) throw up.error;
        filePath = path;
      } catch (e) {
        console.error("file save error", e);
        text = `${text ? text + "\n" : ""}⚠️ Не удалось сохранить файл «${fileName}»`;
        type = "text";
      }
    }
  }

  const row = {
    dialog_id: dialog.id,
    telegram_message_id: msg.message_id,
    direction: "in",
    type,
    text,
    file_path: filePath,
    file_name: filePath ? fileName : null,
    status: "sent",
  };
  const { error } = await db.from("messages").insert(row);
  if (error) {
    if (error.code === "23505") return; // дубль, уже сохранён параллельным запросом
    throw error;
  }

  // Обновить диалог: непрочитанные, ждёт ответа, вернуть из закрытых
  await db
    .from("dialogs")
    .update({
      client_name: name,
      last_message_text: preview(row),
      last_message_at: new Date().toISOString(),
      unread_count: (dialog.unread_count ?? 0) + 1,
      waiting_reply: true,
      status: "open",
      bot_blocked: false,
    })
    .eq("id", dialog.id);
}
