import { requireUser } from "@/lib/auth";
import { deliver } from "@/lib/deliver";

export const maxDuration = 60;

// Кнопка «Повторить» у сообщения с ошибкой
export async function POST(req: Request) {
  const user = await requireUser(req);
  if (!user) return Response.json({ error: "Сессия истекла — войдите снова" }, { status: 401 });
  const body = await req.json().catch(() => null);
  const id = Number(body?.message_id);
  if (!id) return Response.json({ error: "Нет message_id" }, { status: 400 });
  const r = await deliver(id);
  return Response.json(r, { status: r.ok ? 200 : 502 });
}
