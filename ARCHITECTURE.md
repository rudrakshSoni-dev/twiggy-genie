# Architecture

Twiggy Genie has three pieces: the Twiggy Commerce API, the Twiggy MCP server (served by the same process) and Genie, Twiggy's own web agent. Genie reaches Twiggy only through the MCP tools, exactly like Claude or any other MCP client.

## Diagram

```mermaid
flowchart LR
  subgraph Clients
    C["Claude / ChatGPT / any MCP client"]
    W["Genie web app<br/>Next.js 16 (apps/web)"]
  end
  subgraph Genie["Genie agent (packages/genie)"]
    G["streamText + Gemini<br/>AI SDK v7"]
    M["@ai-sdk/mcp client<br/>bearer token of the signed-in user"]
  end
  subgraph API["Twiggy API (packages/api, Hono)"]
    MCP["/mcp<br/>Streamable HTTP, stateless,<br/>one McpServer per request"]
    REST["/v1 REST<br/>me, cart, orders, test-tokens"]
    CM["Commerce<br/>(packages/api/src/commerce)"]
    CORE["@twiggy/core<br/>diet/allergen check, ETA,<br/>status simulator, injection sanitizer"]
  end
  DB[("Postgres (Neon)<br/>or embedded PGlite")]

  C -- "MCP tools" --> MCP
  W -- "/api/chat (UI message stream)" --> G
  G --> M -- "MCP tools" --> MCP
  W -- "/api/state: profile, cart, orders" --> REST
  MCP --> CM
  REST --> CM
  CM --> CORE
  CM --> DB
```

**A turn in Genie.** The browser posts the conversation to `/api/chat`. The route opens an MCP session with the user's token, adds the current IST time and meal slot to the instructions, and streams Gemini's reply and tool calls back as a UI message stream. The page shows the tool calls live ("Genie's mind"), the order journey, the confirm card built from `preview_order`, and the cart and orders it polls from `/api/state`.

**Deployment.** Two Render services from `render.yaml`: `twiggy-api` (API + MCP) and `twiggy-genie-web` (Next.js), both on one Neon Postgres database. Without `DATABASE_URL`, the API runs embedded PGlite and seeds itself, which is how tests and local development run.

## Packages

| Package | Role |
| --- | --- |
| `packages/core` | Pure domain code: `checkDish` diet/allergen guardrail, ETA, order-status simulator, prompt-injection sanitizer |
| `packages/db` | One `query`/`transaction` interface over postgres-js (Neon) and PGlite; idempotent schema and seed |
| `packages/api` | Hono app: REST `/v1`, MCP `/mcp`, test tokens, commerce logic |
| `packages/genie` | Genie's system prompt, MCP connection and `runTurn` / `streamTurn` |
| `apps/web` | Next.js chat UI, sign-in, session cookie (JWT), beUI agent components |
| `evals` | Runs the 40 dataset intents against Genie and scores them from the tool trace |

## Data model

| Table | Key columns | Notes |
| --- | --- | --- |
| `restaurants` | `id`, `city`, `cuisine`, `is_open`, `lat`/`lng`, `description_clean`, `description_flagged` | Seeded from `data/restaurants.json`; descriptions are sanitized before any model sees them |
| `dishes` | `id`, `restaurant_id`, `veg_type`, `jain_friendly`, `spice_level`, `allergens` (jsonb), `price`, `prep_minutes` | Seeded from `data/dishes.json` |
| `users` | `id`, `diet`, `allergens` (jsonb), `city`, `address`, `lat`/`lng` | One per test-token profile |
| `api_tokens` | `token_hash`, `user_id`, `label`, `last_used_at` | Only the SHA-256 hash is stored; the token is the MCP bearer credential |
| `carts` | `user_id`, `restaurant_id`, `version` | Single-restaurant cart; `version` bumps on every change |
| `cart_items` | (`user_id`, `dish_id`), `quantity` | |
| `confirmations` | `id`, `cart_version`, `total`, `high_value`, `expires_at`, `used_at`, `acknowledged_at` | Issued by `preview_order`; bound to one cart version, 5-minute TTL, single use |
| `orders` | `id`, `items` (jsonb snapshot), `subtotal`, `delivery_fee`, `total`, `eta_minutes`, `address`, `confirmation_id` (unique), `placed_at`, `cancelled_at` | Status is derived from `placed_at` by the simulator rather than stored |

## Trade-offs

- **The server enforces safety, not the prompt.** Diet, allergens, closed restaurants, city, prices and the confirmation flow are plain code in `Commerce`, so a model mistake or a hostile MCP client can't place an unsafe or unconfirmed order. The cost is that the budget, which lives only in the user's words, is not enforced (eval misses #20 and #34; see README Roadmap).
- **Confirmation is a token, not a human check.** `preview_order` → `place_order(confirmation_id)` makes skipping the question deliberate and visible in the trace, and binding it to the cart version stops a stale yes from ordering a changed cart. The server still can't prove a human said yes.
- **Stateless MCP.** A fresh `McpServer` per request, bound to the bearer token's user, keeps the server horizontally scalable and simple on Render's free plan, at the cost of re-listing tools on every request.
- **Order status is computed, not stored.** The simulator derives `PLACED → … → DELIVERED` from `placed_at` and the ETA (`SIM_SPEED` speeds it up), so there is no background job to run or fail. Cancellation is the only stored transition.
- **No ORM.** A thin SQL layer over postgres-js and PGlite lets tests and local dev run against a real Postgres in WASM with no Docker. jsonb parameters need a `$n::text::jsonb` cast because postgres-js double-encodes strings.
- **Genie has only the MCP tools.** It can't touch the database or the REST API, so Genie is a fair test of the MCP server and behaves like any external assistant.
- **Evals are deterministic.** Checks read the tool trace and the database instead of asking an LLM judge, so a pass means the right tool calls happened. Free-tier Gemini rate limits mean full runs are slow (`--rpm 14 --concurrency 1`).
- **beUI components are vendored source.** They come in through the shadcn CLI as editable files, which brings Tailwind v4 and means `apps/web` turns off `noUncheckedIndexedAccess`, since that code isn't written for it.
- **Browser speech.** Voice uses the browser's Web Speech API: no extra service or key, but no Firefox support and weaker Indian-language accuracy than a hosted model.
