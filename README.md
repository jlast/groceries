# Weektable

A shared-household meal planner and grocery companion for Jumbo. Built with Next.js, TypeScript, React, Node 24's SQLite, and the MCP client SDK.

## Run locally

Requires **Node.js 24+**.

```sh
npm ci
cp .env.example .env.local
npm run dev
```

Open **http://127.0.0.1:3000**, choose **Join your household**, and create an account. With no invite code configured, the development invite is `welcome-home`. Passwords must contain at least 10 characters. Other household members use the same invitation and create their own accounts.

The app works without an AI key or a Jumbo connection. Four editable starter recipes are included; the meal plan starts empty. SQLite is initialized automatically at `data/weektable.sqlite`. Restarting preserves your data.

## What works

- Separate household-member logins, salted scrypt passwords, signed HTTP-only sessions, and a shared household.
- Recipe creation, editing and deletion; structured ingredients, servings, minutes, instructions, and tags.
- A weekly breakfast/lunch/dinner/snack planner with serving adjustments.
- Automatic ingredient aggregation, compatible unit conversion, pantry subtraction, recurring weekly essentials, and household additions.
- Week-scoped shopping checkmarks. A quantity change resets that generated item's checkmark. Preparation never duplicates manual additions.
- Household settings: budget target, dietary preferences, servings, planning day/time, timezone and preferred delivery day/window.
- Durable once-per-day scheduled preparation of **next week's local shopping draft**, using existing plans. Runs every minute while the single app server is online, including same-day catch-up after restart. Does not generate a meal plan or send anything to Jumbo automatically.
- Optional AI chat: creates recipes, adds extras, schedules existing recipes individually or for a whole week. Changes are validated and saved atomically, with shared-edit revision checks.
- Optional Jumbo MCP: product search, live basket reads, and explicitly sending unchecked shopping items to the **Jumbo shopping list**.
- Responsive phone/desktop layout, home-screen web manifest, Docker deployment, GitHub checks and manual AWS deployment workflow.

The app polls household state every 30 seconds; it is not a real-time collaboration service. The initial implementation is for **one trusted household per deployment**. Everyone has equal permissions. No account-recovery email service is configured.

## AI configuration and cost

Set `OPENAI_API_KEY` in `.env.local` (or `.env` for Docker). Default model: `gpt-4.1-mini`, configurable using `OPENAI_MODEL`. The app uses the OpenAI Chat Completions tool protocol; credentials never go to the browser. The provider receives your message, recent personal chat history, household preferences, recipe ingredient summaries, relevant plans and pantry data. It does not receive Jumbo credentials or other members' passwords.

Arithmetic, pantry subtraction, manual changes, schedules and list generation do not use AI. There is one provider request per chat turn, limited context, and at most 4,096 generated tokens. Model tool calls are validated before any household change is saved. Chat currently does not call Jumbo; use the Shopping screen for that connection.

Hard monthly allowances default to **200,000 input tokens / 40,000 output tokens**, shared across the household, resetting by UTC calendar month. Configure `AI_MONTHLY_INPUT_TOKENS` and `AI_MONTHLY_OUTPUT_TOKENS`. The app reserves a conservative allowance before each request and reconciles it to provider-reported usage. An uncertain network failure retains the reservation. These are **token ceilings, not a euro-denominated billing guarantee**. Set a monetary limit in your provider account too. Actual prices depend on your configured model.

## Connect Jumbo

Uses [Robert-SD/jumbo-mcp](https://github.com/Robert-SD/jumbo-mcp), pinned in Compose to `7913bad2725b35b4c427425cce630102bc4bcb64` (v0.6.0).

### Local MCP

Clone that server separately, install/build it using its README, and complete its interactive login **on your own machine**:

```sh
# In your separate jumbo-mcp checkout:
npm ci
npm run build
npm run login -- --save
# Set these in the MCP environment, not the Weektable browser:
# JUMBO_TOKENS_FILE=/absolute/persistent/path/tokens.json
# MCP_HTTP_AUTH_TOKEN=<a-random-secret>
npm run start:http
```

Set matching values in this app's `.env.local` and restart:

```dotenv
JUMBO_MCP_URL=http://127.0.0.1:3001/mcp
JUMBO_MCP_TOKEN=<the-same-secret>
```

Set `MCP_HTTP_PORT=3001` on the MCP server to avoid the app's port 3000. Set `JUMBO_TOKENS_FILE` **before login as well as before serving** so both use the same file. One long-lived MCP server owns the Jumbo session; its upstream token store handles locking and rotating refresh-token persistence. Do not bootstrap multiple servers with the same refresh token.

The Shopping screen displays transport connectivity and exposes live calls. “Connected” means the MCP endpoint responds, not that Jumbo authentication has been independently verified. An expired Jumbo login is reported when a tool is called. No real account calls have been performed during development.

### Capabilities and remaining integration work

The pinned server provides shopping-list writes and basket reads. It has **no basket-write, delivery-slot or order-submission tools**. Accordingly:

- Sending items to the Jumbo list adds free-text quantity-bearing terms with upstream deduplication. It is not SKU matching, pack-size optimization, or basket synchronization. Changed quantities may need cleanup in Jumbo; we never silently remove your existing list entries.
- Delivery settings are preferences, **not reservations**.
- Product results are shown as the MCP's JSON payload for now; automatic product matching is not implemented.
- The app links to Jumbo for checkout. It **cannot submit an order**. Both the HTTP API and MCP wrapper allowlist reject order/payment operations, even if a future server advertises them.

The next integration milestone requires an authenticated Jumbo browser session to establish working basket mutations and delivery selection. No unsupported API mutations have been invented.

Before enabling order submission, implement a durable approval record bound to the exact live basket, quantities, total/fees, delivery slot, address and approving member; expire it on material changes; require explicit final consent; and reconcile ambiguous submission responses before retrying. Scheduled jobs must never create approval. This version does not claim that future checkout flow is implemented.

## Planning semantics

- Ingredient matching is normalized exact-name matching, not AI or fuzzy matching. Use consistent names (e.g. `Milk` in both pantry and recipes).
- Converts kg ↔ g and litres ↔ ml. Pieces, tsp and tbsp remain separate units. No mass/volume assumptions or rounding to purchasable packs.
- Recipe quantities scale by `planned servings / recipe servings`.
- Essentials are **weekly additions**, combined with recipe demand before subtracting pantry quantities. “Top up to a stock level” is not yet a separate rule.
- Pantry is manually maintained and is not consumed automatically. It is subtracted independently from each week's requirements; keep it current when changing weeks.
- Household extras are a standing shared list until removed; checkmarks are per week.
- One recipe per date and meal slot; adding another replaces that slot. Deleting a recipe used by a plan is blocked.
- Budget is a stored target, not a validated basket estimate. Preferences guide AI suggestions; ingredient labels remain the source for allergen information.

## Production on AWS Lightsail

Use a Linux instance with Docker and the Compose plugin, a static IP and a domain pointing to it. A small instance with around 2 GB RAM is a sensible starting point; GitHub builds the production image. Verify current regional AWS pricing before provisioning. Allow ports 80/443 and restrict SSH to your access needs.

1. Put this project at `/opt/weektable` and ensure your deploy user owns that directory and can use Docker.
2. Copy `.env.example` to `/opt/weektable/.env`. Generate **different** secrets with `openssl rand -hex 32` for `AUTH_SECRET`, `HOUSEHOLD_INVITE_CODE`, and `JUMBO_MCP_TOKEN`. Set `APP_DOMAIN=groceries.example.com`. Add an AI key if desired. Set restrictive permissions on this environment file.
3. Keep `JUMBO_MCP_URL` empty if starting without Jumbo. Its token variable is required by Compose's configuration interpolation even when the optional service is not started.
4. Start the HTTPS app:

   ```sh
   docker compose --profile production up -d --build app proxy
   ```

Caddy provisions HTTPS. Production session cookies require HTTPS. The app binds port 3000 to host loopback only; the MCP is private to the container network. The database uses the `household-data` named volume. The health endpoint is `/api/health` and returns unavailable if production auth settings are incomplete.

For containerized Jumbo, finish login locally with `JUMBO_TOKENS_FILE` pointing to an explicitly chosen file, and transfer that current token file securely to `/opt/weektable/data/jumbo/tokens.json`. Set the host directory/file permissions so only your deployment user and the MCP container can access them. Stop the local MCP before starting the remote one, to avoid competing token owners. Set `JUMBO_MCP_URL=http://jumbo:3000/mcp` and matching `JUMBO_MCP_TOKEN`, then:

```sh
docker compose --profile jumbo up -d --build jumbo
docker compose --profile production up -d app proxy
```

The MCP's `/data` bind mount is mandatory; losing rotated tokens requires another interactive login. Host or cloud snapshots should include the current database **and** token storage, stored as credentials. Stop the app before a filesystem database backup or use SQLite's online backup API; do not copy only a live WAL-mode `.sqlite` file. Do not run `docker compose down -v` unless deliberately erasing named volumes.

### Deploy through GitHub

Push this standalone repository to your GitHub repository. No remote, commits, AWS resources or deployments were created automatically.

`checks.yml` runs type checks, unit/integration tests, production build and Chromium end-to-end checks.

`deploy.yml` is **manually triggered**. Configure a GitHub `production` environment and these secrets:

| Secret | Value |
|---|---|
| `DEPLOY_HOST` | Lightsail hostname or static IP |
| `DEPLOY_USER` | SSH deployment user |
| `DEPLOY_SSH_KEY` | Private key for that user |
| `DEPLOY_KNOWN_HOSTS` | Verified SSH host-key line for the host |

The server must already have `/opt/weektable/deploy/`, Docker/Compose and its configured `.env`. The workflow tests/builds the app, pushes a commit-tagged image to GHCR, copies Compose/Caddy configuration and pulls/restarts the app over SSH. Existing data volumes and the separately started MCP survive app deployments. The temporary GitHub token grants the server access to pull that image during deployment; future pulls require another valid token. Images are tagged by commit so rollback can target a known previous image. Database schema is initialized additively at startup; future destructive schema changes will need explicit migrations.

## Verification

```sh
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Tests cover arithmetic/unit conversion, stale edits, atomic failed mutations, preparation idempotency, scoped checkmarks, timezone scheduling, password verification, mocked AI changes/allowances, checkout rejection, the actual MCP HTTP client against a fixture server, and an authenticated browser journey on desktop/mobile. Tests use separate disposable databases and no live AI/Jumbo accounts.
