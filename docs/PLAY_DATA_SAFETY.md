# Google Play data safety worksheet (draft)

Prepared from the current Villicus app source. Re-check it whenever a feature, SDK, backend, or permission changes. Google Play's form wording can change, so confirm each answer in Play Console before submission. Replace the policy placeholders before publishing.

## 1. Current app behavior

| Fact | Evidence |
|---|---|
| Farm records are stored locally by default in IndexedDB, with localStorage settings and compatibility data. No sign-in is needed for offline use. | `app.js`, `settings.js` |
| The app source has no analytics, ads, or crash-reporting SDK. | `package.json` and Android dependencies |
| Market Prices is a manual, farmer-entered price book stored inside farm state. The app does not fetch mandi, fuel, or exchange-rate quotes. If cloud sync is enabled, those farm-state prices are part of the farm snapshot. | `price-book.js`, `cloud-sync.js` (`snapshotEnvelope`) |
| Weather requests send the configured farm latitude and longitude to Open-Meteo when weather is loaded. | `app.js` (`fetchWeather`) |
| GeoMeasure requests map tiles for the viewed map area. Place search and reverse geocoding send search text or coordinates to OpenStreetMap's Nominatim service. | `geomeasure.html`, `settings.js` |
| Optional shared-farm sync uses the Supabase URL and publishable key configured in the app build. It sends the whole farm state, crop tracker state, and an allowlist of profile settings, including farm coordinates. Farm state can include ledger and bank details, the manual price book, activities, partner balances, harvest/yield, livestock, and attached photos. Owners, editors, and viewers can all read the full snapshot; owners and editors can edit it. New invitations default to viewer access. Previous synced versions and membership actions are retained for recovery/history. Membership and farm access are enforced by Supabase row-level security and authenticated functions. | `cloud-sync.js` (`config`, `snapshotEnvelope`, `syncableSettings`), `supabase/migrations/` |
| User-created backups are plain, unencrypted files. | `app.js` (`buildBackupBlob`, `exportData`) |
| Android permissions include internet, camera, location, and legacy storage permissions capped by Android version. | `android/app/src/main/AndroidManifest.xml` |

## 2. Suggested Play Console answers

### Data collection and security

| Question | Suggested answer |
|---|---|
| Does the app collect or share required user data types? | **Yes** if users enable cloud sync, use external location services, or request/enable AI guidance. Explain that these features are optional, identify the configured recipient, and describe the data each receives. |
| Is data encrypted in transit? | **Yes** for app requests, which use HTTPS. Local backups are not encrypted. |
| Can users request deletion? | **Yes only after you publish and operate a contact/deletion process for the configured cloud project.** Fill in the policy contact details first. Local-only records can be removed by deleting them or clearing/uninstalling app data; exported backup files must be deleted separately. |

### Data types (optional, feature-triggered)

| Play data type | Declare? | Why / purpose |
|---|---|---|
| Location – precise and approximate | Yes if declaring external services | Coordinates are sent to Open-Meteo for weather. AI receives rounded coordinates when available. GeoMeasure map and place-search requests reveal the map area or place query to the selected map/geocoding service. App functionality. |
| Personal info – name | Yes if cloud sync is available | Farm, partner, party, and owner names can be in the farm snapshot. App functionality. |
| Personal info – email address | Yes if cloud sign-in is available | Supabase Auth account. Account management. |
| Financial info – other financial info | Yes if cloud sync is available | Khata/ledger, settlement, and other financial records may be in the farm snapshot. App functionality. |
| App activity / user-generated content | Yes if cloud sync is available or AI guidance is used | The cloud snapshot may include farm, field, cycle, harvest, activity, and price-book records. AI requests include structured crop/livestock context and any follow-up question the farmer enters. The AI context excludes names, tags, notes, finances and medical treatment details. App functionality. |
| Photos and videos | Yes if cloud sync is available and users attach photos | Photos included in farm records may be uploaded as part of the snapshot. App functionality. |
| Device IDs, browsing history, contacts, health, messages | No | Not collected by the app. |

### Sharing

Supabase receives the farm snapshot only when a user signs in and creates or selects a farm. Farm owners can invite partners with one-time codes; an email-restricted invite opens the device's email app for the owner to send. Owners and editors can read and edit the entire farm snapshot; viewers can read it but cannot edit. All roles can see the full snapshot, including financial records. Open-Meteo receives weather coordinates. Nominatim receives place-search text or reverse-geocoding coordinates; map tile providers receive tile requests for the viewed area. The configured Gemini, Groq or OpenRouter provider receives the bounded AI context only after the user sends a reviewed request or enables automatic updates. AI API keys are sent in HTTPS authorization headers and remain outside farm backups/snapshots. These are feature providers, not advertising or analytics. Check each provider's current privacy, retention, model and quota terms before recommending it to users.

## 3. Other Play Console items to verify

| Item | Suggested answer |
|---|---|
| Privacy policy URL | Host `docs/privacy-policy.html` over HTTPS after replacing placeholders. |
| Ads | No. |
| Audience | Adults/business users; verify the current Play Console category. |
| App access | Offline features need no account. Cloud sync requires a configured Supabase project and account. |
| Financial features | The app records farm transactions between people; it does not lend, hold, or transfer money. Confirm against Play's current definitions. |
| Location and camera permissions | Explain that location supports weather and field measurement, and camera/photos support attaching evidence to farm records. |

## 4. Before publishing

1. Publish the privacy policy with the operator name, contact email, and cloud provider/hosting details filled in.
2. Confirm the actual Supabase deployment, retention, and deletion process.
3. Recheck Play's current data-safety definitions and declarations when submitting the APK.
4. Backups remain unencrypted; advise users to store them securely.
