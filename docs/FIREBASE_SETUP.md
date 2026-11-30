# Push notifications: Firebase setup

The code is already in place. You only need to create the Firebase project and
drop in three files. Until you do, the app and API run normally with push turned
off (in-app alerts and email still work).

| Where | File | What it does |
|---|---|---|
| `mobile/android/app/google-services.json` | from Firebase (Android app) | lets the Android app get a push token |
| `mobile/ios/AnimalTracker/GoogleService-Info.plist` | from Firebase (iOS app) | lets the iPhone app get a push token |
| API environment `FIREBASE_SERVICE_ACCOUNT` | service-account key | lets the server send pushes |

Plus, for iPhone only, an **APNs key** uploaded to Firebase (Apple delivers the pushes).

Time needed: about 20 minutes. Android only is about 10.

---

## 1. Create the Firebase project

1. Go to <https://console.firebase.google.com> → **Create a project** (e.g. "Animal Tracker").
2. Google Analytics is not needed; you can turn it off.

## 2. Android

1. In the project overview click the **Android** icon (**Add app**).
2. **Android package name:** `com.animaltracker`. It must match `applicationId` in `mobile/android/app/build.gradle`.
3. App nickname: anything. SHA-1: leave empty; push doesn't need it.
4. **Download `google-services.json`** and put it at:
   ```
   mobile/android/app/google-services.json
   ```
5. Skip the remaining wizard steps. The Gradle lines are already added, and the build turns Firebase on automatically when this file exists.

## 3. iPhone

### 3a. Pick your bundle ID (do this first)

The project still has React Native's placeholder bundle ID
`org.reactjs.native.example.AnimalTracker`. Apple needs one you own:

1. Open `mobile/ios/AnimalTracker.xcworkspace` in Xcode. Use the **.xcworkspace**, not the .xcodeproj.
2. Click the **AnimalTracker** project → target **AnimalTracker** → **Signing & Capabilities**.
3. Choose your **Team**, and set **Bundle Identifier**, e.g. `com.yourfarm.animaltracker`.

### 3b. Add the iOS app in Firebase

1. Firebase project overview → **Add app** → **iOS**.
2. **Apple bundle ID:** exactly the one from 3a.
3. **Download `GoogleService-Info.plist`**.
4. In Xcode, drag the file onto the **AnimalTracker** folder (next to `Info.plist`) and, in the dialog:
   - ✅ **Copy items if needed**
   - ✅ Target **AnimalTracker**

   It must be added to the target. Just copying it into the folder in Finder is not enough.
5. Skip the remaining wizard steps (SDK and AppDelegate code are already done).

### 3c. Push capability

In Xcode → target **AnimalTracker** → **Signing & Capabilities**:

1. **+ Capability** → **Push Notifications**.
2. **Background Modes** is already enabled with *Background fetch* and *Remote notifications* (via `Info.plist`). If Xcode shows it, leave both ticked.

### 3d. APNs key (Apple → Firebase)

1. <https://developer.apple.com/account/resources/authkeys/list> → **+** (Keys).
2. Name it "Animal Tracker push", tick **Apple Push Notifications service (APNs)** → **Continue** → **Register**.
3. **Download the `.p8` file.** Apple lets you download it only once, so keep it safe. Note the **Key ID**. Your **Team ID** is shown top-right of the developer site.
4. Firebase console → ⚙️ **Project settings** → **Cloud Messaging** tab → **Apple app configuration** → your iOS app → **APNs Authentication Key** → **Upload**: choose the `.p8`, enter the Key ID and Team ID.

One key works for both development and production builds.

## 4. Server (API + worker)

1. Firebase console → ⚙️ **Project settings** → **Service accounts** → **Generate new private key** → **Generate key**. A file like `animal-tracker-firebase-adminsdk-xxxxx.json` downloads.
   **This is a secret.** It's already in `.gitignore` (`*-firebase-adminsdk-*.json`); don't commit it or share it.
2. Give it to the API, either way:

   **Dokploy / production:** paste it as one environment variable (base64 avoids quoting problems):
   ```bash
   base64 -i animal-tracker-firebase-adminsdk-xxxxx.json | tr -d '\n' | pbcopy
   ```
   Then in Dokploy → your app → **Environment**:
   ```env
   FIREBASE_SERVICE_ACCOUNT=<paste>
   ```
   (Raw JSON also works if your panel keeps it on one line.)

   **Local development:** put the file in `backend/` and add to `backend/.env`:
   ```env
   FIREBASE_SERVICE_ACCOUNT_FILE=./animal-tracker-firebase-adminsdk-xxxxx.json
   ```
3. Restart the API **and the worker** (the worker sends the pushes). The worker log shows
   `[push] Firebase Cloud Messaging enabled` the first time it sends.

## 5. Rebuild the apps

New config files mean a native rebuild (Metro reload is not enough):

```bash
cd mobile/ios && pod install && cd ..
```

```bash
npx react-native run-ios --device
```

```bash
npx react-native run-android
```

> iOS **simulators don't receive pushes**. Test on a real iPhone. Android emulators with Google Play images do receive them.

For the shareable APK: `cd mobile/android && ./gradlew assembleRelease`.

## 6. Test it

1. Log in on the phone. When asked, **Allow** notifications.
2. **Profile → Push notifications → Send test notification.** A banner arrives in a few seconds.
3. Close the app and wait for a real alert, e.g. add a medicine with a dose due in a few minutes. Tapping the push opens that animal, or the Alerts screen.

## What sends pushes

Every in-app notification is also pushed to the user's phones: doses due and missed, reminders, health and weight alerts, AI report ready, weather warnings, low stock and expiry, and team invitations. Each user gets pushes on every phone they're logged in on; logging out stops pushes to that phone. Tokens of uninstalled apps are removed automatically.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Profile says "Push is not set up in this build yet" | The config file isn't in the app: re-check step 2.4 / 3b.4, then rebuild (step 5). |
| "Push is not set up on the server" (503) | `FIREBASE_SERVICE_ACCOUNT` / `_FILE` is missing; restart API **and** worker after setting it. |
| "No phone is registered for push yet" | Open the app on the phone after rebuilding and allow notifications. If you denied the prompt, enable notifications for Animal Tracker in the phone's Settings. |
| iPhone gets nothing, Android works | APNs key not uploaded (3d), Push Notifications capability missing (3c), bundle ID in Xcode ≠ Firebase iOS app, or testing on a simulator. |
| Worker log: `[push] could not load the Firebase service account` | The env value is cut off or not valid JSON/base64. Re-copy it with the command in step 4. |
| Worker log: `messaging/mismatched-credential` or `sender-id-mismatch` | The service account is from a different Firebase project than the apps' config files. |

`google-services.json` and `GoogleService-Info.plist` are not secret, so you may commit them. The service-account key is secret.
