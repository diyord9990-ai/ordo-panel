import { createClient } from "@supabase/supabase-js";

// Клиент для браузера: anon/publishable ключ + сессия сотрудника.
// Запасные значения нужны только чтобы сборка не падала без .env.
export const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL || "http://localhost:54321",
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "missing-anon-key"
);
