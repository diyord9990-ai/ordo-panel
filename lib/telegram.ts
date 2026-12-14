/* eslint-disable @typescript-eslint/no-explicit-any */

export type TgResult = {
  ok: boolean;
  result?: any;
  error_code?: number;
  description?: string;
};

// Лимиты Bot API
export const LIMITS = {
  photo: 10 * 1024 * 1024, // отправка фото
  document: 50 * 1024 * 1024, // отправка остальных файлов
  download: 20 * 1024 * 1024, // скачивание файлов клиента через getFile
};

const base = () => `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}`;

export async function tg(method: string, body: Record<string, unknown> | FormData): Promise<TgResult> {
  const isForm = body instanceof FormData;
  try {
    const res = await fetch(`${base()}/${method}`, {
      method: "POST",
      headers: isForm ? undefined : { "Content-Type": "application/json" },
      body: isForm ? body : JSON.stringify(body),
    });
    return (await res.json().catch(() => ({ ok: false, error_code: res.status, description: `HTTP ${res.status}` }))) as TgResult;
  } catch {
    return { ok: false, error_code: 0, description: "Нет связи с Telegram" };
  }
}

export async function downloadTgFile(fileId: string) {
  const r = await tg("getFile", { file_id: fileId });
  if (!r.ok) throw new Error(r.description || "getFile failed");
  const filePath = r.result.file_path as string;
  const res = await fetch(`https://api.telegram.org/file/bot${process.env.TELEGRAM_BOT_TOKEN}/${filePath}`);
  if (!res.ok) throw new Error(`download failed ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

// Имя файла для ключа в Storage: только латиница/цифры, иначе Storage отклоняет ключ.
export const safeName = (n: string) => n.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80) || "file";

// Понятный текст для типовых ошибок Telegram
export function humanizeTgError(r: TgResult): string {
  const d = r.description || "";
  if (r.error_code === 403) return "Клиент заблокировал бота — сообщение не доставлено";
  if (r.error_code === 0) return "Нет связи с Telegram — попробуйте повторить";
  if (r.error_code === 429) return "Telegram просит подождать (слишком много сообщений) — повторите через минуту";
  if (/too big|too large/i.test(d)) return "Файл слишком большой для Telegram";
  if (/message to be replied not found/i.test(d)) return "Сообщение, на которое вы отвечаете, удалено";
  if (/chat not found/i.test(d)) return "Чат с клиентом не найден";
  return `Ошибка Telegram: ${d || "неизвестная"}`;
}
