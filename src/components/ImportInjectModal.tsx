import React, { useState } from 'react';
import { AlertTriangle, Download, FileUp, PlusCircle, Truck, X } from 'lucide-react';
import { CORRIDOR_NODES } from '../data/corridorSeed';
import {
  SAMPLE_FLEET_CSV,
  SAMPLE_FLEET_JSON,
  parseImportedFleet,
} from '../lib/csvImport';
import type {
  CargoPriority,
  CorridorHazard,
  HazardSeverity,
  HazardType,
  Vehicle,
} from '../types/vajra';

interface ImportInjectModalProps {
  open: boolean;
  vehicles: Vehicle[];
  onClose: () => void;
  onImportVehicles: (vehicles: Vehicle[], format: 'CSV' | 'JSON') => void;
  onInjectHazard: (hazard: CorridorHazard) => void;
}

export const ImportInjectModal: React.FC<ImportInjectModalProps> = ({
  open,
  vehicles,
  onClose,
  onImportVehicles,
  onInjectHazard,
}) => {
  const [tab, setTab] = useState<'import' | 'vehicle' | 'hazard'>('import');
  const [rawManifest, setRawManifest] = useState(SAMPLE_FLEET_CSV);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Custom vehicle state
  const [vId, setVId] = useState('VO-188');
  const [vCargo, setVCargo] = useState('Emergency Blood Plasma');
  const [vCat, setVCat] = useState<CargoPriority>('CRITICAL_MEDICAL');
  const [vCorridor, setVCorridor] = useState<Vehicle['corridor']>('NH-275');
  const [vNodeId, setVNodeId] = useState('MDR');
  const [vRisk, setVRisk] = useState(78);
  const [vDeadZone, setVDeadZone] = useState(true);

  // Custom hazard state
  const [hTitle, setHTitle] = useState('Kanakapura Landslip Debris');
  const [hType, setHType] = useState<HazardType>('LANDSLIDE');
  const [hSeverity, setHSeverity] = useState<HazardSeverity>('CRITICAL');
  const [hNodeId, setHNodeId] = useState('KNK');
  const [hRadius, setHRadius] = useState(7);

  const handleExportManifest = (fmt: 'CSV' | 'JSON') => {
    if (fmt === 'JSON') {
      const blob = new Blob([JSON.stringify(vehicles, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `vajraops-manifest.json`;
      a.click();
      URL.revokeObjectURL(url);
      return;
    }
    const headers = [
      'id',
      'callsign',
      'cargoName',
      'cargoCategory',
      'driverName',
      'corridor',
      'origin',
      'destination',
      'lat',
      'lng',
      'speedKmh',
      'delayRiskPct',
      'etaMinutes',
      'cargoTempC',
      'inDeadZone',
    ];
    const rows = vehicles.map((v) =>
      headers
        .map((h) => {
          const val = (v as unknown as Record<string, unknown>)[h];
          return val === null || val === undefined ? '' : `"${String(val).replace(/"/g, '""')}"`;
        })
        .join(',')
    );
    const blob = new Blob([[headers.join(','), ...rows].join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vajraops-manifest.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!open) return null;

  const handleImportSubmit = () => {
    try {
      setErrorMsg(null);
      const { vehicles, format } = parseImportedFleet(rawManifest);
      onImportVehicles(vehicles, format);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Invalid CSV/JSON payload');
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setRawManifest(text);
    setErrorMsg(null);
  };

  const handleInjectVehicle = (e: React.FormEvent) => {
    e.preventDefault();
    const node = CORRIDOR_NODES.find((n) => n.id === vNodeId) ?? CORRIDOR_NODES[4];
    const cleanId = vId.trim().toUpperCase() || `VO-${Math.floor(200 + Math.random() * 90)}`;
    const vehicle: Vehicle = {
      id: cleanId,
      callsign: `${cleanId} ${vCargo.split(' ').slice(0, 2).join(' ')}`,
      cargoName: vCargo,
      cargoCategory: vCat,
      driverName: 'Injected Convoy Lead',
      driverPhone: '+91 98450-99100',
      corridor: vCorridor,
      origin: 'Bengaluru',
      destination: 'Mandya · PESCE',
      currentNode: node.id,
      lat: Number((node.lat + 0.008).toFixed(4)),
      lng: Number((node.lng - 0.008).toFixed(4)),
      headingDeg: 230,
      speedKmh: vDeadZone ? 21 : 49,
      engineTempC: vRisk >= 65 ? 93.8 : 85.4,
      roadRoughnessIri: vDeadZone ? 5.2 : 2.6,
      networkPingMs: vDeadZone ? 690 : 34,
      delayRiskPct: vRisk,
      slaSurvivalPct: Math.max(18, Math.min(96, 105 - vRisk)),
      anomalyFlags: [
        ...(vDeadZone ? ['RF_SHADOW'] : []),
        ...(vRisk >= 65 ? ['INJECTED_RISK'] : []),
      ],
      etaMinutes: 38,
      baselineEtaMinutes: 24,
      status: vDeadZone ? 'DEAD_ZONE' : vRisk >= 65 ? 'DELAYED' : 'EN_ROUTE',
      inDeadZone: vDeadZone,
      offlineSinceSec: vDeadZone ? 180 : 0,
      batteryOrFuelPct: 74,
      cargoTempC: vCat === 'CRITICAL_MEDICAL' || vCat === 'COLD_CHAIN_PERISHABLE' ? 5.9 : null,
      targetTempC: vCat === 'CRITICAL_MEDICAL' || vCat === 'COLD_CHAIN_PERISHABLE' ? 4.0 : null,
      signalDbm: vDeadZone ? -115 : -81,
      lastSyncChannel: vDeadZone ? 'CACHED_IDB' : '4G/LTE',
      lastHeartbeatIso: new Date().toISOString(),
      routeWaypoints: ['BLR', 'BID', 'RMG', 'CPT', 'MDR', 'MDY'],
      alternateWaypoints: ['MDR', 'MLV', 'BNR', 'MDY'],
      proposal: {
        id: `PROP-${cleanId}`,
        title: 'Priority Bypass + Acoustic Beacon Handshake',
        type: 'REROUTE_NH948',
        summary: `Custom injected unit ${cleanId} at ${node.shortLabel}. Reroute via NH-948 Kanakapura & sync via PESCE relay.`,
        etaDeltaMin: -13,
        riskReductionPct: 35,
        alternateRouteLabel: 'NH-948 via Kanakapura',
        confidence: 90,
        status: 'PENDING',
      },
      fallbackOptions: [
        {
          rank: 1,
          id: `FB-${cleanId}-NH948`,
          corridorName: 'NH-948 via Kanakapura',
          routeLabel: 'Kanakapura → Malavalli → Bannur → Mandya',
          waypoints: ['KNK', 'MLV', 'BNR', 'MDY'],
          newEtaMinutes: 25,
          fuelDeltaLiters: 2.3,
          slaSurvivalPct: 91,
          riskScore: 24,
          summary: 'Ranked #1 resilient southern bypass corridor.',
        },
      ],
      telemetryHistory: [
        { tsLabel: '-6m', speedKmh: 52, engineTempC: 84.8, roadRoughnessIri: 2.3, networkPingMs: 28 },
        { tsLabel: '-4m', speedKmh: 44, engineTempC: 88.2, roadRoughnessIri: 3.1, networkPingMs: 90 },
        { tsLabel: '-2m', speedKmh: 31, engineTempC: 91.5, roadRoughnessIri: 4.4, networkPingMs: 320 },
        { tsLabel: 'NOW', speedKmh: vDeadZone ? 21 : 49, engineTempC: vRisk >= 65 ? 93.8 : 85.4, roadRoughnessIri: vDeadZone ? 5.2 : 2.6, networkPingMs: vDeadZone ? 690 : 34 },
      ],
      notes: 'Custom vehicle injected via VajraOps tactical console.',
    };
    onImportVehicles([vehicle], 'JSON');
    onClose();
  };

  const handleInjectHazard = (e: React.FormEvent) => {
    e.preventDefault();
    const node = CORRIDOR_NODES.find((n) => n.id === hNodeId) ?? CORRIDOR_NODES[8];
    const hazard: CorridorHazard = {
      id: `HZ-${node.id}-${Date.now().toString().slice(-4)}`,
      title: hTitle.trim() || `${node.shortLabel} Incident`,
      type: hType,
      severity: hSeverity,
      corridor: node.highway.split(' ')[0],
      nodeId: node.id,
      lat: node.lat,
      lng: node.lng,
      radiusKm: hRadius,
      active: true,
      description: `Injected ${hType.toLowerCase().replace('_', ' ')} near ${node.name}. Automatic risk recalculation applied.`,
      detectedAtIso: new Date().toISOString(),
    };
    onInjectHazard(hazard);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-700/80 bg-[#0b1220] shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <h3 className="font-display text-sm font-bold tracking-wide text-white">
            CORRIDOR MANIFEST IMPORT & TACTICAL INJECTION
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Modal Tabs */}
        <div className="flex border-b border-slate-800 bg-slate-950/60 px-5 pt-2 gap-2">
          {(
            [
              { id: 'import', label: 'CSV / JSON Import', icon: FileUp },
              { id: 'vehicle', label: 'Inject Custom Vehicle', icon: Truck },
              { id: 'hazard', label: 'Inject Corridor Hazard', icon: AlertTriangle },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition cursor-pointer ${
                  tab === item.id
                    ? 'border-cyan-400 text-cyan-300'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        <div className="p-5">
          {tab === 'import' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-slate-400">
                  Paste CSV or JSON fleet rows, or load a local `.csv`/`.json` file:
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setRawManifest(SAMPLE_FLEET_CSV);
                      setErrorMsg(null);
                    }}
                    className="rounded border border-slate-700 bg-slate-800/80 hover:bg-slate-800 px-2 py-1 text-[11px] text-cyan-300 cursor-pointer"
                  >
                    Sample CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRawManifest(SAMPLE_FLEET_JSON);
                      setErrorMsg(null);
                    }}
                    className="rounded border border-slate-700 bg-slate-800/80 hover:bg-slate-800 px-2 py-1 text-[11px] text-cyan-300 cursor-pointer"
                  >
                    Sample JSON
                  </button>
                  <label className="rounded border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 px-2 py-1 text-[11px] text-cyan-200 cursor-pointer">
                    Upload File
                    <input
                      type="file"
                      accept=".csv,.json,.txt"
                      onChange={handleFileUpload}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              <textarea
                rows={8}
                value={rawManifest}
                onChange={(e) => setRawManifest(e.target.value)}
                className="w-full rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono-tech text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
              />

              {errorMsg && (
                <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300">
                  {errorMsg}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleExportManifest('CSV')}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 px-2.5 py-1.5 text-[11px] text-slate-200 cursor-pointer"
                  >
                    <Download className="h-3 w-3 text-cyan-400" />
                    <span>Export Live CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportManifest('JSON')}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 px-2.5 py-1.5 text-[11px] text-slate-200 cursor-pointer"
                  >
                    <Download className="h-3 w-3 text-violet-400" />
                    <span>Export Live JSON</span>
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleImportSubmit}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 px-4 py-1.5 text-xs font-semibold text-slate-950 cursor-pointer"
                  >
                    <PlusCircle className="h-3.5 w-3.5" />
                    <span>Import Into Fleet & DuckDB</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === 'vehicle' && (
            <form onSubmit={handleInjectVehicle} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block text-xs">
                  <span className="text-slate-400">Unit Callsign ID</span>
                  <input
                    value={vId}
                    onChange={(e) => setVId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 font-mono-tech text-slate-100"
                    required
                  />
                </label>
                <label className="block text-xs">
                  <span className="text-slate-400">Cargo Description</span>
                  <input
                    value={vCargo}
                    onChange={(e) => setVCargo(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 text-slate-100"
                    required
                  />
                </label>
                <label className="block text-xs">
                  <span className="text-slate-400">Cargo Category</span>
                  <select
                    value={vCat}
                    onChange={(e) => setVCat(e.target.value as CargoPriority)}
                    className="mt-1 w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 text-slate-100"
                  >
                    <option value="CRITICAL_MEDICAL">Critical Medical</option>
                    <option value="COLD_CHAIN_PERISHABLE">Cold-Chain Perishable</option>
                    <option value="PRIORITY_EXPRESS">Priority Express</option>
                    <option value="RELIEF_SUPPLY">Relief Supply</option>
                    <option value="INFRA_RELAY">Infra / Relay Van</option>
                  </select>
                </label>
                <label className="block text-xs">
                  <span className="text-slate-400">Corridor</span>
                  <select
                    value={vCorridor}
                    onChange={(e) => setVCorridor(e.target.value as Vehicle['corridor'])}
                    className="mt-1 w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 text-slate-100"
                  >
                    <option value="NH-275">NH-275 (BLR–Mandya–MYS)</option>
                    <option value="NH-948">NH-948 (Kanakapura–Malavalli)</option>
                    <option value="NH-75">NH-75 (Kunigal–Hassan)</option>
                    <option value="SH-17A">SH-17A (Mandya–Nagamangala)</option>
                  </select>
                </label>
                <label className="block text-xs">
                  <span className="text-slate-400">Spawn Sector Node</span>
                  <select
                    value={vNodeId}
                    onChange={(e) => setVNodeId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 text-slate-100"
                  >
                    {CORRIDOR_NODES.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.shortLabel} ({n.highway})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-xs">
                  <span className="text-slate-400">Initial Delay Risk ({vRisk}%)</span>
                  <input
                    type="range"
                    min={10}
                    max={98}
                    value={vRisk}
                    onChange={(e) => setVRisk(Number(e.target.value))}
                    className="mt-2 w-full accent-cyan-400"
                  />
                </label>
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={vDeadZone}
                  onChange={(e) => setVDeadZone(e.target.checked)}
                  className="accent-amber-400"
                />
                <span>Spawn inside RF Dead-Zone (Cached IndexedDB mode)</span>
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-cyan-500 hover:bg-cyan-400 px-4 py-1.5 text-xs font-semibold text-slate-950 cursor-pointer"
                >
                  Spawn Tactical Unit
                </button>
              </div>
            </form>
          )}

          {tab === 'hazard' && (
            <form onSubmit={handleInjectHazard} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block text-xs sm:col-span-2">
                  <span className="text-slate-400">Hazard Title</span>
                  <input
                    value={hTitle}
                    onChange={(e) => setHTitle(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 text-slate-100"
                    required
                  />
                </label>
                <label className="block text-xs">
                  <span className="text-slate-400">Hazard Type</span>
                  <select
                    value={hType}
                    onChange={(e) => setHType(e.target.value as HazardType)}
                    className="mt-1 w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 text-slate-100"
                  >
                    <option value="LANDSLIDE">Landslide / Blockage</option>
                    <option value="FLASH_FLOOD">Flash Flood</option>
                    <option value="TOWER_OUTAGE">Cell Tower Outage</option>
                    <option value="BRIDGE_BOTTLENECK">Bridge Bottleneck</option>
                    <option value="POWER_GRID_DROP">Substation Grid Drop</option>
                  </select>
                </label>
                <label className="block text-xs">
                  <span className="text-slate-400">Severity</span>
                  <select
                    value={hSeverity}
                    onChange={(e) => setHSeverity(e.target.value as HazardSeverity)}
                    className="mt-1 w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 text-slate-100"
                  >
                    <option value="CRITICAL">CRITICAL</option>
                    <option value="HIGH">HIGH</option>
                    <option value="MODERATE">MODERATE</option>
                  </select>
                </label>
                <label className="block text-xs">
                  <span className="text-slate-400">Corridor Node</span>
                  <select
                    value={hNodeId}
                    onChange={(e) => setHNodeId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 text-slate-100"
                  >
                    {CORRIDOR_NODES.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.shortLabel} ({n.highway})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-xs">
                  <span className="text-slate-400">Impact Radius ({hRadius} km)</span>
                  <input
                    type="range"
                    min={2}
                    max={18}
                    value={hRadius}
                    onChange={(e) => setHRadius(Number(e.target.value))}
                    className="mt-2 w-full accent-red-500"
                  />
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-red-500 hover:bg-red-400 px-4 py-1.5 text-xs font-semibold text-white cursor-pointer"
                >
                  Inject Corridor Hazard
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
