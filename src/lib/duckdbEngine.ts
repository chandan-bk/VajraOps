import * as duckdb from '@duckdb/duckdb-wasm';
import type {
  AuditEvent,
  CorridorHazard,
  DuckDbFleetAnalyticsRow,
  SyncMutation,
  Vehicle,
} from '../types/vajra';

export interface SqlQueryResult {
  columns: string[];
  rows: Array<Record<string, unknown>>;
  elapsedMs: number;
  engine: 'DUCKDB_WASM' | 'LOCAL_SQL_FALLBACK';
  rowCount: number;
}

class VajraDuckDbEngine {
  private db: duckdb.AsyncDuckDB | null = null;
  private conn: duckdb.AsyncDuckDBConnection | null = null;
  private worker: Worker | null = null;
  private readyMode: 'DUCKDB_WASM' | 'LOCAL_SQL_FALLBACK' | 'INIT' = 'INIT';
  private initPromise: Promise<'DUCKDB_WASM' | 'LOCAL_SQL_FALLBACK'> | null = null;
  private syncChain: Promise<void> = Promise.resolve();

  private cachedDatasets: {
    fleet: Vehicle[];
    hazards: CorridorHazard[];
    audit_events: AuditEvent[];
    sync_mutations: SyncMutation[];
  } = {
    fleet: [],
    hazards: [],
    audit_events: [],
    sync_mutations: [],
  };

  async init(): Promise<'DUCKDB_WASM' | 'LOCAL_SQL_FALLBACK'> {
    if (this.readyMode !== 'INIT') return this.readyMode;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        const baseHref = new URL(import.meta.env.BASE_URL, window.location.href).href;
        const bundles: duckdb.DuckDBBundles = {
          mvp: {
            mainModule: new URL('duckdb/duckdb-mvp.wasm', baseHref).href,
            mainWorker: new URL('duckdb/duckdb-browser-mvp.worker.js', baseHref).href,
          },
          eh: {
            mainModule: new URL('duckdb/duckdb-eh.wasm', baseHref).href,
            mainWorker: new URL('duckdb/duckdb-browser-eh.worker.js', baseHref).href,
          },
        };

        const bundle = await duckdb.selectBundle(bundles);
        if (!bundle.mainWorker) {
          throw new Error('No DuckDB worker bundle available');
        }
        const worker = new Worker(bundle.mainWorker);
        const logger = new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING);
        const db = new duckdb.AsyncDuckDB(logger, worker);
        await db.instantiate(bundle.mainModule);
        const conn = await db.connect();

        this.worker = worker;
        this.db = db;
        this.conn = conn;
        this.readyMode = 'DUCKDB_WASM';
        if (this.cachedDatasets.fleet.length > 0) {
          await this.syncTables(this.cachedDatasets);
        }
        return 'DUCKDB_WASM' as const;
      } catch (err) {
        console.warn('[VajraOps] DuckDB-Wasm init fell back to local SQL engine:', err);
        this.readyMode = 'LOCAL_SQL_FALLBACK';
        return 'LOCAL_SQL_FALLBACK' as const;
      }
    })();

    return this.initPromise;
  }

  getMode() {
    return this.readyMode;
  }

  syncTables(data: {
    fleet: Vehicle[];
    hazards: CorridorHazard[];
    audit_events: AuditEvent[];
    sync_mutations: SyncMutation[];
  }): Promise<void> {
    this.cachedDatasets = data;
    if (this.readyMode !== 'DUCKDB_WASM' || !this.conn) {
      return Promise.resolve();
    }
    this.syncChain = this.syncChain
      .then(() => this.performSync(data))
      .catch((err) => {
        console.warn('[VajraOps] DuckDB table sync warning:', err);
      });
    return this.syncChain;
  }

  private async performSync(data: {
    fleet: Vehicle[];
    hazards: CorridorHazard[];
    audit_events: AuditEvent[];
    sync_mutations: SyncMutation[];
  }): Promise<void> {
    if (this.readyMode !== 'DUCKDB_WASM' || !this.conn) return;

    const escapeSql = (val: string | null | undefined): string => {
      if (val === null || val === undefined) return 'NULL';
      return `'${String(val).replace(/'/g, "''")}'`;
    };

    try {
      await this.conn.query(`
        CREATE OR REPLACE TABLE fleet (
          id VARCHAR,
          callsign VARCHAR,
          corridor VARCHAR,
          origin VARCHAR,
          destination VARCHAR,
          current_node VARCHAR,
          status VARCHAR,
          delay_risk_pct INTEGER,
          sla_survival_pct INTEGER,
          eta_minutes INTEGER,
          speed_kmh INTEGER,
          engine_temp_c DOUBLE,
          road_roughness_iri DOUBLE,
          network_ping_ms INTEGER,
          in_dead_zone BOOLEAN,
          cargo_temp_c DOUBLE,
          signal_dbm INTEGER,
          last_sync_channel VARCHAR,
          anomaly_flags VARCHAR
        );
      `);

      if (data.fleet.length > 0) {
        const values = data.fleet
          .map(
            (v) =>
              `(${escapeSql(v.id)}, ${escapeSql(v.callsign)}, ${escapeSql(v.corridor)}, ${escapeSql(
                v.origin
              )}, ${escapeSql(v.destination)}, ${escapeSql(v.currentNode)}, ${escapeSql(
                v.status
              )}, ${v.delayRiskPct}, ${v.slaSurvivalPct}, ${v.etaMinutes}, ${v.speedKmh}, ${
                v.engineTempC
              }, ${v.roadRoughnessIri}, ${v.networkPingMs}, ${v.inDeadZone}, ${
                v.cargoTempC ?? 'NULL'
              }, ${v.signalDbm}, ${escapeSql(v.lastSyncChannel)}, ${escapeSql(
                v.anomalyFlags.join(', ')
              )})`
          )
          .join(',\n');
        await this.conn.query(`INSERT INTO fleet VALUES ${values};`);
      }

      await this.conn.query(`
        CREATE OR REPLACE TABLE telemetry_samples (
          vehicle_id VARCHAR,
          ts_label VARCHAR,
          speed_kmh INTEGER,
          engine_temp_c DOUBLE,
          road_roughness_iri DOUBLE,
          network_ping_ms INTEGER
        );
      `);

      const sampleRows: string[] = [];
      for (const v of data.fleet) {
        for (const s of v.telemetryHistory) {
          sampleRows.push(
            `(${escapeSql(v.id)}, ${escapeSql(s.tsLabel)}, ${s.speedKmh}, ${s.engineTempC}, ${
              s.roadRoughnessIri
            }, ${s.networkPingMs})`
          );
        }
      }
      if (sampleRows.length > 0) {
        await this.conn.query(`INSERT INTO telemetry_samples VALUES ${sampleRows.join(',\n')};`);
      }

      await this.conn.query(`
        CREATE OR REPLACE TABLE hazards (
          id VARCHAR,
          title VARCHAR,
          type VARCHAR,
          severity VARCHAR,
          corridor VARCHAR,
          node_id VARCHAR,
          radius_km DOUBLE,
          active BOOLEAN
        );
      `);

      if (data.hazards.length > 0) {
        const hVals = data.hazards
          .map(
            (h) =>
              `(${escapeSql(h.id)}, ${escapeSql(h.title)}, ${escapeSql(h.type)}, ${escapeSql(
                h.severity
              )}, ${escapeSql(h.corridor)}, ${escapeSql(h.nodeId)}, ${h.radiusKm}, ${h.active})`
          )
          .join(',\n');
        await this.conn.query(`INSERT INTO hazards VALUES ${hVals};`);
      }

      await this.conn.query(`
        CREATE OR REPLACE TABLE audit_events (
          id VARCHAR,
          tick INTEGER,
          timestamp_iso VARCHAR,
          category VARCHAR,
          severity VARCHAR,
          vehicle_id VARCHAR,
          actor VARCHAR,
          message VARCHAR
        );
      `);

      if (data.audit_events.length > 0) {
        const aVals = data.audit_events
          .slice(0, 150)
          .map(
            (a) =>
              `(${escapeSql(a.id)}, ${a.tick}, ${escapeSql(a.timestampIso)}, ${escapeSql(
                a.category
              )}, ${escapeSql(a.severity)}, ${escapeSql(a.vehicleId ?? null)}, ${escapeSql(
                a.actor
              )}, ${escapeSql(a.message)})`
          )
          .join(',\n');
        await this.conn.query(`INSERT INTO audit_events VALUES ${aVals};`);
      }

      await this.conn.query(`
        CREATE OR REPLACE TABLE sync_mutations (
          id VARCHAR,
          vehicle_id VARCHAR,
          action_type VARCHAR,
          sync_state VARCHAR,
          actor_role VARCHAR,
          size_bytes INTEGER,
          summary VARCHAR
        );
      `);

      if (data.sync_mutations.length > 0) {
        const mVals = data.sync_mutations
          .map(
            (m) =>
              `(${escapeSql(m.id)}, ${escapeSql(m.vehicleId)}, ${escapeSql(
                m.actionType
              )}, ${escapeSql(m.syncState)}, ${escapeSql(m.actorRole)}, ${m.sizeBytes}, ${escapeSql(
                m.summary
              )})`
          )
          .join(',\n');
        await this.conn.query(`INSERT INTO sync_mutations VALUES ${mVals};`);
      }
    } catch (err) {
      console.warn('[VajraOps] DuckDB table sync warning:', err);
    }
  }

  /**
   * Computes delay risk scores, SLA survival probabilities, and anomaly flags
   * directly via SQL analytics over the fleet telemetry dataset.
   */
  async computeFleetAnalytics(): Promise<{
    rows: DuckDbFleetAnalyticsRow[];
    elapsedMs: number;
    engine: 'DUCKDB_WASM' | 'LOCAL_SQL_FALLBACK';
  }> {
    const start = performance.now();
    await this.syncChain;

    if (this.readyMode === 'DUCKDB_WASM' && this.conn) {
      try {
        const sql = `
          SELECT
            id,
            callsign,
            corridor,
            LEAST(99, GREATEST(5,
              CAST(ROUND(
                (CASE WHEN in_dead_zone THEN 28 ELSE 0 END) +
                (CASE WHEN speed_kmh < 30 THEN 26 WHEN speed_kmh < 45 THEN 14 ELSE 4 END) +
                (CASE WHEN engine_temp_c > 92 THEN 16 WHEN engine_temp_c > 88 THEN 8 ELSE 0 END) +
                (CASE WHEN road_roughness_iri > 4.5 THEN 15 ELSE road_roughness_iri * 2.1 END) +
                (delay_risk_pct * 0.25)
              ) AS INTEGER)
            )) AS computed_risk_score,
            sla_survival_pct,
            TRIM(BOTH ', ' FROM CONCAT_WS(', ',
              CASE WHEN in_dead_zone THEN 'RF_SHADOW' END,
              CASE WHEN speed_kmh < 30 THEN 'SPEED_DROP' END,
              CASE WHEN engine_temp_c > 92 THEN 'ENGINE_OVERHEAT' END,
              CASE WHEN road_roughness_iri > 4.5 THEN 'HIGH_ROUGHNESS' END,
              CASE WHEN cargo_temp_c IS NOT NULL AND cargo_temp_c > 5.0 THEN 'THERMAL_DRIFT' END
            )) AS anomaly_flags,
            speed_kmh,
            engine_temp_c,
            road_roughness_iri,
            network_ping_ms
          FROM fleet
          ORDER BY computed_risk_score DESC;
        `;
        const table = await this.conn.query(sql);
        const rows = table.toArray().map((r) => {
          const obj = r.toJSON() as Record<string, unknown>;
          return {
            id: String(obj.id),
            callsign: String(obj.callsign),
            corridor: String(obj.corridor),
            computed_risk_score: Number(obj.computed_risk_score),
            sla_survival_pct: Number(obj.sla_survival_pct),
            anomaly_flags: String(obj.anomaly_flags || 'NOMINAL'),
            speed_kmh: Number(obj.speed_kmh),
            engine_temp_c: Number(obj.engine_temp_c),
            road_roughness_iri: Number(obj.road_roughness_iri),
            network_ping_ms: Number(obj.network_ping_ms),
          };
        });
        return {
          rows,
          elapsedMs: Number((performance.now() - start).toFixed(2)),
          engine: 'DUCKDB_WASM',
        };
      } catch {
        // Fall through to JS fallback computation
      }
    }

    const rows: DuckDbFleetAnalyticsRow[] = this.cachedDatasets.fleet
      .map((v) => {
        const flags: string[] = [];
        if (v.inDeadZone) flags.push('RF_SHADOW');
        if (v.speedKmh < 30) flags.push('SPEED_DROP');
        if (v.engineTempC > 92) flags.push('ENGINE_OVERHEAT');
        if (v.roadRoughnessIri > 4.5) flags.push('HIGH_ROUGHNESS');
        if (v.cargoTempC !== null && v.cargoTempC > 5.0) flags.push('THERMAL_DRIFT');

        const rawRisk =
          (v.inDeadZone ? 28 : 0) +
          (v.speedKmh < 30 ? 26 : v.speedKmh < 45 ? 14 : 4) +
          (v.engineTempC > 92 ? 16 : v.engineTempC > 88 ? 8 : 0) +
          (v.roadRoughnessIri > 4.5 ? 15 : v.roadRoughnessIri * 2.1) +
          v.delayRiskPct * 0.25;

        return {
          id: v.id,
          callsign: v.callsign,
          corridor: v.corridor,
          computed_risk_score: Math.min(99, Math.max(5, Math.round(rawRisk))),
          sla_survival_pct: v.slaSurvivalPct,
          anomaly_flags: flags.length > 0 ? flags.join(', ') : 'NOMINAL',
          speed_kmh: v.speedKmh,
          engine_temp_c: v.engineTempC,
          road_roughness_iri: v.roadRoughnessIri,
          network_ping_ms: v.networkPingMs,
        };
      })
      .sort((a, b) => b.computed_risk_score - a.computed_risk_score);

    return {
      rows,
      elapsedMs: Number((performance.now() - start).toFixed(2)),
      engine: 'LOCAL_SQL_FALLBACK',
    };
  }

  async runQuery(sql: string): Promise<SqlQueryResult> {
    const start = performance.now();
    await this.syncChain;
    const trimmed = sql.trim().replace(/;+$/, '');

    if (this.readyMode === 'DUCKDB_WASM' && this.conn) {
      const table = await this.conn.query(trimmed);
      const rawRows = table.toArray().map((row) => {
        const obj = row.toJSON() as Record<string, unknown>;
        const normalized: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(obj)) {
          normalized[k] = typeof v === 'bigint' ? Number(v) : v;
        }
        return normalized;
      });
      const columns =
        table.schema?.fields?.map((f) => f.name) ??
        (rawRows.length > 0 ? Object.keys(rawRows[0]) : []);

      return {
        columns,
        rows: rawRows,
        elapsedMs: Number((performance.now() - start).toFixed(2)),
        engine: 'DUCKDB_WASM',
        rowCount: rawRows.length,
      };
    }

    return this.runFallbackSql(trimmed, start);
  }

  private runFallbackSql(sql: string, startMs: number): SqlQueryResult {
    const normalized = sql.replace(/\s+/g, ' ').trim();
    const lower = normalized.toLowerCase();

    if (lower === 'show tables') {
      const rows = [
        { table_name: 'fleet', rows: this.cachedDatasets.fleet.length },
        {
          table_name: 'telemetry_samples',
          rows: this.cachedDatasets.fleet.reduce(
            (acc, v) => acc + v.telemetryHistory.length,
            0
          ),
        },
        { table_name: 'hazards', rows: this.cachedDatasets.hazards.length },
        { table_name: 'audit_events', rows: this.cachedDatasets.audit_events.length },
        { table_name: 'sync_mutations', rows: this.cachedDatasets.sync_mutations.length },
      ];
      return {
        columns: ['table_name', 'rows'],
        rows,
        elapsedMs: Number((performance.now() - startMs).toFixed(2)),
        engine: 'LOCAL_SQL_FALLBACK',
        rowCount: rows.length,
      };
    }

    const fromMatch = normalized.match(/\bfrom\s+([a-zA-Z0-9_]+)/i);
    const tableName = (fromMatch?.[1] ?? 'fleet').toLowerCase();

    let sourceRows: Array<Record<string, unknown>> = [];
    if (tableName === 'fleet') {
      sourceRows = this.cachedDatasets.fleet.map((v) => ({
        id: v.id,
        callsign: v.callsign,
        corridor: v.corridor,
        origin: v.origin,
        destination: v.destination,
        current_node: v.currentNode,
        status: v.status,
        delay_risk_pct: v.delayRiskPct,
        sla_survival_pct: v.slaSurvivalPct,
        eta_minutes: v.etaMinutes,
        speed_kmh: v.speedKmh,
        engine_temp_c: v.engineTempC,
        road_roughness_iri: v.roadRoughnessIri,
        network_ping_ms: v.networkPingMs,
        in_dead_zone: v.inDeadZone,
        cargo_temp_c: v.cargoTempC,
        signal_dbm: v.signalDbm,
        last_sync_channel: v.lastSyncChannel,
        anomaly_flags: v.anomalyFlags.join(', '),
      }));
    } else if (tableName === 'telemetry_samples') {
      sourceRows = this.cachedDatasets.fleet.flatMap((v) =>
        v.telemetryHistory.map((s) => ({
          vehicle_id: v.id,
          ts_label: s.tsLabel,
          speed_kmh: s.speedKmh,
          engine_temp_c: s.engineTempC,
          road_roughness_iri: s.roadRoughnessIri,
          network_ping_ms: s.networkPingMs,
        }))
      );
    } else if (tableName === 'hazards') {
      sourceRows = this.cachedDatasets.hazards.map((h) => ({
        id: h.id,
        title: h.title,
        type: h.type,
        severity: h.severity,
        corridor: h.corridor,
        node_id: h.nodeId,
        radius_km: h.radiusKm,
        active: h.active,
      }));
    } else if (tableName === 'audit_events') {
      sourceRows = this.cachedDatasets.audit_events.map((a) => ({
        id: a.id,
        tick: a.tick,
        timestamp_iso: a.timestampIso,
        category: a.category,
        severity: a.severity,
        vehicle_id: a.vehicleId ?? null,
        actor: a.actor,
        message: a.message,
      }));
    } else if (tableName === 'sync_mutations') {
      sourceRows = this.cachedDatasets.sync_mutations.map((m) => ({
        id: m.id,
        vehicle_id: m.vehicleId,
        action_type: m.actionType,
        sync_state: m.syncState,
        actor_role: m.actorRole,
        size_bytes: m.sizeBytes,
        summary: m.summary,
      }));
    } else {
      throw new Error(
        `Unknown table "${tableName}". Try fleet, telemetry_samples, hazards, audit_events, or sync_mutations.`
      );
    }

    const whereMatch = normalized.match(
      /\bwhere\s+(.+?)(?=\s+(?:group\s+by|order\s+by|limit)\b|$)/i
    );
    if (whereMatch) {
      const cond = whereMatch[1].trim();
      const parts = cond.split(/\s+and\s+/i);
      sourceRows = sourceRows.filter((row) =>
        parts.every((part) => {
          const m = part.match(/^([a-zA-Z0-9_]+)\s*(=|!=|>=|<=|>|<)\s*(.+)$/);
          if (!m) return true;
          const [, col, op, rawVal] = m;
          const val = rawVal.trim().replace(/^['"]|['"]$/g, '');
          const cell = row[col];
          if (val.toLowerCase() === 'true' || val.toLowerCase() === 'false') {
            const b = val.toLowerCase() === 'true';
            return op === '=' ? Boolean(cell) === b : Boolean(cell) !== b;
          }
          const numVal = Number(val);
          if (!Number.isNaN(numVal) && typeof cell === 'number') {
            if (op === '>') return cell > numVal;
            if (op === '<') return cell < numVal;
            if (op === '>=') return cell >= numVal;
            if (op === '<=') return cell <= numVal;
            if (op === '=') return cell === numVal;
            if (op === '!=') return cell !== numVal;
          }
          const sCell = String(cell ?? '').toLowerCase();
          const sVal = val.toLowerCase();
          if (op === '=') return sCell === sVal;
          if (op === '!=') return sCell !== sVal;
          return true;
        })
      );
    }

    const groupMatch = normalized.match(/\bgroup\s+by\s+([a-zA-Z0-9_]+)/i);
    const selectPart = normalized.match(/^select\s+(.+?)\s+from\b/i)?.[1] ?? '*';

    if (groupMatch) {
      const gCol = groupMatch[1];
      const buckets = new Map<string, Array<Record<string, unknown>>>();
      for (const r of sourceRows) {
        const key = String(r[gCol] ?? 'NULL');
        const list = buckets.get(key) ?? [];
        list.push(r);
        buckets.set(key, list);
      }
      sourceRows = Array.from(buckets.entries()).map(([key, items]) => {
        const avgRisk =
          items.reduce((acc, it) => acc + Number(it.delay_risk_pct ?? 0), 0) /
          Math.max(1, items.length);
        const avgSla =
          items.reduce((acc, it) => acc + Number(it.sla_survival_pct ?? 0), 0) /
          Math.max(1, items.length);
        return {
          [gCol]: key,
          unit_count: items.length,
          avg_delay_risk: Number(avgRisk.toFixed(1)),
          avg_sla_survival: Number(avgSla.toFixed(1)),
        };
      });
    } else if (selectPart.trim() !== '*') {
      const cols = selectPart.split(',').map((c) => c.trim());
      sourceRows = sourceRows.map((row) => {
        const projected: Record<string, unknown> = {};
        for (const c of cols) {
          const asMatch = c.match(/^(.+?)\s+as\s+([a-zA-Z0-9_]+)$/i);
          const src = (asMatch ? asMatch[1] : c).trim();
          const alias = (asMatch ? asMatch[2] : c).trim();
          projected[alias] = row[src] ?? null;
        }
        return projected;
      });
    }

    const orderMatch = normalized.match(/\border\s+by\s+([a-zA-Z0-9_]+)(?:\s+(asc|desc))?/i);
    if (orderMatch) {
      const [, oCol, dir] = orderMatch;
      const factor = dir?.toLowerCase() === 'desc' ? -1 : 1;
      sourceRows.sort((a, b) => {
        const av = a[oCol];
        const bv = b[oCol];
        if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * factor;
        return String(av ?? '').localeCompare(String(bv ?? '')) * factor;
      });
    }

    const limitMatch = normalized.match(/\blimit\s+(\d+)/i);
    if (limitMatch) {
      sourceRows = sourceRows.slice(0, Number(limitMatch[1]));
    }

    const columns = sourceRows.length > 0 ? Object.keys(sourceRows[0]) : [];
    return {
      columns,
      rows: sourceRows,
      elapsedMs: Number((performance.now() - startMs).toFixed(2)),
      engine: 'LOCAL_SQL_FALLBACK',
      rowCount: sourceRows.length,
    };
  }

  dispose() {
    this.conn?.close();
    this.db?.terminate();
    this.worker?.terminate();
  }
}

export const vajraDuckDb = new VajraDuckDbEngine();
