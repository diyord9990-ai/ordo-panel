import { admin } from "./supabaseAdmin";

// Проверяет токен сотрудника из заголовка Authorization: Bearer <token>.
export async function requireUser(req: Request) {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const { data, error } = await admin().auth.getUser(token);
  if (error) return null;
  return data.user ?? null;
}
