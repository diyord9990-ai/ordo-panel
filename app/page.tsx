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
    [filter, debounced, me]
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
            />
          ) : (
            <div className="m-auto text-slate-500">Выберите диалог слева</div>
          )}
        </section>
      </div>
      {showQR && <QuickRepliesModal items={quickReplies} onClose={() => setShowQR(false)} onChange={loadQR} />}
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
}) {
  const { dialog, me, operators, messages, hasOlder, onLoadOlder, quickReplies, online, onBack } = props;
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
        const uploaded = [];
        for (const [i, f] of files.entries()) {
          const path = `${dialog.id}/out_${Date.now()}_${i}_${safeName(f.name)}`;
          const { error } = await supabase.storage
            .from("files")
            .upload(path, f, { contentType: f.type || "application/octet-stream" });
          if (error) throw new Error(`Не удалось загрузить «${f.name}»: ${error.message}`);
          uploaded.push({ path, name: f.name, size: f.size, photo: isPhoto(f) });
        }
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
      if (e.key === "Enter") { e.preventDefault(); setText(matches[Math.min(qrIndex, matches.length - 1)].body); return; }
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
        <button onClick={toggleClose} className="text-sm px-3 py-1 rounded border">
          {dialog.status === "open" ? "Закрыть" : "Открыть"}
        </button>
      </header>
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
            <Bubble key={m.id} m={m} all={messages} operators={operators} onReply={setReplyTo} onRetry={retry} />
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
          {matches.length > 0 && (
            <div className="border rounded bg-white shadow text-sm max-h-48 overflow-y-auto">
              {matches.map((q, i) => (
                <button key={q.id} onMouseDown={(e) => { e.preventDefault(); setText(q.body); }}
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
function Bubble({ m, all, operators, onReply, onRetry }: {
  m: Message; all: Message[]; operators: Record<string, string>;
  onReply: (m: Message) => void; onRetry: (id: number) => void;
}) {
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
  if (m.type === "voice") return <audio controls src={url} className="mb-1 max-w-full" />;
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
