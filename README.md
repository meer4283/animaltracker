# 🐄 Animal Tracker

A full-stack livestock and pet tracking app:

- **Mobile app:** React Native CLI (TypeScript), in `mobile/`
- **API:** Node.js + Express, in `backend/`
- **Database:** MySQL 8. **Prisma** handles queries and **Sequelize CLI** handles migrations and seeders.
- **Queues:** RabbitMQ (alerts, push delivery, AI analysis jobs, domain events)
- **AI:** two providers, **Anthropic Claude** (`claude-opus-5-5`) and **OpenAI** (`gpt-5.5`, Responses API), acting as five experts: General Vet, Medicine Expert, Animal Gynecologist, Nutritionist and Growth Analyst. You can switch between them in the app, and the server falls back to the other one automatically.
- **UI:** a pastel card design with React Native Vector Icons (Ionicons + Material Design Icons) and Reanimated 4 animations

## Features

| Area | What it does |
|---|---|
| **Auth** | Register and login. Uses JWT access tokens (15 min) and rotating refresh tokens. Only the SHA-256 hash of a refresh token is stored. If an old refresh token is reused, every session from that login is revoked. Passwords are hashed with bcrypt (cost 12). Auth endpoints are rate-limited. Changing your password signs out other devices. On the phone, tokens are kept in the Keychain (iOS) or Keystore (Android). |
| **Animals** | Profile: species, breed, gender, date of birth and age, mother/father, tag number, status (active, sold, deceased). |
| **Purchase** | Purchase date, price, currency, seller, weight at purchase, price per kg, days owned. Creates a purchase entry on the timeline and the first weigh-in. |
| **Weight & growth** | Weigh-ins (scale, tape or estimate, plus body condition score). The **month-wise growth chart** shows month-end weight, change from the previous month, average daily gain, best month and total gain since purchase. A worker raises an alert when weight drops by 5% or more. |
| **Timeline** | One feed per animal: purchase, birth, weights, health, medicine, doses, breeding, photos, notes, feeding, status changes and AI reports. Grouped by month and filterable. |
| **Health** | Checkups, illness, injury, vaccination, deworming, surgery and lab tests, with vitals and severity. A follow-up date creates a reminder automatically. Severe cases and fever (40 °C or more) raise alerts. |
| **Medicine tracking** | Medicine courses (dose, route, interval, number of doses or end date, meat/milk withdrawal period). The server works out the full **dose schedule**. You mark each dose as given or skipped. The app shows adherence % and when withdrawal ends. |
| **Alerts** | The worker sends a "dose due" alert 30 minutes ahead and marks a dose **missed** 6 hours after it was due. It also sends reminders (repeatable) and AI-report-ready alerts. The app also sets **on-device alarms** (Notifee) for the next 72 hours of doses. |
| **Gynecology / breeding** | Heat, insemination, natural mating, pregnancy check, birth, abortion and dry-off. Due dates are calculated from each species' gestation length. Reminders are created for heat re-checks, pregnancy checks and "due in 7 days". The current status (open, served or pregnant) is worked out from the records. |
| **Photos** | Take a photo or pick one from the gallery. Photos are grouped by month and stamped with the weight at that time. Set one as the profile photo, or ask the AI to assess it. |
| **AI expert chat** | Five expert personas. Each answer is based on the animal's real record (weights, health, medicines and doses, breeding). Answers start with **URGENT:** when something looks like an emergency, and give medicine doses per kg along with withdrawal periods. |
| **AI analyzer** | Runs in the background through RabbitMQ. Produces a structured JSON report: risk level, findings, recommendations, signs to watch for, whether a vet visit is needed, and notes on growth, medicines and breeding. Report types: full health, growth, medication review, reproduction and photo. |

## Architecture

```
React Native app ──HTTPS/JSON──► Express API ──Prisma──► MySQL
     ▲   local dose alarms           │  publish                ▲
     │   (Notifee)                   ▼                         │
     └──── polls alerts ◄──── RabbitMQ ──► Worker ─────────────┘
                                         ├─ notifications.dispatch  (push provider hook)
                                         ├─ ai.reports              (Claude analyzer, prefetch 2)
                                         ├─ events.weight-analysis  (weight.recorded)
                                         ├─ events.health-analysis  (health.recorded)
                                         └─ cron scheduler: due/missed doses, reminders,
                                            open-ended courses, stale AI jobs
```

Each queue gets a `.retry` delay queue (15 s TTL, up to 3 attempts) and a `.dlq` dead-letter queue. If RabbitMQ is down, the API keeps working: every notification is saved in MySQL first, and the scheduler re-queues AI jobs that are stuck.

## Quick start

### 1. Infrastructure

```bash
docker compose up -d
```

- MySQL runs on `localhost:3306`.
- RabbitMQ runs on **`localhost:5673`** (management UI on `http://localhost:15673`, login `animal` / `animal_pass`). These ports are moved off the defaults because another RabbitMQ was already using 5672 on this machine.

### 2. API

```bash
cd backend
cp .env.example .env
```

Edit `.env`: set new JWT secrets, and set `ANTHROPIC_API_KEY` to turn on the AI features. Then:

```bash
npm install
npm run db:migrate
npm run db:seed
npm run dev
```

The API runs on `http://localhost:4000`. Start the worker in a second terminal:

```bash
npm run worker
```

The seed creates the demo login `demo@animaltracker.app` / `Demo1234`, with three animals and nine months of history.

Run the end-to-end smoke tests while the API and worker are running:

```bash
npm test
```

### 3. Mobile app

```bash
cd mobile
npm install
cd ios && bundle install && bundle exec pod install && cd ..
npm start
```

Then, in another terminal:

```bash
npm run ios
```

or

```bash
npm run android
```

Where the app finds the API: on the iOS simulator it uses `localhost`, and on the Android emulator it uses `10.0.2.2`. For a **physical phone**, set your computer's LAN IP in `mobile/src/config.ts` and `PUBLIC_BASE_URL` in `backend/.env`.

## Database workflow (Prisma + Sequelize)

Sequelize migrations own the schema. Prisma is only used as the query client, so **never run `prisma migrate`**.

```bash
npm run migration:create -- add-feed-logs
```

That creates a new file in `src/database/migrations`. Write the change there, then:

```bash
npm run db:migrate
```

Next, update `prisma/schema.prisma` to match. Either edit it by hand or run `npm run prisma:pull` and tidy the result. Then:

```bash
npm run prisma:generate
```

To check that the two schemas still match, run the command below. The only differences it should show are foreign-key and index names, `updated_at` defaults (Prisma sets those itself) and the Sequelize bookkeeping tables:

```bash
npx prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --script
```

## API overview

All routes are under `/api` and need `Authorization: Bearer <accessToken>`, except the `/auth` routes.

| Method & path | Purpose |
|---|---|
| `POST /auth/register` · `/auth/login` · `/auth/refresh` · `/auth/logout` | Sign up, log in, refresh, log out |
| `GET/PATCH /auth/me` · `POST /auth/change-password` · `POST /auth/device-tokens` | Profile, password, push tokens |
| `GET/POST /animals` · `GET/PATCH/DELETE /animals/:id` | Animals (the detail view includes growth stats and the next dose) |
| `GET/POST /animals/:id/timeline` | Timeline feed and manual notes/feeding entries |
| `GET/POST /animals/:id/weights` · `GET /animals/:id/weights/growth` | Weigh-ins and month-wise growth |
| `GET/POST/PATCH/DELETE /animals/:id/health` | Health records |
| `GET/POST/DELETE /animals/:id/reproduction` | Breeding events and status summary |
| `GET/POST/PATCH/DELETE /animals/:id/medications` | Medicine courses and their dose schedules |
| `PATCH /animals/:id/medications/:medId/doses/:doseId` | Mark a dose as given, skipped or pending |
| `GET/POST /animals/:id/photos` (multipart `photo`) · `POST …/:photoId/profile` | Photos |
| `GET /dashboard` · `GET /doses/upcoming` | Home screen and alarm sync |
| `GET /notifications` · `POST /notifications/:id/read` · `/notifications/read-all` | Alerts |
| `GET/POST/PATCH/DELETE /reminders` | Reminders |
| `GET /ai/experts` · `GET/POST /ai/conversations` · `POST /ai/conversations/:id/messages` | AI expert chat |
| `POST /ai/reports` (202, queued) · `GET /ai/reports/:id` | AI analyzer |

## AI providers (Anthropic + OpenAI)

Set either key or both in `backend/.env`:

| Variable | Purpose |
|---|---|
| `ANTHROPIC_API_KEY`, `AI_MODEL` | Claude (default `claude-opus-5-5`) |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | OpenAI (default `gpt-5.5`; use any Responses API model your account has) |
| `AI_PROVIDER` | Default provider when the app doesn't choose one: `anthropic` or `openai` |
| `AI_FALLBACK` | `true` (default): if one provider is down, rate-limited or declines, retry once on the other |

- In the app, the **Claude / OpenAI** switch on the AI Vet tab, in each chat, before a report, and on Profile picks the provider. A provider without a key shows as "off".
- Each AI answer and report records which provider and model actually produced it (`ai_messages.provider/model`, `ai_reports.provider/model`, added by migration `20261129000006`). The app shows this under every answer.
- The code lives in `backend/src/services/ai/`: `client.js` is the router, and each provider has its own file in `providers/` (`anthropic.js`, `openai.js`). OpenAI calls use `store: false`, so animal records are not kept on OpenAI's side. Report JSON is enforced with strict JSON schema on both providers.
- Unit tests in `backend/test/ai-providers.test.js` cover provider selection, fallback, and converting requests to the OpenAI format. They make no network calls.

## UI and animations

- **Design:** dotted paper background, pastel rounded cards, black pill buttons, round icon buttons, and mixed light/bold headlines.
- **Icons:** `@react-native-vector-icons/ionicons` for the app's controls and `@react-native-vector-icons/material-design-icons` for animals, medicine and breeding. The fonts are bundled through autolinking, and iOS lists them under `UIAppFonts` in Info.plist.
- **Motion (Reanimated 4 + worklets):**
  - Onboarding is story style: progress bars fill, the background colour blends between slides, and text and illustration move at different speeds as you swipe.
  - The floating tab bar has a sliding "lens" behind the active tab.
  - Segmented tabs have a sliding indicator.
  - Buttons spring when pressed, and list items fade in one after another.
  - Meter blocks pop in, chart bars grow with springs, and numbers count up.
  - The animal page header shrinks and fades as you scroll.
  - Doodle illustrations float, and chat shows typing dots while waiting.
  - Loading states use skeleton placeholders.

## AI notes

- Claude: the model is set by `AI_MODEL` (default `claude-opus-5-5`). Calls are streamed, and replies use effort `medium` for chat and `high` for reports. OpenAI uses the same effort levels as `reasoning.effort` on reasoning models.
- **Server-side refusal fallback** (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`) is on for models that support it. If you would rather a declined request just return an error, remove it in `backend/src/services/ai/client.js`.
- Each expert's system prompt is cached. The animal's record goes in a separate system block.
- Reports use **structured outputs** (a JSON schema) so the app can show the results reliably.
- AI calls are limited to 60 per user per hour. With neither key set, the AI endpoints return 503 and everything else keeps working.
- AI advice is shown with a reminder that it does not replace a veterinary examination.

## Push notifications

`backend/src/queues/consumers/notifications.js` has a `pushProvider` hook that only logs for now. Connect FCM or APNs there (for example with `firebase-admin`) and add `@react-native-firebase/messaging` to the app so it registers device tokens with `POST /api/auth/device-tokens`. Until then, alerts reach the phone in two ways: in-app (the Alerts tab, polled every minute) and through local alarms for medicine doses.

## Deploying the API on Dokploy

`backend/Dockerfile` builds the API only (no mobile app). On start the container
waits for MySQL, runs the Sequelize migrations, then starts the API and the
background worker (RabbitMQ consumers + dose alert scheduler).

1. **Create MySQL and RabbitMQ** in the Dokploy project (Databases → MySQL; RabbitMQ
   as a Docker image `rabbitmq:3.13-management` or a template). Note the internal hostnames.
2. **Create an Application** from this repo:
   - Build type: **Dockerfile**
   - Dockerfile path: `backend/Dockerfile`, Docker context path: `backend`
   - Port: **4000**
3. **Environment** (Environment tab):
   ```env
   DATABASE_URL=mysql://USER:PASSWORD@MYSQL_HOST:3306/animal_tracker
   RABBITMQ_URL=amqp://USER:PASSWORD@RABBITMQ_HOST:5672
   JWT_ACCESS_SECRET=<64+ random chars>
   JWT_REFRESH_SECRET=<different 64+ random chars>
   PUBLIC_BASE_URL=https://api.your-domain.com
   AI_PROVIDER=anthropic
   ANTHROPIC_API_KEY=
   OPENAI_API_KEY=
   ```
   Generate secrets with `openssl rand -hex 48`. Special characters in the DB password must be URL-encoded.
4. **Volume** (Advanced → Mounts): volume mount at `/app/uploads` so animal photos survive redeploys.
5. **Domain**: add your domain → container port 4000, enable HTTPS. Health check path: `/health`.
6. Deploy, then set the mobile app's server to `https://api.your-domain.com`
   (Server pill on the login screen, or `RELEASE_API_URL` in `mobile/src/config.ts`).

Optional variables:

| Variable | Default | Purpose |
|---|---|---|
| `PROCESS_TYPE` | `all` | `all` = API + worker in one container, `api` or `worker` to split them into two Dokploy apps from the same image |
| `RUN_MIGRATIONS` | `true` | Run `sequelize-cli db:migrate` on start (skipped for `worker`) |
| `RUN_SEED` | `false` | Load the demo user/animals once (`demo@animaltracker.app` / `Demo1234`) - don't leave on in production |
| `MIGRATION_RETRIES` | `20` | Attempts (3 s apart) while waiting for MySQL |

`DB_HOST`/`DB_USER`/... are optional in Docker: the migration config reads them from `DATABASE_URL`.
If you split API and worker, run only **one** worker so scheduled alerts aren't sent twice.

## Production checklist

- Use strong `JWT_*` secrets. The API will not start in production with the defaults.
- Serve the API over HTTPS behind a reverse proxy, and set `PUBLIC_BASE_URL`.
- Move uploads to object storage (S3 or GCS) if you run more than one API instance.
- Run exactly **one** worker that has the scheduler (or add a distributed lock). AI and notification consumers can scale horizontally.
- Back up MySQL and watch the `*.dlq` queues.
