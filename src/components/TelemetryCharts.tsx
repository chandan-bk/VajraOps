import React from 'react';
import { Activity, Gauge, Network, ShieldCheck, Thermometer } from 'lucide-react';
import type { Vehicle } from '../types/vajra';

interface TelemetryChartsProps {
  vehicle: Vehicle;
}

interface SparklineCardProps {
  label: string;
  unit: string;
  currentValue: number;
  values: number[];
  labels: string[];
  stroke: string;
  fill: string;
  warnThreshold?: number;
  warnAbove?: boolean;
  icon: React.ReactNode;
}

const SparklineCard: React.FC<SparklineCardProps> = ({
  label,
  unit,
  currentValue,
  values,
  labels,
  stroke,
  fill,
  warnThreshold,
  warnAbove = true,
  icon,
}) => {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1, max - min);
  const w = 180;
  const h = 44;

  const points = values.map((val, idx) => {
    const x = (idx / Math.max(1, values.length - 1)) * (w - 8) + 4;
    const y = h - 6 - ((val - min) / span) * (h - 14);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const areaPoints = `4,${h - 4} ${points.join(' ')} ${w - 4},${h - 4}`;
  const isWarn =
    warnThreshold !== undefined &&
    (warnAbove ? currentValue >= warnThreshold : currentValue <= warnThreshold);

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-2.5">
      <div className="flex items-center justify-between gap-1">
        <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          {icon}
          {label}
        </span>
        <span
          className={`font-mono-tech text-xs font-bold ${
            isWarn ? 'text-red-400' : 'text-slate-100'
          }`}
        >
          {currentValue} {unit}
        </span>
      </div>

      <svg viewBox={`0 0 ${w} ${h}`} className="mt-1.5 w-full h-11 overflow-visible">
        <polygon points={areaPoints} fill={fill} />
        <polyline
          points={points.join(' ')}
          fill="none"
          stroke={isWarn ? '#ef4444' : stroke}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {points.length > 0 && (() => {
          const [lx, ly] = points[points.length - 1].split(',');
          return (
            <circle
              cx={lx}
              cy={ly}
              r="3"
              fill={isWarn ? '#ef4444' : stroke}
              stroke="#06090f"
              strokeWidth="1.2"
            />
          );
        })()}
      </svg>

      <div className="flex justify-between font-mono-tech text-[9px] text-slate-500">
        <span>{labels[0] ?? '-12m'}</span>
        <span>
          min {min} / max {max}
        </span>
        <span>{labels[labels.length - 1] ?? 'NOW'}</span>
      </div>
    </div>
  );
};

export const TelemetryCharts: React.FC<TelemetryChartsProps> = ({ vehicle }) => {
  const hist = vehicle.telemetryHistory;
  const labels = hist.map((s) => s.tsLabel);

  const primaryFallback = vehicle.fallbackOptions[0];
  const currentSla = vehicle.slaSurvivalPct;
  const fallbackSla = primaryFallback?.slaSurvivalPct ?? Math.min(96, currentSla + 38);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
      {/* 4 Telemetry Sparklines */}
      <div className="lg:col-span-7 rounded-2xl border border-slate-800/90 bg-[#0b1220] p-3.5 shadow-xl">
        <div className="flex items-center justify-between mb-2.5">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-cyan-400" />
            <h3 className="font-display text-xs font-bold uppercase tracking-wider text-white">
              Live Telemetry Sparklines · {vehicle.id}
            </h3>
          </div>
          <div className="flex flex-wrap gap-1">
            {vehicle.anomalyFlags.length === 0 ? (
              <span className="rounded bg-emerald-500/15 border border-emerald-500/30 px-1.5 py-0.5 font-mono-tech text-[10px] text-emerald-300">
                NOMINAL
              </span>
            ) : (
              vehicle.anomalyFlags.slice(0, 3).map((flag) => (
                <span
                  key={flag}
                  className="rounded bg-red-500/15 border border-red-500/35 px-1.5 py-0.5 font-mono-tech text-[9px] text-red-300"
                >
                  {flag}
                </span>
              ))
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <SparklineCard
            label="Speed"
            unit="km/h"
            currentValue={vehicle.speedKmh}
            values={hist.map((s) => s.speedKmh)}
            labels={labels}
            stroke="#22d3ee"
            fill="rgba(34, 211, 238, 0.12)"
            warnThreshold={28}
            warnAbove={false}
            icon={<Gauge className="h-3 w-3 text-cyan-400" />}
          />
          <SparklineCard
            label="Engine"
            unit="°C"
            currentValue={vehicle.engineTempC}
            values={hist.map((s) => s.engineTempC)}
            labels={labels}
            stroke="#fb923c"
            fill="rgba(251, 146, 60, 0.14)"
            warnThreshold={92}
            icon={<Thermometer className="h-3 w-3 text-amber-400" />}
          />
          <SparklineCard
            label="Roughness"
            unit="IRI"
            currentValue={vehicle.roadRoughnessIri}
            values={hist.map((s) => s.roadRoughnessIri)}
            labels={labels}
            stroke="#a78bfa"
            fill="rgba(167, 139, 250, 0.14)"
            warnThreshold={4.5}
            icon={<Activity className="h-3 w-3 text-violet-400" />}
          />
          <SparklineCard
            label="Net Ping"
            unit="ms"
            currentValue={vehicle.networkPingMs}
            values={hist.map((s) => s.networkPingMs)}
            labels={labels}
            stroke="#34d399"
            fill="rgba(52, 211, 153, 0.12)"
            warnThreshold={250}
            icon={<Network className="h-3 w-3 text-emerald-400" />}
          />
        </div>
      </div>

      {/* SLA Survival Comparison Chart */}
      <div className="lg:col-span-5 rounded-2xl border border-slate-800/90 bg-[#0b1220] p-3.5 shadow-xl flex flex-col justify-between">
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            <h3 className="font-display text-xs font-bold uppercase tracking-wider text-white">
              SLA Survival Comparison
            </h3>
          </div>
          <span className="font-mono-tech text-[10px] text-emerald-300">
            +{Math.max(0, fallbackSla - currentSla)}% GAIN
          </span>
        </div>

        <div className="space-y-2.5">
          {/* Current / Blocked Route */}
          <div>
            <div className="flex justify-between text-[11px] font-mono-tech mb-1">
              <span className="text-red-300 truncate">
                Current ({vehicle.corridor} · {vehicle.currentNode})
              </span>
              <span className="font-bold text-red-400">{currentSla}% SLA</span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-slate-900 border border-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-red-600 to-amber-500 transition-all duration-500"
                style={{ width: `${currentSla}%` }}
              />
            </div>
          </div>

          {/* Ranked Fallback #1 */}
          <div>
            <div className="flex justify-between text-[11px] font-mono-tech mb-1">
              <span className="text-emerald-300 truncate">
                #1 {primaryFallback?.corridorName ?? 'NH-948 via Kanakapura'}
              </span>
              <span className="font-bold text-emerald-400">{fallbackSla}% SLA</span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-slate-900 border border-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-emerald-400 transition-all duration-500"
                style={{ width: `${fallbackSla}%` }}
              />
            </div>
          </div>

          {/* Secondary Fallback if available */}
          {vehicle.fallbackOptions[1] && (
            <div>
              <div className="flex justify-between text-[11px] font-mono-tech mb-1">
                <span className="text-cyan-300 truncate">
                  #2 {vehicle.fallbackOptions[1].corridorName}
                </span>
                <span className="font-bold text-cyan-300">
                  {vehicle.fallbackOptions[1].slaSurvivalPct}% SLA
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-slate-900 border border-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-cyan-500/80 transition-all duration-500"
                  style={{ width: `${vehicle.fallbackOptions[1].slaSurvivalPct}%` }}
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
