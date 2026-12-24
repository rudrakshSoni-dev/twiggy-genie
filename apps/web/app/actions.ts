"use server";

import { redirect } from "next/navigation";
import { ALLERGENS, CITIES, DIETS } from "@twiggy/core";
import { ApiError, api } from "@/lib/api";
import { clearSession, setSession } from "@/lib/session";

export interface FormState {
  error?: string;
}

const pick = <T extends string>(v: FormDataEntryValue | null, allowed: readonly T[]): T | undefined =>
  allowed.includes(v as T) ? (v as T) : undefined;

export async function signUp(_: FormState, form: FormData): Promise<FormState> {
  const name = String(form.get("name") ?? "").trim().slice(0, 80);
  try {
    const { token } = await api<{ token: string }>("/v1/test-tokens", {
      method: "POST",
      body: JSON.stringify({
        name: name || undefined,
        diet: pick(form.get("diet"), DIETS),
        city: pick(form.get("city"), CITIES),
        allergens: form.getAll("allergens").filter((a): a is string => ALLERGENS.includes(a as never)),
        label: "web",
      }),
    });
    await setSession({ token, name });
  } catch (err) {
    return { error: err instanceof ApiError ? err.message : "Could not reach the Twiggy API." };
  }
  redirect("/chat");
}

export async function signInWithToken(_: FormState, form: FormData): Promise<FormState> {
  const token = String(form.get("token") ?? "").trim();
  try {
    const me = await api<{ name: string }>("/v1/me", { token });
    await setSession({ token, name: me.name });
  } catch (err) {
    return { error: err instanceof ApiError && err.status === 401 ? "That token is not valid." : "Could not reach the Twiggy API." };
  }
  redirect("/chat");
}

export async function signOut(): Promise<void> {
  await clearSession();
  redirect("/");
}
