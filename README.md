🌾 Villicus Farm Manager
Your whole farm in one app. Works offline.

Fields · Crops · Money · Partners · Livestock · Weather

Show Image Show Image Show Image Show Image Show Image

</div>
🌱 What is Villicus?

Villicus replaces the notebook, loose receipts and mental arithmetic with one connected farm record. Log a sowing, a fertilizer purchase, a tubewell session or a sale at the mandi once, and it flows into your ledger, crop costs, partner settlement and profit figures.

Built for farms in Pakistan: kanals and marlas, maunds, PKR, mandi and arhti trade, tubewell irrigation.

Farm → Fields → Crop Cycles → Operations → Costs → Yield → Settlement → Profit

👨‍🌾 How it helps farmers
	
💰 Know your real costs	Every expense is tied to a field and crop, so you see cost per acre and per crop.
📈 See what you earned	Yield, sales and costs combine into profit by field, crop and season, with transaction-level drill-down from cycle reports.
🤝 Settle fairly with partners	Choose specific transactions and settle partially or in full by cash, harvest, Khata or a single split settlement; see partner net positions, archive reconciled statements, review payment and yield details, and reverse mistaken harvest transfers without deleting their history.
📒 Never lose track of credit	Know who you owe and who owes you, with due and overdue amounts.
🗓️ Know what to do and when	Tasks are placed on real dates from your actual sowing date.
⛅ Plan around the weather	Forecasts and weather alerts feed into your daily task list.
📴 Works without signal	Your data is saved on your phone first.
✨ Features

🌾 Crops and fields Field profiles, crop cycles by season, a crop calendar, and a tracker that compares plan against what actually happened.

📒 Money and Khata Full ledger, cash flow, receivables and liabilities. The Khata keeps a running balance for suppliers, customers, arhtis, lenders and borrowers, with cash, bank, JazzCash and Easypaisa payments.

🤝 Harvest and settlement Record sacks or cotton at the scale, assign to owner, partner or storage, or sell and split the proceeds. Export settlements as PDF or image.

🌱 Seed and grain in kg Seed contributed from your own stock is recorded in kg with no price and returned directly to that contributor from the harvest entries you choose. Grain expenses paid in grain are also recorded by kg and come off before the remaining harvest is divided by partner shares. Both appear in a separate Ledger section, Settlement and reports.

Purchased seed remains in the existing **Seed (bought)** input-purchase flow, where quantity (including kg) and the PKR bill are recorded separately; it is not treated as partner seed owed back in grain.

🧠 Farm Advisor Daily guidance from a built-in knowledge base of 33 named crops plus an unspecified-oilseed placeholder, and 7 production areas, based on your own records, field soil, weather and the prices you enter.

**Optional AI Farm Guide:** Configure Gemini, Groq or OpenRouter with your own provider API key for data-bounded crop-cycle and livestock outlooks. Manual requests show an exact preview first. Automatic refresh is off by default; when enabled it updates the selected active context on Dashboard/Farm Intelligence at most once per day, with one additional update if that context's stage changes. The latest outlook appears on the dashboard. Save reports to the on-device AI notebook, ask a reviewed follow-up, or explicitly add an action to Farm Tasks. AI reports stay outside verified Farm Knowledge, backups and cloud sync; any action you add as a farm task is regular farm data.

🐐 Livestock Goats, sheep, calves, dairy and poultry, tracked by group with feed, health, sales and profit per group.

💧 Tubewells and inventory Register tubewells, log sessions and keep track of your stock.

📐 GeoMeasure Pro Measure any field by GPS walk or map drawing, in acres, kanals and marlas, with a printable report.

📤 Reports and backup Export to Excel, PDF and image. Back up and restore your data anytime.

🚀 Quick start
bash
npm ci
npm test              # unit tests
npm run test:e2e      # end-to-end tests
npm run build         # web build
npm run cap:sync      # sync to Android
npm run android:open  # open in Android Studio

Requires Node.js 22. Android builds also need JDK 21. A debug APK is built automatically by GitHub Actions on every push to main. Android web-layer updates can be delivered in-app after completing the one-time signing setup in [docs/ANDROID_LIVE_UPDATES.md](docs/ANDROID_LIVE_UPDATES.md); native changes still require a consistently signed APK.

🧰 Built with

JavaScript · Capacitor · IndexedDB · Service Worker · Leaflet · Open-Meteo · SheetJS · jsPDF

🔒 Privacy

Your farm data stays on your device. Location is used only for weather and field measurement, and the camera only to attach photos to your records. See docs/ for the privacy policy.

<div align="center">

Villicus Agritech Solutions · Practical tools for people who grow food 🌿

</div>
