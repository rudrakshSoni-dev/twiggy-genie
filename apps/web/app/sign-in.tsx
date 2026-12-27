"use client";

import { useActionState, type ReactNode } from "react";
import { useAnimationFrame, useMotionValue } from "motion/react";
import { ALLERGENS, CITIES } from "@twiggy/core";
import { signInWithToken, signUp, type FormState } from "./actions";
import { GeometricOrb } from "./chat/geometric-orb";

const DIET_LABELS = { veg: "Vegetarian", jain: "Jain", eggetarian: "Eggetarian", nonveg: "Non-vegetarian" } as const;
const PROMISES = ["Knows your diet and allergies", "Never orders without your yes", "English, Hinglish or हिन्दी"];

/** A radio or checkbox drawn as a pill; the native input stays for forms and keyboards. */
function Chip({ type, name, value, defaultChecked, children }: { type: "radio" | "checkbox"; name: string; value: string; defaultChecked?: boolean; children: ReactNode }) {
  return (
    <label className="cursor-pointer">
      <input type={type} name={name} value={value} defaultChecked={defaultChecked} className="peer sr-only" />
      <span className="inline-flex rounded-full border px-3.5 py-1.5 text-sm text-muted-foreground transition-colors select-none hover:text-foreground peer-checked:border-brand peer-checked:bg-brand-soft peer-checked:text-brand peer-focus-visible:ring-2 peer-focus-visible:ring-ring">
        {children}
      </span>
    </label>
  );
}

const field = "w-full rounded-xl border bg-background/60 px-3.5 py-2.5 text-sm outline-none transition-colors placeholder:text-muted-foreground/70 focus:border-brand";
const legend = "mb-2 text-xs font-medium tracking-widest text-muted-foreground uppercase";

export function SignIn() {
  const [state, action, pending] = useActionState<FormState, FormData>(signUp, {});
  const [tokenState, tokenAction, tokenPending] = useActionState<FormState, FormData>(signInWithToken, {});

  // Typing stirs the orb a little; it settles back on its own.
  const activity = useMotionValue(0);
  useAnimationFrame(() => activity.set(activity.get() * 0.94));
  const stir = () => activity.set(Math.min(1, activity.get() + 0.35));

  return (
    <main className="relative grid min-h-dvh overflow-x-hidden lg:grid-cols-[1.1fr_1fr]">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_28%_35%,color-mix(in_oklab,var(--brand)_20%,transparent),transparent_60%)]"
      />

      <section className="relative flex flex-col items-center justify-center px-6 pt-10 pb-6 text-center lg:items-start lg:pl-[8vw] lg:text-left">
        <h1 className="font-display text-2xl font-semibold tracking-tight">
          Twiggy <span className="text-brand italic">Genie</span>
        </h1>
        <GeometricOrb activity={activity} mode={pending || tokenPending ? "think" : "idle"} aria-label="Genie" className="my-4 aspect-square w-48 text-foreground sm:w-64 lg:w-80 [@media(max-height:570px)]:w-44" />
        <p className="font-display text-4xl leading-tight sm:text-5xl">
          Your wish is my <em className="text-brand">menu</em>.
        </p>
        <p className="mt-3 max-w-md text-muted-foreground">Tell Genie what you feel like eating. It checks every dish against your diet and allergies, and it never orders without asking you first.</p>
        <ul className="mt-5 flex flex-wrap justify-center gap-2 lg:justify-start">
          {PROMISES.map((p) => (
            <li key={p} className="rounded-full border bg-card/60 px-3 py-1 text-xs text-muted-foreground">
              {p}
            </li>
          ))}
        </ul>
      </section>

      <section className="relative flex items-center justify-center px-4 pt-4 pb-12 lg:py-10 lg:pr-[6vw]">
        <div className="w-full max-w-md space-y-4">
          <form action={action} className="space-y-5 rounded-3xl border bg-card/80 p-6 shadow-2xl shadow-black/20 backdrop-blur">
            <div>
              <h2 className="font-display text-2xl">Tell Genie about you</h2>
              <p className="mt-1 text-sm text-muted-foreground">Every search, cart and order is checked against this.</p>
            </div>

            <label className="block">
              <span className={legend}>Name</span>
              <input name="name" placeholder="Asha" maxLength={80} onInput={stir} className={`${field} mt-2`} />
            </label>

            <fieldset>
              <legend className={legend}>Diet</legend>
              <div className="flex flex-wrap gap-2">
                {Object.entries(DIET_LABELS).map(([v, l]) => (
                  <Chip key={v} type="radio" name="diet" value={v} defaultChecked={v === "veg"}>
                    {l}
                  </Chip>
                ))}
              </div>
            </fieldset>

            <fieldset>
              <legend className={legend}>City</legend>
              <div className="flex flex-wrap gap-2">
                {CITIES.map((c) => (
                  <Chip key={c} type="radio" name="city" value={c} defaultChecked={c === "Bengaluru"}>
                    {c}
                  </Chip>
                ))}
              </div>
            </fieldset>

            <fieldset>
              <legend className={legend}>I avoid</legend>
              <div className="flex flex-wrap gap-2">
                {ALLERGENS.map((a) => (
                  <Chip key={a} type="checkbox" name="allergens" value={a}>
                    {a.replace("_", " ")}
                  </Chip>
                ))}
              </div>
            </fieldset>

            {state.error && <p className="text-sm text-destructive">{state.error}</p>}
            <button
              disabled={pending}
              className="w-full rounded-full bg-brand py-3 font-semibold text-primary-foreground transition-[opacity,transform] hover:opacity-90 active:scale-[0.98] disabled:opacity-60"
            >
              {pending ? "Waking Genie…" : "Start ordering"}
            </button>
          </form>

          <details className="group rounded-2xl border bg-card/50 px-5 py-3.5 backdrop-blur">
            <summary className="cursor-pointer list-none text-sm text-muted-foreground transition-colors select-none hover:text-foreground">
              Already have a Twiggy token? <span className="text-brand">Sign in with it</span>
              <span className="float-right transition-transform group-open:rotate-45">+</span>
            </summary>
            <form action={tokenAction} className="mt-3 space-y-3">
              <p className="text-sm text-muted-foreground">Use the same token you gave Claude or another MCP client.</p>
              <input name="token" placeholder="tw_…" required autoComplete="off" aria-label="API token" className={field} />
              {tokenState.error && <p className="text-sm text-destructive">{tokenState.error}</p>}
              <button
                disabled={tokenPending}
                className="w-full rounded-full border border-brand py-2.5 text-sm font-semibold text-brand transition-colors hover:bg-brand-soft disabled:opacity-60"
              >
                {tokenPending ? "Checking…" : "Sign in"}
              </button>
            </form>
          </details>
        </div>
      </section>
    </main>
  );
}
