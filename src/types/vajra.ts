export type UserRole =
  | 'Command Dispatcher'
  | 'Field Driver / Convoy'
  | 'Checkpoint Relay';

export type WorkspaceTab =
  | 'command-map'
  | 'driver-sync'
  | 'vajra-acoustic'
  | 'replay-audit';

export type FleetFilter = 'all' | 'at-risk' | 'offline';

export type CargoPriority =
  | 'CRITICAL_MEDICAL'
  | 'COLD_CHAIN_PERISHABLE'
  | 'PRIORITY_EXPRESS'
  | 'RELIEF_SUPPLY'
  | 'INFRA_RELAY';

export type VehicleStatus =
  | 'EN_ROUTE'
  | 'DELAYED'
  | 'DEAD_ZONE'
  | 'REROUTED'
  | 'CHECKPOINT_HOLD'
  | 'DELIVERED';

export type ProposalType =
  | 'REROUTE_NH948'
  | 'ACOUSTIC_RELAY'
  | 'COLD_CHAIN_BOOST'
  | 'CONVOY_ESCORT'
  | 'CHECKPOINT_HOLD';

export interface TelemetrySample {
  tsLabel: string;
  speedKmh: number;
  engineTempC: number;
  roadRoughnessIri: number;
  networkPingMs: number;
}

export interface FallbackCorridorOption {
  rank: number;
  id: string;
  corridorName: string;
  routeLabel: string;
  waypoints: string[];
  newEtaMinutes: number;
  fuelDeltaLiters: number;
  slaSurvivalPct: number;
  riskScore: number;
  summary: string;
}

export interface DispatchProposal {
  id: string;
  title: string;
  type: ProposalType;
  summary: string;
  etaDeltaMin: number;
  riskReductionPct: number;
  alternateRouteLabel: string;
  confidence: number;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
}

export interface Vehicle {
  id: string;
  callsign: string;
  cargoName: string;
  cargoCategory: CargoPriority;
  driverName: string;
  driverPhone: string;
  corridor: 'NH-275' | 'NH-948' | 'NH-75' | 'SH-17A';
  origin: string;
  destination: string;
  currentNode: string;
  lat: number;
  lng: number;
  headingDeg: number;
  speedKmh: number;
  engineTempC: number;
  roadRoughnessIri: number;
  networkPingMs: number;
  delayRiskPct: number;
  slaSurvivalPct: number;
  anomalyFlags: string[];
  etaMinutes: number;
  baselineEtaMinutes: number;
  status: VehicleStatus;
  inDeadZone: boolean;
  offlineSinceSec: number;
  batteryOrFuelPct: number;
  cargoTempC: number | null;
  targetTempC: number | null;
  signalDbm: number;
  lastSyncChannel: '4G/LTE' | 'MESH_LORA' | 'VAJRA_ACOUSTIC' | 'CACHED_IDB';
  lastHeartbeatIso: string;
  routeWaypoints: string[];
  alternateWaypoints?: string[];
  proposal: DispatchProposal | null;
  fallbackOptions: FallbackCorridorOption[];
  telemetryHistory: TelemetrySample[];
  rerouteToken?: string;
  tokenAcknowledged?: boolean;
  notes: string;
}

export type HazardSeverity = 'CRITICAL' | 'HIGH' | 'MODERATE';
export type HazardType =
  | 'LANDSLIDE'
  | 'FLASH_FLOOD'
  | 'TOWER_OUTAGE'
  | 'BRIDGE_BOTTLENECK'
  | 'POWER_GRID_DROP';

export interface CorridorHazard {
  id: string;
  title: string;
  type: HazardType;
  severity: HazardSeverity;
  corridor: string;
  nodeId: string;
  lat: number;
  lng: number;
  radiusKm: number;
  active: boolean;
  description: string;
  detectedAtIso: string;
}

export interface CorridorNode {
  id: string;
  name: string;
  shortLabel: string;
  lat: number;
  lng: number;
  kind: 'HUB' | 'CHECKPOINT' | 'TOWER' | 'JUNCTION';
  highway: string;
  hasRelayNode: boolean;
}

export interface CorridorEdge {
  from: string;
  to: string;
  highway: 'NH-275' | 'NH-948' | 'NH-75' | 'SH-17A';
  distanceKm: number;
}

export interface DeadZonePolygon {
  id: string;
  name: string;
  reason: string;
  points: Array<{ lat: number; lng: number }>;
}

export interface SyncMutation {
  id: string;
  timestampIso: string;
  actorRole: UserRole;
  vehicleId: string;
  actionType:
    | 'STATUS_UPDATE'
    | 'PROPOSAL_APPROVED'
    | 'PROPOSAL_REJECTED'
    | 'HAZARD_INJECTED'
    | 'CHECKPOINT_SCAN'
    | 'ACOUSTIC_BEACON'
    | 'FLEET_IMPORT'
    | 'FLEET_FALLBACK_ROUTING'
    | 'TOKEN_ACK';
  summary: string;
  localPayload: Record<string, unknown>;
  serverPayload: Record<string, unknown> | null;
  syncState: 'PENDING_LOCAL' | 'SYNCED' | 'CONFLICT';
  conflictResolution?: 'LOCAL_WINS' | 'SERVER_WINS' | 'MERGED';
  sizeBytes: number;
}

export interface AuditEvent {
  id: string;
  tick: number;
  timestampIso: string;
  category:
    | 'DISPATCH'
    | 'TELEMETRY'
    | 'ACOUSTIC'
    | 'SYNC'
    | 'HAZARD'
    | 'SERIAL'
    | 'SYSTEM';
  severity: 'INFO' | 'WARN' | 'CRITICAL';
  vehicleId?: string;
  actor: string;
  message: string;
  metadata?: Record<string, unknown>;
}

export interface TimelineSnapshot {
  tick: number;
  label: string;
  timestampIso: string;
  category?: AuditEvent['category'];
  highlightVehicleId?: string;
  vehicles: Array<{
    id: string;
    lat: number;
    lng: number;
    delayRiskPct: number;
    status: VehicleStatus;
    inDeadZone: boolean;
    speedKmh: number;
    cargoTempC: number | null;
  }>;
  activeHazardCount: number;
  avgRiskPct: number;
  note: string;
}

export interface AcousticPacket {
  id: string;
  direction: 'TX' | 'RX';
  timestampIso: string;
  mode: 'AUDIBLE_DEMO' | 'ULTRASONIC_18K';
  vehicleId: string;
  code: string;
  payloadHex: string;
  decodedText: string;
  crcValid: boolean;
  snrDb: number;
  durationMs: number;
}

export interface TelemetryHealth {
  networkOnline: boolean;
  deadZoneActive: boolean;
  swStatus: 'ACTIVE' | 'REGISTERING' | 'UNSUPPORTED' | 'SIMULATED_CACHE';
  duckdbStatus: 'READY_WASM' | 'INITIALIZING' | 'FALLBACK_SQL';
  duckdbEngineLabel: string;
  latencyMs: number;
  bandwidthMbps: number;
  cacheEntries: number;
}

export interface DuckDbFleetAnalyticsRow {
  id: string;
  callsign: string;
  corridor: string;
  computed_risk_score: number;
  sla_survival_pct: number;
  anomaly_flags: string;
  speed_kmh: number;
  engine_temp_c: number;
  road_roughness_iri: number;
  network_ping_ms: number;
}
