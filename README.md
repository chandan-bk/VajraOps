# VajraOps — Resilient Offline-First Corridor Command & Tactical Logistics Platform

Built for the **ANVESH Hackathon (PESCE Mandya)**, **VajraOps** is an offline-first corridor command, fleet coordination, and tactical logistics web platform designed to operate reliably even under intermittent or degraded network connectivity.

---

## Key Capabilities

- **Command & Map Workspace (`CommandMapView`, `LeafletCorridorMap`):** Interactive Leaflet corridor map tracking vehicles, corridor hazards, route comparisons (`RouteComparisonModal`), and live risk queues (`RiskQueuePanel`).
- **In-Browser SQL Analytics (`DuckDB-WASM`):** Executes analytical queries directly inside the browser using `@duckdb/duckdb-wasm` without requiring a remote database round-trip.
- **Offline-First Driver Sync (`DriverOfflineSyncView`, `IndexedDB`):** Persists snapshots, mutations, and audit logs locally in `IndexedDB` with automatic synchronization upon reconnection.
- **Hardware & Acoustic Telemetry (`VajraAcousticView`, `WebSerial`):** Supports `WebSerial` serial bridge telemetry ingestion (`webSerialBridge.ts`), CSV inject/import (`csvImport.ts`), and an acoustic sound-modem packet interface (`vajraAcoustic.ts`).
- **Replay & Audit Trail (`ReplayAuditView`):** Step-by-step timeline replay and mutation auditing across corridor incidents.

---

## Tech Stack

- **Frontend:** React, TypeScript, Vite, Tailwind CSS, Lucide Icons
- **Geospatial & Analytics:** Leaflet, DuckDB-WASM
- **Offline & Hardware:** IndexedDB, WebSerial API

---

## Quick Start

```bash
npm install
npm run dev
```

Build for production:

```bash
npm run build
```
