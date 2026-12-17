import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Database,
  GitBranch,
  KeyRound,
  MapPin,
  Radio,
  ShieldCheck,
  Terminal,
  Thermometer,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import { type SqlQueryResult, vajraDuckDb } from '../lib/duckdbEngine';
import type {
  CorridorHazard,
  DuckDbFleetAnalyticsRow,
  UserRole,
  Vehicle,
} from '../types/vajra';
import { LeafletCorridorMap } from './LeafletCorridorMap';
import { TelemetryCharts } from './TelemetryCharts';

interface CommandMapViewProps {
  vehicles: Vehicle[];
  hazards: CorridorHazard[];
  selectedVehicle: Vehicle;
  role: UserRole;
  simRunning: boolean;
  networkOnline: boolean;
  globalDeadZone: boolean;
  duckdbLabel: string;
  onToggleSim: () => void;
  onSelectVehicle: (id: string, openComparisonIfAtRisk?: boolean) => void;
  onOpenComparisonModal: () => void;
  onExecuteFleetWideFallback: () => void;
  onToggleVehicleHold: (vehicleId: string) => void;
  onSendToAcoustic: (vehicle: Vehicle) => void;
  onToggleHazard: (hazardId: string) => void;
  onOpenImportModal: () => void;
}

const WORKSPACE_A_PRESETS = [
  {
    label: 'Risk & Anomalies',
    sql: 'SELECT id, corridor, delay_risk_pct, sla_survival_pct, anomaly_flags FROM fleet ORDER BY delay_risk_pct DESC;',
  },
  {
    label: 'Corridor SLA',
    sql: 'SELECT corridor, COUNT(*) AS units, AVG(sla_survival_pct) AS avg_sla FROM fleet GROUP BY corridor;',
  },
  {
    label: 'Telemetry Samples',
    sql: 'SELECT vehicle_id, ts_label, speed_kmh, engine_temp_c, road_roughness_iri FROM telemetry_samples LIMIT 10;',
  },
];

export const CommandMapView: React.FC<CommandMapViewProps> = ({
  vehicles,
  hazards,
  selectedVehicle,
  role,
  simRunning,
  networkOnline,
  globalDeadZone,
  duckdbLabel,
  onToggleSim,
  onSelectVehicle,
  onOpenComparisonModal,
  onExecuteFleetWideFallback,
  onToggleVehicleHold,
  onSendToAcoustic,
  onToggleHazard,
  onOpenImportModal,
}) => {
  const [analyticsTab, setAnalyticsTab] = useState<'scores' | 'sql'>('scores');
  const [analyticsRows, setAnalyticsRows] = useState<DuckDbFleetAnalyticsRow[]>([]);
  const [analyticsMeta, setAnalyticsMeta] = useState<{ elapsedMs: number; engine: string }>({
    elapsedMs: 0,
    engine: duckdbLabel,
  });

  const [sqlInput, setSqlInput] = useState(WORKSPACE_A_PRESETS[0].sql);
  const [sqlResult, setSqlResult] = useState<SqlQueryResult | null>(null);
  const [sqlError, setSqlError] = useState<string | null>(null);

  const activeHazards = hazards.filter((h) => h.active);
  const atRiskCount = vehicles.filter(
    (v) => v.delayRiskPct >= 60 || v.inDeadZone || v.status === 'DELAYED'
  ).length;

  useEffect(() => {
    let active = true;
    vajraDuckDb.computeFleetAnalytics().then((res) => {
      if (!active) return;
      setAnalyticsRows(res.rows);
      setAnalyticsMeta({ elapsedMs: res.elapsedMs, engine: res.engine });
    });
    return () => {
      active = false;
    };
  }, [vehicles, duckdbLabel]);

  const runLiveSql = async (queryOverride?: string) => {
    const q = (queryOverride ?? sqlInput).trim();
    if (!q) return;
    try {
      setSqlError(null);
      const res = await vajraDuckDb.runQuery(q);
      setSqlResult(res);
    } catch (err) {
      setSqlError(err instanceof Error ? err.message : 'SQL Error');
    }
  };

  useEffect(() => {
    if (analyticsTab === 'sql' && !sqlResult) {
      runLiveSql(WORKSPACE_A_PRESETS[0].sql);
    }
  }, [analyticsTab]);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
        {/* Left/Center: Leaflet Map + Live Telemetry Sparklines & SLA Chart */}
        <div className="xl:col-span-8 flex flex-col gap-3">
          <LeafletCorridorMap
            vehicles={vehicles}
            hazards={hazards}
            selectedVehicle={selectedVehicle}
            simRunning={simRunning}
            networkOnline={networkOnline}
            globalDeadZone={globalDeadZone}
            onToggleSim={onToggleSim}
            onSelectVehicle={onSelectVehicle}
            onToggleHazard={onToggleHazard}
          />

          <TelemetryCharts vehicle={selectedVehicle} />
        </div>

        {/* Right Column: Tactical Inspector + DuckDB Analytics & SQL + Hazards */}
        <div className="xl:col-span-4 flex flex-col gap-3">
          {/* Selected Vehicle Tactical Inspector */}
          <div className="rounded-2xl border border-slate-800/90 bg-[#0b1220] p-3.5 shadow-xl">
            <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-2.5">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-display text-sm font-bold text-white">
                    {selectedVehicle.callsign}
                  </span>
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono-tech text-[10px] font-bold ${
                      selectedVehicle.inDeadZone
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                        : selectedVehicle.status === 'REROUTED'
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                          : 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
                    }`}
                  >
                    {selectedVehicle.status}
                  </span>
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">{selectedVehicle.cargoName}</p>
              </div>
              <div className="text-right font-mono-tech shrink-0">
                <div className="text-base font-bold text-red-400">
                  {selectedVehicle.delayRiskPct}% RISK
                </div>
                <div className="text-[10px] text-emerald-400">
                  SLA {selectedVehicle.slaSurvivalPct}%
                </div>
              </div>
            </div>

            {/* Compact Telemetry Grid */}
            <div className="mt-2.5 grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2">
                <div className="text-[10px] text-slate-500">CORRIDOR & SECTOR</div>
                <div className="font-mono-tech text-slate-200 font-semibold">
                  {selectedVehicle.corridor} · {selectedVehicle.currentNode}
                </div>
                <div className="text-[10px] text-slate-400 truncate">
                  {selectedVehicle.origin} → {selectedVehicle.destination}
                </div>
              </div>

              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2">
                <div className="text-[10px] text-slate-500">SPEED / ETA</div>
                <div className="font-mono-tech text-slate-200 font-semibold">
                  {selectedVehicle.speedKmh} km/h · {selectedVehicle.etaMinutes}m
                </div>
                <div className="text-[10px] text-slate-400">
                  Roughness: {selectedVehicle.roadRoughnessIri} IRI
                </div>
              </div>

              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2">
                <div className="text-[10px] text-slate-500">LINK & PING</div>
                <div className="flex items-center gap-1 font-mono-tech text-slate-200 font-semibold">
                  {selectedVehicle.inDeadZone ? (
                    <WifiOff className="h-3 w-3 text-amber-400" />
                  ) : (
                    <Wifi className="h-3 w-3 text-emerald-400" />
                  )}
                  <span>
                    {selectedVehicle.signalDbm} dBm · {selectedVehicle.networkPingMs}ms
                  </span>
                </div>
                <div className="text-[10px] text-cyan-300 font-mono-tech">
                  {selectedVehicle.lastSyncChannel}
                </div>
              </div>

              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2">
                <div className="text-[10px] text-slate-500">ENGINE / CARGO TEMP</div>
                <div className="flex items-center gap-1 font-mono-tech text-slate-200 font-semibold">
                  <Thermometer className="h-3 w-3 text-amber-400" />
                  <span>
                    {selectedVehicle.engineTempC}°C /{' '}
                    {selectedVehicle.cargoTempC !== null
                      ? `${selectedVehicle.cargoTempC}°C`
                      : 'Dry'}
                  </span>
                </div>
                <div className="text-[10px] text-slate-400 truncate">
                  {selectedVehicle.driverName}
                </div>
              </div>
            </div>

            {/* Issued Reroute Token Badge */}
            {selectedVehicle.rerouteToken && (
              <div className="mt-2.5 flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 font-mono-tech text-[10px] text-emerald-300">
                <KeyRound className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">TOKEN: {selectedVehicle.rerouteToken}</span>
              </div>
            )}

            {/* Route Comparison & Fleet Fallback Buttons */}
            <div className="mt-2.5 space-y-2">
              <button
                type="button"
                onClick={onOpenComparisonModal}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 px-3 py-2 text-xs font-bold text-slate-950 transition cursor-pointer shadow-[0_0_16px_rgba(6,182,212,0.2)]"
              >
                <GitBranch className="h-3.5 w-3.5" />
                <span>
                  {role === 'Field Driver / Convoy'
                    ? 'Inspect Alternate Corridors'
                    : 'Compare Blocked vs Fallback Routes'}
                </span>
              </button>

              {atRiskCount > 0 && (
                <button
                  type="button"
                  onClick={onExecuteFleetWideFallback}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-500/45 bg-amber-500/15 hover:bg-amber-500/25 px-3 py-1.5 text-xs font-semibold text-amber-200 transition cursor-pointer"
                >
                  <Zap className="h-3.5 w-3.5 text-amber-400" />
                  <span>Execute Fleet-Wide Fallback Routing ({atRiskCount})</span>
                </button>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onSendToAcoustic(selectedVehicle)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-violet-500/40 bg-violet-500/15 hover:bg-violet-500/25 px-2.5 py-1.5 text-[11px] font-semibold text-violet-200 cursor-pointer"
                >
                  <Radio className="h-3.5 w-3.5" />
                  <span>Acoustic Beam</span>
                </button>
                <button
                  type="button"
                  onClick={() => onToggleVehicleHold(selectedVehicle.id)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 cursor-pointer"
                >
                  <MapPin className="h-3.5 w-3.5 text-cyan-400" />
                  <span>
                    {selectedVehicle.status === 'CHECKPOINT_HOLD'
                      ? 'Release Hold'
                      : 'Checkpoint Hold'}
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* Client-Side DuckDB-Wasm Analytics & Interactive SQL Panel */}
          <div className="rounded-2xl border border-slate-800/90 bg-[#0b1220] p-3.5 shadow-xl">
            <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2">
              <div className="flex items-center gap-1.5">
                <Database className="h-4 w-4 text-violet-400" />
                <h3 className="font-display text-xs font-bold uppercase tracking-wider text-white">
                  DuckDB Analytics Engine
                </h3>
              </div>

              <div className="flex rounded-md border border-slate-800 bg-slate-950 p-0.5">
                <button
                  type="button"
                  onClick={() => setAnalyticsTab('scores')}
                  className={`rounded px-2 py-0.5 text-[10px] font-semibold cursor-pointer ${
                    analyticsTab === 'scores'
                      ? 'bg-violet-500/25 text-violet-200'
                      : 'text-slate-400'
                  }`}
                >
                  Risk & SLA
                </button>
                <button
                  type="button"
                  onClick={() => setAnalyticsTab('sql')}
                  className={`rounded px-2 py-0.5 text-[10px] font-semibold cursor-pointer ${
                    analyticsTab === 'sql'
                      ? 'bg-violet-500/25 text-violet-200'
                      : 'text-slate-400'
                  }`}
                >
                  SQL Panel
                </button>
              </div>
            </div>

            {analyticsTab === 'scores' ? (
              <div className="mt-2">
                <div className="flex items-center justify-between text-[10px] font-mono-tech text-slate-400 mb-1.5">
                  <span>{analyticsMeta.engine}</span>
                  <span>Computed in {analyticsMeta.elapsedMs} ms</span>
                </div>
                <div className="max-h-[185px] overflow-y-auto rounded-lg border border-slate-800 bg-slate-950">
                  <table className="w-full text-left font-mono-tech text-[10px]">
                    <thead className="bg-slate-900 text-slate-400 border-b border-slate-800 sticky top-0">
                      <tr>
                        <th className="px-2 py-1.5">UNIT</th>
                        <th className="px-2 py-1.5">RISK</th>
                        <th className="px-2 py-1.5">SLA</th>
                        <th className="px-2 py-1.5">ANOMALIES</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {analyticsRows.map((row) => (
                        <tr
                          key={row.id}
                          onClick={() => onSelectVehicle(row.id, false)}
                          className={`cursor-pointer hover:bg-slate-900/70 ${
                            row.id === selectedVehicle.id ? 'bg-cyan-950/30' : ''
                          }`}
                        >
                          <td className="px-2 py-1.5 font-bold text-cyan-300">{row.id}</td>
                          <td
                            className={`px-2 py-1.5 font-bold ${
                              row.computed_risk_score >= 70
                                ? 'text-red-400'
                                : row.computed_risk_score >= 45
                                  ? 'text-amber-300'
                                  : 'text-emerald-400'
                            }`}
                          >
                            {row.computed_risk_score}%
                          </td>
                          <td className="px-2 py-1.5 text-slate-200">{row.sla_survival_pct}%</td>
                          <td className="px-2 py-1.5 text-slate-400 truncate max-w-[130px]">
                            {row.anomaly_flags}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="mt-2 space-y-2">
                <div className="flex flex-wrap gap-1">
                  {WORKSPACE_A_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => {
                        setSqlInput(p.sql);
                        runLiveSql(p.sql);
                      }}
                      className="rounded border border-slate-700 bg-slate-900 hover:border-violet-400/60 px-2 py-0.5 text-[10px] text-slate-300 cursor-pointer"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
                <textarea
                  rows={2}
                  value={sqlInput}
                  onChange={(e) => setSqlInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-800 bg-slate-950 p-2 font-mono-tech text-[10px] text-violet-200 focus:border-violet-400 focus:outline-none"
                />
                <div className="flex items-center justify-between">
                  <span className="font-mono-tech text-[10px] text-slate-400">
                    {sqlResult
                      ? `${sqlResult.rowCount} rows · ${sqlResult.elapsedMs}ms (${sqlResult.engine})`
                      : duckdbLabel}
                  </span>
                  <button
                    type="button"
                    onClick={() => runLiveSql()}
                    className="inline-flex items-center gap-1 rounded-md bg-violet-500 hover:bg-violet-400 px-2.5 py-1 text-[10px] font-bold text-white cursor-pointer"
                  >
                    <Terminal className="h-3 w-3" />
                    <span>Run SQL</span>
                  </button>
                </div>
                {sqlError && (
                  <div className="text-[10px] font-mono-tech text-red-400">{sqlError}</div>
                )}
                {sqlResult && (
                  <div className="max-h-[120px] overflow-auto rounded-lg border border-slate-800 bg-slate-950">
                    <table className="w-full text-left font-mono-tech text-[10px]">
                      <thead className="bg-slate-900 text-slate-400 border-b border-slate-800">
                        <tr>
                          {sqlResult.columns.map((c) => (
                            <th key={c} className="px-2 py-1 whitespace-nowrap">
                              {c}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/60">
                        {sqlResult.rows.map((r, i) => (
                          <tr key={i}>
                            {sqlResult.columns.map((c) => (
                              <td key={c} className="px-2 py-1 text-slate-200 whitespace-nowrap">
                                {r[c] === null || r[c] === undefined ? 'NULL' : String(r[c])}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Active Corridor Hazards */}
          <div className="rounded-2xl border border-slate-800/90 bg-[#0b1220] p-3.5 shadow-xl">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-1.5">
                <AlertTriangle className="h-4 w-4 text-red-400" />
                <h3 className="font-display text-xs font-bold uppercase tracking-wider text-slate-200">
                  Disruption Zones ({activeHazards.length})
                </h3>
              </div>
              <button
                type="button"
                onClick={onOpenImportModal}
                className="text-[11px] font-medium text-cyan-400 hover:text-cyan-300 cursor-pointer"
              >
                + Inject Hazard
              </button>
            </div>

            <div className="space-y-1.5 max-h-[155px] overflow-y-auto pr-1">
              {hazards.map((hz) => (
                <div
                  key={hz.id}
                  className={`rounded-lg border p-2 flex items-center justify-between gap-2 ${
                    hz.active
                      ? 'border-red-500/35 bg-red-950/15'
                      : 'border-slate-800 bg-slate-950/50 opacity-60'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <ShieldCheck className="h-3 w-3 text-red-400 shrink-0" />
                      <span className="text-[11px] font-semibold text-slate-100 truncate">
                        {hz.title}
                      </span>
                    </div>
                    <div className="font-mono-tech text-[10px] text-slate-400">
                      {hz.corridor} · {hz.nodeId} · {hz.radiusKm}km radius
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onToggleHazard(hz.id)}
                    className={`shrink-0 rounded border px-2 py-0.5 text-[10px] font-semibold cursor-pointer ${
                      hz.active
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                        : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                    }`}
                  >
                    {hz.active ? 'Clear' : 'Restore'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
