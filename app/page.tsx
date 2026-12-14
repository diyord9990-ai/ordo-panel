"use client";
/* eslint-disable @typescript-eslint/no-explicit-any, @next/next/no-img-element */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent, UIEvent } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabaseBrowser";

type Dialog = {
  id: number;
  telegram_chat_id: number;
  client_name: string;
  assignee: string | null;
  status: "open" | "closed";
  last_message_text: string | null;
  last_message_at: string;
  unread_count: number;
  waiting_reply: boolean;
  bot_blocked: boolean;
};
type Message = {
  id: number;
  dialog_id: number;
  telegram_message_id: number | null;
  direction: "in" | "out";
  type: "text" | "photo" | "document" | "voice" | "note";
  text: string | null;
  file_path: string | null;
  file_name: string | null;
  reply_to: number | null;
  author_id: string | null;
  status: "sending" | "sent" | "error";
  error: string | null;
  edited: boolean;
  deleted: boolean;
  created_at: string;
};
type QuickReply = { id: number; title: string; body: string };
type Filter = "all" | "mine" | "unread" | "waiting" | "closed";
type Label = { id: number; name: string; color: string };
type Reminder = { id: number; dialog_id: number; remind_at: string; text: string | null };

const MSG_PAGE = 50;
const DIALOG_PAGE = 30;
const PHOTO_MAX = 10 * 1024 * 1024;
const DOC_MAX = 50 * 1024 * 1024;

const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "Все" },
  { key: "mine", label: "Мои" },
  { key: "unread", label: "Непрочитанные" },
  { key: "waiting", label: "Ждут ответа" },
  { key: "closed", label: "Закрытые" },
];

const fmtTime = (s: string) => {
  const d = new Date(s);
  const t = d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString()
    ? t
    : `${d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" })} ${t}`;
};
const safeName = (n: string) => n.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80) || "file";
const isPhoto = (f: File) => /^image\/(jpeg|png|webp)$/.test(f.type);
const mb = (b: number) => `${(b / 1024 / 1024).toFixed(1)} МБ`;
const msgPreview = (m: Message) => m.text?.slice(0, 80) || m.file_name || "вложение";
const H48 = 48 * 60 * 60 * 1000;
const EMOJI = "😀 😊 😉 😍 🙂 🤝 👍 👌 🙏 👋 ✅ ❌ ⚠️ ❗ ❓ 🔥 🎉 ❤️ 📦 🚚 💳 📞 📎 ⏰ 😔 😅 🤔 👀 💬 ✨".split(" ");
const LABEL_COLORS = ["#ef4444", "#f59e0b", "#22c55e", "#3b82f6", "#8b5cf6", "#ec4899", "#64748b"];

// Переменные в шаблонах быстрых ответов (пункт 10)
function applyVars(body: string, clientName: string, operator: string) {
  const now = new Date();
  return body
    .replaceAll("{имя}", clientName)
    .replaceAll("{оператор}", operator)
    .replaceAll("{дата}", now.toLocaleDateString("ru-RU"))
    .replaceAll("{время}", now.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }));
}

// Сжатие картинок через canvas перед отправкой (пункт 15)
async function compressImage(f: File): Promise<File> {
  if (!isPhoto(f) || f.size < 1024 * 1024) return f;
  try {
    const bmp = await createImageBitmap(f);
    const scale = Math.min(1, 2560 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob: Blob | null = await new Promise((r) => canvas.toBlob(r, "image/jpeg", 0.85));
    if (!blob || blob.size >= f.size) return f;
    return new File([blob], f.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return f;
  }
}

async function authHeaders() {
  const { data } = await supabase.auth.getSession();
  return { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token ?? ""}` };
}

// ───────────────────────── Корень ─────────────────────────
export default function Home() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setReady(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);
  if (!ready) return null;
  return session ? <Panel session={session} /> : <Login />;
}

// ───────────────────────── Вход ─────────────────────────
function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr("");
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error) setErr(error.message === "Invalid login credentials" ? "Неверный email или пароль" : error.message);
    setBusy(false);
  }
  return (
    <main className="min-h-dvh flex items-center justify-center bg-slate-100 text-slate-900">
      <form onSubmit={submit} className="bg-white p-6 rounded-xl shadow w-80 space-y-3">
        <h1 className="text-lg font-semibold">ORDO — вход для сотрудников</h1>
        <input className="w-full border rounded px-3 py-2" placeholder="Email" value={email}
          onChange={(e) => setEmail(e.target.value)} autoComplete="username" />
        <input className="w-full border rounded px-3 py-2" placeholder="Пароль" type="password" value={password}
          onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        {err && <p className="text-red-600 text-sm">{err}</p>}
        <button disabled={busy} className="w-full bg-blue-600 text-white rounded py-2 disabled:opacity-50">
          {busy ? "Вход…" : "Войти"}
        </button>
      </form>
    </main>
  );
}

// ───────────────────────── Панель ─────────────────────────
function Panel({ session }: { session: Session }) {
  const me = session.user.id;
  const [operators, setOperators] = useState<Record<string, string>>({});
  const [dialogs, setDialogs] = useState<Dialog[]>([]);
  const [hasMoreDialogs, setHasMoreDialogs] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [active, setActive] = useState<Dialog | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [hasOlder, setHasOlder] = useState(false);
  const [online, setOnline] = useState(true);
  const [rtOk, setRtOk] = useState(true);
  const [quickReplies, setQuickReplies] = useState<QuickReply[]>([]);
  const [showQR, setShowQR] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const [labels, setLabels] = useState<Label[]>([]);
  const [dialogLabels, setDialogLabels] = useState<Record<number, number[]>>({});
  const [labelFilter, setLabelFilter] = useState<number | null>(null);
  const [due, setDue] = useState<Reminder[]>([]);

  const activeRef = useRef<number | null>(null);
  const dialogsCount = useRef(0);
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wasDown = useRef(false);

  useEffect(() => {
    activeRef.current = active?.id ?? null;
  }, [active?.id]);

  const loadQR = useCallback(async () => {
    const { data } = await supabase.from("quick_replies").select("*").order("title");
    setQuickReplies((data ?? []) as QuickReply[]);
  }, []);

  // Метки (пункт 20)
  const loadLabels = useCallback(async () => {
    const [{ data: l }, { data: dl }] = await Promise.all([
      supabase.from("labels").select("*").order("name"),
      supabase.from("dialog_labels").select("dialog_id,label_id"),
    ]);
    setLabels((l ?? []) as Label[]);
    const map: Record<number, number[]> = {};
    for (const r of (dl ?? []) as { dialog_id: number; label_id: number }[]) (map[r.dialog_id] ??= []).push(r.label_id);
    setDialogLabels(map);
  }, []);
  useEffect(() => { loadLabels(); }, [loadLabels]);

  // Напоминания (пункт 24): раз в 20 секунд ищем наступившие
  useEffect(() => {
    let shown = new Set<number>();
    async function check() {
      const { data } = await supabase.from("reminders").select("id,dialog_id,remind_at,text")
        .eq("operator_id", me).eq("done", false).lte("remind_at", new Date().toISOString()).order("remind_at");
      const list = (data ?? []) as Reminder[];
      setDue(list);
      for (const r of list) {
        if (shown.has(r.id)) continue;
        shown.add(r.id);
        try {
          if ("Notification" in window && Notification.permission === "granted")
            new Notification("ORDO: напоминание", { body: r.text || "Вернуться к диалогу" });
        } catch {}
      }
    }
    check();
    const t = setInterval(check, 20000);
    return () => { clearInterval(t); shown = new Set(); };
  }, [me]);

  async function openDialogById(id: number) {
    const { data } = await supabase.from("dialogs").select("*").eq("id", id).single();
    if (data) openDialog(data as Dialog);
  }

  useEffect(() => {
    supabase.from("operators").select("id,name").then(({ data }) =>
      setOperators(Object.fromEntries((data ?? []).map((o: any) => [o.id, o.name])))
    );
    loadQR();
  }, [loadQR]);

  // Поиск с задержкой 300 мс
  useEffect(() => {
    const t = setTimeout(() => setDebounced(search), 300);
    return () => clearTimeout(t);
  }, [search]);

  const loadDialogs = useCallback(
    async (append = false) => {
      const from = append ? dialogsCount.current : 0;
      const size = append ? DIALOG_PAGE : Math.max(DIALOG_PAGE, dialogsCount.current);
      let q = supabase
        .from("dialogs")
        .select("*")
        .order("last_message_at", { ascending: false })
        .range(from, from + size - 1);
      q = filter === "closed" ? q.eq("status", "closed") : q.eq("status", "open");
      if (filter === "mine") q = q.eq("assignee", me);
      if (filter === "unread") q = q.gt("unread_count", 0);
      if (filter === "waiting") q = q.eq("waiting_reply", true);
      if (labelFilter) {
        const ids = Object.entries(dialogLabels).filter(([, ls]) => ls.includes(labelFilter)).map(([id]) => Number(id));
        q = q.in("id", ids.length ? ids : [-1]);
      }
      const s = debounced.replace(/[,()%*\\]/g, " ").trim();
      if (s) {
        const { data: hits } = await supabase.from("messages").select("dialog_id").ilike("text", `%${s}%`).limit(300);
        const ids = [...new Set((hits ?? []).map((h: any) => h.dialog_id))];
        q = q.or(ids.length ? `client_name.ilike.*${s}*,id.in.(${ids.join(",")})` : `client_name.ilike.*${s}*`);
      }
      const { data, error } = await q;
      if (error) return;
      const rows = (data ?? []) as Dialog[];
      setDialogs((prev) => {
        const next = append ? [...prev, ...rows] : rows;
        dialogsCount.current = next.length;
        return next;
      });
      setHasMoreDialogs(rows.length === size);
    },
    [filter, debounced, me, labelFilter, dialogLabels]
  );
  const loadDialogsRef = useRef(loadDialogs);
  useEffect(() => {
    loadDialogsRef.current = loadDialogs;
    dialogsCount.current = 0;
    loadDialogs();
  }, [loadDialogs]);

  const loadMessages = useCallback(async (dialogId: number, before?: string) => {
    let q = supabase
      .from("messages")
      .select("*")
      .eq("dialog_id", dialogId)
      .order("created_at", { ascending: false })
      .limit(MSG_PAGE);
    if (before) q = q.lt("created_at", before);
    const { data } = await q;
    if (activeRef.current !== dialogId) return;
    const rows = ((data ?? []) as Message[]).reverse();
    setMessages((prev) => (before ? [...rows, ...prev] : rows));
    setHasOlder(rows.length === MSG_PAGE);
  }, []);

  const markRead = (id: number) => {
    void supabase.from("dialogs").update({ unread_count: 0 }).eq("id", id).then(() => {});
  };

  function openDialog(d: Dialog) {
    activeRef.current = d.id;
    setActive(d);
    setMessages([]);
    setHasOlder(false);
    loadMessages(d.id);
    if (d.unread_count > 0) markRead(d.id);
  }

  // Realtime: новые/изменённые диалоги и сообщения
  useEffect(() => {
    const ch = supabase
      .channel("panel")
      .on("postgres_changes", { event: "*", schema: "public", table: "dialogs" }, (p: any) => {
        const d = p.new as Dialog;
        if (d?.id && d.id === activeRef.current) {
          setActive(d);
          if (d.unread_count > 0) markRead(d.id);
        }
        if (reloadTimer.current) clearTimeout(reloadTimer.current);
        reloadTimer.current = setTimeout(() => loadDialogsRef.current(), 250);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "messages" }, (p: any) => {
        const m = p.new as Message;
        if (!m?.id || m.dialog_id !== activeRef.current) return;
        setMessages((prev) => {
          const i = prev.findIndex((x) => x.id === m.id);
          if (i >= 0) {
            const c = [...prev];
            c[i] = m;
            return c;
          }
          return [...prev, m];
        });
      })
      .subscribe((status) => {
        const ok = status === "SUBSCRIBED";
        setRtOk(ok);
        if (!ok) wasDown.current = true;
        if (ok && wasDown.current) {
          // после восстановления подписки догружаем пропущенное
          wasDown.current = false;
          loadDialogsRef.current();
          if (activeRef.current) loadMessages(activeRef.current);
        }
      });
    return () => {
      supabase.removeChannel(ch);
    };
  }, [loadMessages]);

  // Пропажа интернета
  useEffect(() => {
    const on = () => {
      setOnline(true);
      loadDialogsRef.current();
      if (activeRef.current) loadMessages(activeRef.current);
    };
    const off = () => setOnline(false);
    setOnline(navigator.onLine);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, [loadMessages]);

  function onListScroll(e: UIEvent<HTMLDivElement>) {
    const el = e.currentTarget;
    if (hasMoreDialogs && el.scrollHeight - el.scrollTop - el.clientHeight < 100) {
      setHasMoreDialogs(false);
      loadDialogs(true);
    }
  }

  return (
    <div className="h-dvh flex flex-col bg-slate-100 text-slate-900">
      {(!online || !rtOk) && (
        <div className="bg-amber-400 text-center text-sm py-1">
          {!online
            ? "Нет соединения с интернетом. Сообщения не отправятся, пока связь не вернётся."
            : "Переподключение к серверу… новые сообщения появятся автоматически."}
        </div>
      )}
      <div className="flex flex-1 min-h-0">
        <aside className={`${active ? "hidden md:flex" : "flex"} w-full md:w-80 shrink-0 flex-col border-r bg-white`}>
          <div className="p-3 border-b flex items-center gap-2">
            <div className="flex-1 min-w-0">
              <div className="font-semibold truncate">{operators[me] ?? session.user.email}</div>
              <div className="text-xs text-slate-500">ORDO · обращения</div>
            </div>
            <button onClick={() => setShowStats(true)} className="text-sm px-2 py-1 rounded hover:bg-slate-100" title="Статистика">📊</button>
            <button onClick={() => setShowQR(true)} className="text-sm px-2 py-1 rounded hover:bg-slate-100" title="Быстрые ответы">⚡</button>
            <button onClick={() => supabase.auth.signOut()} className="text-sm px-2 py-1 rounded hover:bg-slate-100">Выйти</button>
          </div>
          <div className="p-2 border-b space-y-2">
            <input value={search} onChange={(e) => setSearch(e.target.value)}
              placeholder="Поиск по имени и тексту…" className="w-full border rounded px-3 py-1.5 text-sm" />
            <div className="flex flex-wrap gap-1">
              {FILTERS.map((f) => (
                <button key={f.key} onClick={() => setFilter(f.key)}
                  className={`text-xs px-2 py-1 rounded-full border ${filter === f.key ? "bg-blue-600 text-white border-blue-600" : "bg-white"}`}>
                  {f.label}
                </button>
              ))}
            </div>
            {labels.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {labels.map((l) => (
                  <button key={l.id} onClick={() => setLabelFilter(labelFilter === l.id ? null : l.id)}
                    className="text-xs px-2 py-0.5 rounded-full border"
                    style={labelFilter === l.id ? { background: l.color, color: "white", borderColor: l.color } : { borderColor: l.color, color: l.color }}>
                    {l.name}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="flex-1 overflow-y-auto" onScroll={onListScroll}>
            {dialogs.length === 0 && <div className="p-4 text-sm text-slate-500">Диалогов нет</div>}
            {dialogs.map((d) => {
              const draft = typeof window !== "undefined" && !!localStorage.getItem(`draft:${d.id}`);
              return (
                <button key={d.id} onClick={() => openDialog(d)}
                  className={`w-full text-left px-3 py-2 border-b hover:bg-slate-50 ${d.id === active?.id ? "bg-blue-50" : ""}`}>
                  <div className="flex justify-between gap-2">
                    <span className={`truncate ${d.unread_count ? "font-semibold" : "font-medium"}`}>{d.client_name}</span>
                    <span className="text-xs text-slate-500 shrink-0">{fmtTime(d.last_message_at)}</span>
                  </div>
                  <div className="flex justify-between gap-2 items-center">
                    <span className="text-sm text-slate-600 truncate">
                      {draft && <span className="text-red-600">Черновик · </span>}
                      {d.last_message_text ?? ""}
                    </span>
                    {d.unread_count > 0 && (
                      <span className="bg-blue-600 text-white text-xs rounded-full px-2 shrink-0">{d.unread_count}</span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {d.assignee ? `👤 ${d.assignee === me ? "вы" : operators[d.assignee] ?? "сотрудник"}` : "свободен"}
                    {d.waiting_reply && d.status === "open" ? " · ждёт ответа" : ""}
                    {d.bot_blocked ? " · бот заблокирован" : ""}
                  </div>
                  {(dialogLabels[d.id]?.length ?? 0) > 0 && (
                    <div className="flex flex-wrap gap-1 mt-0.5">
                      {dialogLabels[d.id].map((lid) => {
                        const l = labels.find((x) => x.id === lid);
                        return l ? <span key={lid} className="text-[10px] px-1.5 rounded-full text-white" style={{ background: l.color }}>{l.name}</span> : null;
                      })}
                    </div>
                  )}
                </button>
              );
            })}
            {hasMoreDialogs && (
              <button onClick={() => loadDialogs(true)} className="w-full py-2 text-sm text-blue-600">Показать ещё</button>
            )}
          </div>
        </aside>

        <section className={`${active ? "flex" : "hidden md:flex"} flex-1 min-w-0 flex-col`}>
          {active ? (
            <Chat
              key={active.id}
              dialog={active}
              me={me}
              operators={operators}
              messages={messages}
              hasOlder={hasOlder}
              onLoadOlder={(before) => loadMessages(active.id, before)}
              quickReplies={quickReplies}
              online={online}
              onBack={() => setActive(null)}
              labels={labels}
              dialogLabelIds={dialogLabels[active.id] ?? []}
              onLabelsChanged={loadLabels}
              dialogs={dialogs}
            />
          ) : (
            <div className="m-auto text-slate-500">Выберите диалог слева</div>
          )}
        </section>
      </div>
      {showQR && <QuickRepliesModal items={quickReplies} onClose={() => setShowQR(false)} onChange={loadQR} />}
      {showStats && <StatsModal operators={operators} onClose={() => setShowStats(false)} />}
      {due.length > 0 && (
        <div className="fixed bottom-3 right-3 z-20 space-y-2 w-80">
          {due.map((r) => (
            <div key={r.id} className="bg-white border-l-4 border-amber-500 shadow-lg rounded p-3 text-sm">
              <div className="font-semibold">⏰ Напоминание</div>
              <div className="text-slate-700">{r.text || "Вернуться к диалогу"}</div>
              <div className="flex gap-3 mt-2">
                <button className="text-blue-600 underline" onClick={() => openDialogById(r.dialog_id)}>Открыть диалог</button>
                <button className="text-slate-600 underline" onClick={async () => {
                  await supabase.from("reminders").update({ done: true }).eq("id", r.id);
                  setDue((d) => d.filter((x) => x.id !== r.id));
                }}>Готово</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ───────────────────────── Чат ─────────────────────────
function Chat(props: {
  dialog: Dialog;
  me: string;
  operators: Record<string, string>;
  messages: Message[];
  hasOlder: boolean;
  onLoadOlder: (before: string) => void;
  quickReplies: QuickReply[];
  online: boolean;
  onBack: () => void;
  labels: Label[];
  dialogLabelIds: number[];
  onLabelsChanged: () => void;
  dialogs: Dialog[];
}) {
  const { dialog, me, operators, messages, hasOlder, onLoadOlder, quickReplies, online, onBack } = props;
  const { labels, dialogLabelIds, onLabelsChanged, dialogs } = props;
  const [panel, setPanel] = useState<null | "labels" | "remind" | "gallery" | "emoji">(null);
  const [forwardMsg, setForwardMsg] = useState<Message | null>(null);
  const [recording, setRecording] = useState(false);
  const recRef = useRef<MediaRecorder | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(() =>
    typeof window !== "undefined" ? localStorage.getItem(`draft:${dialog.id}`) ?? "" : ""
  );
  const [files, setFiles] = useState<File[]>([]);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [noteMode, setNoteMode] = useState(false);
  const [err, setErr] = useState("");
  const [sending, setSending] = useState(false);
  const [drag, setDrag] = useState(false);
  const [qrIndex, setQrIndex] = useState(0);
  const pickQR = (body: string) => setText(applyVars(body, dialog.client_name, operators[me] ?? ""));
  const loadingOlder = useRef(false);
  const prevOffset = useRef<number | null>(null);
  const stickBottom = useRef(true);

  // Черновик (пункт 9)
  useEffect(() => {
    if (text) localStorage.setItem(`draft:${dialog.id}`, text);
    else localStorage.removeItem(`draft:${dialog.id}`);
  }, [text, dialog.id]);

  // Прокрутка: внизу по умолчанию, при подгрузке старых — сохраняем позицию
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (prevOffset.current != null) {
      el.scrollTop = el.scrollHeight - prevOffset.current;
      prevOffset.current = null;
      loadingOlder.current = false;
    } else if (stickBottom.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages]);

  function onScroll() {
    const el = listRef.current!;
    stickBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (el.scrollTop < 60 && hasOlder && !loadingOlder.current && messages.length) {
      loadingOlder.current = true;
      prevOffset.current = el.scrollHeight - el.scrollTop;
      onLoadOlder(messages[0].created_at);
    }
  }

  // Быстрые ответы через «/» (пункты 6–7)
  const slash = text.startsWith("/") && !text.includes("\n");
  const matches = slash
    ? quickReplies.filter((q) => q.title.toLowerCase().includes(text.slice(1).toLowerCase())).slice(0, 8)
    : [];

  function addFiles(list: FileList | File[]) {
    const arr = Array.from(list);
    const ok: File[] = [];
    const problems: string[] = [];
    for (const f of arr) {
      const limit = isPhoto(f) ? PHOTO_MAX : DOC_MAX;
      if (f.size > limit) problems.push(`«${f.name}» — ${mb(f.size)}, лимит Telegram ${isPhoto(f) ? 10 : 50} МБ`);
      else ok.push(f);
    }
    const next = [...files, ...ok].slice(0, 10);
    if (files.length + ok.length > 10) problems.push("Можно прикрепить не больше 10 файлов");
    setFiles(next);
    setErr(problems.length ? `Не прикреплено: ${problems.join("; ")}` : "");
  }

  async function send() {
    const body = text.trim();
    if (sending || (!body && files.length === 0)) return;
    if (!online) {
      setErr("Нет соединения — сообщение не отправлено. Текст сохранён, отправьте, когда связь вернётся.");
      return;
    }
    setSending(true);
    setErr("");
    try {
      if (noteMode) {
        if (files.length) throw new Error("К заметке нельзя прикрепить файл");
        const { error } = await supabase.from("messages").insert({
          dialog_id: dialog.id, direction: "out", type: "note", text: body, author_id: me, status: "sent",
        });
        if (error) throw new Error(error.message);
      } else {
        const uploaded = await uploadFiles(files);
        const res = await fetch("/api/send", {
          method: "POST",
          headers: await authHeaders(),
          body: JSON.stringify({ dialog_id: dialog.id, text: body, reply_to: replyTo?.id ?? null, files: uploaded }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `Ошибка сервера (${res.status})`);
      }
      setText("");
      setFiles([]);
      setReplyTo(null);
      stickBottom.current = true;
    } catch (e: any) {
      setErr(
        e?.message === "Failed to fetch" || e?.message === "Load failed"
          ? "Нет связи с сервером — сообщение не отправлено. Попробуйте ещё раз."
          : e?.message ?? "Ошибка отправки"
      );
    } finally {
      setSending(false);
      taRef.current?.focus();
    }
  }

  async function uploadFiles(list: File[], voice = false) {
    const uploaded = [];
    for (const [i, orig] of list.entries()) {
      const f = voice ? orig : await compressImage(orig);
      const path = `${dialog.id}/out_${Date.now()}_${i}_${safeName(f.name)}`;
      const { error } = await supabase.storage
        .from("files")
        .upload(path, f, { contentType: f.type || "application/octet-stream" });
      if (error) throw new Error(`Не удалось загрузить «${f.name}»: ${error.message}`);
      uploaded.push({ path, name: f.name, size: f.size, photo: !voice && isPhoto(f), voice });
    }
    return uploaded;
  }

  // Голосовые (пункт 16): запись в браузере
  async function toggleRecord() {
    if (recording) { recRef.current?.stop(); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = ["audio/ogg;codecs=opus", "audio/mp4", "audio/webm;codecs=opus", "audio/webm"].find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => chunks.push(e.data);
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setRecording(false);
        const type = rec.mimeType || mime || "audio/webm";
        const ext = type.includes("ogg") ? "ogg" : type.includes("mp4") ? "m4a" : "webm";
        const file = new File(chunks, `voice_${Date.now()}.${ext}`, { type: type.split(";")[0] });
        if (file.size < 1000) return;
        setSending(true); setErr("");
        try {
          const up = await uploadFiles([file], true);
          const res = await fetch("/api/send", { method: "POST", headers: await authHeaders(),
            body: JSON.stringify({ dialog_id: dialog.id, text: "", files: up }) });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.error || "Ошибка отправки голосового");
        } catch (e: any) { setErr(e?.message ?? "Ошибка"); } finally { setSending(false); }
      };
      recRef.current = rec;
      rec.start();
      setRecording(true);
    } catch {
      setErr("Нет доступа к микрофону — разрешите его в настройках браузера");
    }
  }

  function insertEmoji(em: string) {
    const ta = taRef.current;
    const start = ta?.selectionStart ?? text.length;
    const end = ta?.selectionEnd ?? text.length;
    setText(text.slice(0, start) + em + text.slice(end));
    requestAnimationFrame(() => { ta?.focus(); ta?.setSelectionRange(start + em.length, start + em.length); });
  }

  async function editMsg(m: Message) {
    const t = window.prompt("Изменить сообщение", m.text ?? "");
    if (t == null || !t.trim() || t === m.text) return;
    const r = await fetch("/api/message", { method: "PATCH", headers: await authHeaders(), body: JSON.stringify({ message_id: m.id, text: t }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) setErr(d.error || "Не удалось изменить");
  }
  async function deleteMsg(m: Message) {
    if (!confirm(m.type === "note" ? "Удалить заметку?" : "Удалить сообщение у клиента в Telegram?")) return;
    const r = await fetch("/api/message", { method: "DELETE", headers: await authHeaders(), body: JSON.stringify({ message_id: m.id }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) setErr(d.error || "Не удалось удалить");
  }

  async function retry(id: number) {
    try {
      const r = await fetch("/api/retry", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ message_id: id }) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) setErr(data.error || "Повтор не удался");
    } catch {
      setErr("Нет связи с сервером — повторите позже");
    }
  }

  async function take() {
    const { data, error } = await supabase.rpc("take_dialog", { p_dialog: dialog.id });
    if (error) setErr(error.message);
    else if (!data || (data as any[]).length === 0) setErr("Диалог уже взял другой сотрудник");
  }
  async function release() {
    await supabase.from("dialogs").update({ assignee: null }).eq("id", dialog.id).eq("assignee", me);
  }
  async function toggleClose() {
    await supabase.from("dialogs").update({ status: dialog.status === "open" ? "closed" : "open" }).eq("id", dialog.id);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (matches.length) {
      if (e.key === "ArrowDown") { e.preventDefault(); setQrIndex((i) => (i + 1) % matches.length); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); setQrIndex((i) => (i - 1 + matches.length) % matches.length); return; }
      if (e.key === "Enter") { e.preventDefault(); pickQR(matches[Math.min(qrIndex, matches.length - 1)].body); return; }
      if (e.key === "Escape") { setText(""); return; }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  }

  return (
    <div className="flex flex-col flex-1 min-h-0">
      <header className="bg-white border-b px-3 py-2 flex items-center gap-2 flex-wrap">
        <button className="md:hidden px-2" onClick={onBack}>←</button>
        <div className="flex-1 min-w-0">
          <div className="font-semibold truncate">{dialog.client_name}</div>
          <div className="text-xs text-slate-500">
            {dialog.assignee
              ? dialog.assignee === me ? "В работе у вас" : `В работе у: ${operators[dialog.assignee] ?? "сотрудник"}`
              : "Никто не взял"}
            {dialog.status === "closed" && " · закрыт"}
          </div>
        </div>
        {!dialog.assignee && <button onClick={take} className="text-sm px-3 py-1 rounded bg-green-600 text-white">Взять</button>}
        {dialog.assignee === me && <button onClick={release} className="text-sm px-3 py-1 rounded border">Снять с себя</button>}
        <button onClick={() => setPanel(panel === "labels" ? null : "labels")} className="text-sm px-2 py-1 rounded border" title="Метки">🏷</button>
        <button onClick={() => setPanel(panel === "remind" ? null : "remind")} className="text-sm px-2 py-1 rounded border" title="Напомнить">⏰</button>
        <button onClick={() => setPanel(panel === "gallery" ? null : "gallery")} className="text-sm px-2 py-1 rounded border" title="Файлы диалога">🖼</button>
        <button onClick={toggleClose} className="text-sm px-3 py-1 rounded border">
          {dialog.status === "open" ? "Закрыть" : "Открыть"}
        </button>
        {dialogLabelIds.length > 0 && (
          <div className="w-full flex flex-wrap gap-1">
            {dialogLabelIds.map((lid) => {
              const l = labels.find((x) => x.id === lid);
              return l ? <span key={lid} className="text-[11px] px-2 rounded-full text-white" style={{ background: l.color }}>{l.name}</span> : null;
            })}
          </div>
        )}
      </header>
      {panel === "labels" && <LabelsPanel dialogId={dialog.id} labels={labels} selected={dialogLabelIds} onChanged={onLabelsChanged} />}
      {panel === "remind" && <RemindPanel dialogId={dialog.id} me={me} onDone={() => setPanel(null)} />}
      {panel === "gallery" && <GalleryModal dialogId={dialog.id} onClose={() => setPanel(null)} />}
      {forwardMsg && (
        <ForwardModal msg={forwardMsg} dialogs={dialogs.filter((d) => d.id !== dialog.id)} onClose={() => setForwardMsg(null)}
          onError={setErr} />
      )}
      {dialog.bot_blocked && (
        <div className="bg-red-100 text-red-800 text-sm px-3 py-1">
          Клиент заблокировал бота — сообщения не доставляются, пока он не напишет снова.
        </div>
      )}

      <div className="flex-1 min-h-0 flex flex-col relative"
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={(e) => { if (e.currentTarget === e.target) setDrag(false); }}
        onDrop={(e) => { e.preventDefault(); setDrag(false); if (!noteMode) addFiles(e.dataTransfer.files); }}>
        <div ref={listRef} onScroll={onScroll} className="flex-1 overflow-y-auto p-3 space-y-2">
          {hasOlder && <div className="text-center text-xs text-slate-400">Прокрутите вверх для истории…</div>}
          {messages.map((m) => (
            <Bubble key={m.id} m={m} all={messages} operators={operators} me={me} onReply={setReplyTo} onRetry={retry}
              onEdit={editMsg} onDelete={deleteMsg} onForward={setForwardMsg} />
          ))}
        </div>
        {drag && (
          <div className="absolute inset-0 bg-blue-500/10 border-4 border-dashed border-blue-400 flex items-center justify-center text-blue-700 font-semibold pointer-events-none">
            Отпустите файлы, чтобы прикрепить
          </div>
        )}

        <div className="border-t bg-white p-2 space-y-2">
          {err && (
            <div className="text-sm text-red-700 bg-red-50 rounded px-2 py-1 flex justify-between gap-2">
              <span>{err}</span><button onClick={() => setErr("")}>×</button>
            </div>
          )}
          {replyTo && (
            <div className="text-xs bg-slate-100 rounded px-2 py-1 flex justify-between gap-2">
              <span className="truncate">↩ Ответ на: {msgPreview(replyTo)}</span>
              <button onClick={() => setReplyTo(null)}>×</button>
            </div>
          )}
          {files.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {files.map((f, i) => (
                <FileChip key={`${f.name}-${i}`} f={f} onRemove={() => setFiles(files.filter((_, j) => j !== i))} />
              ))}
            </div>
          )}
          {panel === "emoji" && (
            <div className="flex flex-wrap gap-1 border rounded p-2 bg-white">
              {EMOJI.map((em) => (
                <button key={em} onMouseDown={(e) => { e.preventDefault(); insertEmoji(em); }} className="text-xl hover:bg-slate-100 rounded px-1">{em}</button>
              ))}
            </div>
          )}
          {matches.length > 0 && (
            <div className="border rounded bg-white shadow text-sm max-h-48 overflow-y-auto">
              {matches.map((q, i) => (
                <button key={q.id} onMouseDown={(e) => { e.preventDefault(); pickQR(q.body); }}
                  className={`block w-full text-left px-3 py-1.5 ${i === qrIndex ? "bg-blue-50" : ""}`}>
                  <b>{q.title}</b> <span className="text-slate-500">— {q.body.slice(0, 60)}</span>
                </button>
              ))}
            </div>
          )}
          <div className="flex gap-1 items-end">
            {!noteMode && (
              <label className="cursor-pointer px-2 py-2 text-xl" title="Прикрепить файлы">
                📎
                <input type="file" multiple hidden onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }} />
              </label>
            )}
            <button onClick={() => { setText("/"); taRef.current?.focus(); }} title="Быстрые ответы" className="px-2 py-2 text-xl">⚡</button>
            <button onClick={() => setPanel(panel === "emoji" ? null : "emoji")} title="Эмодзи" className="px-2 py-2 text-xl">😊</button>
            {!noteMode && (
              <button onClick={toggleRecord} disabled={sending && !recording} title={recording ? "Остановить и отправить" : "Записать голосовое"}
                className={`px-2 py-2 text-xl rounded ${recording ? "bg-red-100 animate-pulse" : ""}`}>{recording ? "⏹" : "🎤"}</button>
            )}
            <textarea ref={taRef} rows={2} value={text}
              onChange={(e) => { setText(e.target.value); setQrIndex(0); }}
              onKeyDown={onKeyDown}
              onPaste={(e) => { if (!noteMode && e.clipboardData.files.length) { e.preventDefault(); addFiles(e.clipboardData.files); } }}
              placeholder={noteMode ? "Заметка для коллег (клиент не увидит)…" : "Сообщение… Enter — отправить, Shift+Enter — новая строка, / — быстрые ответы"}
              className={`flex-1 resize-none border rounded-lg px-3 py-2 max-h-40 text-sm ${noteMode ? "bg-yellow-50" : ""}`} />
            <button onClick={send} disabled={sending}
              className={`${noteMode ? "bg-yellow-500" : "bg-blue-600"} text-white rounded-lg px-4 py-2 disabled:opacity-50`}>
              {sending ? "…" : noteMode ? "Заметка" : "Отправить"}
            </button>
          </div>
          <label className="text-xs flex items-center gap-1 text-slate-600">
            <input type="checkbox" checked={noteMode} onChange={(e) => { setNoteMode(e.target.checked); setFiles([]); }} />
            Внутренняя заметка (не уходит клиенту)
          </label>
        </div>
      </div>
    </div>
  );
}

// ───────────────────────── Сообщение ─────────────────────────
function Bubble({ m, all, operators, me, onReply, onRetry, onEdit, onDelete, onForward }: {
  m: Message; all: Message[]; operators: Record<string, string>; me: string;
  onReply: (m: Message) => void; onRetry: (id: number) => void;
  onEdit: (m: Message) => void; onDelete: (m: Message) => void; onForward: (m: Message) => void;
}) {
  if (m.deleted) {
    return (
      <div className={`flex ${m.direction === "out" ? "justify-end" : "justify-start"}`}>
        <div className="text-xs italic text-slate-400 px-3 py-1">Сообщение удалено · {fmtTime(m.created_at)}</div>
      </div>
    );
  }
  const canDelete = m.type === "note" || Date.now() - new Date(m.created_at).getTime() < H48;
  const own = m.direction === "out" && m.author_id === me; // менять можно только свои сообщения
  const mine = m.direction === "out";
  const note = m.type === "note";
  const replied = m.reply_to ? all.find((x) => x.id === m.reply_to) : null;
  const color = note ? "bg-yellow-100 border border-yellow-300" : mine ? "bg-blue-600 text-white" : "bg-white";
  const sub = mine && !note ? "text-blue-100" : "text-slate-500";
  return (
    <div className={`flex ${mine ? "justify-end" : "justify-start"}`}>
      <div className={`max-w-[80%] md:max-w-[65%] rounded-2xl px-3 py-2 shadow-sm ${color}`}>
        {note && <div className="text-xs font-semibold text-yellow-800 mb-1">📝 Заметка (клиент не видит)</div>}
        {replied && <div className="text-xs border-l-2 pl-2 mb-1 opacity-80 truncate">{msgPreview(replied)}</div>}
        {m.file_path && <FileView m={m} />}
        {m.text && <div className="whitespace-pre-wrap break-words text-sm">{m.text}</div>}
        <div className={`text-[11px] mt-1 flex flex-wrap gap-x-2 items-center ${sub}`}>
          {mine && <span>{operators[m.author_id ?? ""] ?? "Сотрудник"}</span>}
          <span>{fmtTime(m.created_at)}</span>
          {m.edited && <span>изменено</span>}
          {mine && !note && (
            <span>{m.status === "sending" ? "⏳ отправляется" : m.status === "sent" ? "✓ отправлено" : "⚠️ ошибка"}</span>
          )}
          {m.direction === "in" && <button onClick={() => onReply(m)} className="underline">Ответить</button>}
          {m.type !== "note" && <button onClick={() => onForward(m)} className="underline">Переслать</button>}
          {own && m.text != null && m.status === "sent" && <button onClick={() => onEdit(m)} className="underline">Изменить</button>}
          {own && canDelete && m.status !== "sending" && <button onClick={() => onDelete(m)} className="underline">Удалить</button>}
        </div>
        {m.status === "error" && (
          <div className="mt-1 text-xs bg-red-100 text-red-700 rounded px-2 py-1">
            {m.error}{" "}
            <button className="underline font-semibold" onClick={() => onRetry(m.id)}>Повторить</button>
          </div>
        )}
      </div>
    </div>
  );
}

function FileView({ m }: { m: Message }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    supabase.storage.from("files").createSignedUrl(m.file_path!, 3600).then(({ data }) => {
      if (alive) setUrl(data?.signedUrl ?? null);
    });
    return () => { alive = false; };
  }, [m.file_path]);
  if (!url) return <div className="text-xs opacity-70 mb-1">Загрузка файла…</div>;
  if (m.type === "photo")
    return (
      <a href={url} target="_blank" rel="noreferrer">
        <img src={url} alt={m.file_name ?? "фото"} className="rounded-lg max-h-64 mb-1" />
      </a>
    );
  if (m.type === "voice") return <audio controls src={url} className="mb-1 max-w-[260px]" />;
  return (
    <a href={url} target="_blank" rel="noreferrer" className="underline block mb-1 text-sm">
      📎 {m.file_name ?? "файл"}
    </a>
  );
}

function FileChip({ f, onRemove }: { f: File; onRemove: () => void }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!f.type.startsWith("image/")) return;
    const u = URL.createObjectURL(f);
    setSrc(u);
    return () => URL.revokeObjectURL(u);
  }, [f]);
  return (
    <div className="flex items-center gap-2 border rounded px-2 py-1 text-xs bg-slate-50">
      {src ? <img src={src} alt="" className="w-10 h-10 object-cover rounded" /> : <span>📄</span>}
      <span className="max-w-[140px] truncate">{f.name}</span>
      <span className="text-slate-400">{mb(f.size)}</span>
      <button onClick={onRemove} className="text-red-600">×</button>
    </div>
  );
}

// ───────────────────────── Быстрые ответы ─────────────────────────
function QuickRepliesModal({ items, onClose, onChange }: {
  items: QuickReply[]; onClose: () => void; onChange: () => void;
}) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [editId, setEditId] = useState<number | null>(null);
  const [err, setErr] = useState("");

  async function save() {
    if (!title.trim() || !body.trim()) { setErr("Заполните название и текст"); return; }
    const r = editId
      ? await supabase.from("quick_replies").update({ title: title.trim(), body }).eq("id", editId)
      : await supabase.from("quick_replies").insert({ title: title.trim(), body });
    if (r.error) { setErr(r.error.message); return; }
    setTitle(""); setBody(""); setEditId(null); setErr("");
    onChange();
  }
  async function del(id: number) {
    if (!confirm("Удалить быстрый ответ?")) return;
    await supabase.from("quick_replies").delete().eq("id", id);
    onChange();
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-10" onClick={onClose}>
      <div className="bg-white rounded-xl w-full max-w-lg max-h-[85dvh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="p-3 border-b flex justify-between">
          <b>Быстрые ответы</b><button onClick={onClose}>×</button>
        </div>
        <div className="flex-1 overflow-y-auto divide-y">
          {items.length === 0 && <div className="p-3 text-sm text-slate-500">Пока нет. В чате наберите «/», чтобы вставить ответ.</div>}
          <div className="p-3 text-xs text-slate-500 bg-slate-50">Переменные в тексте: <code>{"{имя}"}</code> — имя клиента, <code>{"{оператор}"}</code> — ваше имя, <code>{"{дата}"}</code>, <code>{"{время}"}</code>.</div>
          {items.map((q) => (
            <div key={q.id} className="p-3 text-sm flex gap-2">
              <div className="flex-1 min-w-0">
                <div className="font-medium">/{q.title}</div>
                <div className="text-slate-600 whitespace-pre-wrap">{q.body}</div>
              </div>
              <button className="text-blue-600" onClick={() => { setEditId(q.id); setTitle(q.title); setBody(q.body); }}>Изменить</button>
              <button className="text-red-600" onClick={() => del(q.id)}>Удалить</button>
            </div>
          ))}
        </div>
        <div className="p-3 border-t space-y-2">
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Название, например: привет"
            className="w-full border rounded px-2 py-1 text-sm" />
          <textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder="Текст ответа" rows={3}
            className="w-full border rounded px-2 py-1 text-sm" />
          {err && <div className="text-red-600 text-sm">{err}</div>}
          <div className="flex gap-2">
            <button onClick={save} className="bg-blue-600 text-white rounded px-3 py-1 text-sm">{editId ? "Сохранить" : "Добавить"}</button>
            {editId && <button onClick={() => { setEditId(null); setTitle(""); setBody(""); }} className="text-sm">Отмена</button>}
          </div>
        </div>
      </div>
    </div>
  );
}


// ───────────────────────── Метки (пункт 20) ─────────────────────────
function LabelsPanel({ dialogId, labels, selected, onChanged }: {
  dialogId: number; labels: Label[]; selected: number[]; onChanged: () => void;
}) {
  const [name, setName] = useState("");
  const [color, setColor] = useState(LABEL_COLORS[3]);
  const [err, setErr] = useState("");
  async function toggle(id: number) {
    const r = selected.includes(id)
      ? await supabase.from("dialog_labels").delete().eq("dialog_id", dialogId).eq("label_id", id)
      : await supabase.from("dialog_labels").insert({ dialog_id: dialogId, label_id: id });
    if (r.error) setErr(r.error.message); else onChanged();
  }
  async function create() {
    if (!name.trim()) return;
    const r = await supabase.from("labels").insert({ name: name.trim(), color });
    if (r.error) setErr(r.error.code === "23505" ? "Такая метка уже есть" : r.error.message);
    else { setName(""); setErr(""); onChanged(); }
  }
  async function remove(id: number) {
    if (!confirm("Удалить метку у всех диалогов?")) return;
    await supabase.from("labels").delete().eq("id", id);
    onChanged();
  }
  return (
    <div className="bg-white border-b px-3 py-2 space-y-2 text-sm">
      <div className="flex flex-wrap gap-2">
        {labels.length === 0 && <span className="text-slate-500">Меток пока нет — создайте первую</span>}
        {labels.map((l) => (
          <span key={l.id} className="inline-flex items-center gap-1">
            <button onClick={() => toggle(l.id)} className="px-2 py-0.5 rounded-full border text-xs"
              style={selected.includes(l.id) ? { background: l.color, color: "white", borderColor: l.color } : { borderColor: l.color, color: l.color }}>
              {selected.includes(l.id) ? "✓ " : ""}{l.name}
            </button>
            <button onClick={() => remove(l.id)} className="text-slate-400 text-xs" title="Удалить метку">×</button>
          </span>
        ))}
      </div>
      <div className="flex gap-2 items-center flex-wrap">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Новая метка" className="border rounded px-2 py-1 text-sm" />
        {LABEL_COLORS.map((c) => (
          <button key={c} onClick={() => setColor(c)} className={`w-5 h-5 rounded-full ${color === c ? "ring-2 ring-offset-1 ring-slate-800" : ""}`} style={{ background: c }} />
        ))}
        <button onClick={create} className="bg-blue-600 text-white rounded px-2 py-1 text-xs">Создать</button>
        {err && <span className="text-red-600 text-xs">{err}</span>}
      </div>
    </div>
  );
}

// ───────────────────────── Напоминание (пункт 24) ─────────────────────────
function RemindPanel({ dialogId, me, onDone }: { dialogId: number; me: string; onDone: () => void }) {
  const inHour = new Date(Date.now() + 60 * 60 * 1000);
  const local = new Date(inHour.getTime() - inHour.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const [at, setAt] = useState(local);
  const [text, setText] = useState("");
  const [msg, setMsg] = useState("");
  async function save() {
    const when = new Date(at);
    if (isNaN(when.getTime())) { setMsg("Укажите время"); return; }
    const { error } = await supabase.from("reminders").insert({ dialog_id: dialogId, operator_id: me, remind_at: when.toISOString(), text: text || null });
    if (error) { setMsg(error.message); return; }
    try { if ("Notification" in window && Notification.permission === "default") await Notification.requestPermission(); } catch {}
    onDone();
  }
  return (
    <div className="bg-white border-b px-3 py-2 flex flex-wrap gap-2 items-center text-sm">
      <span>⏰ Напомнить</span>
      <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} className="border rounded px-2 py-1" />
      <input value={text} onChange={(e) => setText(e.target.value)} placeholder="О чём напомнить" className="border rounded px-2 py-1 flex-1 min-w-40" />
      <button onClick={save} className="bg-blue-600 text-white rounded px-3 py-1">Сохранить</button>
      {msg && <span className="text-red-600 text-xs">{msg}</span>}
    </div>
  );
}

// ───────────────────────── Галерея файлов (пункт 17) ─────────────────────────
function GalleryModal({ dialogId, onClose }: { dialogId: number; onClose: () => void }) {
  const [items, setItems] = useState<Message[] | null>(null);
  useEffect(() => {
    supabase.from("messages").select("*").eq("dialog_id", dialogId).not("file_path", "is", null).eq("deleted", false)
      .order("created_at", { ascending: false }).limit(200)
      .then(({ data }) => setItems((data ?? []) as Message[]));
  }, [dialogId]);
  const photos = (items ?? []).filter((m) => m.type === "photo");
  const other = (items ?? []).filter((m) => m.type !== "photo");
  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-10" onClick={onClose}>
      <div className="bg-white rounded-xl w-full max-w-3xl max-h-[85dvh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="p-3 border-b flex justify-between"><b>Файлы диалога</b><button onClick={onClose}>×</button></div>
        <div className="flex-1 overflow-y-auto p-3 space-y-4">
          {items === null && <div className="text-sm text-slate-500">Загрузка…</div>}
          {items?.length === 0 && <div className="text-sm text-slate-500">В этом диалоге пока нет файлов</div>}
          {photos.length > 0 && (
            <div className="grid grid-cols-3 md:grid-cols-4 gap-2">
              {photos.map((m) => <div key={m.id} className="text-xs"><FileView m={m} /><div className="text-slate-400">{fmtTime(m.created_at)}</div></div>)}
            </div>
          )}
          {other.length > 0 && (
            <div className="space-y-1">
              {other.map((m) => (
                <div key={m.id} className="flex items-center gap-3 text-sm border-b pb-1">
                  <div className="flex-1 min-w-0"><FileView m={m} /></div>
                  <span className="text-xs text-slate-400">{m.direction === "in" ? "от клиента" : "от нас"} · {fmtTime(m.created_at)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ───────────────────────── Пересылка (пункт 27) ─────────────────────────
function ForwardModal({ msg, dialogs, onClose, onError }: {
  msg: Message; dialogs: Dialog[]; onClose: () => void; onError: (e: string) => void;
}) {
  const [busy, setBusy] = useState<number | null>(null);
  async function forward(target: number) {
    setBusy(target);
    const r = await fetch("/api/forward", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ message_id: msg.id, target_dialog_id: target }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) onError(d.error || "Не удалось переслать");
    onClose();
  }
  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-10" onClick={onClose}>
      <div className="bg-white rounded-xl w-full max-w-md max-h-[80dvh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="p-3 border-b flex justify-between"><b>Переслать: {msgPreview(msg).slice(0, 40)}</b><button onClick={onClose}>×</button></div>
        <div className="flex-1 overflow-y-auto divide-y">
          {dialogs.length === 0 && <div className="p-3 text-sm text-slate-500">Других диалогов нет</div>}
          {dialogs.map((d) => (
            <button key={d.id} disabled={busy !== null} onClick={() => forward(d.id)} className="w-full text-left p-3 hover:bg-slate-50 text-sm">
              <div className="font-medium">{d.client_name}</div>
              <div className="text-xs text-slate-500 truncate">{d.last_message_text}</div>
              {busy === d.id && <div className="text-xs text-blue-600">Отправка…</div>}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

// ───────────────────────── Статистика (пункт 28) ─────────────────────────
function StatsModal({ operators, onClose }: { operators: Record<string, string>; onClose: () => void }) {
  type Row = { id: string; name: string; today: number; total: number; dialogs: number };
  const [rows, setRows] = useState<Row[] | null>(null);
  const [summary, setSummary] = useState({ open: 0, waiting: 0, closed: 0, unassigned: 0 });
  useEffect(() => {
    (async () => {
      const start = new Date(); start.setHours(0, 0, 0, 0);
      const cnt = async (q: any) => (await q).count ?? 0;
      const base = () => supabase.from("messages").select("id", { count: "exact", head: true }).eq("direction", "out").neq("type", "note");
      const d = () => supabase.from("dialogs").select("id", { count: "exact", head: true });
      const list: Row[] = await Promise.all(Object.entries(operators).map(async ([id, name]) => ({
        id, name,
        today: await cnt(base().eq("author_id", id).gte("created_at", start.toISOString())),
        total: await cnt(base().eq("author_id", id)),
        dialogs: await cnt(d().eq("assignee", id).eq("status", "open")),
      })));
      setRows(list.sort((a, b) => b.total - a.total));
      setSummary({
        open: await cnt(d().eq("status", "open")),
        waiting: await cnt(d().eq("status", "open").eq("waiting_reply", true)),
        closed: await cnt(d().eq("status", "closed")),
        unassigned: await cnt(d().eq("status", "open").is("assignee", null)),
      });
    })();
  }, [operators]);
  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-10" onClick={onClose}>
      <div className="bg-white rounded-xl w-full max-w-lg" onClick={(e) => e.stopPropagation()}>
        <div className="p-3 border-b flex justify-between"><b>📊 Статистика</b><button onClick={onClose}>×</button></div>
        <div className="p-3 grid grid-cols-4 gap-2 text-center text-sm">
          {[["Ждут ответа сейчас", summary.waiting], ["Открыто", summary.open], ["Без ответственного", summary.unassigned], ["Закрыто", summary.closed]].map(([k, v]) => (
            <div key={k as string} className="bg-slate-50 rounded p-2"><div className="text-xl font-semibold">{v}</div><div className="text-xs text-slate-500">{k}</div></div>
          ))}
        </div>
        <table className="w-full text-sm">
          <thead><tr className="text-left text-slate-500 border-b"><th className="p-2">Сотрудник</th><th>Ответов сегодня</th><th>Всего</th><th>Диалогов в работе</th></tr></thead>
          <tbody>
            {rows === null && <tr><td className="p-2 text-slate-500" colSpan={4}>Загрузка…</td></tr>}
            {rows?.map((r) => (
              <tr key={r.id} className="border-b"><td className="p-2">{r.name}</td><td>{r.today}</td><td>{r.total}</td><td>{r.dialogs}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
