import { admin } from "@/lib/supabaseAdmin";
import { requireUser } from "@/lib/auth";
import { deliver } from "@/lib/deliver";
import { LIMITS } from "@/lib/telegram";

export const maxDuration = 60;

type UploadedFile = { path: string; name: string; size: number; photo: boolean; voice?: boolean };

const bad = (error: string, status = 400) => Response.json({ error }, { status });

// Файлы браузер сам загружает в Supabase Storage (у Vercel лимит тела запроса 4,5 МБ),
// сюда приходят только пути. Сервер пишет сообщения в БД и отправляет их в Telegram.
export async function POST(req: Request) {
  const user = await requireUser(req);
  if (!user) return bad("Сессия истекла — войдите снова", 401);

  const body = await req.json().catch(() => null);
  const dialogId = Number(body?.dialog_id);
  const text = String(body?.text ?? "").trim();
  const replyTo = body?.reply_to ? Number(body.reply_to) : null;
  const files: UploadedFile[] = Array.isArray(body?.files) ? body.files : [];

  if (!dialogId) return bad("Не выбран диалог");
  if (!text && files.length === 0) return bad("Пустое сообщение");
  if (text.length > 4096) return bad("Текст длиннее 4096 символов — это лимит Telegram");
  if (files.length > 10) return bad("Не больше 10 файлов за раз");
  for (const f of files) {
    const limit = f.photo ? LIMITS.photo : LIMITS.document;
    if (f.size > limit) return bad(`Файл «${f.name}» больше ${f.photo ? 10 : 50} МБ — Telegram его не примет`);
    if (!String(f.path).startsWith(`${dialogId}/`)) return bad("Неверный путь файла");
  }

  const db = admin();
  const { data: dialog } = await db.from("dialogs").select("id").eq("id", dialogId).maybeSingle();
  if (!dialog) return bad("Диалог не найден", 404);

  // Текст идёт подписью к первому файлу, если влезает в лимит подписи (1024)
  const asCaption = !!text && files.length > 0 && text.length <= 1024;
  const rows: Record<string, unknown>[] = [];
  if (text && !asCaption) rows.push({ type: "text", text });
  files.forEach((f, i) =>
    rows.push({
      type: f.photo ? "photo" : f.voice ? "voice" : "document",
      text: asCaption && i === 0 ? text : null,
      file_path: f.path,
      file_name: f.name,
    })
  );

  const ids: number[] = [];
  for (const [i, r] of rows.entries()) {
    const { data, error } = await db
      .from("messages")
      .insert({
        ...r,
        dialog_id: dialogId,
        direction: "out",
        author_id: user.id,
        status: "sending",
        reply_to: i === 0 ? replyTo : null,
      })
      .select("id")
      .single();
    if (error) return bad(`Не удалось сохранить сообщение: ${error.message}`, 500);
    ids.push(data.id);
  }

  const results = [];
  for (const id of ids) results.push({ id, ...(await deliver(id)) });
  return Response.json({ results });
}
