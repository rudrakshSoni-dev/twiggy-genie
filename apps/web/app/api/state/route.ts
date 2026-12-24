import { api } from "@/lib/api";
import { getSession } from "@/lib/session";

/** Profile, cart and recent orders for the side panel. */
export async function GET() {
  const session = await getSession();
  if (!session) return Response.json({ error: "Sign in first." }, { status: 401 });
  const [profile, cart, orders] = await Promise.all([
    api("/v1/me", { token: session.token }),
    api("/v1/cart", { token: session.token }),
    api("/v1/orders?limit=5", { token: session.token }),
  ]);
  return Response.json({ profile, cart, orders });
}
