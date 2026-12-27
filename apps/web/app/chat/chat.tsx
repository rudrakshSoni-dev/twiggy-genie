"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useChat } from "@ai-sdk/react";
import type { UIMessage } from "ai";
import { MEAL_SUGGESTION, mealSlot } from "@/lib/meal";
import { signOut } from "../actions";

const TOOL_LABELS: Record<string, string> = {
  get_profile: "Checked your profile",
  search_restaurants: "Searched restaurants",
  search_dishes: "Searched dishes",
  get_menu: "Read a menu",
  get_cart: "Checked your cart",
  add_to_cart: "Updated your cart",
  update_cart_item: "Updated your cart",
  clear_cart: "Cleared your cart",
  preview_order: "Priced your order",
  place_order: "Placed your order",
  get_order_status: "Checked order status",
  list_orders: "Looked up your orders",
  cancel_order: "Cancelled an order",
};

const SUGGESTIONS = ["Something spicy under ₹300 that arrives in 30 minutes", "Kuch teekha chahiye 250 ke andar, jaldi", "Where is my order?"];

type Lang = "en-IN" | "hi-IN";
const LANGS: Record<Lang, string> = { "en-IN": "English (India)", "hi-IN": "हिन्दी" };

/** The DOM typings ship the event types but not the (still prefixed in Chrome) recognizer itself. */
interface Recognizer {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: SpeechRecognitionEvent) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: SpeechRecognitionErrorEvent) => void) | null;
  start(): void;
  stop(): void;
}
type RecognizerCtor = new () => Recognizer;

function recognizerCtor(): RecognizerCtor | undefined {
  const w = window as unknown as { SpeechRecognition?: RecognizerCtor; webkitSpeechRecognition?: RecognizerCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

function load(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

function speak(message: UIMessage, lang: Lang) {
  const text = message.parts
    .map((p) => (p.type === "text" ? p.text : ""))
    .join(" ")
    .replace(/₹\s?([\d,]+)/g, "$1 rupees")
    .replace(/[*_#`]/g, "")
    .trim();
  if (!text || !("speechSynthesis" in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang;
  const voices = speechSynthesis.getVoices();
  const voice = voices.find((v) => v.lang === lang) ?? voices.find((v) => v.lang.startsWith(lang.slice(0, 2)));
  if (voice) u.voice = voice;
  speechSynthesis.speak(u);
}

interface Item {
  dish_id: string;
  name: string;
  quantity: number;
  line_total: number;
}
interface PanelState {
  profile: { name: string; diet: string; allergens: string[]; city: string; delivery_address: string };
  cart: { empty: boolean; items: Item[]; total?: number; eta_minutes?: number; restaurant?: { name: string } };
  orders: { orders: Array<{ id: string; restaurant: { name: string }; total: number; status: string; expected_delivery_at: string | null }> };
}

const STATUS_LABEL: Record<string, string> = {
  PLACED: "Placed",
  ACCEPTED: "Accepted",
  PREPARING: "Preparing",
  OUT_FOR_DELIVERY: "On the way",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};

export function Chat({ name }: { name: string }) {
  const [panel, setPanel] = useState<PanelState | null>(null);
  const [input, setInput] = useState("");
  const [mealChip, setMealChip] = useState<string | null>(null);
  const [lang, setLang] = useState<Lang>("en-IN");
  const [readReplies, setReadReplies] = useState(false);
  const [canListen, setCanListen] = useState(false);
  const [listening, setListening] = useState(false);
  const [micError, setMicError] = useState("");
  const recognizer = useRef<Recognizer | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  // useChat keeps its first callbacks, so onFinish reads the voice settings through a ref.
  const voice = useRef({ lang, readReplies });
  voice.current = { lang, readReplies };

  const refresh = useCallback(async () => {
    const res = await fetch("/api/state", { cache: "no-store" });
    if (res.ok) setPanel(await res.json());
  }, []);

  const { messages, sendMessage, status, error } = useChat({
    onFinish: ({ message, isAbort, isError }) => {
      void refresh();
      if (voice.current.readReplies && !isAbort && !isError) speak(message, voice.current.lang);
    },
  });
  const busy = status === "submitted" || status === "streaming";

  useEffect(() => {
    void refresh();
    const t = setInterval(refresh, 15_000);
    return () => clearInterval(t);
  }, [refresh]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Browser-only settings are read after mount so the server render matches the first client render.
  useEffect(() => {
    setMealChip(MEAL_SUGGESTION[mealSlot(new Date().getHours())]);
    setCanListen(Boolean(recognizerCtor()));
    const savedLang = load("genie.lang");
    if (savedLang === "en-IN" || savedLang === "hi-IN") setLang(savedLang);
    setReadReplies(load("genie.readReplies") === "1");
    return () => {
      recognizer.current?.stop();
      if ("speechSynthesis" in window) speechSynthesis.cancel();
    };
  }, []);

  const toggleMic = () => {
    if (listening) {
      recognizer.current?.stop();
      return;
    }
    const Ctor = recognizerCtor();
    if (!Ctor) return;
    if ("speechSynthesis" in window) speechSynthesis.cancel();
    const r = new Ctor();
    r.lang = lang;
    r.interimResults = true;
    r.continuous = false;
    // The transcript only fills the box; the user reads it and presses Send.
    r.onresult = (e) => setInput(Array.from(e.results, (res) => res[0]?.transcript ?? "").join(""));
    r.onerror = (e) => setMicError(e.error === "not-allowed" ? "Microphone access was blocked." : e.error === "no-speech" ? "Didn't catch that. Try again." : "Voice input failed.");
    r.onend = () => setListening(false);
    recognizer.current = r;
    setMicError("");
    setListening(true);
    r.start();
  };

  const send = (text: string) => {
    if (!text.trim() || busy) return;
    void sendMessage({ text });
    setInput("");
  };

  return (
    <div className="app">
      <section className="chat">
        <header className="bar">
          <h1>
            Twiggy <span>Genie</span>
          </h1>
          <form action={signOut}>
            <button className="link">Sign out</button>
          </form>
        </header>

        <div className="messages">
          {messages.length === 0 && (
            <div className="empty">
              <p>Hi{name ? ` ${name}` : ""}! What would you like to eat?</p>
              <div className="suggestions">
                {(mealChip ? [mealChip, ...SUGGESTIONS] : SUGGESTIONS).map((s) => (
                  <button key={s} onClick={() => send(s)}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}
          {messages.map((m) => (
            <div key={m.id} className={`msg ${m.role}`}>
              {m.parts.map((p, i) => {
                if (p.type === "text") return <p key={i}>{p.text}</p>;
                if (p.type === "dynamic-tool" || p.type.startsWith("tool-")) {
                  const tool = "toolName" in p ? String(p.toolName) : p.type.slice(5);
                  const state = "state" in p ? p.state : "";
                  const failed = state === "output-error" || (state === "output-available" && "output" in p && (p.output as { isError?: boolean })?.isError);
                  return (
                    <span key={i} className={`tool ${failed ? "failed" : ""}`}>
                      {state === "output-available" || state === "output-error" ? "" : "… "}
                      {TOOL_LABELS[tool] ?? tool}
                      {failed ? " (refused)" : ""}
                    </span>
                  );
                }
                return null;
              })}
            </div>
          ))}
          {status === "submitted" && <div className="msg assistant typing">Genie is thinking…</div>}
          {error && <div className="error">Something went wrong. Please try again.</div>}
          <div ref={bottom} />
        </div>

        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            send(input);
          }}
        >
          {canListen && (
            <button
              type="button"
              className={`mic ${listening ? "on" : ""}`}
              onClick={toggleMic}
              aria-pressed={listening}
              aria-label={listening ? "Stop listening" : "Speak your order"}
              title={listening ? "Stop listening" : "Speak your order"}
            >
              {listening ? "■" : "🎤"}
            </button>
          )}
          <input value={input} onChange={(e) => setInput(e.target.value)} placeholder={listening ? "Listening…" : "Ask Genie for food…"} autoFocus />
          <button disabled={busy || !input.trim()}>Send</button>
        </form>
        <div className="voice">
          <select
            value={lang}
            aria-label="Voice language"
            onChange={(e) => {
              const next = e.target.value as Lang;
              setLang(next);
              save("genie.lang", next);
            }}
          >
            {Object.entries(LANGS).map(([code, label]) => (
              <option key={code} value={code}>
                {label}
              </option>
            ))}
          </select>
          <label className="check">
            <input
              type="checkbox"
              checked={readReplies}
              onChange={(e) => {
                setReadReplies(e.target.checked);
                save("genie.readReplies", e.target.checked ? "1" : "0");
                if (!e.target.checked && "speechSynthesis" in window) speechSynthesis.cancel();
              }}
            />
            Read replies
          </label>
          <span className="muted">{micError || "Voice uses your browser's speech service."}</span>
        </div>
      </section>

      <aside className="panel">
        {panel ? (
          <>
            <div className="card">
              <h2>Profile</h2>
              <p>
                <strong>{panel.profile.name}</strong> · {panel.profile.diet} · {panel.profile.city}
              </p>
              <p className="muted">Avoids: {panel.profile.allergens.length ? panel.profile.allergens.join(", ") : "nothing"}</p>
              <p className="muted">Delivers to {panel.profile.delivery_address}</p>
            </div>
            <div className="card">
              <h2>Cart</h2>
              {panel.cart.empty ? (
                <p className="muted">Empty</p>
              ) : (
                <>
                  <p className="muted">{panel.cart.restaurant?.name}</p>
                  <ul>
                    {panel.cart.items.map((i) => (
                      <li key={i.dish_id}>
                        {i.quantity} × {i.name} <span>₹{i.line_total}</span>
                      </li>
                    ))}
                  </ul>
                  <p>
                    <strong>Total ₹{panel.cart.total}</strong> · ~{panel.cart.eta_minutes} min
                  </p>
                </>
              )}
            </div>
            <div className="card">
              <h2>Orders</h2>
              {panel.orders.orders.length === 0 ? (
                <p className="muted">No orders yet</p>
              ) : (
                <ul>
                  {panel.orders.orders.map((o) => (
                    <li key={o.id}>
                      {o.restaurant.name} · ₹{o.total}
                      <span className={`status ${o.status.toLowerCase()}`}>{STATUS_LABEL[o.status] ?? o.status}</span>
                      {o.expected_delivery_at && o.status !== "DELIVERED" && (
                        <small className="muted"> by {new Date(o.expected_delivery_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</small>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        ) : (
          <p className="muted">Loading…</p>
        )}
      </aside>
    </div>
  );
}
