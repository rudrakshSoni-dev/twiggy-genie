"use client";

import { useActionState } from "react";
import { ALLERGENS, CITIES } from "@twiggy/core";
import { signInWithToken, signUp, type FormState } from "./actions";

const DIET_LABELS = { veg: "Vegetarian", jain: "Jain", eggetarian: "Eggetarian", nonveg: "Non-vegetarian" } as const;

export function SignIn() {
  const [state, action, pending] = useActionState<FormState, FormData>(signUp, {});
  const [tokenState, tokenAction, tokenPending] = useActionState<FormState, FormData>(signInWithToken, {});
  return (
    <div className="cards">
      <form action={action} className="card">
        <h2>Create a profile</h2>
        <label>
          Name
          <input name="name" placeholder="Asha" maxLength={80} />
        </label>
        <label>
          Diet
          <select name="diet" defaultValue="veg">
            {Object.entries(DIET_LABELS).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label>
          City
          <select name="city" defaultValue="Bengaluru">
            {CITIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <fieldset>
          <legend>Allergies</legend>
          {ALLERGENS.map((a) => (
            <label key={a} className="check">
              <input type="checkbox" name="allergens" value={a} /> {a.replace("_", " ")}
            </label>
          ))}
        </fieldset>
        {state.error && <p className="error">{state.error}</p>}
        <button disabled={pending}>{pending ? "Setting up…" : "Start ordering"}</button>
      </form>
      <form action={tokenAction} className="card">
        <h2>Have a token?</h2>
        <p className="muted">Use the same Twiggy token you gave Claude or another MCP client.</p>
        <label>
          API token
          <input name="token" placeholder="tw_…" required autoComplete="off" />
        </label>
        {tokenState.error && <p className="error">{tokenState.error}</p>}
        <button disabled={tokenPending}>{tokenPending ? "Checking…" : "Sign in"}</button>
      </form>
    </div>
  );
}
