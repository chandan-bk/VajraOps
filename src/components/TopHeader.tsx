import React from 'react';
import {
  Activity,
  Database,
  HardDrive,
  Radio,
  RotateCcw,
  ShieldAlert,
  UserCheck,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import type { TelemetryHealth, UserRole } from '../types/vajra';

interface TopHeaderProps {
  health: TelemetryHealth;
  role: UserRole;
  onRoleChange: (role: UserRole) => void;
  onSimulateDisruption: () => void;
  onToggleDeadZone: () => void;
  onResetDemo: () => void;
  disruptionStep: number;
}

const ROLES: UserRole[] = [
  'Command Dispatcher',
  'Field Driver / Convoy',
  'Checkpoint Relay',
];

export const TopHeader: React.FC<TopHeaderProps> = ({
  health,
  role,
  onRoleChange,
  onSimulateDisruption,
  onToggleDeadZone,
  onResetDemo,
  disruptionStep,
}) => {
  const isOffline = !health.networkOnline || health.deadZoneActive;

  return (
    <header className="border-b border-slate-800/90 bg-[#080d17]/95 backdrop-blur-md px-3 lg:px-5 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Branding */}
        <div className="flex items-center gap-3">
          <div className="relative flex h-9 w-9 items-center justify-center rounded-lg border border-cyan-500/40 bg-cyan-500/10 shadow-[0_0_18px_rgba(6,182,212,0.2)]">
            <Zap className="h-5 w-5 text-cyan-400" />
            <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#080d17] bg-emerald-400" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-display text-base lg:text-lg font-bold tracking-wider text-white">
                VAJRA<span className="text-cyan-400">OPS</span>
              </h1>
              <span className="hidden sm:inline-flex items-center rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] font-mono-tech font-semibold text-cyan-300">
                ANVESH · DOT CLUB · PESCE MANDYA
              </span>
            </div>
            <p className="text-[11px] text-slate-400 font-mono-tech">
              NH-275 / NH-948 / NH-75 Resilient Corridor Command
            </p>
          </div>
        </div>

        {/* Status Telemetry Pills */}
        <div className="flex flex-wrap items-center gap-1.5 lg:gap-2">
          {/* Network / Local Cache */}
          <div
            title="Browser Network & IndexedDB Cache Status"
            className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-mono-tech ${
              isOffline
                ? 'border-amber-500/50 bg-amber-500/10 text-amber-300'
                : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
            }`}
          >
            {isOffline ? <WifiOff className="h-3.5 w-3.5" /> : <Wifi className="h-3.5 w-3.5" />}
            <span>
              {health.deadZoneActive
                ? 'DEAD-ZONE · IDB CACHE'
                : health.networkOnline
                  ? 'NET ONLINE · IDB SYNC'
                  : 'OFFLINE · LOCAL CACHE'}
            </span>
          </div>

          {/* Offline / Service Worker */}
          <div
            title="Offline App Shell Service Worker Status"
            className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-mono-tech ${
              health.swStatus === 'ACTIVE'
                ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300'
                : 'border-slate-700 bg-slate-800/80 text-slate-300'
            }`}
          >
            <HardDrive className="h-3.5 w-3.5" />
            <span>
              SW:{' '}
              {health.swStatus === 'ACTIVE'
                ? 'ACTIVE'
                : health.swStatus === 'REGISTERING'
                  ? 'INIT'
                  : 'CACHE READY'}
            </span>
          </div>

          {/* DuckDB-Wasm */}
          <div
            title="In-Browser DuckDB-Wasm Analytical Engine"
            className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-mono-tech ${
              health.duckdbStatus === 'READY_WASM'
                ? 'border-violet-500/40 bg-violet-500/10 text-violet-300'
                : health.duckdbStatus === 'INITIALIZING'
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                  : 'border-sky-500/40 bg-sky-500/10 text-sky-300'
            }`}
          >
            <Database className="h-3.5 w-3.5" />
            <span>{health.duckdbEngineLabel}</span>
          </div>

          {/* Bandwidth / Latency */}
          <div
            title="Local Telemetry Link Latency & Throughput"
            className="hidden sm:flex items-center gap-1.5 rounded-full border border-slate-700/80 bg-slate-900/90 px-2.5 py-1 text-[11px] font-mono-tech text-slate-300"
          >
            <Activity className="h-3.5 w-3.5 text-cyan-400" />
            <span>
              {health.deadZoneActive
                ? '910ms · 0.01 Mbps (ACOUSTIC)'
                : `${health.latencyMs}ms · ${health.bandwidthMbps.toFixed(1)} Mbps`}
            </span>
          </div>
        </div>

        {/* Role Switcher & Quick Actions */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-lg border border-slate-700/90 bg-slate-900/90 px-2 py-1">
            <UserCheck className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
            <select
              aria-label="Active Operational Role"
              value={role}
              onChange={(e) => onRoleChange(e.target.value as UserRole)}
              className="bg-transparent text-xs font-medium text-slate-100 focus:outline-none cursor-pointer pr-1"
            >
              {ROLES.map((r) => (
                <option key={r} value={r} className="bg-slate-900 text-slate-100">
                  {r}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={onSimulateDisruption}
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/50 bg-red-500/15 hover:bg-red-500/25 px-2.5 py-1.5 text-xs font-semibold text-red-200 transition cursor-pointer"
          >
            <ShieldAlert className="h-3.5 w-3.5 text-red-400" />
            <span>
              Simulate Disruption{disruptionStep > 0 ? ` (${disruptionStep})` : ''}
            </span>
          </button>

          <button
            type="button"
            onClick={onToggleDeadZone}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition cursor-pointer ${
              health.deadZoneActive
                ? 'border-amber-400 bg-amber-500/25 text-amber-100 shadow-[0_0_12px_rgba(245,158,11,0.3)]'
                : 'border-slate-700 bg-slate-800/80 hover:border-amber-500/50 hover:text-amber-200 text-slate-200'
            }`}
          >
            <Radio className="h-3.5 w-3.5" />
            <span>{health.deadZoneActive ? 'Dead-Zone: ON' : 'Dead-Zone Toggle'}</span>
          </button>

          <button
            type="button"
            onClick={onResetDemo}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/90 hover:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset Demo</span>
          </button>
        </div>
      </div>
    </header>
  );
};
