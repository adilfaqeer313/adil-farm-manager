# Villicus audit and data repair

This file records the audit changes in the current app source. It does not certify a production cloud deployment or migration of a live farm database.

## Data path and identity

- Administration has one Fields entry under Master Data. It combines field profile details and management controls; legacy field routes still open the Master Data Fields tab.
- Farm state commits, imports, restores, cloud downloads, and startup recovery pass through `afmPrepareFarmState` before persistence. Names remain display snapshots; field and crop IDs are the canonical links. Legacy comma-separated field names are normalized too.
- Startup repairs duplicate record IDs and keeps a pre-repair snapshot. Name snapshots reconnect duplicate field, crop, and partner IDs when they identify the later duplicate. Ambiguous field, crop, partner, activity, or cycle links stay reviewable with warnings rather than being guessed from array order.
- Missing field/crop catalog entries become empty migration placeholders, not invented performance estimates. The old 25,000 / 7 / 20,000 per-acre defaults are cleared and recorded in the repair log.
- Khata v3 separates same-name lender and borrower records when legacy loan/receivable IDs identify their entries, after saving a dedicated pre-migration copy. Untagged entries are not reassigned by guess; a migration warning flags them for review.
- Settings retain the old storage key for upgrade compatibility. New money activities store `unit: "money"`; display currency is separate. Existing numeric amounts are relabeled, not converted.

## Partner accounting and settlements

- Partner shares are represented by partner IDs and weighted across all applicable partners. Reports use “All Partners” for farm-wide totals.
- Settlement payments identify a partner and allocate oldest-first to individual ledger transactions. Partial payments update only the amounts they cover; excess stays visibly unallocated. Ambiguous legacy lump sums across multiple partners stay unallocated until assigned.
- Reconciliation lets you choose specific open money items or all items, make partial payments, and settle through cash, Khata, harvest, or a single linked split across those methods. Fully settled items leave the open list while their original Ledger entries remain visible with settlement status; archived statements keep a snapshot of the reconciled records.
- Net flows between partners can be recorded directly by cash, paired linked Khata entries, or a valued harvest lot. A harvest transfer can be reversed with a linked record that restores the prior lot allocation and partner balances while preserving the original and audit history.
- Settlement payments and yield distributions have detailed views and edit controls. Cash/Khata settlements retain their method, allocations, and linked Khata records when edited; harvest settlements use reversal and re-entry so lot history remains accurate. Narrow settlement screens wrap payment actions and leave scroll space above the fixed navigation.
- Partner deletion is blocked while financial history or shared allocation rules still refer to that partner.
- Yield records retain field and crop IDs, derive the agreed owner percentage from the matching crop cycle, and show the selected partner’s weighted portion.

## Region, currency, and brand

- Currency labels update across app labels and reports. This is a label setting; no foreign-exchange conversion is performed.
- Other region profiles suppress South Punjab agronomy templates, calendars, pest thresholds, irrigation/fertilizer examples, crop tracker recommendations, and local price estimates. Pakistan-only feeds and South Punjab fallback prices remain profile-gated. Market overrides are isolated by country, area, and currency.
- The app name, install label, Android name, manifest, web header, cache version, and generated icons use the Villicus identity. Existing package ID, database names, and storage keys remain stable for installed-user compatibility.

## Accounts and sync

- Supabase Auth client code and the row-level secured farm-snapshot schema are included in `cloud-sync.js` and `supabase/migrations/`. Farm state, region settings, and crop tracker records share the cloud snapshot.
- The app has its Supabase project URL and publishable key configured in `cloud-sync.js`. Shared-farm sign-up and sync require the new SQL migration to be applied in that project.

## Verification limits

- Migration checks use the realistic legacy fixture in `tests/migration.test.js` and storage recovery fixtures in `tests/storage.test.js`. The fixture covers field/crop links, duplicate IDs, invented defaults with stale markers, multi-partner records, ambiguous legacy settlements, and saved crop tracker links.
- A live farm database/device was not provided. The migration has not been run against live farm data.
- No Android device smoke test or APK build is claimed here. Currency changes relabel existing amounts without converting them; review old amounts before switching an active farm to a different currency.

## Small-fixes pass (performance, accessibility, branding, release)

- **Pinch-zoom allowed.** Removed `user-scalable=no` / `maximum-scale=1` from `index.html` and `geomeasure.html`.
- **Accessible names.** `a11y.js` gives every icon-only button (x, plus, arrows, emoji, delete icons) an `aria-label`, including buttons created later by JavaScript templates. Existing labels, titles and text are never overwritten. Tested on 17 pages: 0 unnamed icon buttons remain. Non-button elements with `onclick` (div/span) are not covered; they still need `role="button"`, `tabindex` and key handling.
- **Export libraries load on demand.** Excel, PDF and image-capture libraries (about 1.4 MB) no longer load at startup. `lazy-libs.js` loads them the first time an export is used and wraps the existing export functions; Khata export and GeoMeasure PDF load them too. The service worker still pre-caches them, so exports work offline.
- **Minified build.** `npm run build` now minifies the app's own scripts in `www/` only (source stays readable; `--no-minify` skips it). App scripts go from about 1,244 KB to about 923 KB. Use `npm run test:e2e:build` to run the end-to-end checks against the minified output.
- **Branding.** Install name is now "Villicus Agritech Solutions" (matches the logo tagline; change `name` in `manifest.json` to go back). Report fallbacks say "Villicus" instead of "Farm Manager". Old "Adil Farm Manager" code comments updated. Left unchanged on purpose: the farm name shown in the header (it is the user's own setting), the `Documents/AdilFarm` backup folder, the `adil_farm_manager_db` database name and the legacy `agrivanta`/`fasorix` storage keys (renaming would orphan existing users' data), and the package ID.
- **Android storage.** Removed the deprecated `requestLegacyExternalStorage` flag. Normal exports already fall back to cache plus the share sheet. Automatic backups now fall back to app storage when Documents is refused (Android 10), and the Backup settings text says where the copy went. Needs a check on a real Android 9/10/11+ device.
- **Docs.** `docs/privacy-policy.html` (fill the `[PLACEHOLDERS]`, then host over HTTPS) and `docs/PLAY_DATA_SAFETY.md` (answers plus the code evidence). Not legal advice.
- Service-worker cache is now `villicus-shell-v51` (it was v14 when this note was first written; `tests/sw-shell.test.js` keeps this line and `sw.js` in step).
- **Harvest Ledger summary.** The Entries / Kg / Maund cards follow the chip you pick (All, Unassigned, Store, Sold, You, Partner). A new "Where is the grain?" table lists entries, kg, maund and share per status, with the recorded sale value on the Sold row; tapping a row filters the list. Display only: no stored data changes (`harvest-flow.js`, `renderHarvestLedger`).
- **Sell from harvest stock.** Add activity > Sale now shows a "Sell from harvest stock" button (not shown for bank-linked sales). It asks crop, store (combined store / You / partner / unassigned), quantity (maund or kg) and rate per maund, auto-picks whole sacs or lets you tick them, then opens the normal Harvest Ledger sale sheet (buyer cut, commission, received, proceeds split). Stock goes down and the revenue is booked once (`hsf*` functions in `harvest-flow.js`). The plain Sale form is unchanged for non-grain income.
- **Private tabs no longer vanish.** Bank, Khata and Personal Expenses are unlocked by your farm membership, which was kept only in memory and reloaded only when Settings or Sync was opened, so every restart (or a failed network check) hid the tabs until a manual sync. Membership is now cached per signed-in user on the device, re-checked quietly shortly after launch and when the app returns to the foreground (at most every 10 minutes), and cleared on sign-out (`cloud-sync.js`, `tests/cloud-membership-cache.test.js`).

## Audit fixes (November 2026)

- **No more duplicate or patched functions.** The original sac, cotton, ledger, grain-settlement and upsert functions that `harvest-flow.js` used to overwrite at load time are gone from `app.js`; the live versions are ordinary declarations in `harvest-flow.js`. The legacy "Other Harvest Logs" renderer and summary keep their own names (`renderLegacyHarvestLogs`, `legacyHarvestSummaryText`). `save()` is one function (it was replaced at load time), the `farm-advisor.js` patch of `cropOptions` and the unused `_enginePatchedSave` hook in `engine.js` are removed, and the crop-calendar notes renderer is `renderCropCalendarNotes`. `resetToDefault()` is one function: before, cancelling the confirm box still ran the crop-default install on live data, and after a real reset the defaults were never saved. The delete-audit wrapper at the end of `app.js` is deliberate and unchanged.
- **Settlement logic.** `afmActivityBalanceContribution` is split into `afmBalanceFromPayerAmounts` (current format) and `afmBalanceFromPaidBy` (older entries), with the same results. A split payment with no payer amounts still stays out of balances, but the integrity check now lists it by name instead of failing silently. 41 new tests cover each branch, partial and full settlements, and oldest-first allocation.
- **Field P&L.** Farm-wide overhead and entries with no (existing) field used to be dropped, so the field table overstated profit. They now appear on a "Farm-wide & unlinked" line and the total equals the ledger net. Multi-field entries split by acres to the paisa (`afmFieldPLData`, 8 tests).
- **One rounding rule.** Money rounds to the currency's smallest unit everywhere. Harvest sale transfers, grain valuation, who-owes-whom netting and the harvest-split offsets used to round to whole rupees. Multi-partner shares, sale shares and field splits use `afmSplitMoney`, so the parts always add up to the bill.
- **Inline handler escaping.** 253 handler arguments written as `'${esc(id)}'` or `'${id}'` now use `${jsq(id)}`. `esc()` is not enough inside a JavaScript string because the browser turns `&#39;` back into `'` before the script runs. `tests/inline-handlers.test.js` proves hostile values arrive unchanged and fails the build if a quoted handler argument is added without `jsq`. The content security policy still needs `'unsafe-inline'` for scripts until the inline handlers move to delegated listeners (a separate job).
- **Service worker.** `livestock-intelligence.js` is in the offline cache list, and a test now compares the list with `index.html`.

- Units & conversions: new `units.js` and a Units tab in Master Data. One farm-wide unit list (weight, volume, count; base units kg, litre, piece). Purchases, restock and "Use from stock" can pick any unit and convert to the item's stock unit on save. Stock, cost per unit and price history stay in base units; the entered unit is kept as a label. Old items and entries are untouched (`unitsModuleV1` migration only registers old single purchase packs as units). Harvest and forecast are not changed yet.

## Units, ledger details and expense form fixes

- **Units can be renamed.** Every unit in Master Data → Units has Edit. Built-in names live in `S.unitRenames`; custom units remember former names. Base units (kg, litre, piece) can be renamed but stay at size 1. A rename also updates the display text in stock, catalogue, purchases, stock use and Khata goods entries. Market quote units (`quoteUnit`, `marketUnit`, price book) are not rewritten, because they are the key that matches a purchase rate to a market quote.
- **Item and quantity on earlier ledger entries.** Seed, Fertilizer, Spray, Irrigation, Shared Labor and Expense entries can take item, quantity, unit, rate and supplier in the edit form, and amount-only entries show a "＋ Add item & qty" button. Sales, harvest, owner/partner labor, entries paid from stock and entries linked to a purchase record are excluded so the Purchases report never counts the same buy twice. CSV/Excel/PDF ledger exports and ledger search include the new fields.
- **Purchases report** no longer lists stock-use activities as separate field expenses (the stock purchase already appears).
- **Add activity → Entry dropdown** stays visible when "Existing stock or other field cost" is chosen, so you can switch back to "New purchase details".
- **Master Data** keeps the tab you were on (Units, Partners, Crops) after a popup closes instead of jumping back to Fields.
- **Who paid: Owner paid / Partner paid / Jointly paid.** Expense and item-purchase forms (add and edit) now use the same three choices. Owner paid and Partner paid fill the amounts from the bill total. Jointly paid: type one person's amount and the other fills in as the rest (owner is the remainder with several partners), and both follow the bill total if it changes. Cost-share percentages stay separate from who paid.
- **Purchase form partner/credit fields now work.** `markFundingEdited`, `autoOwnerFunding`, `updateFundingCheck` and the add/remove partner buttons were never exported from `INPUT_PURCHASES`, so typing in those fields raised a JavaScript error and the funding check never updated.
- **Ledger shows what was bought.** Each ledger card now has an item line (item · quantity · rate · supplier) for purchases, stock use and expenses. The edit screen of a purchase-linked or stock-use entry shows a read-only details box (item, quantity, rate, supplier, bill total, who paid) with a button to open the purchase. Stock-use entries no longer offer "Add details", which would have recorded the same buy twice. Purchases put into the store do not create a ledger entry (the cost is booked when the stock is used); they appear in the item's stock history, the Purchases report and the supplier's Khata.

## No double stock, no double cost (December 2026)

Rule: one product is one stock line, one purchase is one ledger entry, and nothing is booked twice unless you press Repeat or enter it again yourself.

- **One stock line per product.** A purchase into the store now lands on the stock line the product already has: linked through the catalogue, restocked before, or typed in by hand as an opening balance (matched by name and category, ignoring case and punctuation). Before, a hand-entered "Urea 100 kg" plus a purchased "Urea" gave two lines, so stock looked doubled. If your line is counted in a different unit than the catalogue item (bags vs kg), the purchase is refused with a pointer to Restock instead of splitting the quantity.
- **Deleting a ledger entry that came from a purchase removes the purchase too** (its supplier credit in Khata, price quote and details), after a confirmation that says so. Before, the purchase stayed in the Purchases report and Khata, and editing it later brought the deleted cost back into the ledger. A purchase whose entry is gone is now never re-created by editing it.
- **One removal path.** `INPUT_PURCHASES.dropPurchase` takes a purchase apart in one place (stock, quote, Khata, every ledger link). Deleting a purchase from the Purchases page unlinks all entries that pointed at it, not just the first.
- **Repeat no longer shares a purchase.** Repeating a purchase-linked entry made two entries claim one purchase, so the buy was counted twice and deleting the purchase unlinked only one of them. The copy is now a plain cost. Repeating a stock-use entry asks first, because it takes more stock out, and it no longer inherits the original's partner-funding bookkeeping.
- **Edits cannot overwrite the source.** Entries linked to a purchase, and stock-use entries funded from costed stock, keep amount, date and who paid read-only in the ledger edit screen (change them in the purchase). Before, saving any edit, even a note, reset the stock's partner funding to "owner paid", which changed settlements. Backfilled legacy entries stay editable because the ledger entry is their source.
- **Double tap protection.** Saving the same purchase or the same activity twice within 2.5 seconds (a double tap) records it once. Adding purchase details to an entry that already has them is refused.
- **Ledger note follows the purchase.** The generated note updates when the purchase quantity changes, no longer reads "null" for an unknown quantity, and a note you wrote yourself is left alone.
- **Startup repair for data saved by older versions.** `afmRepairPurchaseLinks` drops a link to a purchase that no longer exists and, when several entries share one purchase, keeps the original and turns the others into plain costs. It deletes nothing and changes no stock quantity; what it did is in the repair log. It does not merge stock lines that were already split; check Inventory for two lines of the same product and fix them with a stock adjustment.
- Tests: `tests/stock-integrity.test.js` (10 unit tests) and `tests/e2e/stock-integrity.e2e.js` (real app screens, also covers the Owner / Partner / Jointly paid selector). The e2e run fails on the previous code for the split stock line, the funding reset and the shared purchase.

## Seed and grain expenses in kg (December 2026)

Rule: seed from your own stock and grain paid out at harvest are **kg, never money**. Seed is returned to its contributor from the harvest entries you choose; grain expenses come off before the remaining harvest is divided by shares.

- **Seed & Grain (kg) records** (`seed-grain.js`, `S.grainEntries`). Add them from the Ledger (its own section, with totals in kg) or from Add activity → "Seed / grain (kg)". A seed record names who gave it (You or a partner) and the kg. A grain expense names who was paid (thresher, pickers, transport) and the kg. Neither has an amount or a rate. Purchased seed remains in the existing "Seed (bought)" input-purchase flow, which records quantity (including kg) and the PKR bill separately.
- **You choose the grain.** "Take from harvest" lists the harvest entries of that crop cycle; you enter how many kg come from which sac, so the contributor can take the best grain. A sac can give part of its weight. The scale weight and the yield totals are never changed. The kg are kept on the harvest entry as `grainDeductions`, so "taken back" is always counted from the harvest and can never go stale. Seed deductions are credited to the named contributor; deleting a record puts its kg back in the heap.
- **Settlement divides only what is left.** `hfPositions` uses the net kg of each entry (scale weight minus seed and expenses), adds seed back to the contributor at one kg for one kg, then divides the remainder by shares. Everyone bears grain expenses through their crop share because they come off first. Sales and lots also use net kg. Settlement shows a grain account per crop cycle: harvested, seed returned, expenses, divided by shares.
- **Seed the harvest cannot cover** stays "still to take" and is shown as such. Only when you press "Pay the rest in money" does the contributor become owed those kg, valued at the cycle's grain rate and shared by everyone in their crop share.
- **Reports.** Ledger and Settlement Excel get "Seed & Grain (kg)" and "Grain Account (kg)" sheets; the Ledger and Settlement PDFs get a kg section; the Harvest Ledger grain stock has a "Seed / exp." column. They are separate from the PKR columns and totals.
- **Expense editor no longer offers Maund.** Only harvest entries are in Maund; every other entry is money. (`unit: 'Maund'` is still how a Harvest entry is recognised.)
- **One grain key.** `afmGrainKeyOf` decides which crop cycle (or crop) an entry belongs to; grain stock, settlement positions and the seed account all use it, replacing two copies of the same code.
- **Cotton and other crops where seed is priced** keep the existing "Farm-saved seed, valued in money" option, now labelled so it is not mistaken for the kg record.
- A partner with a seed record cannot be deleted (same protection as other financial records).
- Tests: `tests/seed-grain.test.js` (11 unit tests of the math) and `tests/e2e/seed-grain.e2e.js` (real screens, validation, sale of a part-used sac, partner protection). Service-worker cache is `villicus-shell-v47`.

## Bank Statements

- Finance includes a manual bank register for multiple accounts, opening balances, deposits, payments, own-account transfers, and closing-balance reconciliation. It does not connect to a bank or import statements.
- Dashboard shows the cumulative current balance across all bank accounts, alongside each account's balance.
- Bank payments to a Khata party create a corresponding entry in that party's ledger; receipts create the matching negative-sign entry. Partner payments and deposits create linked settlement records, with item allocations when selected and balance offsets for the remainder.
- Farm expenses post to the farm Ledger. Purchased inputs are recorded as store stock and linked to the bank payment; their farm expense is recorded later when the stock is used. Personal expenses stay in the bank register and do not affect farm profit or partner balances.
- Editing linked Ledger, Khata, settlement, or stock-purchase details keeps the bank row synchronized. Deleting a bank-created settlement or stock purchase removes the paired record through its normal cleanup path; unlinking preserves the underlying records and the actual bank movement. Backdated changes reopen affected reconciliations, and reconciled rows cannot be edited or deleted.
- Tests: `tests/bank-statement.test.js` and the Bank Statement section of `tests/e2e/app.e2e.js`.
