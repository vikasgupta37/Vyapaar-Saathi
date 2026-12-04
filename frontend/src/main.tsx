import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Activity,
  ArrowRight,
  AudioLines,
  Boxes,
  Check,
  ChevronRight,
  ClipboardList,
  FileText,
  Headphones,
  History,
  Keyboard,
  Layers3,
  ListChecks,
  LogOut,
  Mic,
  Package,
  Plus,
  Radio,
  ReceiptText,
  SendHorizontal,
  ShieldCheck,
  Square,
  Store,
  Warehouse,
  X,
} from "lucide-react";
import { Login, type Config, type Session } from "./Login";
import { Voice } from "./audio";
import "./style.css";

type Row = Record<string, any>;
type Data = {
  user: string;
  organization: Row;
  products: Row[];
  inventory: Row[];
  customers: Row[];
  orders: Row[];
  approvals: Row[];
  events: Row[];
  metrics: Row;
  draft: Row | null;
  check: Row | null;
};
const money = (p: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(p / 100);
const fmt = (s: string) => s.replaceAll("_", " ");
const time = (t: number) =>
  new Date(t * 1000).toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
  });
const date = (s: string) =>
  new Date(s + "T12:00:00+05:30").toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
const pages = [
  ["desk", "Order desk", Headphones],
  ["approvals", "Approvals", ShieldCheck],
  ["orders", "Orders", ReceiptText],
  ["inventory", "Inventory", Boxes],
] as const;
const newId = () => crypto.randomUUID();
const initialPage = () =>
  pages.find((p) => p[0] === location.hash.slice(1))?.[0] || "desk";
function Badge({
  children,
  tone = "",
}: {
  children: React.ReactNode;
  tone?: string;
}) {
  return (
    <span className={"badge " + tone}>
      <i />
      {children}
    </span>
  );
}
async function request(path: string, token: string, body?: unknown) {
  const res = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401 && token) window.dispatchEvent(new CustomEvent("saathi-session-expired", {detail:token}));
  const json = await res.json();
  if (!res.ok)
    throw Error(json.message || json.detail || "Request failed. Please retry.");
  return json;
}
function App({config, session, signOut}: {config:Config;session:Session;signOut:()=>void}) {
  const {token,role} = session;
  const [page, setPage] = useState(initialPage),
    [data, setData] = useState<Data | null>(null);
  const [sid, setSid] = useState(
    () => sessionStorage.draftId || (sessionStorage.draftId = newId()),
  );
  const [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  const [choices, setChoices] = useState<Row[]>([]);
  const [cmd, setCmd] = useState(""),
    [dialog, setDialog] = useState(false),
    [voice, setVoice] = useState("Disconnected"),
    [captions, setCaptions] = useState("");
  const [metrics, setMetrics] = useState<Row>({}),
    [reasons, setReasons] = useState<Record<string, string>>({}),
    [filter, setFilter] = useState(""),
    [expanded, setExpanded] = useState("");
  const [cancelId, setCancelId] = useState("");
  const [hi, setHi] = useState(localStorage.language === "hi");
  const live = useRef<Voice | null>(null),
    prior = useRef(""),
    requestSeq = useRef(0);
  const d = data?.draft,
    q = data?.check?.quote,
    rev = d?.revision ?? 0;
  const receipt = data?.orders.find((o) => o.id === d?.order),
    check = data?.check?.status || d?.state || "draft";
  const titles = hi
    ? ["ऑर्डर डेस्क", "स्वीकृतियाँ", "ऑर्डर", "स्टॉक"]
    : pages.map((p) => p[1]);
  const activeVoice = voice !== "Disconnected";
  async function refresh(auth = token, id = sid) {
    if (!auth) return;
    const seq = ++requestSeq.current;
    const next = await request("/api/workspace/" + id, auth);
    if (seq !== requestSeq.current) return;
    if (
      prior.current === "awaiting_approval" &&
      next.check?.status !== "awaiting_approval"
    )
      live.current?.sync();
    prior.current = next.check?.status || "";
    setData(next);
  }
  useEffect(() => {
    const hash = () => {
      setPage(initialPage());
      setFilter("");
      setExpanded("");
      setNotice("");
    };
    window.addEventListener("hashchange", hash);
    return () => window.removeEventListener("hashchange", hash);
  }, []);
  useEffect(() => {
    return () => { live.current?.stop(); requestSeq.current++; };
  }, [page]);
  useEffect(() => {
    if (!token) return;
    let valid = true;
    const update = () =>
      refresh().catch((e) => {
        if (valid) setNotice(e.message);
      });
    (async () => {
      if (role === "manager" && page === "desk") {
        location.hash = "approvals";
        return;
      }
      if (page === "desk")
        await request("/api/tool/" + sid + "/new_draft", token, {});
      if (valid) await update();
    })().catch((e) => valid && setNotice(e.message));
    const i = setInterval(update, 3000);
    return () => {
      valid = false;
      clearInterval(i);
      requestSeq.current++;
    };
  }, [token, sid, page, role]);
  async function run(work: () => Promise<any>) {
    setBusy(true);
    setNotice("");
    try {
      const r = await work();
      if (r?.tool_ms != null) setMetrics((m) => ({ ...m, tool: r.tool_ms }));
      if (r?.message)
        setNotice(
          r.message +
            (r.matches?.length
              ? " " + r.matches.map((x: Row) => x.name).join(" / ")
              : ""),
        );
      await refresh();
      return r;
    } catch (e) {
      setNotice(
        e instanceof Error
          ? e.message
          : "Action failed. Refresh to check the saved state.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function sendCommand(text: string) {
    setChoices([]);
    const r = await run(() =>
      request("/api/command/" + sid, token, { text, revision: rev }),
    );
    if (r?.matches?.length)
      setChoices(r.matches.map((m: Row) => ({ ...m, section: r.section })));
  }
  function selectMatch(match: Row) {
    const next = cmd
      .split(";")
      .map((piece) => {
        const s = piece.trim();
        if (s !== match.section) return s;
        if (match.id.startsWith("C") && /^customer /i.test(s))
          return "customer " + match.id;
        if (match.id.startsWith("P") && /^item /i.test(s))
          return s.replace(/^(item +[0-9]+ +[a-z]+ +).+$/i, "$1" + match.id);
        return s;
      })
      .join("; ");
    setCmd(next);
    void sendCommand(next);
  }
  const tool = (n: string, a: Row) =>
    request("/api/tool/" + sid + "/" + n, token, a);
  async function commit() {
    if (!d?.confirmation) return;
    await run(async () => {
      await tool("confirm", { revision: rev, challenge: d.confirmation.id });
      return tool("commit_order", {
        revision: rev,
        request_id: "commit-" + sid,
      });
    });
  }
  function beginVoice() {
    if (activeVoice) {
      live.current?.stop();
      return;
    }
    if (!config.voice) {
      setNotice(
        "Live voice needs a configured Google Cloud project. Use text commands or edit the draft below.",
      );
      return;
    }
    live.current = new Voice(token, sid, {
      state: setVoice,
      notice: setNotice,
      caption: (who, txt) =>
        setCaptions((v) => (v + " " + who + " · " + txt).slice(-1200)),
      refresh: () => void refresh().catch((e) => setNotice(e.message)),
      metric: (k, n) => setMetrics((v) => ({ ...v, [k]: n })),
    });
    void live.current.start();
  }
  function fresh() {
    live.current?.stop();
    const id = newId();
    sessionStorage.draftId = id;
    setSid(id);
    setMetrics({});
    setData(null);
    setCaptions("");
    setNotice("");
    setCmd("");
  }
  function nav(key: string) {
    location.hash = key;
  }
  const lines = d?.lines || [],
    pending =
      data?.approvals.filter((a) => a.effective === "pending").length || 0;
  const product = (id: string) => data?.products.find((p) => p.id === id),
    customer = data?.customers.find((c) => c.id === d?.customer);
  const draftTotal = lines.reduce((s: number, l: Row) => {
    const p = product(l.product);
    return (
      s +
      (customer?.prices?.[l.product] ?? p?.price ?? 0) *
        l.quantity *
        (l.unit === "carton" ? p?.pack || 1 : 1)
    );
  }, 0);
  const title = titles[pages.findIndex((p) => p[0] === page)];
  return (
    <div className="shell">
      <aside>
        <div className="brand">
          <span className="logo">
            <AudioLines size={27} />
          </span>
          <div>
            Vyapaar Saathi<small>AI Medha</small>
          </div>
        </div>
        <div className="rail-label">WORKSPACE</div>
        <nav>
          {pages.map(([key, , Icon], i) => (role === "manager" && key === "desk") ? null : (
            <button
              key={key}
              className={key === page ? "selected" : ""}
              onClick={() => nav(key)}
              aria-current={key === page ? "page" : undefined}
            >
              <Icon size={19} />
              {titles[i]}
              {key === "approvals" && pending > 0 && <em>{pending}</em>}
            </button>
          ))}
        </nav>
        <div className="rail-bottom">
          <Warehouse size={20} />
          <div>
            {data?.organization?.name || "Medha Wholesale"}
            <small>Distributor workspace</small>
          </div>
        </div>
      </aside>
      <main>
        <header>
          <span>
            <Layers3 size={16} /> Workspace <ChevronRight size={14} />{" "}
            <b>{title}</b>
          </span>
          <div>
            <button
              className="language"
              onClick={() => {
                localStorage.language = hi ? "en" : "hi";
                setHi(!hi);
              }}
            >
              {hi ? "English" : "हिन्दी"}
            </button>
            <span className="avatar">
              {role === "manager" ? "MG" : "OC"}
            </span>
            <b>{role === "manager" ? "Manager" : "Order clerk"}</b>
            {token && (
              <button
                aria-label="Sign out"
                className="icon"
                onClick={signOut}
              >
                <LogOut size={16} />
              </button>
            )}
          </div>
        </header>
        <div className="content">
          <div className="pagehead">
            <div>
              <div className="eyebrow">
                <i />
                {config.local ? "LOCAL WORKSPACE" : "DISTRIBUTOR WORKSPACE"}
              </div>
              <h1>{title}</h1>
              <p>
                {page === "desk"
                  ? "Boliye. Order ho jayega."
                  : page === "approvals"
                    ? "Review credit exceptions before an order is confirmed."
                    : page === "orders"
                      ? "Review saved orders, reservations and cancellations."
                      : "Available stock across your product catalog."}
              </p>
            </div>
            {page === "desk" && (
              <button className="secondary" onClick={fresh}>
                <Plus size={16} />
                New draft
              </button>
            )}
          </div>
          {notice && (
            <div role="status" className="notice">
              {notice}
              <button
                className="icon"
                aria-label="Dismiss message"
                onClick={() => setNotice("")}
              >
                <X size={16} />
              </button>
            </div>
          )}
          {data && page === "desk" && (
            <div className="deskgrid">
              <div className="stack">
                <section className="voicecard">
                  <div className="vtop">
                    <span>
                      <Radio size={16} /> VOICE WORKSPACE
                    </span>
                    <span className="vstate">
                      <i />
                      {activeVoice ? voice : "Standby"}
                    </span>
                  </div>
                  <h2>{hi ? "वॉइस ऑर्डर" : "Voice order"}</h2>
                  <p>Hindi, English &amp; Hinglish</p>
                  <div
                    className={"wave " + (activeVoice ? "active" : "")}
                    aria-hidden="true"
                  >
                    {Array.from({ length: 77 }, (_, i) => (
                      <i
                        key={i}
                        style={{
                          height:
                            4 +
                            Math.abs(Math.sin(i * 1.9) * Math.cos(i * 0.18)) *
                              47 *
                              Math.sin((Math.PI * i) / 77) +
                            "px",
                        }}
                      />
                    ))}
                  </div>
                  <div className="voicebottom">
                    <button className="mic" onClick={beginVoice}>
                      {activeVoice ? <Square size={16} /> : <Mic size={17} />}{" "}
                      {activeVoice
                        ? "End session"
                        : hi
                          ? "बोलना शुरू करें"
                          : "Start voice session"}
                    </button>
                    <small>
                      {config.voice ? "Gemini Live" : "Voice setup required"}
                    </small>
                  </div>
                </section>
                {captions && (
                  <section className="card">
                    <h2>Live captions</h2>
                    <p aria-live="polite">{captions}</p>
                  </section>
                )}
                <section className="card">
                  <div className="ctitle">
                    <span className="mini">
                      <Keyboard />
                    </span>
                    <h2>Text command</h2>
                  </div>
                  <p>
                    Type an order or correction to update the current draft.
                  </p>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void sendCommand(cmd);
                    }}
                  >
                    <label className="sr" htmlFor="cmd">
                      Order command
                    </label>
                    <div className="command">
                      <textarea
                        id="cmd"
                        value={cmd}
                        onChange={(e) => setCmd(e.target.value)}
                        placeholder="Type an order command…"
                        maxLength={450}
                        required
                      />
                      <button
                        type="submit"
                        aria-label="Send command"
                        disabled={busy || !cmd.trim() || !!receipt}
                      >
                        <SendHorizontal size={17} />
                      </button>
                    </div>
                  </form>
                  {choices.length > 0 && (
                    <div className="examples">
                      <span>Choose a match</span>
                      {choices.map((c) => (
                        <button key={c.id} onClick={() => selectMatch(c)}>
                          {c.name}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="examples">
                    <span>Try</span>
                    <button
                      onClick={() =>
                        setCmd(
                          "customer Sharma Stores; item 10 cartons detergent",
                        )
                      }
                    >
                      Sharma order <ArrowRight size={12} />
                    </button>
                    <button
                      onClick={() =>
                        setCmd("item 6 cartons detergent; delivery kal")
                      }
                    >
                      Correct quantity <ArrowRight size={12} />
                    </button>
                  </div>
                  <details>
                    <summary>Command guide</summary>
                    <p>
                      Use{" "}
                      <code>
                        customer NAME; item QTY carton PRODUCT; delivery kal
                      </code>
                      . Include a branch for Sharma Stores. Item commands
                      replace all draft lines. Other commands include{" "}
                      <code>check</code>, <code>request approval</code>,{" "}
                      <code>review</code> and <code>status</code>.
                    </p>
                  </details>
                </section>
                <section className="card">
                  <div className="ctitle">
                    <span className="mini">
                      <History />
                    </span>
                    <h2>Action history</h2>
                  </div>
                  {data.events.length ? (
                    data.events
                      .slice(-10)
                      .reverse()
                      .map((ev) => (
                        <div className="history" key={ev.id}>
                          <i />
                          <span>
                            {ev.event}{" "}
                            {ev.revision != null && (
                              <small>· Rev {ev.revision}</small>
                            )}
                          </span>
                          <time>{time(ev.at)}</time>
                        </div>
                      ))
                  ) : (
                    <p className="indent">
                      Draft changes, approvals and confirmations appear here.
                    </p>
                  )}
                </section>
              </div>
              <div className="stack">
                <section className="card draft">
                  <div className="cardtop">
                    <div className="ctitle">
                      <span className="mini">
                        <ClipboardList />
                      </span>
                      <h2>Current draft</h2>
                    </div>
                    <Badge>{fmt(receipt?.status || check)}</Badge>
                  </div>
                  <div className="detail">
                    <span>Retailer</span>
                    <strong>{customer?.name || "Select retailer"}</strong>
                  </div>
                  <div className="detail">
                    <span>Delivery</span>
                    <strong>
                      {d?.delivery ? date(d.delivery) : "Select date"}
                    </strong>
                  </div>
                  <div className="linebox">
                    {lines.length ? (
                      lines.map((l: Row) => (
                        <div key={l.product}>
                          <Package size={16} />
                          <span>
                            {product(l.product)?.name}
                            <small>
                              {l.quantity} {l.unit}
                              {l.quantity > 1 ? "s" : ""} ·{" "}
                              {money(
                                customer?.prices?.[l.product] ??
                                  product(l.product)?.price,
                              )}{" "}
                              / piece
                            </small>
                          </span>
                        </div>
                      ))
                    ) : (
                      <div className="emptylines">
                        <Package size={25} />
                        <span>No items yet</span>
                      </div>
                    )}
                  </div>
                  <div className="detail total">
                    <span>Order total</span>
                    <strong>{money(draftTotal)}</strong>
                  </div>
                  {!receipt && (
                    <button
                      className="secondary wide"
                      onClick={() => setDialog(true)}
                    >
                      <Plus size={15} />
                      {lines.length ? "Edit draft" : "Add order details"}
                    </button>
                  )}
                  {q && (
                    <div className="checks">
                      <div>
                        <ListChecks size={16} />{" "}
                        {q.stock_ok ? "Stock available" : "Insufficient stock"}
                      </div>
                      <div>
                        <ShieldCheck size={16} />{" "}
                        {q.exception
                          ? "Credit exception"
                          : "Within credit limit"}
                        {data.check?.approval_state
                          ? " · " + data.check.approval_state
                          : ""}
                      </div>
                      <small>
                        Projected {money(q.projected)} / limit {money(q.limit)}
                      </small>
                    </div>
                  )}
                  {check === "approval_required" && (
                    <button
                      className="primary wide"
                      disabled={busy}
                      onClick={() =>
                        void run(() =>
                          tool("request_credit_approval", { revision: rev }),
                        )
                      }
                    >
                      Request credit approval
                    </button>
                  )}
                  {check === "awaiting_approval" && (
                    <a
                      className="linkbtn"
                      href="#approvals"
                      target="_blank"
                      rel="noreferrer"
                    >
                      Open manager approvals <ArrowRight size={15} />
                    </a>
                  )}
                  {!receipt &&
                    check === "ready_for_confirmation" &&
                    (!d?.confirmation ? (
                      <button
                        className="primary wide"
                        disabled={busy}
                        onClick={() =>
                          void run(() =>
                            tool("prepare_order_confirmation", {
                              revision: rev,
                            }),
                          )
                        }
                      >
                        Review for confirmation
                      </button>
                    ) : (
                      <div className="review">
                        <strong>Confirm revision {rev}</strong>
                        <p>
                          {customer?.name} ·{" "}
                          {lines
                            .map(
                              (l: Row) =>
                                l.quantity +
                                " " +
                                l.unit +
                                " " +
                                product(l.product)?.name,
                            )
                            .join(", ")}{" "}
                          · {date(d!.delivery)} · {money(draftTotal)}
                        </p>
                        <button
                          className="primary wide"
                          disabled={busy}
                          onClick={commit}
                        >
                          <Check size={15} />
                          Confirm and save order
                        </button>
                      </div>
                    ))}
                  {receipt && (
                    <div className="review">
                      <strong>Order receipt</strong>
                      <p>
                        {receipt.id} · {fmt(receipt.status)}
                      </p>
                      <small>
                        {money(receipt.quote.total)} ·{" "}
                        {date(receipt.quote.delivery)}
                      </small>
                    </div>
                  )}
                  <div className="draftfoot">
                    <FileText size={14} />
                    Revision {rev}
                    <span>
                      {" "}
                      {lines.length} line item{lines.length !== 1 ? "s" : ""}
                    </span>
                  </div>
                </section>
                <section className="card measurement">
                  <div className="ctitle">
                    <span className="mini">
                      <Activity />
                    </span>
                    <h2>Session metrics</h2>
                  </div>
                  {[
                    ["First audio received", "received"],
                    ["Playback estimate", "audible"],
                    ["Last tool execution", "tool"],
                  ].map(([a, b]) => (
                    <div className="detail" key={b}>
                      <span>{a}</span>
                      <b>
                        {metrics[b] != null
                          ? Math.round(metrics[b]) + " ms"
                          : "—"}
                      </b>
                    </div>
                  ))}
                  <details>
                    <summary>More measurements</summary>
                    <p>
                      Audio timing starts at the last detected speech frame.
                      Playback includes estimated device latency.
                    </p>
                    <p>
                      Completion:{" "}
                      {receipt ? receipt.completion_seconds + " s" : "—"}
                      <br />
                      Saved orders: {data.metrics.success}
                      <br />
                      Failed order commits: {data.metrics.failed_commits}
                      <br />
                      Declined actions: {data.metrics.failed}
                      <br />
                      Duplicate requests prevented: {data.metrics.duplicates}
                      <br />
                      Model cost: Not measured
                    </p>
                  </details>
                </section>
              </div>
            </div>
          )}
          {data && page === "approvals" && (
            <section className="card">
              <div className="ctitle">
                <span className="mini">
                  <ShieldCheck />
                </span>
                <h2>Credit requests</h2>
                <Badge>{pending} pending</Badge>
              </div>
              {[...data.approvals]
                .sort((a, b) => b.created - a.created)
                .map((a) => (
                  <article className="record" key={a.id}>
                    <div className="cardtop">
                      <h3>{a.terms.customer}</h3>
                      <Badge tone={a.effective === "approved" ? "green" : ""}>
                        {a.effective}
                      </Badge>
                    </div>
                    <p>
                      Revision {a.revision} · Delivery {date(a.terms.delivery)}{" "}
                      · Expires {time(a.expires)}
                    </p>
                    <p>
                      {a.terms.items
                        .map(
                          (i: Row) => i.quantity + " " + i.unit + " " + i.name,
                        )
                        .join(", ")}
                    </p>
                    <div className="facts">
                      {[
                        ["Current exposure", a.terms.current],
                        ["Order amount", a.terms.total],
                        ["Projected exposure", a.terms.projected],
                        ["Credit limit", a.terms.limit],
                      ].map(([a, b]) => (
                        <div key={a}>
                          <small>{a}</small>
                          <b>{money(b)}</b>
                        </div>
                      ))}
                    </div>
                    {a.effective === "pending" && data.user === "manager" ? (
                      <div className="decide">
                        <input
                          aria-label="Decision reason"
                          placeholder="Reason (optional)"
                          maxLength={250}
                          value={reasons[a.id] || ""}
                          onChange={(e) =>
                            setReasons({ ...reasons, [a.id]: e.target.value })
                          }
                        />
                        {["approved", "rejected"].map((v) => (
                          <button
                            className={
                              v === "approved" ? "primary" : "secondary"
                            }
                            key={v}
                            disabled={busy}
                            onClick={() =>
                              void run(() =>
                                tool("decide", {
                                  approval: a.id,
                                  revision: a.revision,
                                  decision: v,
                                  reason: reasons[a.id] || "",
                                }),
                              )
                            }
                          >
                            {v === "approved" ? "Approve" : "Reject"}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <small>
                        {a.reason ||
                          "Decision recorded or request unavailable."}
                      </small>
                    )}
                  </article>
                ))}
              {!data.approvals.length && (
                <Empty
                  icon={<ShieldCheck />}
                  title="No credit requests yet"
                  body="Requests appear when a clerk submits an order above a retailer’s credit limit."
                />
              )}
            </section>
          )}
          {data && (page === "inventory" || page === "orders") && (
            <section className="card">
              <div className="cardtop">
                <div className="ctitle">
                  <span className="mini">
                    {page === "inventory" ? <Boxes /> : <ReceiptText />}
                  </span>
                  <h2>
                    {page === "inventory" ? "Product catalog" : "Saved orders"}
                  </h2>
                </div>
                <input
                  className="search"
                  aria-label="Search records"
                  placeholder="Search records…"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                />
              </div>
              {page === "inventory" ? (
                <div className="scroll">
                  <table>
                    <thead>
                      <tr>
                        {[
                          "Product",
                          "Pack size",
                          "On hand",
                          "Reserved",
                          "Available",
                        ].map((l) => (
                          <th key={l}>{l}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {data.products
                        .filter((p) =>
                          p.name.toLowerCase().includes(filter.toLowerCase()),
                        )
                        .map((p) => {
                          const s = data.inventory.find((x) => x.id === p.id)!;
                          return (
                            <tr key={p.id}>
                              <td>
                                <b>{p.name}</b>
                                <small>{p.id}</small>
                              </td>
                              <td>{p.pack} / carton</td>
                              <td>{s.on_hand}</td>
                              <td>{s.reserved}</td>
                              <td>
                                <Badge
                                  tone={
                                    s.on_hand - s.reserved >= p.pack
                                      ? "green"
                                      : "amber"
                                  }
                                >
                                  {s.on_hand - s.reserved}
                                </Badge>
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <>
                  {!data.orders.length && (
                    <Empty
                      icon={<ReceiptText />}
                      title="No saved orders yet"
                      body="Confirmed orders and their inventory reservations appear here."
                    />
                  )}
                  {[...data.orders]
                    .reverse()
                    .filter((o) =>
                      (o.id + o.quote.customer)
                        .toLowerCase()
                        .includes(filter.toLowerCase()),
                    )
                    .map((o) => (
                      <article key={o.id} className="record">
                        <div className="cardtop">
                          <h3>{o.quote.customer}</h3>
                          <Badge>{o.status}</Badge>
                        </div>
                        <p>
                          {o.id} · {money(o.quote.total)} ·{" "}
                          {date(o.quote.delivery)}
                        </p>
                        <button
                          className="secondary"
                          onClick={() =>
                            setExpanded(expanded === o.id ? "" : o.id)
                          }
                        >
                          Order details
                        </button>
                        {expanded === o.id && (
                          <div>
                            <p>
                              {o.quote.items
                                .map(
                                  (i: Row) =>
                                    i.name +
                                    " · " +
                                    i.quantity +
                                    " " +
                                    i.unit +
                                    " · " +
                                    money(i.amount),
                                )
                                .join(", ")}
                            </p>
                            <p>
                              Approval: {o.approval || "Within policy"} ·
                              Revision {o.revision}
                            </p>
                            {o.status === "committed" &&
                              data.user === "manager" && (
                                <button
                                  className="secondary"
                                  onClick={() =>
                                    cancelId === o.id
                                      ? void run(() =>
                                          tool("cancel_order", {
                                            order_id: o.id,
                                          }),
                                        )
                                      : setCancelId(o.id)
                                  }
                                >
                                  {cancelId === o.id
                                    ? "Confirm cancellation and release stock"
                                    : "Cancel order"}
                                </button>
                              )}
                          </div>
                        )}
                      </article>
                    ))}
                </>
              )}
            </section>
          )}
          {!data && token && <p role="status">Loading workspace…</p>}
        </div>
      </main>
      {dialog && data && (
        <Editor
          data={data}
          close={() => setDialog(false)}
          save={async (a) => {
            const r = await run(() =>
              tool("update_order_draft", { revision: rev, ...a }),
            );
            if (r) setDialog(false);
            return !!r;
          }}
        />
      )}
    </div>
  );
}
function Empty({
  icon,
  title,
  body,
}: {
  icon: React.ReactNode;
  title: string;
  body: string;
}) {
  return (
    <div className="empty">
      {icon}
      <h3>{title}</h3>
      <p>{body}</p>
    </div>
  );
}
function Editor({
  data,
  close,
  save,
}: {
  data: Data;
  close: () => void;
  save: (a: Row) => Promise<boolean>;
}) {
  const d = data.draft;
  const [customer, c] = useState(d?.customer || ""),
    [delivery, dt] = useState(d?.delivery || "");
  const [lines, set] = useState<Row[]>(
    d?.lines?.length ? d.lines : [{ product: "", quantity: 1, unit: "carton" }],
  );
  const [saving, lock] = useState(false),
    [error, setError] = useState("");
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  function edit(i: number, k: string, v: any) {
    set(lines.map((l, j) => (i === j ? { ...l, [k]: v } : l)));
  }
  return (
    <dialog ref={ref} onCancel={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          lock(true);
          if (!(await save({ customer, delivery, lines })))
            setError(
              "Could not save these details. Check duplicate items, dates and the current revision.",
            );
          lock(false);
        }}
      >
        <div className="cardtop">
          <h2>Order details</h2>
          <button
            className="icon"
            type="button"
            aria-label="Close"
            onClick={close}
          >
            <X />
          </button>
        </div>
        <label>
          Retailer
          <select
            aria-label="Retailer"
            required
            value={customer}
            onChange={(e) => c(e.target.value)}
          >
            <option value="">Choose retailer</option>
            {data.customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Delivery date
          <input
            required
            type="date"
            value={delivery}
            onChange={(e) => dt(e.target.value)}
          />
        </label>
        {lines.map((l, i) => (
          <fieldset key={i}>
            <legend>Order line {i + 1}</legend>
            <label>
              Product
              <select
                aria-label="Product"
                required
                value={l.product}
                onChange={(e) => edit(i, "product", e.target.value)}
              >
                <option value="">Choose product</option>
                {data.products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="decide">
              <label>
                Quantity
                <input
                  type="number"
                  required
                  min="1"
                  max="100000"
                  value={l.quantity || ""}
                  onChange={(e) => edit(i, "quantity", Number(e.target.value))}
                />
              </label>
              <label>
                Unit
                <select
                  aria-label="Unit"
                  value={l.unit}
                  onChange={(e) => edit(i, "unit", e.target.value)}
                >
                  <option value="carton">Carton</option>
                  <option value="piece">Piece</option>
                </select>
              </label>
              {lines.length > 1 && (
                <button
                  className="icon"
                  type="button"
                  aria-label="Remove line"
                  onClick={() => set(lines.filter((_, j) => i !== j))}
                >
                  <X />
                </button>
              )}
            </div>
          </fieldset>
        ))}
        {error && <p role="alert">{error}</p>}
        <button
          className="secondary"
          type="button"
          onClick={() =>
            set([...lines, { product: "", quantity: 1, unit: "carton" }])
          }
        >
          Add another line
        </button>
        <button className="primary wide" disabled={saving}>
          Save draft
        </button>
      </form>
    </dialog>
  );
}
createRoot(document.getElementById("root")!).render(
  <Login>{(config,session,signOut)=><App config={config} session={session} signOut={signOut}/>}</Login>
);
