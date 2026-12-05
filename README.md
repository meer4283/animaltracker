# 🐄 Animal Tracker

A full-stack livestock and pet tracking app:

- **Mobile app:** React Native CLI (TypeScript), in `mobile/`
- **API:** Node.js + Express in **TypeScript** (strict), in `backend/`
- **Database:** MySQL 8. **Prisma** handles queries and **Sequelize CLI** handles migrations and seeders.
- **Queues:** RabbitMQ (alerts, push delivery, AI analysis jobs, domain events)
- **AI:** two providers, **Anthropic Claude** (`claude-opus-5-5`) and **OpenAI** (`gpt-5.5`, Responses API), acting as five experts: General Vet, Medicine Expert, Animal Gynecologist, Nutritionist and Growth Analyst. You can switch between them in the app, and the server falls back to the other one automatically.
- **UI:** a pastel card design with React Native Vector Icons (Ionicons + Material Design Icons) and Reanimated 4 animations

## Features

| Area | What it does |
|---|---|
| **Auth** | Register and login. Uses JWT access tokens (15 min) and rotating refresh tokens that last at least a year (`JWT_REFRESH_EXPIRES_DAYS`, minimum 365). Each refresh restarts the year, so a phone in regular use stays signed in. Only the SHA-256 hash of a refresh token is stored. If an old refresh token is reused, every session from that login is revoked. Passwords are hashed with bcrypt (cost 12). Auth endpoints are rate-limited. Changing your password signs out other devices. On the phone, tokens are kept in the Keychain (iOS) or Keystore (Android). |
| **Animals** | Profile: species, breed, gender, date of birth and age, mother/father, tag number, status (active, sold, deceased). |
| **Purchase** | Purchase date, price, currency, seller, weight at purchase, price per kg, days owned. Creates a purchase entry on the timeline and the first weigh-in. |
| **Weight & growth** | Weigh-ins (scale, tape or estimate, plus body condition score). The **month-wise growth chart** shows month-end weight, change from the previous month, average daily gain, best month and total gain since purchase. A worker raises an alert when weight drops by 5% or more. |
| **Timeline** | One feed per animal: purchase, birth, weights, health, medicine, doses, breeding, photos, notes, feeding, status changes and AI reports. Grouped by month and filterable. |
| **Health** | Checkups, illness, injury, vaccination, deworming, surgery and lab tests, with vitals and severity. A follow-up date creates a reminder automatically. Severe cases and fever (40 °C or more) raise alerts. |
| **Medicine tracking** | Medicine courses (dose, route, interval, number of doses or end date, meat/milk withdrawal period). The server works out the full **dose schedule**. You mark each dose as given or skipped. The app shows adherence % and when withdrawal ends. |
| **Alerts** | The worker sends a "dose due" alert 30 minutes ahead and marks a dose **missed** 6 hours after it was due. It also sends reminders (repeatable) and AI-report-ready alerts. The app also sets **on-device alarms** (Notifee) for the next 72 hours of doses and 7 days of reminders, using the user's chosen **ringtone**. |
| **Gynecology / breeding** | Heat, insemination, natural mating, pregnancy check, birth, abortion and dry-off. Due dates are calculated from each species' gestation length. Reminders are created for heat re-checks, pregnancy checks and "due in 7 days". The current status (open, served or pregnant) is worked out from the records. |
| **Photos** | Take a photo or pick one from the gallery. Photos are grouped by month and stamped with the weight at that time. Set one as the profile photo, or ask the AI to assess it. |
| **AI expert chat** | Five expert personas. Each answer is based on the animal's real record (weights, health, medicines and doses, breeding). Answers start with **URGENT:** when something looks like an emergency, and give medicine doses per kg along with withdrawal periods. Replies are shown as Markdown (headings, lists, tables, bold). The message box has a formatting toolbar and a preview. Voice replies read a plain-text version. |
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
- Mailpit catches every email the API sends (codes, invitations, alerts): SMTP on `localhost:1026`, inbox at **http://localhost:8026**.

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

The API runs on `http://localhost:4000` (`tsx watch`, reloads on save). Start the worker in a second terminal:

```bash
npm run worker:dev
```

The API is TypeScript (`backend/src/**/*.ts`, strict mode). `npm run typecheck` checks types, `npm run build` compiles to `dist/`, and `npm start` / `npm run worker` run the compiled build (what Docker uses). Sequelize migrations and seeders in `src/database/` stay plain JS because `sequelize-cli` loads them directly.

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
| `GET/POST/PATCH/DELETE /reminders` | Reminders ("Done" on a repeating one moves it to the next time) |
| `GET /reminders/suggestions`, `POST /reminders/suggestions/accept` | Smart daily routine: suggested alarm times, turned into daily/weekly alarms |
| `POST /auth/verify-email` · `/auth/resend-verification` · `/auth/me/test-email` | Email verification code, resend, test alert email |
| `POST /auth/forgot-password` → `/auth/verify-reset-code` → `/auth/reset-password` | Forgot password with a 6-digit email code |
| `GET /team` · `POST /team/invitations` · `POST …/:id/resend` · `DELETE …/:id` | Team overview, invite by email with a role, resend, revoke |
| `GET /team/invitations/incoming` · `POST /team/invitations/accept` (code) · `POST …/:id/accept` · `…/:id/decline` | Invitations sent to me |
| `PATCH/DELETE /team/members/:id` · `DELETE /team/farms/:id` | Change a member's role, remove them, leave a farm |
| `GET /admin/stats` · `GET /admin/users` · `PATCH /admin/users/:id` | User management (ADMIN only): search, role, activate/deactivate |
| `GET /weather?ownerId=` · `GET /weather/geocode?q=` · `GET/POST /weather/plan` | Herd forecast with heat/cold stress and advice, place search, AI care plan |
| `GET /ai/animals/:id/assistant` · `POST /ai/animals/:id/brief` | Per-animal assistant: rule brief, cached AI brief, last caretaker chat |
| `GET /ai/experts` · `GET/POST /ai/conversations` · `POST /ai/conversations/:id/messages` | AI expert chat |
| `POST /ai/reports` (202, queued) · `GET /ai/reports/:id` | AI analyzer |

## Accounts, email and teams

**Demo accounts** (after `npm run db:seed`):

| Email | Password | What it shows |
|---|---|---|
| `demo@animaltracker.app` | `Demo1234` | Farm owner with Bella, Raja and Mini |
| `ali@animaltracker.app` | `Demo1234` | **Editor** on the demo farm (shared animals) |
| `admin@animaltracker.app` | `Admin1234` | Global **admin** → Profile → User management |

**Sign-up validation** runs in the app while typing and again on the server: name (letters only), a valid email, an optional phone number, and a password with 8+ characters, upper- and lowercase letters, a number, no spaces, not a common password and not containing your email name. The app shows a live strength meter and checklist.

**Email codes** (verify email, forgot password) are 6 digits and valid for 10 minutes (`OTP_TTL_MINUTES`). Only an HMAC of each code is stored. A code allows 5 tries (`OTP_MAX_ATTEMPTS`), a new one can be requested after 60 s, and asking for a new code cancels the old one. Forgot-password always gives the same answer, so it can't be used to discover which emails have accounts. Resetting signs out every device.

**Teams and roles.** An owner invites people by email from **Profile → Team**. Each member gets one role on *all* of the owner's animals:

| Role | View | Add/edit records, doses, photos | Add/delete animals | Manage team |
|---|---|---|---|---|
| Viewer | ✓ | | | |
| Editor | ✓ | ✓ | | |
| Manager | ✓ | ✓ | ✓ | |
| Owner | ✓ | ✓ | ✓ | ✓ |

The invitation email contains an 8-character code (e.g. `K7Q2-M9XD`) that expires after 7 days (`INVITE_TTL_DAYS`). It only works for the invited email address, so a forwarded code is useless to anyone else. Members can also accept from the in-app list once their email is verified. The API enforces every role on every route; the app also hides buttons a role can't use.

**Email alerts.** Every alert (due or missed dose, reminder, health, weight loss, AI report) goes to the owner *and* the team, both in the app and by email. Each user picks which alert types to receive in **Profile → Email alerts**. Alerts are only emailed to verified addresses. Emails go through the `email.dispatch` RabbitMQ queue (with retries and a dead-letter queue); if the broker is down, the API sends them directly.

**SMTP**: set `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` and `MAIL_FROM` for any provider (SES, Postmark, Mailgun, Gmail…). With no `SMTP_HOST`, development only logs emails and production skips them with a warning.

## Switching between accounts

Up to 6 accounts can stay signed in on one phone, even if they're on different servers.

- **Profile → Accounts** lists them. Tap one to switch. **Add another account** keeps you signed in and opens the login screen. Press and hold an account to remove it from the phone.
- The login screen shows the saved accounts under **On this phone**, so you can continue with one tap.
- Accounts you aren't using keep their refresh token in the Keychain/Keystore (`mobile/src/auth/accounts.ts`). Switching swaps that token for a new session first. If it was revoked or ran out, the account is marked "Signed out" and you stay where you were.
- Signing out removes that account and moves you to the next saved one.
- Push notifications and dose alarms follow the account in use only.

## Deleting an account

App Store and Google Play both require that users can delete their account.

- **In the app:** Profile → **Delete account**. It shows what will be deleted and who loses access, then asks for the password and a final confirmation (`GET /api/auth/me/deletion`, `DELETE /api/auth/me` with `{ password, confirm: "DELETE" }`).
- **On the web:** `https://<your API>/account/delete` is a page for Google Play's "delete account" link. It uses email and password and follows the same rules.
- **Farm owner:** the farm goes with them. That's animals, flocks and all records, costs, stock, reminders, AI chats and uploaded guides, plus their photos, videos, receipts and documents on disk. Team members lose access and get a notification.
- **Team member:** only their own account goes. Records they entered on other farms stay with "recorded by" cleared, and photos they uploaded there pass to the farm owner.
- Every phone is signed out, push tokens are removed and a confirmation email is sent.
- The only remaining admin can't delete themselves; make someone else an admin first.

## Weather-aware care

Set a farm location (**Profile → Farm location & weather**, search by town) to get:

- **Forecast** for 7 days from [Open-Meteo](https://open-meteo.com) (free, no API key), cached 30 min per location.
- **Heat stress** per species. Cattle, buffalo, goats, sheep and camels use the temperature-humidity index (THI), computed hour by hour: cattle bands are 72 / 78 / 84 / 90, and buffaloes are more sensitive. If THI stays high overnight there's no recovery, so the level goes up one step. Horses, donkeys, dogs, cats, poultry and rabbits use feels-like temperature.
- **Cold stress** from the feels-like minimum (includes wind chill). Animals under 3 months feel cold about 8 °C sooner.
- **Advice** for heat, cold, rain and wind, with species-specific tips (buffalo wallowing, milk drop in cows, rabbits above 28 °C…).
- **Animals to watch**: newborns, animals due to give birth within 30 days, recently ill animals, animals on medicine, and heat-sensitive species.
- **AI care plan** (needs an AI key): a time-based schedule for today plus a 3-day plan, cached once per herd per day.
- **Weather alerts** every 3 hours for today and tomorrow (in-app + push + email), at most one per herd per day and kind (heat / cold / storm). Each user can switch them off.

Team members see the weather of the farm they belong to. The rules live in `backend/src/services/weather/livestock.ts` (unit tested); the thresholds are field guides, not diagnoses.

## Per-animal AI assistant

Every animal has an **✦ AI** tab:

- **Daily brief** built from the records, with no AI key needed: missed or upcoming doses, recovery from recent illness, vaccinations due, weight trend, due date or next expected heat, age, and today's heat/cold stress for that animal. Each item is marked *Today*, *Watch* or *Info*.
- **AI brief** (with a key): the caretaker persona reads the full record and the forecast and writes a summary, today's actions, things to watch for and suggested questions. Cached per animal per day.
- **Suggested questions** about that animal; tap one to start a chat with **"Bella's assistant"**, the `CARETAKER` expert, which always has the animal's record and local weather. Every animal chat now also includes the weather.

## Farm cost tracker

The **Farm** tab (wallet icon; Alerts moved to the bell on Home) tracks stock and spending per farm:

- **Stock items** (feed, medicine, dewormer, vaccine, fuel, equipment…) are stored in a base unit (ml, kg, L, dose), with an optional pack size (e.g. a bottle of 1000 ml), a low-stock alert level and an expiry date.
- **Buying stock** adds the quantity, updates the running average cost per unit, and can record the matching expense automatically.
- **Using stock** works three ways: the same amount for each selected animal (e.g. 5 animals × 50 ml = 250 ml from the 1000 ml bottle), a dose by body weight (e.g. 1 ml per 50 kg), or a total with no animals (e.g. diesel). The cost is split per animal, and it can also add a deworming or vaccination health record and a next-due reminder to each animal. A use on several animals shows as one history entry, and undoing it reverses all of them.
- **Stock counts and waste** (expired, spilled), **low-stock and expiry alerts** (in-app + email).
- **Medicine courses** can be linked to a stock item and an amount per dose; marking a dose as Given deducts it, and undoing the dose puts it back.
- **Expenses** in 13 categories (labour, vet, fuel, utilities, household…), optionally for one animal or flock. The overview shows spending by month and category, the most-used items and cost per animal, and each animal's Overview tab has a Costs card (purchase + items used + bills).
- **Paid by:** every expense (and every stock purchase that records one) can name the team member who paid; it defaults to whoever records it. The overview has a "Who paid" card for settling up, and the expense list can be filtered by payer.
- **Receipts / slips:** attach a photo of the slip to an expense (`POST /api/farm/expenses/:id/receipt`, image or PDF). Stock items can have a photo too.
- **Excel export:** the Excel icon next to each month in Expenses (or "Export this month" on the overview) opens a `.xlsx` with four sheets: Expenses, By category, By member and Stock used. You can also have it emailed to you. The app gets a signed link valid for 10 minutes (`POST /api/farm/expenses/export-link`), so the phone's browser or share sheet can download it without a login header.
- **Health and medicine costs:** a cost on a health record becomes a Vet expense (Medicine for vaccinations and deworming); a medicine course's cost becomes a Medicine expense, unless the medicine comes from stock, whose cost was counted when it was bought. Editing or deleting the record updates or removes the expense. These linked costs are changed on the record, not in Expenses (only "paid by" can change there). Health costs recorded before this existed were added to expenses when the update was installed.
- **Regular payments:** caretaker salary, rent and bills, weekly to yearly. You get a reminder 0-7 days before each is due (in-app, push and email) and record it with one tap, or set it to add itself to expenses on the due date. Payments are normal expenses.
- **Farm or house:** stock items and expenses are marked Farm or House (with a Household category), so household shopping can be tracked without mixing it into the farm's costs. The overview splits the month's spending between the two, and the Excel export has a "For" column.
- Team roles apply: viewers can read, editors can buy, use and add expenses, managers can delete items. Set the currency in Profile.

## Flocks, births and editing records

- **Flocks** (Animals → Flocks & birds) are for chickens, ducks, quail and other birds kept as a group rather than one by one. A flock has one headcount that moves with what you record: eggs collected (good and broken), deaths (with cause), birds sold (income), culled or added (cost goes to expenses), feed given from stock (deducted at its average price), and notes. Each flock shows eggs per day for 14 days, lay rate, mortality, death causes and money in and out. If 1% of a flock (at least 3 birds) dies within 24 hours, the farm gets an alert. Every record can be undone, putting birds and stock back.
- **Births:** recording a Birth on a female lets you add each newborn as an animal of its own: name, sex, tag and birth weight. Each is linked to its mother (and father, if he is on the farm), gets the mother's species and breed and the birth date, and has its birth weight as its first weigh-in. Pregnancy tracking (service, pregnancy check, due date and reminders) was already there.
- **Editing:** weights, health records, medicine courses, breeding events and timeline notes all have an edit (pencil) button; the timeline follows the change. Add or change an animal's profile photo from its form.

## Photos, videos and the voice assistant

- **Animal media:** the Photos tab takes photos, records videos (up to 2 minutes from the camera) and picks either from the gallery. Videos play full screen in the app (`react-native-video`); only photos can be the profile picture or go to the AI photo check. Limits: `MAX_UPLOAD_MB` (default 10) for images, `MAX_VIDEO_MB` (default 100) for videos.
- **Voice assistant:** tap the mic in any AI chat (or "Talk to the assistant" on an animal's AI tab), speak, and tap stop. The server transcribes the question (`OPENAI_TRANSCRIBE_MODEL`), the expert answers with the animal's records, and the answer is read aloud (`OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE`). Every AI answer also has a Listen button. Voice needs `OPENAI_API_KEY` even if Anthropic answers the questions, because Anthropic has no speech API. Recording uses `react-native-nitro-sound`.
- **Language:** Profile → Assistant language (English, Urdu, Hindi, Punjabi, Sindhi, Pashto, Arabic, Persian, Bengali, Swahili, Spanish, French). Chats, briefs, weather plans, reports and spoken answers use it; Urdu, Arabic and the other right-to-left languages are shown right-to-left. The app's own menus and labels are still English.

## AI knowledge base (your own care guides)

Profile → **AI knowledge base**: upload PDFs, Word (.docx) or text files (care guides, vet manuals, your own farm rules), each tagged with the animals it covers. The AI experts and the voice assistant read the matching passages before answering, and each answer shows which guide and page it used (tap to open the passage).

- **How it works:** the worker extracts the text (`unpdf` / `mammoth`), splits it into ~450-word passages with page numbers and section headings, and embeds each passage with OpenAI (`OPENAI_EMBEDDING_MODEL`, default `text-embedding-3-small`). A question is embedded too, and the closest passages for that animal's species go into the AI's instructions, marked as reference data. It works with both Claude and OpenAI answering. This is retrieval (a knowledge base), not fine-tuning: adding or deleting a guide takes effect immediately.
- **Without an OpenAI key** documents still work with keyword (BM25) search. After adding a key, open each document and tap **Re-read** to add embeddings.
- **Who sees what:** a farm's documents are used only for that farm and its team (owners and managers can upload and delete). Admins can add to a **shared library** used by every farm. Files are never served by URL.
- Limits: `MAX_DOCUMENT_MB` (default 25). Scanned (photo-only) PDFs have no text to read and are reported as failed.

## Alarms, ringtones and the smart daily routine

- **Ringtones:** Profile → **Alarms & ringtone**. Choose Farm bell, Morning, Chime, Beeper or the phone's default. Choosing one plays it as a test. The sounds are original synthesized WAVs (`mobile/scripts/make-alarm-sounds.py` writes them to `android/app/src/main/res/raw` and `ios/AnimalTracker/Sounds`).
- **Alarm style:** "Ring like an alarm" is on by default. On Android the alarm loops and wakes the screen over the lock screen (`USE_FULL_SCREEN_INTENT`) until you tap **Stop** or **Snooze 10 min**. On iPhone the ringtone plays once, up to 30 seconds, which is an iOS limit. Turning it off makes alarms a normal notification sound.
- **What rings:** dose alarms for the next 72 hours, and reminders for the next 7 days, with repeating ones expanded. They are set on the phone, so they ring offline. The list re-syncs when the app opens and whenever reminders change.
- **Smart daily routine:** Reminders → **Smart daily routine** suggests alarms worked out from what is on the farm and today's forecast for the farm location:
  - Morning feed is 30 minutes after **sunrise**. In heat stress it is right at sunrise, keeping digestion heat out of the hottest hours. In cold it is an hour after sunrise, with lukewarm water.
  - Evening feed is before sunset.
  - A midday water and shade check is added on hot days.
  - Morning and evening milking is added for females that gave birth in the last 10 months.
  - Two egg collections are added for laying flocks.
  - A night **birth watch** is added for animals due within 7 days.
  - A young-stock check, an evening health round, an evening lock-up and a weekly weigh-in are added when they apply.
  - When an AI key is set, the AI expert reviews the plan against the farm's **knowledge base**. For example, the goat guide's "split concentrate into two meals" can add a meal. If the AI is unavailable, the app falls back to the rules.
  - Each suggestion says *why* that time was chosen. You can nudge it ±15 minutes and turn it on.
  - When sunrise drifts with the seasons, accepted alarms are flagged with **Update times**.
- Routine alarms repeat daily or weekly. Tapping "Done" before one rings skips to the next one; "Stop repeating" turns it off.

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
- The code lives in `backend/src/services/ai/`: `client.ts` is the router, and each provider has its own file in `providers/` (`anthropic.ts`, `openai.ts`). OpenAI calls use `store: false`, so animal records are not kept on OpenAI's side. Report JSON is enforced with strict JSON schema on both providers.
- Unit tests in `backend/test/ai-providers.test.ts` cover provider selection, fallback, and converting requests to the OpenAI format. They make no network calls.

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
- **Server-side refusal fallback** (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`) is on for models that support it. If you would rather a declined request just return an error, remove it in `backend/src/services/ai/client.ts`.
- Each expert's system prompt is cached. The animal's record goes in a separate system block.
- Reports use **structured outputs** (a JSON schema) so the app can show the results reliably.
- AI calls are limited to 60 per user per hour. With neither key set, the AI endpoints return 503 and everything else keeps working.
- AI advice is shown with a reminder that it does not replace a veterinary examination.

## Push notifications

Pushes go through **Firebase Cloud Messaging** (Android directly, iPhone through APNs). Every in-app notification is also pushed to the user's logged-in phones; tapping one opens that animal or the Alerts screen. Setup takes three files (`google-services.json`, `GoogleService-Info.plist`, and a service-account key for the server) plus an APNs key: follow **[docs/FIREBASE_SETUP.md](docs/FIREBASE_SETUP.md)**. Until then everything runs with push turned off, and alerts still reach the phone in-app (polled every minute), by email, and as local alarms for medicine doses.

- Server: `backend/src/services/push.ts` (`firebase-admin`), env `FIREBASE_SERVICE_ACCOUNT` (JSON or base64) or `FIREBASE_SERVICE_ACCOUNT_FILE`.
- App: `mobile/src/services/push.ts` (`@react-native-firebase/messaging` v27). The iOS Podfile uses dynamic frameworks, which RN Firebase v27 requires.
- Test from the app: Profile → Push notifications → Send test notification (`POST /api/auth/me/test-push`).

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
   # Email (codes, invitations, alerts)
   SMTP_HOST=smtp.your-provider.com
   SMTP_PORT=587
   SMTP_SECURE=false
   SMTP_USER=
   SMTP_PASS=
   MAIL_FROM=Animal Tracker <no-reply@your-domain.com>
   # Uploads and voice (optional)
   MAX_UPLOAD_MB=10
   MAX_VIDEO_MB=100
   OPENAI_TRANSCRIBE_MODEL=gpt-transcribe
   OPENAI_TTS_MODEL=gpt-4o-mini-tts
   OPENAI_TTS_VOICE=alloy
   # Push notifications (docs/FIREBASE_SETUP.md): service-account JSON, base64-encoded
   FIREBASE_SERVICE_ACCOUNT=
   ```
   Generate secrets with `openssl rand -hex 48`. Special characters in the DB password must be URL-encoded.
4. **Volume** (Advanced → Mounts): volume mount at `/app/uploads` so photos, videos, receipts and voice answers survive redeploys.
   If a proxy sits in front of Traefik (for example Cloudflare's free plan, 100 MB), its upload limit caps video size too.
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
