import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Fuel,
  GitBranch,
  Route,
  ShieldCheck,
  Timer,
  X,
  Zap,
} from 'lucide-react';
import type { FallbackCorridorOption, Vehicle } from '../types/vajra';

interface RouteComparisonModalProps {
  open: boolean;
  vehicle: Vehicle;
  atRiskCount: number;
  onClose: () => void;
  onApproveReroute: (vehicleId: string, option: FallbackCorridorOption) => void;
  onIgnoreReroute: (vehicleId: string) => void;
  onExecuteFleetWideFallback: () => void;
}

export const RouteComparisonModal: React.FC<RouteComparisonModalProps> = ({
  open,
  vehicle,
  atRiskCount,
  onClose,
  onApproveReroute,
  onIgnoreReroute,
  onExecuteFleetWideFallback,
}) => {
  const options = vehicle.fallbackOptions;
  const [selectedOptionId, setSelectedOptionId] = useState<string>(options[0]?.id ?? '');

  useEffect(() => {
    setSelectedOptionId(vehicle.fallbackOptions[0]?.id ?? '');
  }, [vehicle.id, vehicle.fallbackOptions]);

  if (!open) return null;

  const chosenOption =
    options.find((o) => o.id === selectedOptionId) ??
    options[0] ?? {
      rank: 1,
      id: `FB-${vehicle.id}-NH948`,
      corridorName: 'NH-948 via Kanakapura',
      routeLabel: 'Kanakapura → Malavalli → Bannur → Mandya',
      waypoints: ['KNK', 'MLV', 'BNR', 'MDY'],
      newEtaMinutes: Math.max(18, vehicle.etaMinutes - 16),
      fuelDeltaLiters: 2.4,
      slaSurvivalPct: 91,
      riskScore: 25,
      summary: 'Resilient southern bypass corridor.',
    };

  return (
    <div className="fixed inset-0 z-[1200] flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-5">
      <div className="w-full max-w-4xl rounded-2xl border border-cyan-500/40 bg-[#09101e] shadow-[0_0_50px_rgba(6,182,212,0.2)] overflow-hidden max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950/90 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-red-500/40 bg-red-500/15">
              <AlertTriangle className="h-4 w-4 text-red-400" />
            </div>
            <div>
              <h3 className="font-display text-sm sm:text-base font-bold text-white">
                CORRIDOR ROUTE COMPARISON · {vehicle.callsign}
              </h3>
              <p className="text-[11px] font-mono-tech text-slate-400">
                DuckDB Risk Score: {vehicle.delayRiskPct}% · Current Corridor: {vehicle.corridor} ·
                Sector {vehicle.currentNode}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Comparison Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            {/* Left: Current / Blocked Route */}
            <div className="md:col-span-5 rounded-xl border border-red-500/40 bg-red-950/15 p-4 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between">
                  <span className="rounded bg-red-500/20 border border-red-500/40 px-2 py-0.5 font-mono-tech text-[10px] font-bold text-red-300">
                    CURRENT / BLOCKED ROUTE
                  </span>
                  <span className="font-mono-tech text-xs font-bold text-red-400">
                    {vehicle.delayRiskPct}% RISK
                  </span>
                </div>

                <h4 className="mt-2.5 font-display text-sm font-bold text-white">
                  {vehicle.corridor} ({vehicle.origin} → {vehicle.destination})
                </h4>
                <p className="mt-1 text-xs text-slate-300">
                  Waypoints: {vehicle.routeWaypoints.join(' → ')}
                </p>

                <div className="mt-3 grid grid-cols-3 gap-2 font-mono-tech">
                  <div className="rounded-lg bg-slate-950/85 border border-slate-800 p-2">
                    <div className="text-[9px] text-slate-400">CURRENT ETA</div>
                    <div className="text-sm font-bold text-red-300">{vehicle.etaMinutes}m</div>
                  </div>
                  <div className="rounded-lg bg-slate-950/85 border border-slate-800 p-2">
                    <div className="text-[9px] text-slate-400">FUEL DELTA</div>
                    <div className="text-sm font-bold text-amber-300">+6.4 L</div>
                    <div className="text-[9px] text-slate-500">Queue Idle</div>
                  </div>
                  <div className="rounded-lg bg-slate-950/85 border border-slate-800 p-2">
                    <div className="text-[9px] text-slate-400">SLA SURVIVAL</div>
                    <div className="text-sm font-bold text-red-400">
                      {vehicle.slaSurvivalPct}%
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-3 pt-3 border-t border-red-500/25">
                <div className="text-[10px] font-mono-tech text-red-300 mb-1">
                  DETECTED ANOMALY FLAGS
                </div>
                <div className="flex flex-wrap gap-1">
                  {(vehicle.anomalyFlags.length > 0
                    ? vehicle.anomalyFlags
                    : ['CORRIDOR_CONGESTION']
                  ).map((f) => (
                    <span
                      key={f}
                      className="rounded bg-red-500/15 border border-red-500/30 px-1.5 py-0.5 font-mono-tech text-[10px] text-red-200"
                    >
                      {f}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {/* Right: Ranked Fallback Corridors */}
            <div className="md:col-span-7 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-300">
                  <GitBranch className="h-3.5 w-3.5" />
                  Ranked Fallback Corridors (DuckDB Scored)
                </span>
                <span className="font-mono-tech text-[10px] text-slate-400">
                  Select corridor to approve
                </span>
              </div>

              {(options.length > 0 ? options : [chosenOption]).map((opt) => {
                const isSelected = opt.id === chosenOption.id;
                const etaGain = opt.newEtaMinutes - vehicle.etaMinutes;
                return (
                  <div
                    key={opt.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedOptionId(opt.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') setSelectedOptionId(opt.id);
                    }}
                    className={`rounded-xl border p-3 transition cursor-pointer ${
                      isSelected
                        ? 'border-emerald-400/80 bg-emerald-950/20 shadow-[0_0_20px_rgba(16,185,129,0.12)]'
                        : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono-tech text-[10px] font-bold ${
                            opt.rank === 1
                              ? 'bg-emerald-500 text-slate-950'
                              : 'bg-slate-800 text-cyan-300'
                          }`}
                        >
                          RANK #{opt.rank}
                        </span>
                        <span className="font-display text-sm font-bold text-white">
                          {opt.corridorName}
                        </span>
                      </div>
                      <span className="font-mono-tech text-xs font-bold text-emerald-400">
                        {opt.slaSurvivalPct}% SLA Survival
                      </span>
                    </div>

                    <p className="mt-1 text-xs text-slate-300 flex items-center gap-1.5">
                      <Route className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
                      <span>{opt.routeLabel}</span>
                    </p>
                    <p className="mt-1 text-[11px] text-slate-400">{opt.summary}</p>

                    <div className="mt-2.5 flex flex-wrap items-center gap-4 font-mono-tech text-[11px]">
                      <span className="inline-flex items-center gap-1 text-cyan-300">
                        <Timer className="h-3.5 w-3.5" />
                        New ETA: <strong>{opt.newEtaMinutes}m</strong> (
                        {etaGain <= 0 ? `${etaGain}m` : `+${etaGain}m`})
                      </span>
                      <span className="inline-flex items-center gap-1 text-amber-300">
                        <Fuel className="h-3.5 w-3.5" />
                        Fuel Delta:{' '}
                        <strong>
                          {opt.fuelDeltaLiters >= 0
                            ? `+${opt.fuelDeltaLiters}`
                            : opt.fuelDeltaLiters}{' '}
                          L
                        </strong>
                      </span>
                      <span className="inline-flex items-center gap-1 text-emerald-300">
                        <ShieldCheck className="h-3.5 w-3.5" />
                        Post-Reroute Risk: <strong>{opt.riskScore}%</strong>
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Reroute Token Preview if already rerouted */}
          {vehicle.rerouteToken && (
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 font-mono-tech text-xs text-emerald-300">
              ACTIVE REROUTE TOKEN: <strong>{vehicle.rerouteToken}</strong>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-950/90 px-5 py-3">
          <button
            type="button"
            onClick={() => {
              onExecuteFleetWideFallback();
              onClose();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/50 bg-amber-500/15 hover:bg-amber-500/25 px-3.5 py-2 text-xs font-bold text-amber-200 transition cursor-pointer"
          >
            <Zap className="h-3.5 w-3.5 text-amber-400" />
            <span>Execute Fleet-Wide Fallback Routing ({atRiskCount} Units)</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onIgnoreReroute(vehicle.id);
                onClose();
              }}
              className="rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-300 transition cursor-pointer"
            >
              Ignore
            </button>
            <button
              type="button"
              onClick={() => {
                onApproveReroute(vehicle.id, chosenOption);
                onClose();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 px-4 py-2 text-xs font-bold text-slate-950 transition cursor-pointer"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Approve Reroute ({chosenOption.corridorName})</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
