"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useChat } from "@ai-sdk/react";
import type { UIMessage } from "ai";
import { useAnimationFrame, useMotionValue } from "motion/react";
import { Bike, BookOpen, CircleCheck, CircleX, Languages, ReceiptText, Search, ShoppingBag, Sparkles, UserRound, Volume2, VolumeX, type LucideIcon } from "lucide-react";
import { AgentActivity, type AgentActivityItem } from "@/components/agents/agent-activity";
import { ContextMeter, type ContextSegment } from "@/components/agents/context-meter";
import { ThinkingShimmer } from "@/components/agents/loading-states/thinking-shimmer";
import { Message, MessageAvatar, MessageContent, MessageGroup } from "@/components/agents/message";
import { MessageBubble, MessageBubbleContent } from "@/components/agents/message-bubble";
import { MessageScroller } from "@/components/agents/message-scroller";
import { PromptInput } from "@/components/agents/prompt-input";
import { TodoList } from "@/components/agents/todo-list";
import { ToolApproval, type ToolApprovalStatus } from "@/components/agents/tool-approval";
import { VoiceNote } from "@/components/agents/voice-note";
import { MEAL_SUGGESTION, mealSlot } from "@/lib/meal";
import { cn } from "@/lib/utils";
import {
  TOOL_LABELS,
  confirmFor,
  journey,
  lastPreview,
  messageText,
  progress,
  statedBudget,
  toolCalls,
  traceDetail,
  traceKind,
  type Confirm,
} from "@/lib/stage";
import { signOut } from "../actions";
import { GeometricOrb } from "./geometric-orb";
import { LANGS, useVoice, type Lang } from "./use-voice";

const SUGGESTIONS = ["Something spicy under ₹300 that arrives in 30 minutes", "Kuch teekha chahiye 250 ke andar, jaldi", "Where is my order?"];

const WORKING_LABELS: Record<string, string> = {
  get_profile: "Checking your diet and allergies",
  search_restaurants: "Looking through restaurants",
  search_dishes: "Searching dishes",
  get_menu: "Reading the menu",
  get_cart: "Peeking into your cart",
  add_to_cart: "Adding to your cart",
  update_cart_item: "Updating your cart",
  clear_cart: "Clearing your cart",
  preview_order: "Pricing your order",
  place_order: "Placing your order",
  get_order_status: "Checking on your order",
  list_orders: "Looking up your orders",
  cancel_order: "Cancelling the order",
};

const TOOL_ICONS: Record<string, LucideIcon> = {
  get_profile: UserRound,
  search_restaurants: Search,
  search_dishes: Search,
  get_menu: BookOpen,
  get_cart: ShoppingBag,
  add_to_cart: ShoppingBag,
  update_cart_item: ShoppingBag,
  clear_cart: ShoppingBag,
  preview_order: ReceiptText,
  place_order: CircleCheck,
  get_order_status: Bike,
  list_orders: Bike,
  cancel_order: CircleX,
};

const COMMANDS = [
  { value: "track", label: "track", description: "Where is my order?", text: "Where is my order?" },
  { value: "cart", label: "cart", description: "What's in my cart?", text: "What's in my cart?" },
  { value: "surprise", label: "surprise", description: "Surprise me with something I'd like", text: "Surprise me with something I'd like" },
  { value: "cheap", label: "cheap", description: "Something filling under ₹200", text: "Something filling under ₹200" },
];

/** Orders above this need a second yes, so it is the meter's limit when the user named no budget. */
const DOUBLE_CHECK = 2000;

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

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** Genie writes light Markdown: bold and bullet lines. Everything else stays plain text. */
function rich(text: string): ReactNode {
  return text.split("\n").map((line, i) => {
    const bullet = /^\s*[*-]\s+/.test(line);
    const body = line.replace(/^\s*[*-]\s+/, "");
    const parts = body.split(/\*\*(.+?)\*\*/g).map((s, j) => (j % 2 ? <strong key={j}>{s}</strong> : s));
    return (
      <Fragment key={i}>
        {i > 0 && "\n"}
        {bullet && "• "}
        {parts}
      </Fragment>
    );
  });
}

type View = "stage" | "chat" | "order";

export function Chat({ name }: { name: string }) {
  const [panel, setPanel] = useState<PanelState | null>(null);
  const [input, setInput] = useState("");
  const [mealChip, setMealChip] = useState<string | null>(null);
  const [view, setView] = useState<View>("stage");
  // Decisions taken on the confirm card, by confirmation id ("<id>:2" for the second yes).
  const [decisions, setDecisions] = useState<Record<string, "approved" | "denied">>({});
  const voice = useVoice(setInput);
  // useChat keeps its first callbacks, so onFinish reads the voice settings through a ref.
  const voiceRef = useRef(voice);
  voiceRef.current = voice;

  const refresh = useCallback(async () => {
    const res = await fetch("/api/state", { cache: "no-store" });
    if (res.ok) setPanel(await res.json());
  }, []);

  const { messages, sendMessage, status, error, stop } = useChat({
    onFinish: ({ message, isAbort, isError }) => {
      void refresh();
      if (voiceRef.current.readReplies && !isAbort && !isError) voiceRef.current.speak(message);
    },
  });
  const busy = status === "submitted" || status === "streaming";

  useEffect(() => {
    void refresh();
    const t = setInterval(refresh, 15_000);
    return () => clearInterval(t);
  }, [refresh]);

  useEffect(() => {
    setMealChip(MEAL_SUGGESTION[mealSlot(new Date().getHours())]);
  }, []);

  const send = (text: string) => {
    if (!text.trim() || busy) return;
    if (voice.listening) voice.stop();
    void sendMessage({ text });
    setInput("");
  };

  // ---- what Genie is doing right now ----------------------------------------
  const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant");
  const lastUser = [...messages].reverse().find((m) => m.role === "user");
  const turnIsLive = busy && messages.at(-1)?.role === "assistant";
  const calls = lastAssistant ? toolCalls(lastAssistant) : [];
  const activeCall = turnIsLive ? calls.findLast((c) => !c.done) : undefined;
  const reply = lastAssistant && messages.indexOf(lastAssistant) > messages.indexOf(lastUser!) ? messageText(lastAssistant) : "";

  const statusLine = voice.listening
    ? "Listening…"
    : voice.speaking
      ? "Speaking…"
      : activeCall
        ? `${WORKING_LABELS[activeCall.tool] ?? activeCall.tool}…`
        : status === "submitted"
          ? "Genie is thinking…"
          : null;

  // ---- the orb ---------------------------------------------------------------------
  const activity = useMotionValue(0);
  const mode = voice.listening ? "listen" : voice.speaking ? "speak" : status === "submitted" || activeCall ? "think" : status === "streaming" ? "stream" : "idle";
  const live = useRef({ mode, grewAt: 0, buf: {} as { data?: Uint8Array<ArrayBuffer> } });
  live.current.mode = mode;
  useEffect(() => {
    live.current.grewAt = performance.now();
  }, [reply.length]);
  useAnimationFrame((time) => {
    const t = time / 1000;
    const now = performance.now();
    const l = live.current;
    let target: number;
    if (l.mode === "listen") target = voice.micLevel(l.buf) ?? 0.18 + 0.1 * Math.sin(t * 6);
    else if (l.mode === "speak") target = 0.15 + 0.6 * Math.exp(-(now - voice.pulse.current) / 180);
    else if (l.mode === "think") target = 0.24 + 0.14 * Math.sin(t * 3.2);
    else if (l.mode === "stream") target = 0.12 + 0.5 * Math.exp(-(now - l.grewAt) / 260);
    else target = 0.05 + 0.03 * Math.sin(t * 0.9);
    activity.set(activity.get() + (target - activity.get()) * 0.18);
  });

  // ---- Genie's mind ---------------------------------------------------------------
  const trace: AgentActivityItem[] = calls.map((c) => {
    const Icon = TOOL_ICONS[c.tool] ?? Sparkles;
    return {
      id: c.id,
      type: "trace",
      kind: traceKind(c.tool),
      label: `${TOOL_LABELS[c.tool] ?? c.tool}${c.failed ? " (refused)" : ""}`,
      detail: traceDetail(c) || undefined,
      icon: <Icon className={cn("size-4", c.failed && "text-destructive")} />,
    };
  });

  // ---- the confirm card -------------------------------------------------------------
  const confirm: Confirm | null = lastAssistant ? confirmFor(lastAssistant, lastPreview(messages.slice(0, messages.indexOf(lastAssistant)))) : null;
  const decisionKey = confirm && `${confirm.summary.confirmation_id}${confirm.kind === "ask-again" ? ":2" : ""}`;
  const decision = decisionKey ? decisions[decisionKey] : undefined;
  const showConfirm = confirm && (messages.at(-1) === lastAssistant || decision);
  const decide = (choice: "approved" | "denied") => {
    if (!confirm || !decisionKey) return;
    setDecisions((d) => ({ ...d, [decisionKey]: choice }));
    send(
      choice === "denied"
        ? "Not now, don't place the order."
        : confirm.kind === "ask-again"
          ? `Yes, I confirm ₹${confirm.summary.total}. Place it.`
          : "Yes, place the order.",
    );
  };
  const confirmStatus: ToolApprovalStatus =
    confirm?.kind === "placed" ? "complete" : confirm?.kind === "failed" ? "error" : decision === "denied" ? "denied" : decision === "approved" ? "approving" : "pending";

  // ---- the journey and the cart meter ---------------------------------------------------
  const done = useMemo(() => progress(messages), [messages]);
  const latestOrder = panel?.orders.orders[0];
  const trackOrder =
    latestOrder && (done.placed.has(latestOrder.id) || !["DELIVERED", "CANCELLED"].includes(latestOrder.status))
      ? { status: latestOrder.status, total: latestOrder.total, by: latestOrder.expected_delivery_at ? clock(latestOrder.expected_delivery_at) : undefined }
      : null;
  const steps = journey({
    asked: Boolean(lastUser),
    searched: done.searched,
    cartTotal: panel && !panel.cart.empty ? (panel.cart.total ?? null) : null,
    previewTotal: done.openPreview,
    order: trackOrder,
  });

  const budget = statedBudget(messages.filter((m) => m.role === "user").map(messageText));
  const cartItems = panel && !panel.cart.empty ? panel.cart.items : [];
  const itemsTotal = cartItems.reduce((s, i) => s + i.line_total, 0);
  const segments: ContextSegment[] = cartItems.map((i) => ({ key: i.dish_id, label: `${i.quantity} × ${i.name}`, tokens: i.line_total }));
  if (cartItems.length && panel?.cart.total && panel.cart.total > itemsTotal) segments.push({ key: "fee", label: "Delivery fee", tokens: panel.cart.total - itemsTotal });

  const chips = mealChip ? [mealChip, ...SUGGESTIONS] : SUGGESTIONS;
  const empty = messages.length === 0;

  return (
    <div className="grid h-dvh grid-rows-[auto_1fr_auto] overflow-hidden lg:grid-rows-[auto_1fr]">
      <header className="flex items-center gap-3 border-b px-4 py-2.5">
        <h1 className="font-display text-xl font-semibold tracking-tight">
          Twiggy <span className="text-brand italic">Genie</span>
        </h1>
        {panel && (
          <p className="hidden min-w-0 truncate text-sm text-muted-foreground sm:block">
            for <strong className="font-medium text-foreground">{panel.profile.name}</strong> · {panel.profile.diet} · {panel.profile.city}
            {panel.profile.allergens.length > 0 && <> · avoids {panel.profile.allergens.join(", ").replaceAll("_", " ")}</>}
          </p>
        )}
        <form action={signOut} className="ml-auto">
          <button className="rounded-full px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">Sign out</button>
        </form>
      </header>

      <main className="grid min-h-0 lg:grid-cols-[minmax(15.5rem,18.75rem)_1fr_minmax(17.5rem,21.25rem)]">
        {/* The scroll: every line so far. The stage only holds the latest exchange. */}
        <aside className={cn("min-h-0 flex-col border-r", view === "chat" ? "flex" : "hidden lg:flex")}>
          <h2 className="px-4 pt-4 pb-2 text-xs font-medium tracking-widest text-muted-foreground uppercase">The scroll</h2>
          {empty ? (
            <p className="px-4 text-sm text-muted-foreground">Your conversation with Genie collects here.</p>
          ) : (
            <MessageScroller label="Conversation" busy={busy} className="min-h-0 flex-1" viewportClassName="px-3 pb-4" contentClassName="min-h-full">
              <MessageGroup spacing="default">
                {messages.map((m) => {
                  const text = messageText(m);
                  if (!text) return null;
                  return (
                    <Message key={m.id} id={m.id} from={m.role === "user" ? "user" : "assistant"}>
                      {m.role !== "user" && <MessageAvatar className="bg-brand-soft text-brand">✦</MessageAvatar>}
                      <MessageContent>
                        <MessageBubble variant={m.role === "user" ? "solid" : "soft"}>
                          <MessageBubbleContent className="text-sm whitespace-pre-wrap">{rich(text)}</MessageBubbleContent>
                        </MessageBubble>
                      </MessageContent>
                    </Message>
                  );
                })}
              </MessageGroup>
            </MessageScroller>
          )}
        </aside>

        {/* The stage: Genie as a geometric orb, its latest words set large, and the controls below. */}
        <section className={cn("relative min-h-0 flex-col overflow-hidden", view === "stage" ? "flex" : "hidden lg:flex")}>
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 h-[60%] bg-[radial-gradient(ellipse_at_50%_0%,color-mix(in_oklab,var(--brand)_22%,transparent),transparent_70%)]"
          />
          <div className="relative flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-4 pt-6 pb-3">
            <GeometricOrb
              activity={activity}
              mode={mode}
              aria-label="Genie"
              className={cn("aspect-square shrink-0 text-foreground transition-[width] duration-500 ease-out", empty ? "w-44 sm:w-56 [@media(max-height:480px)]:w-32" : "w-24 sm:w-32 [@media(max-height:480px)]:w-16")}
            />
            <div className="mt-3 h-6 text-sm" aria-live="polite">
              {statusLine && <ThinkingShimmer>{statusLine}</ThinkingShimmer>}
            </div>

            {empty ? (
              <div className="mt-4 flex max-w-xl flex-col items-center gap-5 text-center">
                <p className="font-display text-3xl leading-tight sm:text-4xl">
                  {name ? `${name}, your` : "Your"} wish is my <em className="text-brand">menu</em>.
                </p>
                <p className="text-sm text-muted-foreground">Ask in English, Hinglish or Hindi, or tap the mic. I check your diet and allergies, and I never order without your yes.</p>
                <div className="flex flex-wrap justify-center gap-2">
                  {chips.map((s) => (
                    <button
                      key={s}
                      onClick={() => send(s)}
                      className="rounded-full border bg-card px-3.5 py-1.5 text-sm transition-colors hover:border-brand hover:text-brand"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="mt-2 w-full max-w-2xl space-y-4">
                {lastUser && (
                  <p className="text-sm text-muted-foreground">
                    <span className="mr-2 text-[0.7rem] font-semibold tracking-widest uppercase">You</span>
                    {messageText(lastUser)}
                  </p>
                )}
                {reply && (
                  <div>
                    <span className="text-[0.7rem] font-semibold tracking-widest text-brand uppercase">Genie</span>
                    <p className="font-display mt-1 text-lg leading-relaxed whitespace-pre-wrap sm:text-xl">{rich(reply)}</p>
                  </div>
                )}
                {showConfirm && confirm && (
                  <ToolApproval
                    tool="place_order"
                    title={
                      confirm.kind === "placed"
                        ? "Order placed"
                        : confirm.kind === "ask-again"
                          ? `Confirm ₹${confirm.summary.total} once more?`
                          : confirm.kind === "failed"
                            ? "The order didn't go through"
                            : "Place this order?"
                    }
                    description={
                      confirm.kind === "failed"
                        ? confirm.reason
                        : confirm.kind === "ask-again"
                          ? `Orders above ₹${DOUBLE_CHECK} need a second yes.`
                          : [confirm.summary.restaurant?.name, `₹${confirm.summary.total}`, confirm.summary.eta_minutes && `about ${confirm.summary.eta_minutes} min`]
                              .filter(Boolean)
                              .join(" · ")
                    }
                    parameters={[
                      ...confirm.summary.items.map((i) => ({ id: i.dish_id, label: `${i.quantity} ×`, value: `${i.name} · ₹${i.line_total}` })),
                      ...(confirm.summary.delivery_fee !== undefined ? [{ id: "fee", label: "Delivery", value: `₹${confirm.summary.delivery_fee}` }] : []),
                      { id: "total", label: "Total", value: `₹${confirm.summary.total}` },
                      ...(confirm.summary.delivery_address ? [{ id: "to", label: "To", value: confirm.summary.delivery_address }] : []),
                    ]}
                    defaultOpen
                    status={confirmStatus}
                    onApprove={() => decide("approved")}
                    onDeny={() => decide("denied")}
                    labels={{
                      viewDetails: "Bill",
                      allowOnce: confirm.kind === "ask-again" ? `Yes, ₹${confirm.summary.total}` : "Yes, place it",
                      deny: "Not now",
                      pending: "Needs your yes",
                      approving: "Placing",
                      complete: "Placed",
                      denied: "Not placed",
                      error: "Failed",
                    }}
                  />
                )}
                {error && <p className="text-sm text-destructive">Something went wrong. Please try again.</p>}
              </div>
            )}
          </div>

          <div className="relative mx-auto w-full max-w-2xl space-y-2 px-4 pb-4">
            {voice.canListen && (
              <div className="flex items-center justify-center gap-3">
                <VoiceNote
                  key={voice.interrupted}
                  level={activity}
                  disabled={busy}
                  maxDuration={60}
                  onRecordStart={voice.start}
                  onSend={voice.stop}
                  onDiscard={() => {
                    voice.stop();
                    setInput("");
                  }}
                  labels={{ record: "Speak your order", send: "Done speaking", discard: "Discard", recording: "Listening", sent: "Check the text, then send" }}
                  className="w-full max-w-sm"
                />
              </div>
            )}
            <PromptInput
              value={input}
              onValueChange={setInput}
              onSubmit={(v) => send(v)}
              loading={busy}
              onStop={stop}
              minRows={1}
              maxRows={5}
              models={Object.entries(LANGS).map(([value, label]) => ({ value, label, icon: <Languages className="size-3.5" /> }))}
              model={voice.lang}
              onModelChange={(v) => voice.setLang(v as Lang)}
              actions={[
                {
                  value: "read",
                  label: voice.readReplies ? "Stop reading replies" : "Read replies aloud",
                  description: "Uses your browser's voice",
                  icon: voice.readReplies ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />,
                },
                { value: "track", label: "Track my order", icon: <Bike className="size-4" /> },
                { value: "cart", label: "What's in my cart?", icon: <ShoppingBag className="size-4" /> },
                { value: "surprise", label: "Surprise me", icon: <Sparkles className="size-4" /> },
              ]}
              onAction={(a) => {
                if (a === "read") voice.setReadReplies(!voice.readReplies);
                else send(COMMANDS.find((c) => c.value === a)!.text);
              }}
              commands={COMMANDS}
              onCommand={(c) => send(COMMANDS.find((x) => x.value === c)!.text)}
              labels={{
                placeholder: voice.listening ? "Listening…" : "Tell Genie what you're craving, or type / for shortcuts",
                chooseModel: "Voice language",
              }}
            />
            <p className="text-center text-xs text-muted-foreground">{voice.error || "Voice uses your browser's speech service. Genie only acts through Twiggy's MCP tools."}</p>
          </div>
        </section>

        {/* Genie's mind and the order: the tool trace, the journey, the cart against the budget. */}
        <aside className={cn("min-h-0 flex-col gap-5 overflow-y-auto border-l px-4 py-4", view === "order" ? "flex" : "hidden lg:flex")}>
          <div>
            <h2 className="mb-2 text-xs font-medium tracking-widest text-muted-foreground uppercase">Genie&apos;s mind</h2>
            {trace.length ? (
              <AgentActivity
                key={lastAssistant?.id}
                items={trace}
                contentType="trace"
                status={turnIsLive ? "working" : "complete"}
                defaultOpen
                collapseOnComplete={false}
                activeLabel={activeCall ? WORKING_LABELS[activeCall.tool] : "Working"}
                summary={`Used ${trace.length} Twiggy tool${trace.length === 1 ? "" : "s"}`}
                maxHeight={240}
              />
            ) : (
              <p className="text-sm text-muted-foreground">Each tool Genie calls shows up here as it happens.</p>
            )}
          </div>

          <TodoList items={steps} title="Order journey" collapseOnComplete={false} maxHeight={320} />

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-medium tracking-widest text-muted-foreground uppercase">Cart</h2>
              {cartItems.length > 0 && (
                <ContextMeter
                  segments={segments}
                  limit={budget ?? DOUBLE_CHECK}
                  formatTokens={(n) => `₹${n}`}
                  align="end"
                  labels={{
                    trigger: `Cart: {percent}% of ${budget ? "your budget" : "the double-check line"}, {used} of {limit}`,
                    collapse: "Hide cart breakdown",
                    tokens: budget ? "of your {limit} budget" : "of {limit} (second-yes line)",
                    free: "Left",
                    warning: budget ? "Close to your budget." : `Close to ₹${DOUBLE_CHECK}; above it Genie asks twice.`,
                    danger: budget ? "Over your budget." : `Above ₹${DOUBLE_CHECK}: Genie will ask for a second yes.`,
                    warningReached: "Cart at {percent}% of the limit",
                  }}
                />
              )}
            </div>
            {!panel ? (
              <ThinkingShimmer className="text-sm">Loading…</ThinkingShimmer>
            ) : panel.cart.empty ? (
              <p className="text-sm text-muted-foreground">Empty</p>
            ) : (
              <div className="rounded-2xl border bg-card p-3 text-sm">
                <p className="text-muted-foreground">{panel.cart.restaurant?.name}</p>
                <ul className="my-2 space-y-1">
                  {panel.cart.items.map((i) => (
                    <li key={i.dish_id} className="flex gap-2">
                      <span>
                        {i.quantity} × {i.name}
                      </span>
                      <span className="ml-auto tabular-nums">₹{i.line_total}</span>
                    </li>
                  ))}
                </ul>
                <p className="flex justify-between border-t pt-2 font-medium">
                  <span>Total ₹{panel.cart.total}</span>
                  <span className="text-muted-foreground">~{panel.cart.eta_minutes} min</span>
                </p>
              </div>
            )}
          </div>

          {panel && panel.orders.orders.length > 0 && (
            <div className="space-y-2">
              <h2 className="text-xs font-medium tracking-widest text-muted-foreground uppercase">Recent orders</h2>
              <ul className="space-y-1.5 text-sm">
                {panel.orders.orders.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-baseline gap-x-2">
                    <span>
                      {o.restaurant.name} · ₹{o.total}
                    </span>
                    <span
                      className={cn(
                        "rounded-full px-2 text-xs",
                        o.status === "DELIVERED" ? "border border-ok text-ok" : o.status === "CANCELLED" ? "border text-muted-foreground" : "bg-brand-soft text-brand",
                      )}
                    >
                      {STATUS_LABEL[o.status] ?? o.status}
                    </span>
                    {o.expected_delivery_at && o.status !== "DELIVERED" && o.status !== "CANCELLED" && (
                      <small className="text-muted-foreground">by {clock(o.expected_delivery_at)}</small>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </main>

      {/* Phones get one panel at a time. */}
      <nav className="grid grid-cols-3 border-t lg:hidden" aria-label="Panels">
        {(
          [
            ["stage", "Genie"],
            ["chat", "Scroll"],
            ["order", "Order"],
          ] as const
        ).map(([v, label]) => (
          <button
            key={v}
            onClick={() => setView(v)}
            aria-pressed={view === v}
            className={cn("py-2.5 text-sm transition-colors", view === v ? "font-semibold text-brand" : "text-muted-foreground")}
          >
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}
