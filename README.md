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
- Personal email subscriptions for menu readiness, verified Jumbo-list readiness, shopping issues, order reminders and exhausted automatic-menu attempts; each member has separate opt-outs.
- Recipe creation, editing and deletion; structured ingredients, servings, minutes, instructions, and tags.
- A delivery-week breakfast/lunch/dinner/snack planner with serving adjustments: Thursday delivery means Thursday through Wednesday.
- Automatic ingredient aggregation, compatible unit conversion, pantry subtraction, recurring weekly essentials, and household additions.
- Week-scoped shopping checkmarks. A quantity change resets that generated item's checkmark. Preparation never duplicates manual additions.
- Household settings: budget target, dietary preferences, servings, planning day/time, timezone and preferred delivery day/window.
- Optional automatic dinner-menu generation at the household's planning day/time, using suitable saved recipes and leaving shortages as new recipe proposals. Existing meals stay in place; drafts enter the recipe book and shopping list only after choosing **Bewaar en plan in**.
- Durable preparation of the upcoming delivery period's local shopping draft. The scheduler checks every minute while the app server is online and catches up on missed planning times before the delivery date.
- Optional AI chat: creates recipes, adds extras, schedules existing recipes individually or for a whole week, and reads named Jumbo lists for individual recipe imports. Changes are validated and saved atomically, with shared-edit revision checks.
- Optional Jumbo MCP: product search, live basket reads, and explicitly sending unchecked shopping items to the **Jumbo shopping list**.
- Responsive phone/desktop layout, home-screen web manifest, Docker deployment, GitHub checks and manual AWS deployment workflow.

The app polls household state every 30 seconds; it is not a real-time collaboration service. The initial implementation is for **one trusted household per deployment**. Everyone has equal permissions. No account-recovery email service is configured.

## AI configuration and cost

Set `OPENAI_API_KEY` in `.env.local` (or `.env` for Docker). Default model: `gpt-4.1-mini`, configurable using `OPENAI_MODEL`. The app uses the OpenAI Chat Completions tool protocol; credentials never go to the browser. The provider receives your message, recent personal chat history, household preferences, recipe ingredient summaries, relevant plans and pantry data, plus the names and product details of Jumbo lists you ask the assistant to read. It does not receive Jumbo credentials or other members' passwords.

Ingredient arithmetic, pantry subtraction, manual changes and shopping-list calculations do not use AI. Ordinary chat uses one provider request; reading Jumbo lists can use up to four requests to feed tool results back to the model. Each chat request is limited to 4,096 generated tokens and separately counted against the household allowance. A turn is bounded to five tool calls and 55 seconds. Model tool calls are validated before any household change is saved. The assistant's Jumbo tools are read-only; sending shopping items to Jumbo remains an explicit action on the Shopping screen.

Dinner-menu generation separates suitability assessment from new recipe proposals. The first structured request assesses saved dinner recipes against eating preferences using their actual ingredients and tags. Fixed required reference keys ensure every candidate has exactly one assessment; the model never chooses recipe IDs or dates. The app assigns suitable recipes to open dates, each at most once, preferring those used less recently. Only shortages trigger a second request for new proposals, again with fixed required slot references. Each stage permits at most one corrective request including the previous answer and specific validation feedback, within one shared 50-second deadline. Assessment requests allow up to 6,000 output tokens; proposals allow up to 10,000 depending on the shortage. All requests use the same household token limits. New suggestions remain drafts, not automatically saved recipes.

Hard monthly allowances default to **2,000,000 input tokens / 40,000 output tokens**, shared across the household, resetting by UTC calendar month. Configure `AI_MONTHLY_INPUT_TOKENS` and `AI_MONTHLY_OUTPUT_TOKENS`. The app reserves a conservative allowance before each request and reconciles it to provider-reported usage. An uncertain network failure retains the reservation. These are **token ceilings, not a euro-denominated billing guarantee**. Set a monetary limit in your provider account too. Actual prices depend on your configured model.

### Recipe images

In **Receptenboek**, choose **Maak AI-afbeelding**. The image is generated once and saved on the existing data volume under `recipe-images/`; subsequent views read the saved file. **Nieuwe AI-afbeelding** explicitly requests a replacement. The image provider receives that recipe's title, ingredient names and preparation. Image requests use the same server-side API key with Images permission, default to `gpt-image-2.6-flare`, low quality, one 1024×1024 WebP, and are billed separately from chat tokens.

Generation runs after the HTTP response, with a persistent status and a four-minute lease. A stopped server marks the attempt interrupted after expiry rather than silently retrying a paid call. Images are served through authenticated household endpoints. Defaults allow 50 image attempts per UTC month (`AI_MONTHLY_IMAGES`); explicit provider rejection refunds an attempt, while uncertain failures retain it. `OPENAI_IMAGE_MODEL` selects the image model. These two optional values can be added to the AWS app secret and applied by deployment. Household settings show the image allowance used.

## Automatic evening menus and delivery weeks

In **Huishouden**, set **Gewenste bezorgdag**, eating preferences and standard servings. The calendar and shopping list now cover seven days from that delivery day. With Thursday delivery, both run Thursday through Wednesday; previous meals keep their actual dates and historical shopping checkmarks are retained under their original periods rather than copied to a different week.

To automate planning, enable **Avondmenu automatisch invullen** and choose a planning day/time, for example Wednesday at 18:00 for the coming Thursday. The separate shopping-draft toggle remains available. Menu automation defaults to off for existing households. A planning time on the delivery day itself targets the following delivery week. Times use the household timezone, including DST. After a restart, a missed plan is caught up only while its delivery date is still in the future.

Use **Onze week → Vul lege dagen** to generate immediately for the selected period. Navigate with **Volgende week** when preparing the next delivery. Only coming empty dinner slots are considered; existing meals, other meal slots and current proposals are preserved. Suitable saved recipes are used at most once in the period. When too few are available, the remaining dates receive proposals with explicit portions, ingredients and preparation. **Bewaar en plan in** atomically saves that recipe and its dinner slot; **Voorstel overslaan** removes a draft. Proposed ingredients are excluded from groceries until acceptance. Changes to preferences, servings or delivery configuration invalidate old drafts.

The panel shows dinner/proposal counts, the automatic schedule, last completion and failures. An incomplete suitability assessment never schedules unassessed recipes. If only proposal generation fails, confirmed suitable saved recipes are still scheduled; the panel explains the remaining shortage and **Vul lege dagen** retries only unfilled dates. That partial run remains failed for automatic retry and does not send a menu-ready email. With no valid selections or proposals, failures preserve the entire state. Concurrent household edits always reject the whole stale result. Shared token accounting is used by chat and menu generation. A durable per-period lease prevents concurrent generation. A successful scheduled run is not repeated; failures retry at most three times, at least 15 minutes apart. Manual generation can be retried explicitly. An expired running lease can recover after a restart. No SQLite transaction is held during AI requests; validated meals, proposals and run status are committed together after checking the original household revision.

## Personal email notifications

Each member opens **Huishouden → E-mailmeldingen**, enters their own address and enables the desired categories. Subscriptions default to off until that member opts in. Preferences are stored separately from shared household settings; the API always acts on the authenticated member and never returns another member's email or unsubscribe token.

- **Weekmenu klaar:** after a successfully committed menu, with the selected recipes and any proposals still needing acceptance.
- **Jumbo-lijst klaar:** only after independent product read-back confirms the send. Includes product names, explains that quantities are not confirmed, and never claims an order was placed.
- **Boodschappen hebben aandacht nodig:** unresolved/unavailable product choices or an unconfirmed send. A successful send cancels a still-pending attention message.
- **Bestelherinnering:** individually configurable 1–6 days before the preferred delivery day, at a chosen household-local time. Missed reminders are caught up while delivery is still in the future. It cannot detect completed Jumbo orders or reserve slots.
- **Automatische voorbereiding mislukt:** after the third failed scheduled menu attempt, with a link to retry or plan manually. A later successful menu cancels an unsent failure message.

Events are deduplicated by category and delivery week (reminders additionally by member); repeated clicks or scheduler polls do not send additional messages. A persistent SQLite outbox waits two minutes and combines nearby menu/list-ready events for each recipient, respecting that recipient's category switches. The server processes mail every minute, retries failed deliveries up to three times, and expires messages older than two days. Preference changes and opt-outs cancel queued mail; changing email or re-subscribing invalidates previous tokens. A send already in flight cannot be recalled. Provider acceptance and local acknowledgement are not transactional, so an interrupted/ambiguous delivery can rarely be duplicated on retry.

Every email has a no-login opt-out link and `List-Unsubscribe`/one-click headers. Opening the link shows confirmation; only POST unsubscribes, so mail scanners following GET links do not opt people out. Unsubscribe affects only that member, is idempotent and disables all categories through the main switch.

### Amazon SES setup

Mail uses the AWS SDK credential chain and **Amazon SES v2**. Set:

```dotenv
AWS_REGION=eu-west-1
EMAIL_FROM=weektable@your-verified-domain.example
APP_URL=https://your-public-weektable-address
```

Verify the sender address/domain in SES in that region and enable SES production access to send to unverified recipient addresses (in the SES sandbox, recipients must also be verified). On GitHub, use production environment variable **EMAIL_FROM** to override the workflow's default sender; deployment saves that value in the application secret. AWS deployment sets `APP_URL` to the CloudFront site URL and supplies the instance role's `ses:SendEmail` permission; IMDSv2 hop limit 2 allows Docker to retrieve role credentials without static AWS keys. No SES identity can be automatically verified without an address/domain you control. Until these values are configured, settings show that mail is unavailable and no provider requests are made. Provider failures are visible in the member's email settings without exposing provider responses.

The production workflow defaults `EMAIL_FROM` to `jeroenvanderlast@gmail.com` unless the environment variable overrides it. It inspects the SES identity and creates it only if missing, which sends the verification request to that inbox. Existing identities are preserved without repeated verification emails. The deployment summary reports sender verification and SES sandbox/production status. A person with access to the sender inbox must confirm the verification link; deployment cannot perform that step.

## Connect Jumbo

Uses [Robert-SD/jumbo-mcp](https://github.com/Robert-SD/jumbo-mcp), pinned in Compose to `7913bad2725b35b4c427425cce630102bc4bcb64` (v0.6.0).

The AWS and Compose images add saved-list tools through `deploy/jumbo-server.mjs`, reusing the upstream client and rotating token store. `jumbo_list_saved_lists` reads personal, favourite-product or followed/shared lists; `jumbo_get_saved_list` reads one selected list with pagination. Their GraphQL selections were observed in Jumbo's own `/lijstjes` frontend, rather than invented endpoints. `jumbo_sync_products` uses the supported `EditShoppingListItems` operation to write actual SKU rows and verifies them before retiring old app notes. The older quantity-text tool remains for compatibility but is not used by the website's Send button. The shared Dockerfile uses a pinned `jumbo-source` build context; local builds need Docker BuildKit and Compose 2.17 or newer.

### Choose actual Jumbo products

In **Boodschappenlijst**, **Naar Jumbo-lijst sturen** first searches real catalogue products in batches. A certain name/pack match is selected automatically; multiple plausible brands, milk variants, missing packs or unavailable saved choices produce a product-choice prompt. Only after all choices are resolved does sending begin. Closing a choice prompt cancels sending. Previously chosen available products are reused. Searches use MCP directly and do not consume GPT tokens.

You can still use **Jumbo-product kiezen** on an individual ingredient to search and set a preference in advance. **Ander Jumbo-product kiezen** changes it; **Productkeuze vergeten** clears it so the next send searches again. Choices are verified by SKU and stored under quantity-independent ingredient keys.

Sending now calls the product-only MCP operation: nonempty SKUs and an empty `term`, which is the actual product-row shape rather than a note. There is no note fallback. Existing canonical products are reused; ingredient aliases selecting the same SKU become one product entry. Old app-tracked rows or exact legacy quantity notes for the requested ingredients are retired only after the real products have been read back. Cleanup intent is durable so retrying does not duplicate products. Other manual notes and unrelated entries remain untouched. Existing SKU-only entries are enriched with real catalogue names rather than `Product 753536PAK`.

The requested ingredient quantities remain in Weektable. This shopping-list API has no structured quantity field; this operation confirms product SKUs, not package counts. Pack counts are not automatically calculated and the basket is not changed. Unknown/unavailable selections stop the send instead of becoming notes.

### Import named lists through the kitchen assistant

After deploying the extended MCP, ask:

1. **‘Laat mijn eigen en bewaarde Jumbo-lijstjes zien.’**
2. **‘Lees het lijstje Linzensoep.’**
3. **‘Importeer Linzensoep als recept voor vier personen. Gebruik 300 g linzen en stel een bereiding voor.’**

The assistant reads actual list data and asks about missing quantities/servings. A Jumbo list contains products, pack sizes and shopping quantities, not a cooking method or necessarily the amounts used in a recipe. Suggested preparation is identified as assistant-generated. The original source list is left unchanged.

One list can be imported per turn, after all its pages have been read. The source list ID and title are stored with the recipe, displayed as a **Jumbo-lijstje** badge, and preserved when editing it. Reimporting the same list is blocked while its recipe exists. Merely viewing lists does not change recipes. An unread, empty or partially read list cannot be imported. Jumbo authentication and API errors stop the import rather than creating a recipe from invented list data.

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

- Sending items uses matched or confirmed SKUs and verifies actual product rows, never notes. Compatible ingredient demands are combined before matching; repeated sends reuse the same products. Remote identities and pending app-note cleanup are saved in `/data/weektable-list-sync.json`. Unrelated entries are preserved. Automatic package-count optimization and basket synchronization are not implemented.
- The website independently reads the live Jumbo list before and after the sync call. It verifies every requested SKU and derives counts from those snapshots instead of trusting MCP counters. A missing requested SKU rejects the success response; read retries never replay writes. If a list row ID is also reported as a basket-line ID, that row alone is not accepted as independent shopping-list proof, nor removed during note cleanup. The sender then needs a separately confirmed shopping-list product.
- **Teruggelezen bij Jumbo → Deze verzending** shows the selected product names, SKUs, local requested quantities, before/after presence and verification time. The full API list is expandable and no longer clipped to a short scroll area. **Jumbo-lijst bekijken** rereads it, and the receipt flags a requested product that has since disappeared. This evidence concerns the Jumbo API's active list and product codes; it does not assert that requested package counts were saved or that the mobile app UI was independently inspected.
- Delivery settings are preferences, **not reservations**.
- Product matching is conservative and prompts on uncertainty. The per-ingredient picker provides an override. The separate generic search panel still exposes the MCP response for inspection.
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

## Deploy to AWS through GitHub (no domain needed)

The **Deploy to AWS** workflow runs automatically on pushes to `main` and can also be started manually. It creates and updates a CloudFormation stack in the sandbox account. It uses GitHub OIDC, ECR repositories for the app and Jumbo MCP, one `t3.small` EC2 server, an encrypted 10 GB EBS data disk, Secrets Manager, Systems Manager and CloudFront. CloudFront provides an HTTPS `*.cloudfront.net` address. AWS charges for these resources while they exist, including the server, disks, public IPv4 address and secrets.

### One-time GitHub setup

In **Settings → Environments → production**, add:

| Type | Name | Value |
|---|---|---|
| Variable | `AWS_ROLE_ARN` | `arn:aws:iam::006123894409:role/GitHubDeployGroceries` |
| Variable | `AWS_REGION` | `eu-west-1` |
| Secret | `HOUSEHOLD_INVITE_CODE` | A long, random invitation code of your choice |
| Secret | `OPENAI_API_KEY` | Optional OpenAI API key; required only for chat |

Restrict this environment's deployment branches to **main**. The AWS role's OIDC trust must require audience `sts.amazonaws.com` and subject `repo:jlast@1931260/groceries@1492311374:environment:production`. GitHub includes the owner and repository IDs in this repository's actual OIDC subject; use the complete value shown by the workflow's identity check. The workflow also rejects other branches and AWS accounts. The role currently uses the sandbox's `AdministratorAccess` policy so it can provision the infrastructure. No AWS access key or SSH key is needed.

The production `AUTH_SECRET` and private `JUMBO_MCP_TOKEN` are generated automatically and stay in AWS Secrets Manager. The latter authenticates the app to the MCP, not to Jumbo itself. The local `.env.local` file and local SQLite data are not uploaded. The deployed website starts with a new household database. Changing the invite code does not remove existing members.

### Run a deployment

1. Commit and push the project to `jlast/groceries` on `main`.
2. The push automatically starts **Actions → Deploy to AWS**. To redeploy manually, choose **Run workflow → main**. A running deployment finishes before the next one starts.
3. Allow roughly 10–20 minutes for the first run, including CloudFront setup.
4. Open the website link in the successful workflow run's **Summary**. The same address is available under **CloudFormation → groceries-production → Outputs → SiteUrl**.
5. Create your household account using the `HOUSEHOLD_INVITE_CODE` set in GitHub.

Deployments run type checks and tests, build a commit-tagged image, and deploy using SSM. The server reads its application credentials using an EC2 role. No SSH port is opened. CloudFront forwards viewer Host, Origin and cookies, disables caching, and adds a secret origin header. The origin only accepts HTTP from CloudFront's managed network range and validates that header. The connection from the browser to CloudFront uses HTTPS; the CloudFront-to-origin connection uses HTTP.

Each deployment keeps the existing database at `/srv/weektable/db/weektable.sqlite` and the rotating Jumbo session at `/srv/weektable/jumbo/tokens.json` on the separate EBS disk. The MCP container is private to the Docker network and has no published port. Its transport health is checked before restarting the app; no live Jumbo account call happens during deployment. App health is checked before completion; a failed app health check restarts the previous image if available. Deployments briefly interrupt requests while containers restart. `checks.yml` separately verifies the authenticated desktop/mobile browser journey and offline session-import behavior.

### Manage the installation

- **Server access:** EC2 → Instances → the `groceries-production` instance → Connect → Session Manager.
- **Deployment logs:** Systems Manager → Run Command; the GitHub log includes the command ID.
- **Bootstrap failures:** inspect `/var/log/cloud-init-output.log` on the EC2 server.
- **App logs:** `sudo docker logs weektable-app`.
- **Settings:** edit the app secret identified by CloudFormation's `AppSecretArn` output. It supports `OPENAI_MODEL`, `AI_MONTHLY_INPUT_TOKENS`, and `AI_MONTHLY_OUTPUT_TOKENS` in addition to the credentials. Run the workflow to apply settings. Nonempty GitHub secrets overwrite their corresponding settings; leaving the optional API key empty preserves an existing AWS value. Remove the key directly in Secrets Manager to disable chat.
- **Backups:** snapshot the data volume after stopping `weektable-app`, or use SQLite's online backup API. Copying only a live `.sqlite` file can lose WAL data. A persistent volume is not itself a backup.
- **Rollback:** rerun a known good commit's deployment workflow. The ECR repository keeps the latest 20 images. Database schema changes must remain compatible with the earlier app or have a separate restore plan.
- **Teardown:** deleting `groceries-production` removes the server and CloudFront, but deliberately retains the data volume, app secret and both ECR repositories. Those retained resources continue to incur storage charges until deleted. Recreating the stack creates new storage; restoring retained data is a separate step.

### Connect your Jumbo account on AWS

The workflow builds the MCP from pinned upstream commit `7913bad2725b35b4c427425cce630102bc4bcb64` and runs it as `weektable-jumbo`. A successful transport connection does not yet mean your Jumbo account is signed in.

1. Wait for the deployment including Jumbo MCP to finish.
2. In your local project terminal, run:

   ```sh
   nvm use 24
   npm run jumbo:login
   ```

   This installs the pinned login CLI under the ignored `data/jumbo-login/` directory, opens the Jumbo login in your browser and saves the session under `data/jumbo-local/`. Sign in yourself. On macOS, the resulting refresh token is copied to your clipboard. If no supported browser is installed, install Chrome or run the checkout's Playwright browser installer before retrying. Do not start a local MCP or refresh the same session after moving it to AWS.
3. In the AWS sandbox console, open **EC2 → Instances → groceries-production → Connect → Session Manager → Connect**. Select the same region as `AWS_REGION`.
4. Run:

   ```sh
   sudo python3 /srv/weektable/connect-jumbo.py
   ```

5. Paste the copied session key into the hidden prompt and press Enter. It will not be echoed. The helper also accepts the complete `JUMBO_REFRESH_TOKEN=...` line from the login output. Do not pass the key as a shell argument or paste it into GitHub/chat.
6. Reload the website, open **Boodschappenlijst → Huidig winkelmandje bekijken** to verify the live Jumbo login. Try product search next. Sending the shopping list is a separate explicit action.

The helper stops the MCP before atomically installing the new session, then restarts the same container. It shares a lock with deployments and rejects replay of an already imported bootstrap token, preserving any later rotated session. Regular deployments never import old login credentials and do not replace the token file or `weektable-list-sync.json`. No Jumbo login secret is needed in GitHub.

If Jumbo reports `invalid_grant` or the session is revoked, repeat the local login to obtain a **new** session key and rerun the helper. If a deployment is in progress, wait for it to complete before connecting. The login helper only stores the session; the website's live basket read confirms whether Jumbo accepts it. The app can search products, read the basket and send items to the shopping list; basket writes, delivery reservation and checkout are not provided by the pinned MCP.

## Manual Docker hosting with your own domain

Use a Linux instance with Docker and the Compose plugin, a static IP and a domain pointing to it. A small instance with around 2 GB RAM is a sensible starting point; GitHub builds the production image. Verify current regional AWS pricing before provisioning. Allow ports 80/443 and restrict SSH to your access needs.

1. Put this project at `/opt/weektable` and ensure your deploy user owns that directory and can use Docker.
2. Copy `.env.example` to `/opt/weektable/.env`. Generate **different** secrets with `openssl rand -hex 32` for `AUTH_SECRET`, `HOUSEHOLD_INVITE_CODE`, and `JUMBO_MCP_TOKEN`. Set `APP_DOMAIN=groceries.example.com`. Add an AI key if desired. Set restrictive permissions on this environment file.
3. Keep `JUMBO_MCP_URL` empty if starting without Jumbo. Its token variable is required by Compose's configuration interpolation even when the optional service is not started.
4. Start the HTTPS app:

   ```sh
   docker compose --profile production up -d --build app proxy
   ```

Caddy provisions HTTPS. Production session cookies require HTTPS. The app binds port 3000 to host loopback only; the MCP is private to the container network. The database uses the `household-data` named volume. The health endpoint is `/api/health` and returns unavailable if production auth settings are incomplete.

For containerized Jumbo, finish login locally with `JUMBO_TOKENS_FILE` pointing to an explicitly chosen file, and transfer that current token file securely to `/opt/weektable/data/jumbo/tokens.json`. The MCP runs as UID/GID 1000; give that user read/write ownership of the directory and restrict it to mode 700, with the token file at mode 600. Stop the local MCP before starting the remote one, to avoid competing token owners. Set `JUMBO_MCP_URL=http://jumbo:3000/mcp` and matching `JUMBO_MCP_TOKEN`, then:

```sh
docker compose --profile jumbo up -d --build jumbo
docker compose --profile production up -d app proxy
```

The MCP's `/data` bind mount is mandatory; losing rotated tokens requires another interactive login. Host or cloud snapshots should include the current database **and** token storage, stored as credentials. Stop the app before a filesystem database backup or use SQLite's online backup API; do not copy only a live WAL-mode `.sqlite` file. Do not run `docker compose down -v` unless deliberately erasing named volumes.

## Verification

```sh
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Tests cover arithmetic/unit conversion, stale edits, atomic failed mutations, preparation idempotency, scoped checkmarks, timezone scheduling, password verification, mocked AI changes/allowances, checkout rejection, the actual MCP HTTP client against a fixture server, and an authenticated browser journey on desktop/mobile. Tests use separate disposable databases and no live AI/Jumbo accounts.
