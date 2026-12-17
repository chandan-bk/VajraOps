import type { CargoPriority, Vehicle, VehicleStatus } from '../types/vajra';

export const SAMPLE_FLEET_CSV = `id,callsign,cargoName,cargoCategory,driverName,corridor,origin,destination,lat,lng,speedKmh,delayRiskPct,etaMinutes,cargoTempC,inDeadZone
VO-131,VO-131 Dialysis Kit,Renal Dialysis Fluids,CRITICAL_MEDICAL,Manjunath R.,NH-275,Bengaluru,Mandya · PESCE,12.692,77.245,48,62,41,4.2,false
VO-148,VO-148 Cold Milk,Nandini Chilled Tanker,COLD_CHAIN_PERISHABLE,Prakash K.,NH-948,Malavalli,Mysuru,12.361,76.968,38,71,36,5.6,true`;

export const SAMPLE_FLEET_JSON = JSON.stringify(
  [
    {
      id: 'VO-155',
      callsign: 'VO-155 Solar Microgrid',
      cargoName: 'PESCE Relay Battery Packs',
      cargoCategory: 'INFRA_RELAY',
      driverName: 'Sharath Gowda',
      corridor: 'NH-275',
      origin: 'Bidadi',
      destination: 'Mandya · PESCE',
      lat: 12.741,
      lng: 77.311,
      speedKmh: 54,
      delayRiskPct: 33,
      etaMinutes: 49,
      cargoTempC: null,
      inDeadZone: false,
    },
  ],
  null,
  2
);

function mapCategory(raw?: string): CargoPriority {
  const up = (raw ?? '').toUpperCase();
  if (up.includes('MED')) return 'CRITICAL_MEDICAL';
  if (up.includes('COLD') || up.includes('PERISH')) return 'COLD_CHAIN_PERISHABLE';
  if (up.includes('RELAY') || up.includes('INFRA')) return 'INFRA_RELAY';
  if (up.includes('RELIEF')) return 'RELIEF_SUPPLY';
  return 'PRIORITY_EXPRESS';
}

export function parseImportedFleet(rawText: string): {
  vehicles: Vehicle[];
  format: 'JSON' | 'CSV';
} {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error('Paste CSV or JSON fleet manifest data first.');
  }

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed);
    const items: Array<Record<string, unknown>> = Array.isArray(parsed) ? parsed : [parsed];
    const vehicles = items.map((item, idx) => normalizeImportedRecord(item, idx));
    return { vehicles, format: 'JSON' };
  }

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    throw new Error('CSV requires a header row and at least one vehicle row.');
  }

  const headers = lines[0].split(',').map((h) => h.trim());
  const vehicles: Vehicle[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',').map((c) => c.trim());
    const record: Record<string, unknown> = {};
    headers.forEach((h, colIdx) => {
      record[h] = cols[colIdx] ?? '';
    });
    vehicles.push(normalizeImportedRecord(record, i - 1));
  }

  return { vehicles, format: 'CSV' };
}

function normalizeImportedRecord(rec: Record<string, unknown>, index: number): Vehicle {
  const id = String(rec.id || `VO-${200 + index}`).toUpperCase();
  const corridorRaw = String(rec.corridor || 'NH-275');
  const corridor: Vehicle['corridor'] =
    corridorRaw === 'NH-948' || corridorRaw === 'NH-75' || corridorRaw === 'SH-17A'
      ? corridorRaw
      : 'NH-275';

  const delayRiskPct = Math.min(99, Math.max(5, Number(rec.delayRiskPct ?? 45) || 45));
  const inDeadZone =
    rec.inDeadZone === true || String(rec.inDeadZone).toLowerCase() === 'true';
  const status: VehicleStatus = inDeadZone
    ? 'DEAD_ZONE'
    : delayRiskPct >= 70
      ? 'DELAYED'
      : 'EN_ROUTE';

  const lat = Number(rec.lat) || 12.56;
  const lng = Number(rec.lng) || 76.95;
  const etaMinutes = Number(rec.etaMinutes) || 40;
  const cargoTemp =
    rec.cargoTempC === '' || rec.cargoTempC === null || rec.cargoTempC === undefined
      ? null
      : Number(rec.cargoTempC);

  const speedKmh = Number(rec.speedKmh) || 42;
  const slaSurvivalPct = Math.max(15, Math.min(98, 105 - delayRiskPct));

  return {
    id,
    callsign: String(rec.callsign || `${id} Imported Unit`),
    cargoName: String(rec.cargoName || 'Corridor Priority Payload'),
    cargoCategory: mapCategory(String(rec.cargoCategory || '')),
    driverName: String(rec.driverName || 'Assigned Driver'),
    driverPhone: '+91 98000-00100',
    corridor,
    origin: String(rec.origin || 'Bengaluru'),
    destination: String(rec.destination || 'Mandya · PESCE'),
    currentNode: corridor === 'NH-75' ? 'CRP' : corridor === 'NH-948' ? 'MLV' : 'MDR',
    lat,
    lng,
    headingDeg: 235,
    speedKmh,
    engineTempC: delayRiskPct >= 65 ? 93.4 : 85.2,
    roadRoughnessIri: inDeadZone ? 5.1 : 2.7,
    networkPingMs: inDeadZone ? 640 : 38,
    delayRiskPct,
    slaSurvivalPct,
    anomalyFlags: [
      ...(inDeadZone ? ['RF_SHADOW'] : []),
      ...(delayRiskPct >= 65 ? ['DELAY_ESCALATION'] : []),
    ],
    etaMinutes,
    baselineEtaMinutes: Math.max(15, etaMinutes - 10),
    status,
    inDeadZone,
    offlineSinceSec: inDeadZone ? 120 : 0,
    batteryOrFuelPct: 78,
    cargoTempC: Number.isNaN(cargoTemp as number) ? null : cargoTemp,
    targetTempC: cargoTemp !== null ? 4.0 : null,
    signalDbm: inDeadZone ? -116 : -82,
    lastSyncChannel: inDeadZone ? 'CACHED_IDB' : '4G/LTE',
    lastHeartbeatIso: new Date().toISOString(),
    routeWaypoints:
      corridor === 'NH-948'
        ? ['BLR', 'KNK', 'MLV', 'BNR', 'MYS']
        : corridor === 'NH-75'
          ? ['BLR', 'KGL', 'CRP', 'HSN']
          : ['BLR', 'BID', 'RMG', 'CPT', 'MDR', 'MDY', 'SRP', 'MYS'],
    alternateWaypoints: ['MDR', 'MLV', 'BNR', 'MDY'],
    proposal:
      delayRiskPct >= 60
        ? {
            id: `PROP-${id}`,
            title: 'Dynamic Corridor Bypass + Telemetry Priority',
            type: 'REROUTE_NH948',
            summary: `Imported convoy ${id} flagged at ${delayRiskPct}% risk; reroute onto NH-948 Kanakapura bypass.`,
            etaDeltaMin: -12,
            riskReductionPct: 32,
            alternateRouteLabel: 'NH-948 via Kanakapura',
            confidence: 87,
            status: 'PENDING',
          }
        : null,
    fallbackOptions: [
      {
        rank: 1,
        id: `FB-${id}-NH948`,
        corridorName: 'NH-948 via Kanakapura',
        routeLabel: 'Kanakapura → Malavalli → Bannur → Mandya',
        waypoints: ['KNK', 'MLV', 'BNR', 'MDY'],
        newEtaMinutes: Math.max(18, etaMinutes - 12),
        fuelDeltaLiters: 2.1,
        slaSurvivalPct: 90,
        riskScore: 26,
        summary: 'Ranked #1 resilient corridor bypass.',
      },
    ],
    telemetryHistory: [
      { tsLabel: '-6m', speedKmh: speedKmh + 8, engineTempC: 84.5, roadRoughnessIri: 2.4, networkPingMs: 32 },
      { tsLabel: '-4m', speedKmh: speedKmh + 4, engineTempC: 87.2, roadRoughnessIri: 3.1, networkPingMs: 65 },
      { tsLabel: '-2m', speedKmh: speedKmh + 1, engineTempC: 90.1, roadRoughnessIri: 3.8, networkPingMs: 140 },
      { tsLabel: 'NOW', speedKmh, engineTempC: delayRiskPct >= 65 ? 93.4 : 85.2, roadRoughnessIri: inDeadZone ? 5.1 : 2.7, networkPingMs: inDeadZone ? 640 : 38 },
    ],
    notes: 'Imported into live VajraOps corridor manifest.',
  };
}
