import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Plus,
  Radio,
  Search,
  Thermometer,
  Truck,
  WifiOff,
} from 'lucide-react';
import type { FleetFilter, Vehicle } from '../types/vajra';

interface RiskQueuePanelProps {
  vehicles: Vehicle[];
  selectedVehicleId: string;
  filter: FleetFilter;
  pendingSyncCount: number;
  onFilterChange: (filter: FleetFilter) => void;
  onSelectVehicle: (id: string) => void;
  onApproveProposal: (vehicleId: string) => void;
  onOpenImportModal: () => void;
}

export const RiskQueuePanel: React.FC<RiskQueuePanelProps> = ({
  vehicles,
  selectedVehicleId,
  filter,
  pendingSyncCount,
  onFilterChange,
  onSelectVehicle,
  onApproveProposal,
  onOpenImportModal,
}) => {
  const [search, setSearch] = useState('');

  const metrics = useMemo(() => {
    const active = vehicles.length;
    const highRisk = vehicles.filter((v) => v.delayRiskPct >= 65).length;
    const offline = vehicles.filter((v) => v.inDeadZone || v.status === 'DEAD_ZONE').length;
    return { active, highRisk, offline };
  }, [vehicles]);

  const filteredVehicles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...vehicles]
      .filter((v) => {
        if (filter === 'at-risk') return v.delayRiskPct >= 60 || v.status === 'DELAYED';
        if (filter === 'offline') return v.inDeadZone || v.status === 'DEAD_ZONE';
        return true;
      })
      .filter((v) => {
        if (!q) return true;
        return (
          v.id.toLowerCase().includes(q) ||
          v.callsign.toLowerCase().includes(q) ||
          v.cargoName.toLowerCase().includes(q) ||
          v.corridor.toLowerCase().includes(q) ||
          v.destination.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.delayRiskPct - a.delayRiskPct);
  }, [vehicles, filter, search]);

  return (
    <aside className="flex flex-col border-b lg:border-b-0 lg:border-r border-slate-800/90 bg-[#090f1b]/95 lg:w-[310px] xl:w-[345px] shrink-0 lg:h-full overflow-hidden">
      {/* Fleet Status Summary */}
      <div className="p-3 border-b border-slate-800/80">
        <div className="flex items-center justify-between mb-2.5">
          <div className="flex items-center gap-2">
            <Truck className="h-4 w-4 text-cyan-400" />
            <h2 className="font-display text-xs font-bold uppercase tracking-widest text-slate-200">
              Fleet Status & Risk Queue
            </h2>
          </div>
          <button
            type="button"
            onClick={onOpenImportModal}
            className="inline-flex items-center gap-1 rounded border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 px-2 py-0.5 text-[11px] font-medium text-cyan-300 transition cursor-pointer"
          >
            <Plus className="h-3 w-3" />
            <span>Import / Inject</span>
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2">
            <div className="text-[10px] uppercase tracking-wider text-slate-400">Active Fleet</div>
            <div className="font-mono-tech text-lg font-bold text-slate-100">{metrics.active}</div>
            <div className="text-[10px] text-emerald-400 font-mono-tech">Corridor Live</div>
          </div>
          <div className="rounded-lg border border-red-500/30 bg-red-500/5 p-2">
            <div className="text-[10px] uppercase tracking-wider text-slate-400">High Risk</div>
            <div className="font-mono-tech text-lg font-bold text-red-400">{metrics.highRisk}</div>
            <div className="text-[10px] text-red-300/80 font-mono-tech">≥ 65% Delay</div>
          </div>
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-2">
            <div className="text-[10px] uppercase tracking-wider text-slate-400">Pending Sync</div>
            <div className="font-mono-tech text-lg font-bold text-amber-300">
              {pendingSyncCount}
            </div>
            <div className="text-[10px] text-amber-300/80 font-mono-tech">
              {metrics.offline} Dead-Zone
            </div>
          </div>
        </div>
      </div>

      {/* Filter Tabs & Search */}
      <div className="px-3 pt-2.5 pb-2 border-b border-slate-800/80 space-y-2">
        <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-950/90 p-1 border border-slate-800">
          {(
            [
              { id: 'all', label: `All (${vehicles.length})` },
              {
                id: 'at-risk',
                label: `At Risk (${vehicles.filter((v) => v.delayRiskPct >= 60).length})`,
              },
              { id: 'offline', label: `Offline/DZ (${metrics.offline})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => onFilterChange(tab.id)}
              className={`rounded-md px-1.5 py-1 text-[11px] font-medium transition cursor-pointer ${
                filter === tab.id
                  ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative">
          <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter callsign, cargo, NH-275..."
            className="w-full rounded-lg border border-slate-800 bg-slate-950/80 pl-8 pr-3 py-1.5 text-xs text-slate-200 placeholder:text-slate-500 focus:border-cyan-500/60 focus:outline-none"
          />
        </div>
      </div>

      {/* Scrollable Risk Queue Cards */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
        {filteredVehicles.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
            No fleet units match this filter.
          </div>
        ) : (
          filteredVehicles.map((v) => {
            const isSelected = v.id === selectedVehicleId;
            const isCritical = v.delayRiskPct >= 75;
            const isWarn = v.delayRiskPct >= 50 && v.delayRiskPct < 75;
            const riskColor = isCritical
              ? 'text-red-400 border-red-500/40 bg-red-500/15'
              : isWarn
                ? 'text-amber-300 border-amber-500/40 bg-amber-500/15'
                : 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10';

            const barColor = isCritical
              ? 'bg-red-500'
              : isWarn
                ? 'bg-amber-400'
                : 'bg-emerald-400';

            return (
              <div
                key={v.id}
                role="button"
                tabIndex={0}
                onClick={() => onSelectVehicle(v.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectVehicle(v.id);
                  }
                }}
                className={`group rounded-xl border p-3 transition cursor-pointer ${
                  isSelected
                    ? 'border-cyan-400/80 bg-[#0f1a2d] shadow-[0_0_20px_rgba(6,182,212,0.14)]'
                    : 'border-slate-800/90 bg-slate-900/55 hover:border-slate-700 hover:bg-slate-900/90'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-display text-xs font-bold text-white truncate">
                        {v.callsign}
                      </span>
                      {v.inDeadZone && (
                        <span className="inline-flex items-center gap-1 rounded bg-amber-500/20 border border-amber-500/40 px-1.5 py-0.5 text-[10px] font-mono-tech text-amber-300">
                          <WifiOff className="h-2.5 w-2.5" />
                          DZ
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-400 truncate mt-0.5">{v.cargoName}</p>
                  </div>

                  <span
                    className={`shrink-0 rounded-md border px-1.5 py-0.5 font-mono-tech text-[11px] font-bold ${riskColor}`}
                  >
                    {v.delayRiskPct}% RISK
                  </span>
                </div>

                {/* Risk bar */}
                <div className="mt-2 h-1 w-full rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                    style={{ width: `${v.delayRiskPct}%` }}
                  />
                </div>

                {/* Telemetry Strip */}
                <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-[10px] font-mono-tech text-slate-400">
                  <span>
                    {v.corridor} · {v.currentNode} → {v.destination.split(' ')[0]}
                  </span>
                  <div className="flex items-center gap-2">
                    {v.cargoTempC !== null && (
                      <span
                        className={`inline-flex items-center gap-0.5 ${
                          v.targetTempC !== null && v.cargoTempC > v.targetTempC + 1.2
                            ? 'text-red-400 font-semibold'
                            : 'text-cyan-300'
                        }`}
                      >
                        <Thermometer className="h-2.5 w-2.5" />
                        {v.cargoTempC}°C
                      </span>
                    )}
                    <span>ETA {v.etaMinutes}m</span>
                  </div>
                </div>

                {/* Proposal Snippet */}
                {v.proposal && (
                  <div className="mt-2.5 rounded-lg border border-slate-800 bg-slate-950/80 p-2">
                    <div className="flex items-center justify-between gap-1">
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-cyan-300">
                        {v.proposal.status === 'APPROVED' ? (
                          <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                        ) : (
                          <AlertTriangle className="h-3 w-3 text-amber-400" />
                        )}
                        {v.proposal.status === 'APPROVED' ? 'DISPATCHED' : 'AI PROPOSAL'}
                      </span>
                      <span className="font-mono-tech text-[10px] text-emerald-400">
                        {v.proposal.etaDeltaMin <= 0
                          ? `${v.proposal.etaDeltaMin}m ETA`
                          : `+${v.proposal.etaDeltaMin}m`}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-300 leading-snug">
                      {v.proposal.title}
                    </p>
                    {v.proposal.status === 'PENDING' && (
                      <div className="mt-2 flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onApproveProposal(v.id);
                          }}
                          className="flex-1 rounded bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/40 px-2 py-1 text-[10px] font-semibold text-cyan-200 transition cursor-pointer"
                        >
                          Approve Proposal
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectVehicle(v.id);
                          }}
                          className="rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 px-2 py-1 text-[10px] text-slate-300 transition cursor-pointer"
                        >
                          Inspect
                        </button>
                      </div>
                    )}
                    {v.proposal.status === 'APPROVED' && (
                      <div className="mt-1.5 flex items-center gap-1 text-[10px] font-mono-tech text-emerald-400">
                        <Radio className="h-3 w-3" />
                        <span>Active: {v.proposal.alternateRouteLabel}</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
