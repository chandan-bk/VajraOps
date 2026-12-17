import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Clock,
  CloudOff,
  Database,
  GitCompare,
  KeyRound,
  MapPin,
  Radio,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  ThermometerSnowflake,
  UploadCloud,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { CORRIDOR_NODES } from '../data/corridorSeed';
import { getIDBStats } from '../lib/indexedDb';
import type { SyncMutation, Vehicle } from '../types/vajra';

export type DriverSimAction =
  | 'CHECKPOINT_ARRIVAL'
  | 'CRYO_BOOST'
  | 'DRIVER_DELAY'
  | 'SENSOR_ANOMALY'
  | 'SIGNAL_LOSS_TOGGLE'
  | 'CUSTOM_NOTE';

interface DriverOfflineSyncViewProps {
  vehicles: Vehicle[];
  selectedVehicle: Vehicle;
  mutations: SyncMutation[];
  isOfflineOrDeadZone: boolean;
  autoSyncOnReconnect: boolean;
  lastSyncedAtIso: string | null;
  swStatus: string;
  onToggleAutoSync: () => void;
  onSelectVehicle: (id: string) => void;
  onDriverAction: (
    vehicleId: string,
    action: DriverSimAction,
    noteOrNode?: string
  ) => void;
  onApproveProposal: (vehicleId: string) => void;
  onAcknowledgeToken: (vehicleId: string) => void;
  onFlushSyncQueue: () => void;
  onResolveConflict: (
    mutationId: string,
    resolution: 'LOCAL_WINS' | 'SERVER_WINS' | 'MERGED'
  ) => void;
  onSendToAcoustic: (vehicle: Vehicle) => void;
}

const PRIORITY_BADGE: Record<Vehicle['cargoCategory'], { label: string; cls: string }> = {
  CRITICAL_MEDICAL: {
    label: 'P1 · CRITICAL MEDICAL',
    cls: 'border-red-500/50 bg-red-500/15 text-red-300',
  },
  COLD_CHAIN_PERISHABLE: {
    label: 'P2 · COLD-CHAIN PERISHABLE',
    cls: 'border-amber-500/50 bg-amber-500/15 text-amber-300',
  },
  PRIORITY_EXPRESS: {
    label: 'P2 · PRIORITY EXPRESS',
    cls: 'border-cyan-500/50 bg-cyan-500/15 text-cyan-300',
  },
  RELIEF_SUPPLY: {
    label: 'P3 · RELIEF SUPPLY',
    cls: 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300',
  },
  INFRA_RELAY: {
    label: 'P2 · INFRA / RELAY',
    cls: 'border-violet-500/50 bg-violet-500/15 text-violet-300',
  },
};

export const DriverOfflineSyncView: React.FC<DriverOfflineSyncViewProps> = ({
  vehicles,
  selectedVehicle,
  mutations,
  isOfflineOrDeadZone,
  autoSyncOnReconnect,
  lastSyncedAtIso,
  swStatus,
  onToggleAutoSync,
  onSelectVehicle,
  onDriverAction,
  onApproveProposal,
  onAcknowledgeToken,
  onFlushSyncQueue,
  onResolveConflict,
  onSendToAcoustic,
}) => {
  const [selectedMutationId, setSelectedMutationId] = useState<string>(
    mutations[0]?.id ?? ''
  );
  const [checkpointNode, setCheckpointNode] = useState<string>(selectedVehicle.currentNode);
  const [driverNote, setDriverNote] = useState('');
  const [idbStats, setIdbStats] = useState<{
    byteEstimate: number;
    supported: boolean;
    swCacheCount: number;
  }>({
    byteEstimate: 0,
    supported: true,
    swCacheCount: 0,
  });

  useEffect(() => {
    const idx = selectedVehicle.routeWaypoints.indexOf(selectedVehicle.currentNode);
    const nextNode =
      idx >= 0 && idx < selectedVehicle.routeWaypoints.length - 1
        ? selectedVehicle.routeWaypoints[idx + 1]
        : selectedVehicle.currentNode;
    setCheckpointNode(nextNode);
  }, [selectedVehicle.id, selectedVehicle.currentNode, selectedVehicle.routeWaypoints]);

  useEffect(() => {
    if (!mutations.some((m) => m.id === selectedMutationId) && mutations.length > 0) {
      setSelectedMutationId(mutations[0].id);
    }
  }, [mutations, selectedMutationId]);

  useEffect(() => {
    getIDBStats().then(setIdbStats);
  }, [mutations.length, vehicles]);

  const activeMutation =
    mutations.find((m) => m.id === selectedMutationId) ?? mutations[0] ?? null;
  const pendingCount = mutations.filter((m) => m.syncState === 'PENDING_LOCAL').length;
  const conflictCount = mutations.filter((m) => m.syncState === 'CONFLICT').length;

  const nodeMap = useMemo(() => new Map(CORRIDOR_NODES.map((n) => [n.id, n])), []);
  const currentWaypointIdx = selectedVehicle.routeWaypoints.indexOf(
    selectedVehicle.currentNode
  );
  const priorityInfo = PRIORITY_BADGE[selectedVehicle.cargoCategory];

  const diffRows = useMemo(() => {
    if (!activeMutation) return [];
    const local = activeMutation.localPayload ?? {};
    const server = activeMutation.serverPayload ?? {};
    const keys = Array.from(new Set([...Object.keys(server), ...Object.keys(local)]));
    return keys.map((key) => {
      const beforeVal = server[key];
      const afterVal = local[key];
      const changed = JSON.stringify(beforeVal) !== JSON.stringify(afterVal);
      return {
        key,
        beforeStr: beforeVal === undefined ? '— (new)' : JSON.stringify(beforeVal),
        afterStr: afterVal === undefined ? '—' : JSON.stringify(afterVal),
        changed,
      };
    });
  }, [activeMutation]);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
      {/* Left: Ruggedized Field Driver & Checkpoint Mobile Frame */}
      <div className="xl:col-span-5 flex flex-col items-center">
        <div className="w-full max-w-[430px] rounded-[30px] border-2 border-slate-700/90 bg-[#070c17] p-4 shadow-[0_0_45px_rgba(6,182,212,0.12)]">
          {/* Phone Status Bar */}
          <div className="flex items-center justify-between border-b border-slate-800 pb-2.5 mb-3">
            <div className="flex items-center gap-2">
              <Smartphone className="h-4 w-4 text-cyan-400" />
              <span className="font-display text-xs font-bold tracking-wider text-slate-100">
                FIELD DRIVER & CHECKPOINT
              </span>
            </div>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono-tech text-[10px] font-semibold ${
                isOfflineOrDeadZone || selectedVehicle.inDeadZone
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                  : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40'
              }`}
            >
              {isOfflineOrDeadZone || selectedVehicle.inDeadZone ? (
                <WifiOff className="h-2.5 w-2.5" />
              ) : (
                <Wifi className="h-2.5 w-2.5" />
              )}
              <span>
                {isOfflineOrDeadZone || selectedVehicle.inDeadZone
                  ? 'OFFLINE · IDB QUEUE'
                  : 'SYNCED · 4G/MESH'}
              </span>
            </span>
          </div>

          {/* Convoy Unit Switcher */}
          <label className="block text-[11px] text-slate-400 mb-2.5">
            Active Driver Terminal
            <select
              value={selectedVehicle.id}
              onChange={(e) => onSelectVehicle(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-semibold text-white focus:border-cyan-400 focus:outline-none"
            >
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.callsign} — {v.driverName}
                </option>
              ))}
            </select>
          </label>

          {/* Active Manifest & Cargo Priority Card */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/85 p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span
                className={`rounded border px-1.5 py-0.5 font-mono-tech text-[10px] font-bold ${priorityInfo.cls}`}
              >
                {priorityInfo.label}
              </span>
              <span className="font-mono-tech text-[10px] text-slate-400">
                MNF-{selectedVehicle.id}-ANV26
              </span>
            </div>

            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-xs font-bold text-white">
                  {selectedVehicle.cargoName}
                </div>
                <div className="text-[11px] font-mono-tech text-cyan-300 mt-0.5">
                  {selectedVehicle.corridor} · {selectedVehicle.origin} →{' '}
                  {selectedVehicle.destination}
                </div>
              </div>
              <div className="text-right font-mono-tech shrink-0">
                <div className="text-xs font-bold text-amber-300">
                  ETA {selectedVehicle.etaMinutes}m
                </div>
                <div className="text-[10px] text-emerald-400">
                  SLA {selectedVehicle.slaSurvivalPct}%
                </div>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-1.5 pt-1 text-center font-mono-tech">
              <div className="rounded-lg bg-slate-950/90 p-1.5 border border-slate-800">
                <div className="text-[9px] text-slate-500">SPEED</div>
                <div className="text-xs font-bold text-white">{selectedVehicle.speedKmh}</div>
              </div>
              <div className="rounded-lg bg-slate-950/90 p-1.5 border border-slate-800">
                <div className="text-[9px] text-slate-500">ENGINE</div>
                <div
                  className={`text-xs font-bold ${
                    selectedVehicle.engineTempC > 92 ? 'text-red-400' : 'text-slate-100'
                  }`}
                >
                  {selectedVehicle.engineTempC}°
                </div>
              </div>
              <div className="rounded-lg bg-slate-950/90 p-1.5 border border-slate-800">
                <div className="text-[9px] text-slate-500">CARGO</div>
                <div className="text-xs font-bold text-cyan-300">
                  {selectedVehicle.cargoTempC !== null ? `${selectedVehicle.cargoTempC}°` : 'DRY'}
                </div>
              </div>
              <div className="rounded-lg bg-slate-950/90 p-1.5 border border-slate-800">
                <div className="text-[9px] text-slate-500">SIGNAL</div>
                <div
                  className={`text-xs font-bold ${
                    selectedVehicle.inDeadZone ? 'text-amber-400' : 'text-emerald-400'
                  }`}
                >
                  {selectedVehicle.signalDbm}
                </div>
              </div>
            </div>
          </div>

          {/* Incoming Reroute Token / Dispatch Directive */}
          {selectedVehicle.rerouteToken ? (
            <div className="mt-2.5 rounded-xl border border-emerald-500/45 bg-emerald-950/25 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 font-mono-tech text-[10px] font-bold text-emerald-300">
                  <KeyRound className="h-3.5 w-3.5" />
                  INCOMING REROUTE TOKEN
                </span>
                <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 font-mono-tech text-[9px] font-bold text-emerald-200">
                  {selectedVehicle.tokenAcknowledged ? 'ACKED' : 'AWAITING ACK'}
                </span>
              </div>
              <div className="mt-1 font-mono-tech text-xs font-bold text-white break-all">
                {selectedVehicle.rerouteToken}
              </div>
              <div className="text-[11px] text-slate-300 mt-0.5">
                Corridor: {selectedVehicle.corridor} ({selectedVehicle.routeWaypoints.join(' → ')})
              </div>
              {!selectedVehicle.tokenAcknowledged && (
                <button
                  type="button"
                  onClick={() => onAcknowledgeToken(selectedVehicle.id)}
                  className="mt-2 w-full rounded-lg bg-emerald-500 hover:bg-emerald-400 py-1.5 text-xs font-bold text-slate-950 transition cursor-pointer"
                >
                  Acknowledge Reroute Token (Offline-Safe)
                </button>
              )}
            </div>
          ) : selectedVehicle.proposal && selectedVehicle.proposal.status === 'PENDING' ? (
            <div className="mt-2.5 rounded-xl border border-cyan-500/40 bg-cyan-950/25 p-3">
              <div className="text-[10px] font-mono-tech font-bold text-cyan-300">
                INCOMING DISPATCH DIRECTIVE
              </div>
              <div className="text-xs font-semibold text-white mt-0.5">
                {selectedVehicle.proposal.alternateRouteLabel}
              </div>
              <button
                type="button"
                onClick={() => onApproveProposal(selectedVehicle.id)}
                className="mt-2 w-full rounded-lg bg-cyan-500 hover:bg-cyan-400 py-1.5 text-xs font-bold text-slate-950 transition cursor-pointer"
              >
                Acknowledge & Switch Route (Offline-Safe)
              </button>
            </div>
          ) : null}

          {/* Waypoint Progress Tracker + Checkpoint Scan */}
          <div className="mt-2.5 rounded-xl border border-slate-800 bg-slate-900/65 p-3 space-y-2.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-200">
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 text-cyan-400" />
                Waypoint Progress ({selectedVehicle.routeWaypoints.length} Stops)
              </span>
              <span className="font-mono-tech text-[10px] text-cyan-300">
                At: {selectedVehicle.currentNode}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {selectedVehicle.routeWaypoints.map((wp, idx) => {
                const isDone = currentWaypointIdx > idx;
                const isCurrent = wp === selectedVehicle.currentNode;
                const label = nodeMap.get(wp)?.shortLabel ?? wp;
                return (
                  <React.Fragment key={`${wp}-${idx}`}>
                    <span
                      title={label}
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono-tech text-[10px] font-semibold ${
                        isCurrent
                          ? 'border-cyan-400 bg-cyan-500/25 text-cyan-100 shadow-[0_0_8px_rgba(34,211,238,0.3)]'
                          : isDone
                            ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                            : 'border-slate-700 bg-slate-950 text-slate-400'
                      }`}
                    >
                      {isDone && <CheckCircle2 className="h-2.5 w-2.5" />}
                      {wp}
                    </span>
                    {idx < selectedVehicle.routeWaypoints.length - 1 && (
                      <span className="text-slate-600 text-[10px]">→</span>
                    )}
                  </React.Fragment>
                );
              })}
            </div>

            <div className="flex gap-2">
              <select
                value={checkpointNode}
                onChange={(e) => setCheckpointNode(e.target.value)}
                className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
              >
                {CORRIDOR_NODES.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.shortLabel} ({n.id})
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() =>
                  onDriverAction(selectedVehicle.id, 'CHECKPOINT_ARRIVAL', checkpointNode)
                }
                className="rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 px-3 py-1.5 text-xs font-semibold text-emerald-200 cursor-pointer"
              >
                Scan Checkpoint
              </button>
            </div>
          </div>

          {/* Field Simulation Controls (Delay, Sensor Anomaly, Signal Loss, Cryo, Acoustic) */}
          <div className="mt-2.5 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onDriverAction(selectedVehicle.id, 'DRIVER_DELAY')}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 py-2 px-2 text-xs font-semibold text-amber-200 cursor-pointer"
            >
              <Clock className="h-3.5 w-3.5" />
              <span>Driver Delay</span>
            </button>
            <button
              type="button"
              onClick={() => onDriverAction(selectedVehicle.id, 'SENSOR_ANOMALY')}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-red-500/40 bg-red-500/15 hover:bg-red-500/25 py-2 px-2 text-xs font-semibold text-red-200 cursor-pointer"
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              <span>Sensor Anomaly</span>
            </button>
            <button
              type="button"
              onClick={() => onDriverAction(selectedVehicle.id, 'SIGNAL_LOSS_TOGGLE')}
              className={`inline-flex items-center justify-center gap-1.5 rounded-xl border py-2 px-2 text-xs font-semibold cursor-pointer ${
                selectedVehicle.inDeadZone
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                  : 'border-orange-500/40 bg-orange-500/15 text-orange-200 hover:bg-orange-500/25'
              }`}
            >
              <CloudOff className="h-3.5 w-3.5" />
              <span>{selectedVehicle.inDeadZone ? 'Restore Signal' : 'Signal Loss'}</span>
            </button>
            <button
              type="button"
              onClick={() => onDriverAction(selectedVehicle.id, 'CRYO_BOOST')}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/15 hover:bg-cyan-500/25 py-2 px-2 text-xs font-semibold text-cyan-200 cursor-pointer"
            >
              <ThermometerSnowflake className="h-3.5 w-3.5" />
              <span>Cryo Boost</span>
            </button>
          </div>

          <div className="mt-2 grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => onSendToAcoustic(selectedVehicle)}
              className="col-span-1 inline-flex items-center justify-center gap-1 rounded-lg border border-violet-500/40 bg-violet-500/15 hover:bg-violet-500/25 py-1.5 px-2 text-[11px] font-semibold text-violet-200 cursor-pointer"
            >
              <Radio className="h-3 w-3" />
              <span>Acoustic</span>
            </button>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!driverNote.trim()) return;
                onDriverAction(selectedVehicle.id, 'CUSTOM_NOTE', driverNote.trim());
                setDriverNote('');
              }}
              className="col-span-2 flex gap-1.5"
            >
              <input
                type="text"
                value={driverNote}
                onChange={(e) => setDriverNote(e.target.value)}
                placeholder="Offline field note..."
                className="flex-1 min-w-0 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
              />
              <button
                type="submit"
                className="rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-2.5 py-1.5 text-xs font-semibold text-slate-200 cursor-pointer"
              >
                Queue
              </button>
            </form>
          </div>
        </div>
      </div>

      {/* Right: IndexedDB Queue, SW Cache Status, State Diffs & Auto/Manual Flush */}
      <div className="xl:col-span-7 flex flex-col gap-3">
        <div className="rounded-2xl border border-slate-800/90 bg-[#0b1220] p-4 shadow-xl">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div>
              <div className="flex items-center gap-2">
                <Database className="h-4 w-4 text-cyan-400" />
                <h3 className="font-display text-sm font-bold text-white">
                  INDEXEDDB PENDING SYNC QUEUE & OFFLINE CACHE
                </h3>
              </div>
              <p className="text-[11px] font-mono-tech text-slate-400 mt-0.5">
                IDB: vajraops_corridor_db · SW: {swStatus} ({idbStats.swCacheCount} cached assets) ·{' '}
                {(idbStats.byteEstimate / 1024).toFixed(1)} KB used
              </p>
              <p className="text-[10px] font-mono-tech text-slate-500 mt-0.5">
                {pendingCount} Pending · {conflictCount} Conflicts · Last Sync:{' '}
                {lastSyncedAtIso ? new Date(lastSyncedAtIso).toLocaleTimeString() : 'Session Seed'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onToggleAutoSync}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer ${
                  autoSyncOnReconnect
                    ? 'border-cyan-500/45 bg-cyan-500/15 text-cyan-200'
                    : 'border-slate-700 bg-slate-900 text-slate-400'
                }`}
              >
                <Activity className="h-3.5 w-3.5" />
                <span>Auto-Sync: {autoSyncOnReconnect ? 'ON' : 'OFF'}</span>
              </button>

              <button
                type="button"
                onClick={onFlushSyncQueue}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  isOfflineOrDeadZone
                    ? 'border border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                    : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                }`}
              >
                {isOfflineOrDeadZone ? (
                  <>
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Held Offline ({pendingCount})</span>
                  </>
                ) : (
                  <>
                    <UploadCloud className="h-3.5 w-3.5" />
                    <span>Flush Queue to Audit Log ({pendingCount})</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Mutation Queue List */}
          <div className="mt-3 max-h-[245px] overflow-y-auto space-y-2 pr-1">
            {mutations.map((m) => {
              const isSelected = activeMutation?.id === m.id;
              return (
                <div
                  key={m.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedMutationId(m.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') setSelectedMutationId(m.id);
                  }}
                  className={`rounded-xl border p-2.5 transition cursor-pointer ${
                    isSelected
                      ? 'border-cyan-400/70 bg-slate-900/95'
                      : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono-tech text-xs font-bold text-cyan-300">
                        {m.vehicleId}
                      </span>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono-tech text-[10px] text-slate-300">
                        {m.actionType}
                      </span>
                      <span className="text-[11px] text-slate-400">{m.actorRole}</span>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="font-mono-tech text-[10px] text-slate-500">
                        {new Date(m.timestampIso).toLocaleTimeString()} · {m.sizeBytes}B
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono-tech text-[10px] font-bold ${
                          m.syncState === 'SYNCED'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : m.syncState === 'CONFLICT'
                              ? 'bg-red-500/20 text-red-300 border border-red-500/40'
                              : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                        }`}
                      >
                        {m.syncState}
                      </span>
                    </div>
                  </div>
                  <p className="mt-1 text-xs text-slate-200">{m.summary}</p>
                </div>
              );
            })}
          </div>
        </div>

        {/* Field-Level State Diff Inspector */}
        <div className="rounded-2xl border border-slate-800/90 bg-[#0b1220] p-4 shadow-xl">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <GitCompare className="h-4 w-4 text-violet-400" />
              <h4 className="font-display text-xs font-bold uppercase tracking-wider text-slate-200">
                State Diff Inspector {activeMutation ? `(${activeMutation.id})` : ''}
              </h4>
            </div>

            {activeMutation?.syncState === 'CONFLICT' && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onResolveConflict(activeMutation.id, 'LOCAL_WINS')}
                  className="rounded-md border border-cyan-500/40 bg-cyan-500/15 hover:bg-cyan-500/25 px-2.5 py-1 text-[11px] font-semibold text-cyan-200 cursor-pointer"
                >
                  Accept Local IDB
                </button>
                <button
                  type="button"
                  onClick={() => onResolveConflict(activeMutation.id, 'SERVER_WINS')}
                  className="rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-[11px] font-semibold text-slate-200 cursor-pointer"
                >
                  Keep Server
                </button>
                <button
                  type="button"
                  onClick={() => onResolveConflict(activeMutation.id, 'MERGED')}
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-500 hover:bg-emerald-400 px-2.5 py-1 text-[11px] font-semibold text-slate-950 cursor-pointer"
                >
                  <ArrowRightLeft className="h-3 w-3" />
                  <span>Smart Merge</span>
                </button>
              </div>
            )}

            {activeMutation?.syncState === 'SYNCED' && (
              <span className="inline-flex items-center gap-1 text-xs font-mono-tech text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" /> Reconciled to Audit Log{' '}
                {activeMutation.conflictResolution ? `(${activeMutation.conflictResolution})` : ''}
              </span>
            )}
            {activeMutation?.syncState === 'PENDING_LOCAL' && (
              <span className="inline-flex items-center gap-1 text-xs font-mono-tech text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5" /> Queued in IndexedDB awaiting backhaul
              </span>
            )}
          </div>

          {activeMutation ? (
            <div className="space-y-3">
              {/* Field-level diff table */}
              <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/90">
                <table className="w-full text-left font-mono-tech text-[11px]">
                  <thead className="bg-slate-900/90 text-slate-400 border-b border-slate-800">
                    <tr>
                      <th className="px-3 py-1.5">FIELD</th>
                      <th className="px-3 py-1.5 text-amber-300">PREVIOUS / SERVER</th>
                      <th className="px-3 py-1.5 text-cyan-300">LOCAL IDB DELTA</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {diffRows.map((row) => (
                      <tr
                        key={row.key}
                        className={row.changed ? 'bg-cyan-950/20' : ''}
                      >
                        <td className="px-3 py-1.5 font-semibold text-slate-200">{row.key}</td>
                        <td className="px-3 py-1.5 text-amber-200/80">{row.beforeStr}</td>
                        <td className="px-3 py-1.5 text-emerald-300 font-semibold">
                          {row.afterStr}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Raw Payload JSON Comparison */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-cyan-500/25 bg-slate-950/80 p-2.5">
                  <div className="text-[10px] font-mono-tech font-bold text-cyan-300 mb-1">
                    LOCAL INDEXEDDB PAYLOAD
                  </div>
                  <pre className="font-mono-tech text-[10px] text-slate-200 overflow-x-auto whitespace-pre-wrap">
                    {JSON.stringify(activeMutation.localPayload, null, 2)}
                  </pre>
                </div>

                <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-2.5">
                  <div className="text-[10px] font-mono-tech font-bold text-amber-300 mb-1">
                    LAST SERVER SNAPSHOT
                  </div>
                  <pre className="font-mono-tech text-[10px] text-slate-300 overflow-x-auto whitespace-pre-wrap">
                    {activeMutation.serverPayload
                      ? JSON.stringify(activeMutation.serverPayload, null, 2)
                      : '// New offline origin mutation'}
                  </pre>
                </div>
              </div>
            </div>
          ) : (
            <div className="text-xs text-slate-500 py-4 text-center">
              Select a queued mutation to inspect state diffs.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
