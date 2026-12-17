import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Cpu,
  Database,
  Download,
  FileText,
  Pause,
  Play,
  Radio,
  SkipBack,
  SkipForward,
  Terminal,
  Usb,
} from 'lucide-react';
import { CORRIDOR_EDGES, CORRIDOR_NODES } from '../data/corridorSeed';
import { type SqlQueryResult, vajraDuckDb } from '../lib/duckdbEngine';
import {
  type ParsedSerialTelemetry,
  type SerialBridgeHandle,
  connectWebSerialPort,
  getSimulatedSerialFrame,
  isWebSerialSupported,
  parseSerialLine,
} from '../lib/webSerialBridge';
import type { AuditEvent, TimelineSnapshot, Vehicle } from '../types/vajra';

interface ReplayAuditViewProps {
  vehicles: Vehicle[];
  timeline: TimelineSnapshot[];
  auditEvents: AuditEvent[];
  duckdbLabel: string;
  onSerialTelemetryParsed: (parsed: ParsedSerialTelemetry) => void;
  onSelectVehicleFromReplay: (vehicleId: string) => void;
}

const PRESET_QUERIES = [
  {
    label: 'High-Risk Fleet',
    sql: 'SELECT id, callsign, corridor, status, delay_risk_pct, sla_survival_pct, eta_minutes, cargo_temp_c FROM fleet ORDER BY delay_risk_pct DESC;',
  },
  {
    label: 'Corridor Risk Summary',
    sql: 'SELECT corridor, COUNT(*) AS unit_count, AVG(delay_risk_pct) AS avg_delay_risk, AVG(sla_survival_pct) AS avg_sla FROM fleet GROUP BY corridor;',
  },
  {
    label: 'Dead-Zone Units',
    sql: 'SELECT id, callsign, current_node, signal_dbm, last_sync_channel FROM fleet WHERE in_dead_zone = true;',
  },
  {
    label: 'Active Hazards',
    sql: 'SELECT id, title, severity, corridor, node_id, radius_km FROM hazards WHERE active = true;',
  },
  {
    label: 'Recent Audit Events',
    sql: 'SELECT tick, category, severity, vehicle_id, actor, message FROM audit_events ORDER BY tick DESC LIMIT 8;',
  },
];

const REPLAY_BOUNDS = {
  minLat: 12.24,
  maxLat: 13.08,
  minLng: 76.04,
  maxLng: 77.66,
};

function projectMini(lat: number, lng: number) {
  const x = ((lng - REPLAY_BOUNDS.minLng) / (REPLAY_BOUNDS.maxLng - REPLAY_BOUNDS.minLng)) * 310 + 15;
  const y = ((REPLAY_BOUNDS.maxLat - lat) / (REPLAY_BOUNDS.maxLat - REPLAY_BOUNDS.minLat)) * 165 + 12;
  return { x, y };
}

export const ReplayAuditView: React.FC<ReplayAuditViewProps> = ({
  vehicles,
  timeline,
  auditEvents,
  duckdbLabel,
  onSerialTelemetryParsed,
  onSelectVehicleFromReplay,
}) => {
  const [scrubIndex, setScrubIndex] = useState(Math.max(0, timeline.length - 1));
  const [replaying, setReplaying] = useState(false);

  const [sqlText, setSqlText] = useState(PRESET_QUERIES[0].sql);
  const [sqlResult, setSqlResult] = useState<SqlQueryResult | null>(null);
  const [sqlError, setSqlError] = useState<string | null>(null);
  const [runningSql, setRunningSql] = useState(false);

  const [auditFilter, setAuditFilter] = useState<string>('ALL');

  // WebSerial Bridge State
  const [serialSupported] = useState(() => isWebSerialSupported());
  const [baudRate, setBaudRate] = useState<number>(115200);
  const [serialConnected, setSerialConnected] = useState(false);
  const [simStreamActive, setSimStreamActive] = useState(false);
  const [customSerialInput, setCustomSerialInput] = useState(
    '$VAJRA,VO-082,LAT:12.574,LNG:77.015,SPD:19,ENG:98.6,TEMP:6.6,IRI:6.1,RSSI:-115,CRC:8F*'
  );
  const [serialLogs, setSerialLogs] = useState<
    Array<{ ts: string; source: string; raw: string; anomalies: string[] }>
  >([]);
  const serialHandleRef = useRef<SerialBridgeHandle | null>(null);
  const simStepRef = useRef<number>(0);

  const nodeMap = useMemo(() => new Map(CORRIDOR_NODES.map((n) => [n.id, n])), []);

  useEffect(() => {
    if (!replaying) {
      setScrubIndex(Math.max(0, timeline.length - 1));
    }
  }, [timeline.length, replaying]);

  useEffect(() => {
    if (!replaying) return;
    const timer = window.setInterval(() => {
      setScrubIndex((prev) => {
        if (prev >= timeline.length - 1) {
          setReplaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, 1050);
    return () => window.clearInterval(timer);
  }, [replaying, timeline.length]);

  const handleIncomingSerialLine = (line: string, source: 'USB_UART' | 'SIM_STREAM' | 'MANUAL') => {
    const parsed = parseSerialLine(line);
    setSerialLogs((prev) =>
      [
        {
          ts: new Date().toLocaleTimeString(),
          source,
          raw: parsed.raw,
          anomalies: parsed.anomalies,
        },
        ...prev,
      ].slice(0, 25)
    );
    onSerialTelemetryParsed(parsed);
  };

  // Continuous Simulated Serial Stream fallback
  useEffect(() => {
    if (!simStreamActive) return;
    const id = window.setInterval(() => {
      const line = getSimulatedSerialFrame(simStepRef.current);
      simStepRef.current += 1;
      handleIncomingSerialLine(line, 'SIM_STREAM');
    }, 2400);
    return () => window.clearInterval(id);
  }, [simStreamActive]);

  useEffect(() => {
    return () => {
      serialHandleRef.current?.close().catch(() => undefined);
    };
  }, []);

  const executeSql = async (queryToRun?: string) => {
    const q = (queryToRun ?? sqlText).trim();
    if (!q) return;
    setRunningSql(true);
    setSqlError(null);
    try {
      const res = await vajraDuckDb.runQuery(q);
      setSqlResult(res);
    } catch (err) {
      setSqlError(err instanceof Error ? err.message : 'SQL execution error');
    } finally {
      setRunningSql(false);
    }
  };

  useEffect(() => {
    executeSql(PRESET_QUERIES[0].sql);
  }, []);

  const currentSnap = timeline[scrubIndex] ?? timeline[timeline.length - 1];

  const filteredAudit = useMemo(() => {
    if (auditFilter === 'ALL') return auditEvents;
    return auditEvents.filter((e) => e.category === auditFilter);
  }, [auditEvents, auditFilter]);

  const handleExportAuditJson = () => {
    const blob = new Blob([JSON.stringify(auditEvents, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vajraops-audit-${new Date().toISOString().slice(0, 19)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportFleetCsv = () => {
    const headers = [
      'id',
      'callsign',
      'corridor',
      'origin',
      'destination',
      'status',
      'delayRiskPct',
      'slaSurvivalPct',
      'etaMinutes',
      'speedKmh',
      'cargoTempC',
      'inDeadZone',
      'rerouteToken',
    ];
    const rows = vehicles.map((v) =>
      headers
        .map((h) => {
          const val = (v as unknown as Record<string, unknown>)[h];
          return val === null || val === undefined ? '' : `"${String(val).replace(/"/g, '""')}"`;
        })
        .join(',')
    );
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vajraops-fleet-${new Date().toISOString().slice(0, 19)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleToggleUsbSerial = async () => {
    if (serialConnected && serialHandleRef.current) {
      await serialHandleRef.current.close();
      serialHandleRef.current = null;
      setSerialConnected(false);
      return;
    }
    try {
      const handle = await connectWebSerialPort(
        baudRate,
        (line) => handleIncomingSerialLine(line, 'USB_UART'),
        () => {
          setSerialConnected(false);
          serialHandleRef.current = null;
        }
      );
      serialHandleRef.current = handle;
      setSerialConnected(true);
      setSerialLogs((prev) => [
        {
          ts: new Date().toLocaleTimeString(),
          source: 'USB_UART',
          raw: `Connected @ ${baudRate} baud`,
          anomalies: [],
        },
        ...prev,
      ]);
    } catch (err) {
      setSerialLogs((prev) => [
        {
          ts: new Date().toLocaleTimeString(),
          source: 'USB_UART',
          raw: `Serial connect error: ${err instanceof Error ? err.message : 'cancelled'}`,
          anomalies: [],
        },
        ...prev,
      ]);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Row: Time-Travel Replay Timeline Scrubber + Corridor Mini-Map */}
      <div className="rounded-2xl border border-slate-800/90 bg-[#0b1220] p-4 shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-cyan-400" />
            <div>
              <h3 className="font-display text-sm font-bold text-white">
                INTERACTIVE REPLAY & AUDIT TIMELINE
              </h3>
              <p className="text-[11px] font-mono-tech text-slate-400">
                Scrub through recorded disruptions, reroutes, offline queues, sync flushes, and
                acoustic/serial events ({timeline.length} snapshots)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setReplaying(false);
                setScrubIndex(0);
              }}
              className="rounded-lg border border-slate-700 bg-slate-900 p-1.5 text-slate-300 hover:bg-slate-800 cursor-pointer"
              title="Jump to start"
            >
              <SkipBack className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setReplaying(false);
                setScrubIndex((i) => Math.max(0, i - 1));
              }}
              className="rounded-lg border border-slate-700 bg-slate-900 p-1.5 text-slate-300 hover:bg-slate-800 cursor-pointer"
              title="Previous snapshot"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                if (!replaying && scrubIndex >= timeline.length - 1) {
                  setScrubIndex(0);
                }
                setReplaying((r) => !r);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 px-3 py-1.5 text-xs font-bold text-slate-950 cursor-pointer"
            >
              {replaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              <span>{replaying ? 'Pause' : 'Play Replay'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setReplaying(false);
                setScrubIndex((i) => Math.min(timeline.length - 1, i + 1));
              }}
              className="rounded-lg border border-slate-700 bg-slate-900 p-1.5 text-slate-300 hover:bg-slate-800 cursor-pointer"
              title="Next snapshot"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setReplaying(false);
                setScrubIndex(Math.max(0, timeline.length - 1));
              }}
              className="rounded-lg border border-slate-700 bg-slate-900 p-1.5 text-slate-300 hover:bg-slate-800 cursor-pointer"
              title="Jump to LIVE"
            >
              <SkipForward className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Timeline Scrubber */}
        <div className="mt-3 space-y-2">
          <input
            type="range"
            aria-label="Replay Timeline Scrubber"
            min={0}
            max={Math.max(0, timeline.length - 1)}
            value={scrubIndex}
            onChange={(e) => {
              setReplaying(false);
              setScrubIndex(Number(e.target.value));
            }}
            className="w-full accent-cyan-400 cursor-pointer"
          />
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono-tech text-slate-400">
            {timeline.map((snap, i) => (
              <button
                key={`${snap.tick}-${i}`}
                type="button"
                onClick={() => {
                  setReplaying(false);
                  setScrubIndex(i);
                }}
                className={`rounded px-1.5 py-0.5 cursor-pointer transition ${
                  i === scrubIndex
                    ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/45 font-bold'
                    : 'hover:text-slate-200'
                }`}
              >
                {snap.label}
              </button>
            ))}
          </div>
        </div>

        {/* Snapshot Highlight Mini-Map & Vehicle State */}
        {currentSnap && (
          <div className="mt-3 grid grid-cols-1 lg:grid-cols-12 gap-3 rounded-xl border border-slate-800 bg-slate-950/75 p-3">
            {/* Mini Corridor Map State at Scrubbed Tick */}
            <div className="lg:col-span-5 rounded-xl border border-slate-800 bg-[#050b16] p-2">
              <div className="flex items-center justify-between text-[10px] font-mono-tech text-slate-400 mb-1 px-1">
                <span>REPLAY RADAR · TICK #{currentSnap.tick}</span>
                <span className="text-cyan-300">
                  {currentSnap.highlightVehicleId
                    ? `FOCUS: ${currentSnap.highlightVehicleId}`
                    : 'ALL CORRIDORS'}
                </span>
              </div>
              <svg viewBox="0 0 340 190" className="w-full h-[170px] rounded bg-[#040914]">
                {CORRIDOR_EDGES.map((edge) => {
                  const f = nodeMap.get(edge.from);
                  const t = nodeMap.get(edge.to);
                  if (!f || !t) return null;
                  const p1 = projectMini(f.lat, f.lng);
                  const p2 = projectMini(t.lat, t.lng);
                  return (
                    <line
                      key={`${edge.from}-${edge.to}`}
                      x1={p1.x}
                      y1={p1.y}
                      x2={p2.x}
                      y2={p2.y}
                      stroke={
                        edge.highway === 'NH-275'
                          ? '#22d3ee'
                          : edge.highway === 'NH-948'
                            ? '#10b981'
                            : '#64748b'
                      }
                      strokeOpacity={0.35}
                      strokeWidth={1.6}
                    />
                  );
                })}
                {CORRIDOR_NODES.filter((n) => n.kind === 'HUB').map((n) => {
                  const p = projectMini(n.lat, n.lng);
                  return (
                    <g key={n.id}>
                      <circle cx={p.x} cy={p.y} r={3} fill="#e2e8f0" />
                      <text
                        x={p.x + 5}
                        y={p.y - 3}
                        fill="#94a3b8"
                        fontSize="8"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {n.id}
                      </text>
                    </g>
                  );
                })}
                {currentSnap.vehicles.map((sv) => {
                  const p = projectMini(sv.lat, sv.lng);
                  const isFocus = sv.id === currentSnap.highlightVehicleId;
                  const fill = sv.inDeadZone
                    ? '#f59e0b'
                    : sv.status === 'REROUTED'
                      ? '#10b981'
                      : sv.delayRiskPct >= 70
                        ? '#ef4444'
                        : '#22d3ee';
                  return (
                    <g
                      key={sv.id}
                      onClick={() => onSelectVehicleFromReplay(sv.id)}
                      className="cursor-pointer"
                    >
                      {isFocus && (
                        <circle
                          cx={p.x}
                          cy={p.y}
                          r={10}
                          fill="none"
                          stroke="#22d3ee"
                          strokeWidth="1.5"
                          strokeDasharray="2 2"
                        />
                      )}
                      <circle
                        cx={p.x}
                        cy={p.y}
                        r={isFocus ? 4.8 : 3.6}
                        fill={fill}
                        stroke="#050b16"
                        strokeWidth="1"
                      />
                      <text
                        x={p.x + 5}
                        y={p.y + 3}
                        fill={isFocus ? '#67e8f9' : '#cbd5e1'}
                        fontSize="7.5"
                        fontWeight={isFocus ? '700' : '400'}
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {sv.id}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            {/* Scrubbed Event Summary + Fleet Telemetry Cards */}
            <div className="lg:col-span-7 flex flex-col justify-between gap-2.5">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono-tech text-xs font-bold text-cyan-300">
                      TICK #{currentSnap.tick} · {currentSnap.label}
                    </span>
                    {currentSnap.category && (
                      <span className="rounded bg-violet-500/20 border border-violet-500/40 px-1.5 py-0.5 font-mono-tech text-[9px] font-bold text-violet-200">
                        {currentSnap.category}
                      </span>
                    )}
                  </div>
                  <span className="font-mono-tech text-[10px] text-slate-400">
                    {new Date(currentSnap.timestampIso).toLocaleTimeString()}
                  </span>
                </div>
                <p className="text-xs text-slate-100 mt-1">{currentSnap.note}</p>
                <div className="flex gap-4 pt-1 font-mono-tech text-[11px]">
                  <span className="text-amber-300">
                    Fleet Avg Risk: <strong>{currentSnap.avgRiskPct}%</strong>
                  </span>
                  <span className="text-red-400">
                    Active Hazards: <strong>{currentSnap.activeHazardCount}</strong>
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {currentSnap.vehicles.map((sv) => {
                  const isFocus = sv.id === currentSnap.highlightVehicleId;
                  return (
                    <button
                      key={sv.id}
                      type="button"
                      onClick={() => onSelectVehicleFromReplay(sv.id)}
                      className={`rounded-lg border px-2.5 py-1.5 text-left font-mono-tech text-[10px] cursor-pointer transition ${
                        isFocus
                          ? 'border-cyan-400 bg-cyan-950/40'
                          : 'border-slate-800 bg-slate-900/90 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="font-bold text-white">{sv.id}</span>
                        <span
                          className={
                            sv.delayRiskPct >= 70
                              ? 'text-red-400 font-bold'
                              : sv.delayRiskPct >= 45
                                ? 'text-amber-300'
                                : 'text-emerald-400'
                          }
                        >
                          {sv.delayRiskPct}%
                        </span>
                      </div>
                      <div className="text-[9px] text-slate-400">
                        {sv.speedKmh} km/h · {sv.inDeadZone ? 'DZ' : sv.status}
                        {sv.cargoTempC !== null ? ` · ${sv.cargoTempC}°C` : ''}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Middle Row: DuckDB-Wasm SQL Console */}
      <div className="rounded-2xl border border-slate-800/90 bg-[#0b1220] p-4 shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-violet-400" />
            <div>
              <h3 className="font-display text-sm font-bold text-white">
                IN-BROWSER DUCKDB-WASM SQL ANALYTICS CONSOLE
              </h3>
              <p className="text-[11px] font-mono-tech text-slate-400">
                Tables: <span className="text-cyan-300">fleet</span>,{' '}
                <span className="text-cyan-300">telemetry_samples</span>,{' '}
                <span className="text-cyan-300">hazards</span>,{' '}
                <span className="text-cyan-300">audit_events</span>,{' '}
                <span className="text-cyan-300">sync_mutations</span> · Engine: {duckdbLabel}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {PRESET_QUERIES.map((pq) => (
              <button
                key={pq.label}
                type="button"
                onClick={() => {
                  setSqlText(pq.sql);
                  executeSql(pq.sql);
                }}
                className="rounded-md border border-slate-700 bg-slate-900 hover:border-violet-400/60 hover:text-violet-200 px-2.5 py-1 text-[11px] text-slate-300 cursor-pointer"
              >
                {pq.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-3 flex flex-col sm:flex-row gap-2">
          <textarea
            rows={2}
            value={sqlText}
            onChange={(e) => setSqlText(e.target.value)}
            className="flex-1 rounded-xl border border-slate-800 bg-slate-950 p-2.5 font-mono-tech text-xs text-violet-200 focus:border-violet-400 focus:outline-none"
          />
          <button
            type="button"
            disabled={runningSql}
            onClick={() => executeSql()}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-violet-500 hover:bg-violet-400 px-5 py-2 text-xs font-bold text-white disabled:opacity-50 cursor-pointer"
          >
            <Terminal className="h-3.5 w-3.5" />
            <span>{runningSql ? 'Running...' : 'Run SQL'}</span>
          </button>
        </div>

        {sqlError && (
          <div className="mt-2 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 font-mono-tech text-xs text-red-300">
            {sqlError}
          </div>
        )}

        {sqlResult && (
          <div className="mt-3">
            <div className="flex items-center justify-between text-[11px] font-mono-tech text-slate-400 mb-1.5">
              <span>
                Returned {sqlResult.rowCount} rows in {sqlResult.elapsedMs} ms
              </span>
              <span className="text-violet-300">{sqlResult.engine}</span>
            </div>
            <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950">
              <table className="w-full text-left font-mono-tech text-[11px]">
                <thead className="bg-slate-900/90 text-slate-300 border-b border-slate-800">
                  <tr>
                    {sqlResult.columns.map((c) => (
                      <th key={c} className="px-3 py-2 font-semibold whitespace-nowrap">
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {sqlResult.rows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={Math.max(1, sqlResult.columns.length)}
                        className="px-3 py-4 text-center text-slate-500"
                      >
                        Query returned 0 rows.
                      </td>
                    </tr>
                  ) : (
                    sqlResult.rows.map((row, idx) => (
                      <tr key={idx} className="hover:bg-slate-900/50">
                        {sqlResult.columns.map((c) => (
                          <td key={c} className="px-3 py-1.5 text-slate-200 whitespace-nowrap">
                            {row[c] === null || row[c] === undefined ? 'NULL' : String(row[c])}
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Row: Immutable Audit Log + WebSerial Hardware Bridge */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-7 rounded-2xl border border-slate-800/90 bg-[#0b1220] p-4 shadow-xl">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-cyan-400" />
              <h3 className="font-display text-xs font-bold uppercase tracking-wider text-white">
                Persistent Audit Log ({filteredAudit.length})
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {['ALL', 'DISPATCH', 'HAZARD', 'ACOUSTIC', 'SYNC', 'SERIAL'].map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setAuditFilter(cat)}
                  className={`rounded px-2 py-0.5 font-mono-tech text-[10px] cursor-pointer ${
                    auditFilter === cat
                      ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                      : 'bg-slate-900 text-slate-400 border border-slate-800'
                  }`}
                >
                  {cat}
                </button>
              ))}
              <button
                type="button"
                onClick={handleExportAuditJson}
                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 hover:bg-slate-800 px-2 py-0.5 text-[10px] text-slate-200 cursor-pointer"
              >
                <Download className="h-3 w-3" />
                <span>Audit JSON</span>
              </button>
              <button
                type="button"
                onClick={handleExportFleetCsv}
                className="inline-flex items-center gap-1 rounded border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 px-2 py-0.5 text-[10px] text-cyan-200 cursor-pointer"
              >
                <Download className="h-3 w-3" />
                <span>Fleet CSV</span>
              </button>
            </div>
          </div>

          <div className="mt-2.5 max-h-[250px] overflow-y-auto space-y-1.5 pr-1">
            {filteredAudit.map((ev) => (
              <div
                key={ev.id}
                className="rounded-lg border border-slate-800/90 bg-slate-950/75 px-3 py-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-1 font-mono-tech text-[10px]">
                  <div className="flex items-center gap-2">
                    <span
                      className={`font-bold ${
                        ev.severity === 'CRITICAL'
                          ? 'text-red-400'
                          : ev.severity === 'WARN'
                            ? 'text-amber-300'
                            : 'text-cyan-300'
                      }`}
                    >
                      [{ev.category}]
                    </span>
                    {ev.vehicleId && (
                      <span className="text-white font-semibold">{ev.vehicleId}</span>
                    )}
                    <span className="text-slate-400">by {ev.actor}</span>
                  </div>
                  <span className="text-slate-500">
                    {new Date(ev.timestampIso).toLocaleTimeString()}
                  </span>
                </div>
                <p className="mt-0.5 text-slate-200">{ev.message}</p>
              </div>
            ))}
          </div>
        </div>

        {/* WebSerial API Hardware Bridge + Simulated Serial Stream */}
        <div className="xl:col-span-5 rounded-2xl border border-slate-800/90 bg-[#0b1220] p-4 shadow-xl flex flex-col">
          <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <Usb className="h-4 w-4 text-emerald-400 shrink-0" />
              <div>
                <h3 className="font-display text-xs font-bold uppercase tracking-wider text-white">
                  WebSerial API Hardware Bridge
                </h3>
                <p className="text-[10px] text-slate-400">
                  {serialSupported
                    ? 'navigator.serial detected · Parse UART/LoRa lines into live alerts'
                    : 'WebSerial API unsupported in this browser — Simulated Serial Stream active'}
                </p>
              </div>
            </div>

            <select
              aria-label="Baud Rate"
              value={baudRate}
              onChange={(e) => setBaudRate(Number(e.target.value))}
              className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono-tech text-[10px] text-slate-200"
            >
              <option value={115200}>115200</option>
              <option value={9600}>9600</option>
            </select>
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!serialSupported}
              onClick={handleToggleUsbSerial}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 disabled:opacity-40 px-3 py-1.5 text-xs font-semibold text-emerald-200 cursor-pointer"
            >
              <Cpu className="h-3.5 w-3.5" />
              <span>{serialConnected ? 'Disconnect USB' : 'Connect USB Serial'}</span>
            </button>

            <button
              type="button"
              onClick={() => setSimStreamActive((s) => !s)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                simStreamActive
                  ? 'border-amber-500/50 bg-amber-500/20 text-amber-200'
                  : 'border-cyan-500/40 bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200'
              }`}
            >
              <Radio className="h-3.5 w-3.5" />
              <span>
                {simStreamActive ? 'Stop Sim Serial Stream' : 'Start Sim Serial Stream'}
              </span>
            </button>
          </div>

          {/* Custom / One-Shot Serial Frame Parser */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!customSerialInput.trim()) return;
              handleIncomingSerialLine(customSerialInput, 'MANUAL');
            }}
            className="mt-2.5 flex gap-1.5"
          >
            <input
              type="text"
              value={customSerialInput}
              onChange={(e) => setCustomSerialInput(e.target.value)}
              className="flex-1 min-w-0 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 font-mono-tech text-[10px] text-emerald-200 focus:border-emerald-400 focus:outline-none"
            />
            <button
              type="submit"
              className="rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-2.5 py-1.5 text-[11px] font-semibold text-slate-100 cursor-pointer shrink-0"
            >
              Ingest Line
            </button>
          </form>

          <div className="mt-2.5 flex-1 min-h-[145px] max-h-[185px] overflow-y-auto rounded-xl border border-slate-800 bg-slate-950 p-2.5 font-mono-tech text-[10px] space-y-1.5">
            {serialLogs.length === 0 ? (
              <div className="text-slate-500">
                Click "Start Sim Serial Stream" or "Ingest Line" to parse LoRa/OBD-II frames into
                live telemetry & anomaly alerts.
              </div>
            ) : (
              serialLogs.map((l, idx) => (
                <div key={idx} className="border-b border-slate-900 pb-1">
                  <div className="flex items-center justify-between text-slate-400">
                    <span>
                      [{l.ts}] {l.source}
                    </span>
                    {l.anomalies.length > 0 && (
                      <span className="text-red-400 font-bold">{l.anomalies.join(', ')}</span>
                    )}
                  </div>
                  <div className="text-emerald-300 break-all">{l.raw}</div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
