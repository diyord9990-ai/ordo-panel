import { admin } from "@/lib/supabaseAdmin";
import { requireUser } from "@/lib/auth";
import { deliver } from "@/lib/deliver";

export const maxDuration = 60;

// Пересылка сообщения в другой диалог (пункт 27): копия текста/файла уходит другому клиенту
export async function POST(req: Request) {
  const user = await requireUser(req);
  if (!user) return Response.json({ error: "Сессия истекла — войдите снова" }, { status: 401 });
  const body = await req.json().catch(() => null);
  const id = Number(body?.message_id);
  const target = Number(body?.target_dialog_id);
  if (!id || !target) return Response.json({ error: "Не выбран диалог" }, { status: 400 });

  const db = admin();
  const { data: m } = await db.from("messages").select("*").eq("id", id).single();
  if (!m || m.type === "note" || m.deleted) return Response.json({ error: "Это сообщение нельзя переслать" }, { status: 400 });
  const { data: d } = await db.from("dialogs").select("id").eq("id", target).maybeSingle();
  if (!d) return Response.json({ error: "Диалог не найден" }, { status: 404 });

  const { data: row, error } = await db
    .from("messages")
    .insert({
      dialog_id: target,
      direction: "out",
      type: m.type,
      text: m.text,
      file_path: m.file_path,
      file_name: m.file_name,
      author_id: user.id,
      status: "sending",
    })
    .select("id")
    .single();
  if (error) return Response.json({ error: error.message }, { status: 500 });
  const r = await deliver(row.id);
  return Response.json(r, { status: r.ok ? 200 : 502 });
}
