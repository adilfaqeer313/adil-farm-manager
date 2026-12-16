# Farm ERP Re-Architecture

The app has five workspace hubs and a local, source-grounded Farm Advisor. Crop cycles, planning, execution, calendar and intelligence now share the Crop Season Workspace; legacy route names open the corresponding workspace tab. This is a workflow consolidation, not a claim that every module has been rebuilt as one data model.

## Product Backbone

Farm -> Fields -> Seasons -> Crop Cycles -> Operations -> Costs -> Yield -> Settlement -> Profitability

## Top-Level Navigation

- Dashboard: urgent alerts, today operations, active crops, financial snapshot, and weather risk.
- Operations: unified activity entry, ledger, crop cycles, tasks, harvest execution, and season planning.
- Finance: ledger-derived revenue/costs, cashflow, receivables, liabilities, settlements, and profitability.
- Intelligence: weather risk, market prices, crop calendar, reports, and recommendations.
- Administration: fields, master data, inventory, tubewells, data sync, and settings.

## Single Sources Of Truth

- `S.fields`: field structure and acreage.
- `S.cycles`: crop-cycle lifecycle by season and field.
- `S.activities`: unified operational and financial event log.
- `S.harvestLogs` / `S.harvestDist`: harvest capture and distribution until migrated into activity-linked harvest batches.
- `ENGINE.state`, market cache, and weather data: derived intelligence only.

## Consolidation Rules

- New operational work should enter through Add Activity.
- Cycle costs and weather actions should remain ledger-derived views, not separate write systems.
- Planning data is projection/template data; activity data is operational truth.
- Low-frequency setup belongs in Administration, not Dashboard.
- Intelligence should surface recommendations and risk, not become another dashboard.

## Status and Remaining Work

1. Continue moving operational writes into the activity ledger and add validation to every route that can attach a cost, activity, or observation to a crop cycle.
2. Extract repeated inline layout into shared CSS components and verify the result on Android-sized screens.
3. Reduce information density across Finance and Farm Intelligence; retain drill-down access to specialist workflows.
4. Validate stage guidance, regional coverage, source freshness and high-consequence advice with farmers and qualified local agronomists before making efficacy claims. The Admin source desk links to live Punjab bulletins and official extension media, while the in-app library remains source- and region-scoped.
5. Evolve the JSON snapshot architecture only with a tested migration and recovery plan; avoid a risky schema rewrite as a visual cleanup task.
