import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Clock,
  Compass,
  Radio,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import { CommandMapView } from './components/CommandMapView';
import {
  DriverOfflineSyncView,
  type DriverSimAction,
} from './components/DriverOfflineSyncView';
import { ImportInjectModal } from './components/ImportInjectModal';
import { ReplayAuditView } from './components/ReplayAuditView';
import { RiskQueuePanel } from './components/RiskQueuePanel';
import { RouteComparisonModal } from './components/RouteComparisonModal';
import { TopHeader } from './components/TopHeader';
import { VajraAcousticView } from './components/VajraAcousticView';
import {
  CORRIDOR_NODES,
  createSeedAuditLog,
  createSeedHazards,
  createSeedMutations,
  createSeedTimeline,
  createSeedVehicles,
} from './data/corridorSeed';
import { vajraDuckDb } from './lib/duckdbEngine';
import type { ParsedSerialTelemetry } from './lib/webSerialBridge';
import {
  clearAllIDB,
  loadAuditFromIDB,
  loadMetaFromIDB,
  loadMutationsFromIDB,
  loadSnapshotFromIDB,
  replaceAuditInIDB,
  replaceMutationsInIDB,
  saveMetaToIDB,
  saveSnapshotToIDB,
} from './lib/indexedDb';
import type {
  AcousticPacket,
  AuditEvent,
  CorridorHazard,
  FallbackCorridorOption,
  FleetFilter,
  SyncMutation,
  TelemetryHealth,
  TimelineSnapshot,
  UserRole,
  Vehicle,
  VehicleStatus,
  WorkspaceTab,
} from './types/vajra';

const WORKSPACE_TABS: Array<{
  id: WorkspaceTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'command-map', label: 'Command & Map', icon: Compass },
  { id: 'driver-sync', label: 'Driver & Offline Sync', icon: Smartphone },
  { id: 'vajra-acoustic', label: 'VajraAcoustic (Sound Modem)', icon: Radio },
  { id: 'replay-audit', label: 'Replay & Audit Log', icon: Clock },
];

export function App() {
  const [vehicles, setVehicles] = useState<Vehicle[]>(() => createSeedVehicles());
  const [hazards, setHazards] = useState<CorridorHazard[]>(() => createSeedHazards());
  const [mutations, setMutations] = useState<SyncMutation[]>(() => createSeedMutations());
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>(() => createSeedAuditLog());
  const [timeline, setTimeline] = useState<TimelineSnapshot[]>(() =>
    createSeedTimeline(createSeedVehicles())
  );
  const [acousticPackets, setAcousticPackets] = useState<AcousticPacket[]>([]);

  const [role, setRole] = useState<UserRole>('Command Dispatcher');
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('command-map');
  const [fleetFilter, setFleetFilter] = useState<FleetFilter>('all');
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>('VO-082');

  const [simRunning, setSimRunning] = useState<boolean>(true);
  const [disruptionStep, setDisruptionStep] = useState<number>(0);
  const [importModalOpen, setImportModalOpen] = useState<boolean>(false);
  const [comparisonModalOpen, setComparisonModalOpen] = useState<boolean>(false);
  const [acousticDraft, setAcousticDraft] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [autoSyncOnReconnect, setAutoSyncOnReconnect] = useState<boolean>(true);
  const [lastSyncedAtIso, setLastSyncedAtIso] = useState<string | null>(null);
  const [idbHydrated, setIdbHydrated] = useState<boolean>(false);
  const wasOfflineRef = useRef<boolean>(false);

  const [health, setHealth] = useState<TelemetryHealth>({
    networkOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
    deadZoneActive: false,
    swStatus: 'REGISTERING',
    duckdbStatus: 'INITIALIZING',
    duckdbEngineLabel: 'DUCKDB: INIT',
    latencyMs: 18,
    bandwidthMbps: 16.4,
    cacheEntries: 12,
  });

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3600);
    return () => window.clearTimeout(t);
  }, [toast]);

  const appendAudit = useCallback(
    (
      category: AuditEvent['category'],
      severity: AuditEvent['severity'],
      actor: string,
      message: string,
      vehicleId?: string
    ) => {
      setAuditEvents((prev) => {
        const nextTick = (prev[0]?.tick ?? prev.length) + 1;
        const entry: AuditEvent = {
          id: `AUD-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 90)}`,
          tick: nextTick,
          timestampIso: new Date().toISOString(),
          category,
          severity,
          vehicleId,
          actor,
          message,
        };
        const updated = [entry, ...prev].slice(0, 200);
        replaceAuditInIDB(updated);
        return updated;
      });
    },
    []
  );

  const pushTimelineSnapshot = useCallback(
    (
      label: string,
      note: string,
      snapshotVehicles: Vehicle[],
      activeHazardCount: number,
      category?: AuditEvent['category'],
      highlightVehicleId?: string
    ) => {
      setTimeline((prev) => {
        const nextTick = (prev[prev.length - 1]?.tick ?? prev.length - 1) + 1;
        const avgRiskPct = Math.round(
          snapshotVehicles.reduce((acc, u) => acc + u.delayRiskPct, 0) /
            Math.max(1, snapshotVehicles.length)
        );
        const snap: TimelineSnapshot = {
          tick: nextTick,
          label,
          timestampIso: new Date().toISOString(),
          category,
          highlightVehicleId,
          vehicles: snapshotVehicles.map((u) => ({
            id: u.id,
            lat: u.lat,
            lng: u.lng,
            delayRiskPct: u.delayRiskPct,
            status: u.status,
            inDeadZone: u.inDeadZone,
            speedKmh: u.speedKmh,
            cargoTempC: u.cargoTempC,
          })),
          activeHazardCount,
          avgRiskPct,
          note,
        };
        return [...prev, snap].slice(-16);
      });
    },
    []
  );

  const recordMutation = useCallback(
    (
      vehicleId: string,
      actionType: SyncMutation['actionType'],
      summary: string,
      localPayload: Record<string, unknown>,
      serverPayload: Record<string, unknown> | null = null,
      forcePending = false
    ) => {
      const offline = !health.networkOnline || health.deadZoneActive || forcePending;
      const mut: SyncMutation = {
        id: `MUT-${Date.now().toString().slice(-5)}`,
        timestampIso: new Date().toISOString(),
        actorRole: role,
        vehicleId,
        actionType,
        summary,
        localPayload,
        serverPayload,
        syncState: offline ? 'PENDING_LOCAL' : 'SYNCED',
        sizeBytes: JSON.stringify(localPayload).length + 140,
      };
      setMutations((prev) => {
        const next = [mut, ...prev];
        replaceMutationsInIDB(next);
        return next;
      });
    },
    [health.networkOnline, health.deadZoneActive, role]
  );

  // Boot: Service Worker, Online/Offline listeners, DuckDB-Wasm, IndexedDB Hydration
  useEffect(() => {
    let mounted = true;

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .register('/sw.js')
        .then(() => {
          if (mounted) {
            setHealth((h) => ({ ...h, swStatus: 'ACTIVE' }));
          }
        })
        .catch(() => {
          if (mounted) {
            setHealth((h) => ({ ...h, swStatus: 'SIMULATED_CACHE' }));
          }
        });
    } else {
      setHealth((h) => ({ ...h, swStatus: 'UNSUPPORTED' }));
    }

    const onOnline = () => setHealth((h) => ({ ...h, networkOnline: true }));
    const onOffline = () => setHealth((h) => ({ ...h, networkOnline: false }));
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    vajraDuckDb.init().then((mode) => {
      if (!mounted) return;
      setHealth((h) => ({
        ...h,
        duckdbStatus: mode === 'DUCKDB_WASM' ? 'READY_WASM' : 'FALLBACK_SQL',
        duckdbEngineLabel:
          mode === 'DUCKDB_WASM' ? 'DUCKDB-WASM READY' : 'LOCAL SQL ENGINE',
      }));
    });

    // Hydrate saved state from IndexedDB if present (survives page reloads & offline restarts)
    Promise.all([
      loadSnapshotFromIDB(),
      loadMutationsFromIDB(),
      loadAuditFromIDB(),
      loadMetaFromIDB(),
    ]).then(([snap, savedMuts, savedAudit, savedMeta]) => {
      if (!mounted) return;
      if (snap && snap.vehicles?.length > 0) {
        setVehicles(snap.vehicles);
        if (snap.hazards?.length > 0) setHazards(snap.hazards);
      }
      if (savedMuts && savedMuts.length > 0) {
        setMutations(savedMuts);
      }
      if (savedAudit && savedAudit.length > 0) {
        setAuditEvents(savedAudit);
      }
      if (savedMeta) {
        setDisruptionStep(savedMeta.disruptionStep ?? 0);
        if (savedMeta.selectedVehicleId) setSelectedVehicleId(savedMeta.selectedVehicleId);
        setAutoSyncOnReconnect(savedMeta.autoSyncOnReconnect ?? true);
        setLastSyncedAtIso(savedMeta.lastSyncedAtIso ?? null);
        if (savedMeta.deadZoneActive) {
          wasOfflineRef.current = true;
          setHealth((h) => ({
            ...h,
            deadZoneActive: true,
            latencyMs: 910,
            bandwidthMbps: 0.01,
          }));
        }
      }
      setIdbHydrated(true);
    });

    return () => {
      mounted = false;
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Persist to IndexedDB + Sync DuckDB tables whenever core state updates (after IDB hydration)
  useEffect(() => {
    if (!idbHydrated) return;
    saveSnapshotToIDB({
      id: 'corridor_live',
      vehicles,
      hazards,
      updatedAtIso: new Date().toISOString(),
    });
    saveMetaToIDB({
      id: 'corridor_meta',
      deadZoneActive: health.deadZoneActive,
      disruptionStep,
      selectedVehicleId,
      autoSyncOnReconnect,
      lastSyncedAtIso,
    });
    replaceAuditInIDB(auditEvents);
    vajraDuckDb.syncTables({
      fleet: vehicles,
      hazards,
      audit_events: auditEvents,
      sync_mutations: mutations,
    });
  }, [
    idbHydrated,
    vehicles,
    hazards,
    auditEvents,
    mutations,
    health.deadZoneActive,
    disruptionStep,
    selectedVehicleId,
    autoSyncOnReconnect,
    lastSyncedAtIso,
  ]);

  // Live Corridor Simulation Tick
  useEffect(() => {
    if (!simRunning) return;
    const interval = window.setInterval(() => {
      setVehicles((prev) =>
        prev.map((v) => {
          if (v.status === 'CHECKPOINT_HOLD' || v.status === 'DELIVERED') return v;
          const stepScale = v.inDeadZone ? 0.0012 : 0.0024;
          const rad = (v.headingDeg * Math.PI) / 180;
          const dLat = Math.cos(rad) * stepScale;
          const dLng = Math.sin(rad) * stepScale;
          const nextLat = Math.max(12.26, Math.min(13.06, Number((v.lat + dLat).toFixed(4))));
          const nextLng = Math.max(76.08, Math.min(77.62, Number((v.lng + dLng).toFixed(4))));
          const bouncedHeading =
            nextLat === 12.26 || nextLat === 13.06 || nextLng === 76.08 || nextLng === 77.62
              ? (v.headingDeg + 180) % 360
              : v.headingDeg;

          return {
            ...v,
            lat: nextLat,
            lng: nextLng,
            headingDeg: bouncedHeading,
            offlineSinceSec: v.inDeadZone ? v.offlineSinceSec + 4 : 0,
            lastHeartbeatIso: v.inDeadZone ? v.lastHeartbeatIso : new Date().toISOString(),
          };
        })
      );

      setHealth((h) => ({
        ...h,
        latencyMs: h.deadZoneActive ? 910 : Math.round(14 + Math.random() * 14),
        bandwidthMbps: h.deadZoneActive
          ? 0.01
          : Number((14.2 + Math.random() * 6.5).toFixed(1)),
      }));
    }, 3500);

    return () => window.clearInterval(interval);
  }, [simRunning]);

  const selectedVehicle = useMemo(
    () => vehicles.find((v) => v.id === selectedVehicleId) ?? vehicles[0],
    [vehicles, selectedVehicleId]
  );

  const pendingSyncCount = useMemo(
    () =>
      mutations.filter((m) => m.syncState === 'PENDING_LOCAL' || m.syncState === 'CONFLICT')
        .length,
    [mutations]
  );

  // Role switch handler
  const handleRoleChange = (nextRole: UserRole) => {
    setRole(nextRole);
    if (nextRole === 'Field Driver / Convoy') {
      setActiveTab('driver-sync');
    } else if (nextRole === 'Checkpoint Relay') {
      setActiveTab('vajra-acoustic');
    } else {
      setActiveTab('command-map');
    }
    appendAudit('SYSTEM', 'INFO', nextRole, `Switched active operational persona to ${nextRole}.`);
    showToast(`Persona active: ${nextRole}`);
  };

  const handleSelectVehicle = (id: string, openComparisonIfAtRisk = false) => {
    setSelectedVehicleId(id);
    if (openComparisonIfAtRisk) {
      setComparisonModalOpen(true);
    }
  };

  // Approve Ranked Fallback Reroute (issues Reroute Token + updates map & Audit Log)
  const handleApproveReroute = (vehicleId: string, option: FallbackCorridorOption) => {
    const target = vehicles.find((v) => v.id === vehicleId);
    if (!target) return;

    const tokenSuffix = Math.random().toString(36).slice(2, 6).toUpperCase();
    const token = `VJR-TK-${vehicleId.replace('-', '')}-${option.corridorName
      .replace(/[^A-Z0-9]/gi, '')
      .slice(0, 6)
      .toUpperCase()}-${tokenSuffix}`;

    const updatedVehicles = vehicles.map((v) => {
      if (v.id !== vehicleId) return v;
      return {
        ...v,
        corridor: option.corridorName.includes('NH-948')
          ? 'NH-948'
          : option.corridorName.includes('SH-17A')
            ? 'SH-17A'
            : v.corridor,
        routeWaypoints: option.waypoints,
        alternateWaypoints: undefined,
        etaMinutes: option.newEtaMinutes,
        delayRiskPct: option.riskScore,
        slaSurvivalPct: option.slaSurvivalPct,
        speedKmh: Math.max(v.speedKmh, 54),
        status: 'REROUTED' as const,
        rerouteToken: token,
        anomalyFlags: v.anomalyFlags.filter((f) => f !== 'SPEED_DROP'),
        cargoTempC:
          v.cargoTempC !== null ? Number((v.cargoTempC - 1.1).toFixed(1)) : null,
        proposal: v.proposal
          ? {
              ...v.proposal,
              status: 'APPROVED' as const,
              alternateRouteLabel: option.routeLabel,
            }
          : null,
      };
    });
    setVehicles(updatedVehicles);
    pushTimelineSnapshot(
      `REROUTE ${vehicleId}`,
      `Approved ${option.corridorName} (${token}) · SLA ${option.slaSurvivalPct}%`,
      updatedVehicles,
      hazards.filter((h) => h.active).length,
      'DISPATCH',
      vehicleId
    );

    recordMutation(
      vehicleId,
      'PROPOSAL_APPROVED',
      `Approved reroute "${option.corridorName}" (${token})`,
      {
        rerouteToken: token,
        corridor: option.corridorName,
        newEtaMinutes: option.newEtaMinutes,
        fuelDeltaLiters: option.fuelDeltaLiters,
        slaSurvivalPct: option.slaSurvivalPct,
      },
      { corridor: target.corridor, etaMinutes: target.etaMinutes, slaSurvivalPct: target.slaSurvivalPct }
    );

    appendAudit(
      'DISPATCH',
      'INFO',
      role,
      `Reroute approved for ${vehicleId} → ${option.corridorName} (Token ${token}, SLA ${option.slaSurvivalPct}%, Fuel ${option.fuelDeltaLiters >= 0 ? '+' : ''}${option.fuelDeltaLiters}L).`,
      vehicleId
    );
    showToast(`Reroute approved for ${vehicleId} · Token ${token}`);
  };

  const handleIgnoreReroute = (vehicleId: string) => {
    appendAudit(
      'DISPATCH',
      'WARN',
      role,
      `Dispatcher ignored fallback route suggestion for ${vehicleId}; continuing current corridor.`,
      vehicleId
    );
    showToast(`Ignored fallback suggestion for ${vehicleId}`);
  };

  const handleExecuteFleetWideFallback = () => {
    const affected = vehicles.filter(
      (v) => v.delayRiskPct >= 60 || v.inDeadZone || v.status === 'DELAYED'
    );
    if (affected.length === 0) {
      showToast('No disrupted or at-risk units currently require fallback routing');
      return;
    }

    const issuedTokens: string[] = [];
    const updatedVehicles = vehicles.map((v) => {
      const isAtRisk = v.delayRiskPct >= 60 || v.inDeadZone || v.status === 'DELAYED';
      if (!isAtRisk) return v;

      const best = v.fallbackOptions[0];
      const token = `VJR-FL-${v.id.replace('-', '')}-${Math.random()
        .toString(36)
        .slice(2, 5)
        .toUpperCase()}`;
      issuedTokens.push(`${v.id}:${token}`);

      return {
        ...v,
        corridor: best?.corridorName.includes('SH-17A') ? ('SH-17A' as const) : ('NH-948' as const),
        routeWaypoints: best?.waypoints ?? v.alternateWaypoints ?? v.routeWaypoints,
        alternateWaypoints: undefined,
        etaMinutes: best?.newEtaMinutes ?? Math.max(20, v.etaMinutes - 14),
        delayRiskPct: best?.riskScore ?? 26,
        slaSurvivalPct: best?.slaSurvivalPct ?? 90,
        speedKmh: Math.max(v.speedKmh, 52),
        status: 'REROUTED' as const,
        rerouteToken: token,
        cargoTempC:
          v.cargoTempC !== null ? Number((v.cargoTempC - 1.0).toFixed(1)) : null,
        proposal: v.proposal ? { ...v.proposal, status: 'APPROVED' as const } : null,
      };
    });
    setVehicles(updatedVehicles);
    pushTimelineSnapshot(
      'FLEET FALLBACK',
      `Batch rerouted ${affected.length} disrupted units onto ranked fallback corridors`,
      updatedVehicles,
      hazards.filter((h) => h.active).length,
      'DISPATCH',
      affected[0]?.id
    );

    recordMutation(
      'FLEET',
      'FLEET_FALLBACK_ROUTING',
      `Executed fleet-wide fallback routing across ${affected.length} disrupted units`,
      { unitCount: affected.length, tokens: issuedTokens },
      null
    );

    appendAudit(
      'DISPATCH',
      'INFO',
      role,
      `Executed Fleet-Wide Fallback Routing across ${affected.length} units (${issuedTokens.join(', ')}).`
    );
    showToast(`Fleet-wide fallback executed for ${affected.length} units`);
  };

  // Approve Proposal (from left panel card)
  const handleApproveProposal = (vehicleId: string) => {
    const target = vehicles.find((v) => v.id === vehicleId);
    if (!target) return;
    if (target.fallbackOptions[0]) {
      handleApproveReroute(vehicleId, target.fallbackOptions[0]);
      return;
    }
    if (!target.proposal) return;
    const prop = target.proposal;
    const token = `VJR-TK-${vehicleId.replace('-', '')}-PR01`;
    setVehicles((prev) =>
      prev.map((v) => {
        if (v.id !== vehicleId || !v.proposal) return v;
        const newRisk = Math.max(12, v.delayRiskPct - v.proposal.riskReductionPct);
        const newEta = Math.max(12, v.etaMinutes + v.proposal.etaDeltaMin);
        return {
          ...v,
          delayRiskPct: newRisk,
          slaSurvivalPct: Math.min(96, v.slaSurvivalPct + 32),
          etaMinutes: newEta,
          status: 'REROUTED',
          rerouteToken: token,
          speedKmh: Math.max(v.speedKmh, 52),
          cargoTempC:
            v.cargoTempC !== null ? Number((v.cargoTempC - 0.9).toFixed(1)) : null,
          proposal: { ...v.proposal, status: 'APPROVED' },
        };
      })
    );
    recordMutation(
      vehicleId,
      'PROPOSAL_APPROVED',
      `Approved "${prop.title}" (${token})`,
      { proposalId: prop.id, rerouteToken: token },
      { status: target.status, delayRiskPct: target.delayRiskPct }
    );
    appendAudit(
      'DISPATCH',
      'INFO',
      role,
      `Approved dispatch proposal for ${vehicleId}: ${prop.alternateRouteLabel} (Token ${token}).`,
      vehicleId
    );
    showToast(`Dispatched ${prop.alternateRouteLabel} · ${token}`);
  };

  const handleToggleVehicleHold = (vehicleId: string) => {
    const target = vehicles.find((v) => v.id === vehicleId);
    if (!target) return;
    const releasing = target.status === 'CHECKPOINT_HOLD';
    setVehicles((prev) =>
      prev.map((v) =>
        v.id === vehicleId
          ? {
              ...v,
              status: releasing ? 'EN_ROUTE' : 'CHECKPOINT_HOLD',
              speedKmh: releasing ? 46 : 0,
            }
          : v
      )
    );
    recordMutation(
      vehicleId,
      'STATUS_UPDATE',
      releasing
        ? `Released ${vehicleId} from checkpoint hold`
        : `Placed ${vehicleId} on tactical checkpoint hold`,
      { status: releasing ? 'EN_ROUTE' : 'CHECKPOINT_HOLD' }
    );
    appendAudit(
      'DISPATCH',
      'INFO',
      role,
      releasing ? `Released hold on ${vehicleId}.` : `Placed ${vehicleId} on checkpoint hold.`,
      vehicleId
    );
    showToast(releasing ? `${vehicleId} released` : `${vehicleId} held at checkpoint`);
  };

  const handleToggleHazard = (hazardId: string) => {
    const hz = hazards.find((h) => h.id === hazardId);
    if (!hz) return;
    const nextActive = !hz.active;
    setHazards((prev) =>
      prev.map((h) => (h.id === hazardId ? { ...h, active: nextActive } : h))
    );
    appendAudit(
      'HAZARD',
      nextActive ? 'CRITICAL' : 'INFO',
      role,
      `${nextActive ? 'Reactivated' : 'Resolved'} corridor hazard: ${hz.title}.`
    );
    showToast(`${nextActive ? 'Reactivated' : 'Cleared'} hazard: ${hz.title}`);
  };

  // Simulate Disruption Quick Action
  const handleSimulateDisruption = () => {
    const nextStep = disruptionStep + 1;
    setDisruptionStep(nextStep);

    const newHazard: CorridorHazard =
      nextStep % 2 === 1
        ? {
            id: `HZ-SIM-${nextStep}`,
            title: `Ramanagara Rockfall & Tower Fade #${nextStep}`,
            type: 'LANDSLIDE',
            severity: 'CRITICAL',
            corridor: 'NH-275',
            nodeId: 'RMG',
            lat: 12.7209,
            lng: 77.2799,
            radiusKm: 8,
            active: true,
            description:
              'Simulated monsoon rockfall blocking westbound NH-275; cold-chain & express units escalating.',
            detectedAtIso: new Date().toISOString(),
          }
        : {
            id: `HZ-SIM-${nextStep}`,
            title: `Malavalli Substation Grid Drop #${nextStep}`,
            type: 'POWER_GRID_DROP',
            severity: 'HIGH',
            corridor: 'NH-948',
            nodeId: 'MLV',
            lat: 12.3863,
            lng: 77.0585,
            radiusKm: 9.5,
            active: true,
            description:
              'Simulated relay grid brownout; units switching to VajraAcoustic & local IndexedDB.',
            detectedAtIso: new Date().toISOString(),
          };

    setHazards((prev) => [newHazard, ...prev]);

    const updatedVehicles = vehicles.map((v) => {
      if (v.id === 'VO-082' || v.id === 'VO-041' || v.id === 'VO-027') {
        const nextRisk = Math.min(97, v.delayRiskPct + 11);
        const nextStatus: VehicleStatus = v.inDeadZone ? 'DEAD_ZONE' : 'DELAYED';
        return {
          ...v,
          delayRiskPct: nextRisk,
          slaSurvivalPct: Math.max(18, v.slaSurvivalPct - 14),
          etaMinutes: v.etaMinutes + 9,
          speedKmh: Math.max(14, v.speedKmh - 12),
          engineTempC: Number((v.engineTempC + 1.8).toFixed(1)),
          cargoTempC:
            v.cargoTempC !== null ? Number((v.cargoTempC + 0.8).toFixed(1)) : null,
          status: nextStatus,
        };
      }
      return v;
    });

    const snap: TimelineSnapshot = {
      tick: (timeline[timeline.length - 1]?.tick ?? 0) + 1,
      label: `DISRUPT #${nextStep}`,
      timestampIso: new Date().toISOString(),
      vehicles: updatedVehicles.map((u) => ({
        id: u.id,
        lat: u.lat,
        lng: u.lng,
        delayRiskPct: u.delayRiskPct,
        status: u.status,
        inDeadZone: u.inDeadZone,
        speedKmh: u.speedKmh,
        cargoTempC: u.cargoTempC,
      })),
      activeHazardCount: hazards.filter((h) => h.active).length + 1,
      avgRiskPct: Math.round(
        updatedVehicles.reduce((acc, u) => acc + u.delayRiskPct, 0) / updatedVehicles.length
      ),
      note: `Disruption #${nextStep}: ${newHazard.title}`,
    };

    setVehicles(updatedVehicles);
    setTimeline((tPrev) => [...tPrev, snap].slice(-12));
    setSelectedVehicleId('VO-082');
    if (activeTab === 'command-map') {
      setComparisonModalOpen(true);
    }

    recordMutation(
      'VO-082',
      'HAZARD_INJECTED',
      `Cascade disruption #${nextStep}: ${newHazard.title}`,
      { hazardId: newHazard.id, severity: newHazard.severity },
      null,
      true
    );

    appendAudit(
      'HAZARD',
      'CRITICAL',
      'Disruption Simulator',
      `Simulated Corridor Disruption #${nextStep}: ${newHazard.title}.`
    );
    showToast(`Disruption #${nextStep} injected — risk levels escalated`);
  };

  // Dead-Zone Toggle Quick Action
  const handleToggleDeadZone = () => {
    const nextDz = !health.deadZoneActive;
    setHealth((h) => ({
      ...h,
      deadZoneActive: nextDz,
      latencyMs: nextDz ? 910 : 18,
      bandwidthMbps: nextDz ? 0.01 : 16.4,
    }));

    setVehicles((prev) =>
      prev.map((v) => {
        if (v.id === 'VO-082' || v.id === 'VO-119' || v.id === 'VO-041') {
          return {
            ...v,
            inDeadZone: nextDz ? true : v.id === 'VO-119',
            status: nextDz ? 'DEAD_ZONE' : v.delayRiskPct >= 65 ? 'DELAYED' : 'EN_ROUTE',
            signalDbm: nextDz ? -118 : -82,
            lastSyncChannel: nextDz ? 'CACHED_IDB' : '4G/LTE',
          };
        }
        return v;
      })
    );

    appendAudit(
      'TELEMETRY',
      nextDz ? 'WARN' : 'INFO',
      role,
      nextDz
        ? 'Corridor Dead-Zone mode ENABLED — all mutations buffering to IndexedDB + Acoustic relay.'
        : 'Corridor Dead-Zone mode CLEARED — cellular backhaul link restored.'
    );
    showToast(
      nextDz
        ? 'Dead-Zone Mode ON: Buffering to IndexedDB'
        : 'Backhaul Restored: Ready to Flush Sync Queue'
    );
  };

  // Deterministic Demo Reset
  const handleResetDemo = async () => {
    await clearAllIDB();
    const freshVehicles = createSeedVehicles();
    setVehicles(freshVehicles);
    setHazards(createSeedHazards());
    setMutations(createSeedMutations());
    setAuditEvents(createSeedAuditLog());
    setTimeline(createSeedTimeline(freshVehicles));
    setAcousticPackets([]);
    setDisruptionStep(0);
    setSelectedVehicleId('VO-082');
    setFleetFilter('all');
    setAutoSyncOnReconnect(true);
    setLastSyncedAtIso(null);
    wasOfflineRef.current = false;
    setHealth((h) => ({
      ...h,
      deadZoneActive: false,
      latencyMs: 18,
      bandwidthMbps: 16.4,
    }));
    showToast('Deterministic demo state reset complete');
  };

  // Acknowledge incoming Reroute Token (works offline -> queues into IDB)
  const handleAcknowledgeToken = (vehicleId: string) => {
    const target = vehicles.find((v) => v.id === vehicleId);
    if (!target || !target.rerouteToken) return;
    setVehicles((prev) =>
      prev.map((v) =>
        v.id === vehicleId ? { ...v, tokenAcknowledged: true } : v
      )
    );
    recordMutation(
      vehicleId,
      'TOKEN_ACK',
      `Driver acknowledged reroute token ${target.rerouteToken}`,
      { rerouteToken: target.rerouteToken, tokenAcknowledged: true, corridor: target.corridor },
      { rerouteToken: target.rerouteToken, tokenAcknowledged: false }
    );
    appendAudit(
      'DISPATCH',
      'INFO',
      'Field Driver',
      `Driver acknowledged reroute token ${target.rerouteToken} for ${vehicleId}.`,
      vehicleId
    );
    showToast(`Token ${target.rerouteToken} acknowledged`);
  };

  // Driver Offline Actions (Checkpoint scan, Delay, Sensor Anomaly, Signal Loss, Cryo, Note)
  const handleDriverAction = (
    vehicleId: string,
    action: DriverSimAction,
    noteOrNode?: string
  ) => {
    const target = vehicles.find((v) => v.id === vehicleId);
    if (!target) return;

    let summary = '';
    let localPayload: Record<string, unknown> = {};
    let serverPayload: Record<string, unknown> = {};
    let nextVehiclePatch: Partial<Vehicle> = {};

    if (action === 'CHECKPOINT_ARRIVAL' && noteOrNode) {
      const node = CORRIDOR_NODES.find((n) => n.id === noteOrNode);
      const nextEta = Math.max(8, target.etaMinutes - 7);
      summary = `Checkpoint arrival scanned at ${node?.shortLabel ?? noteOrNode}`;
      serverPayload = { currentNode: target.currentNode, etaMinutes: target.etaMinutes };
      localPayload = {
        currentNode: noteOrNode,
        etaMinutes: nextEta,
        lat: node?.lat ?? target.lat,
        lng: node?.lng ?? target.lng,
      };
      nextVehiclePatch = {
        currentNode: noteOrNode,
        lat: node?.lat ?? target.lat,
        lng: node?.lng ?? target.lng,
        etaMinutes: nextEta,
      };
    } else if (action === 'DRIVER_DELAY') {
      const nextSpeed = Math.max(10, target.speedKmh - 16);
      const nextEta = target.etaMinutes + 14;
      const nextRisk = Math.min(98, target.delayRiskPct + 14);
      const nextSla = Math.max(14, target.slaSurvivalPct - 15);
      summary = `Driver reported corridor delay (Speed ${nextSpeed} km/h, ETA ${nextEta}m)`;
      serverPayload = {
        speedKmh: target.speedKmh,
        etaMinutes: target.etaMinutes,
        delayRiskPct: target.delayRiskPct,
        status: target.status,
      };
      localPayload = {
        speedKmh: nextSpeed,
        etaMinutes: nextEta,
        delayRiskPct: nextRisk,
        status: 'DELAYED',
      };
      nextVehiclePatch = {
        speedKmh: nextSpeed,
        etaMinutes: nextEta,
        delayRiskPct: nextRisk,
        slaSurvivalPct: nextSla,
        status: target.inDeadZone ? 'DEAD_ZONE' : 'DELAYED',
        anomalyFlags: Array.from(new Set([...target.anomalyFlags, 'DRIVER_DELAY'])),
      };
    } else if (action === 'SENSOR_ANOMALY') {
      const nextEngine = Number((target.engineTempC + 6.2).toFixed(1));
      const nextRough = Number((target.roadRoughnessIri + 1.8).toFixed(2));
      const nextCargo =
        target.cargoTempC !== null ? Number((target.cargoTempC + 1.4).toFixed(1)) : null;
      const nextRisk = Math.min(98, target.delayRiskPct + 12);
      summary = `Sensor anomaly: Engine ${nextEngine}°C, Roughness ${nextRough} IRI${
        nextCargo !== null ? `, Cargo ${nextCargo}°C` : ''
      }`;
      serverPayload = {
        engineTempC: target.engineTempC,
        roadRoughnessIri: target.roadRoughnessIri,
        cargoTempC: target.cargoTempC,
      };
      localPayload = {
        engineTempC: nextEngine,
        roadRoughnessIri: nextRough,
        ...(nextCargo !== null ? { cargoTempC: nextCargo } : {}),
        anomaly: 'ENGINE_AND_ROUGHNESS_SPIKE',
      };
      nextVehiclePatch = {
        engineTempC: nextEngine,
        roadRoughnessIri: nextRough,
        cargoTempC: nextCargo,
        delayRiskPct: nextRisk,
        status: target.inDeadZone ? 'DEAD_ZONE' : 'DELAYED',
        anomalyFlags: Array.from(
          new Set([...target.anomalyFlags, 'ENGINE_OVERHEAT', 'HIGH_ROUGHNESS'])
        ),
      };
    } else if (action === 'SIGNAL_LOSS_TOGGLE') {
      const losing = !target.inDeadZone;
      summary = losing
        ? `Simulated signal loss — unit entered RF Dead-Zone (-119 dBm)`
        : `Cellular carrier restored — unit exited Dead-Zone (-80 dBm)`;
      serverPayload = {
        inDeadZone: target.inDeadZone,
        signalDbm: target.signalDbm,
        lastSyncChannel: target.lastSyncChannel,
      };
      localPayload = {
        inDeadZone: losing,
        signalDbm: losing ? -119 : -80,
        lastSyncChannel: losing ? 'CACHED_IDB' : '4G/LTE',
      };
      nextVehiclePatch = {
        inDeadZone: losing,
        status: losing ? 'DEAD_ZONE' : target.delayRiskPct >= 65 ? 'DELAYED' : 'EN_ROUTE',
        signalDbm: losing ? -119 : -80,
        networkPingMs: losing ? 910 : 34,
        lastSyncChannel: losing ? 'CACHED_IDB' : '4G/LTE',
        anomalyFlags: losing
          ? Array.from(new Set([...target.anomalyFlags, 'RF_SHADOW']))
          : target.anomalyFlags.filter((f) => f !== 'RF_SHADOW'),
      };
    } else if (action === 'CRYO_BOOST') {
      const nextTemp = Number(((target.cargoTempC ?? 5.5) - 1.2).toFixed(1));
      const nextRisk = Math.max(15, target.delayRiskPct - 10);
      summary = `Engaged reefer cryo boost -> ${nextTemp}°C`;
      serverPayload = { cargoTempC: target.cargoTempC, delayRiskPct: target.delayRiskPct };
      localPayload = { cargoTempC: nextTemp, delayRiskPct: nextRisk };
      nextVehiclePatch = {
        cargoTempC: nextTemp,
        delayRiskPct: nextRisk,
        slaSurvivalPct: Math.min(97, target.slaSurvivalPct + 8),
      };
    } else {
      summary = `Driver note: "${noteOrNode}"`;
      serverPayload = { notes: target.notes };
      localPayload = { notes: noteOrNode };
      nextVehiclePatch = { notes: noteOrNode ?? target.notes };
    }

    const updatedVehicles = vehicles.map((v) =>
      v.id === vehicleId ? { ...v, ...nextVehiclePatch } : v
    );
    setVehicles(updatedVehicles);
    if (action === 'DRIVER_DELAY' || action === 'SENSOR_ANOMALY' || action === 'SIGNAL_LOSS_TOGGLE') {
      pushTimelineSnapshot(
        `FIELD ${vehicleId}`,
        summary,
        updatedVehicles,
        hazards.filter((h) => h.active).length,
        'TELEMETRY',
        vehicleId
      );
    }

    const forcePending = health.deadZoneActive || !health.networkOnline || target.inDeadZone;
    recordMutation(
      vehicleId,
      action === 'CHECKPOINT_ARRIVAL' ? 'CHECKPOINT_SCAN' : 'STATUS_UPDATE',
      summary,
      localPayload,
      serverPayload,
      forcePending
    );
    appendAudit(
      'SYNC',
      action === 'SENSOR_ANOMALY' || action === 'DRIVER_DELAY' ? 'WARN' : 'INFO',
      'Field Driver',
      `${vehicleId}: ${summary}`,
      vehicleId
    );
    showToast(
      forcePending
        ? `Buffered offline mutation in IndexedDB (${vehicleId})`
        : `Recorded & synced ${vehicleId} update`
    );
  };

  const flushPendingMutations = useCallback(
    (trigger: 'AUTO_RECONNECT' | 'MANUAL') => {
      const pendingItems = mutations.filter((m) => m.syncState === 'PENDING_LOCAL');
      if (pendingItems.length === 0) {
        if (trigger === 'MANUAL') {
          showToast('All non-conflicting IndexedDB mutations already synced');
        }
        return;
      }

      const nowIso = new Date().toISOString();
      setMutations((prev) => {
        const next = prev.map((m) =>
          m.syncState === 'PENDING_LOCAL' ? { ...m, syncState: 'SYNCED' as const } : m
        );
        replaceMutationsInIDB(next);
        return next;
      });
      setLastSyncedAtIso(nowIso);

      appendAudit(
        'SYNC',
        'INFO',
        trigger === 'AUTO_RECONNECT' ? 'Auto-Sync Engine' : role,
        `${
          trigger === 'AUTO_RECONNECT' ? 'Auto-reconnected & flushed' : 'Manually flushed'
        } ${pendingItems.length} IndexedDB mutation(s) (${pendingItems
          .map((p) => `${p.vehicleId}:${p.actionType}`)
          .slice(0, 4)
          .join(', ')}${pendingItems.length > 4 ? '...' : ''}) into Audit Log.`
      );
      pushTimelineSnapshot(
        'SYNC FLUSH',
        `Reconciled ${pendingItems.length} queued IDB mutation(s) into Audit Log`,
        vehicles,
        hazards.filter((h) => h.active).length,
        'SYNC',
        pendingItems[0]?.vehicleId
      );
      showToast(
        `${
          trigger === 'AUTO_RECONNECT' ? 'Auto-synced' : 'Synced'
        } ${pendingItems.length} IDB mutation(s) to Audit Log`
      );
    },
    [mutations, role, appendAudit, showToast]
  );

  const handleFlushSyncQueue = () => {
    if (!health.networkOnline || health.deadZoneActive) {
      showToast('Dead-Zone active — disable Dead-Zone Toggle or relay via VajraAcoustic');
      return;
    }
    flushPendingMutations('MANUAL');
  };

  // Automatic Sync Flush when transitioning from Offline/Dead-Zone back to Online
  useEffect(() => {
    const isOffline = !health.networkOnline || health.deadZoneActive;
    if (isOffline) {
      wasOfflineRef.current = true;
      return;
    }
    if (wasOfflineRef.current && idbHydrated && autoSyncOnReconnect) {
      wasOfflineRef.current = false;
      const hasPending = mutations.some((m) => m.syncState === 'PENDING_LOCAL');
      if (hasPending) {
        flushPendingMutations('AUTO_RECONNECT');
      }
    } else {
      wasOfflineRef.current = false;
    }
  }, [
    health.networkOnline,
    health.deadZoneActive,
    idbHydrated,
    autoSyncOnReconnect,
    mutations,
    flushPendingMutations,
  ]);

  const handleResolveConflict = (
    mutationId: string,
    resolution: 'LOCAL_WINS' | 'SERVER_WINS' | 'MERGED'
  ) => {
    setMutations((prev) => {
      const next = prev.map((m) =>
        m.id === mutationId
          ? { ...m, syncState: 'SYNCED' as const, conflictResolution: resolution }
          : m
      );
      replaceMutationsInIDB(next);
      return next;
    });
    appendAudit(
      'SYNC',
      'INFO',
      role,
      `Resolved sync conflict ${mutationId} using strategy ${resolution}.`
    );
    showToast(`Conflict ${mutationId} resolved (${resolution})`);
  };

  // Acoustic Modem handlers
  const handleSendToAcoustic = (vehicle: Vehicle) => {
    setAcousticDraft(
      `V1|${vehicle.id}|RISK:${vehicle.delayRiskPct}|NODE:${vehicle.currentNode}|TEMP:${vehicle.cargoTempC ?? 'OK'}`
    );
    setActiveTab('vajra-acoustic');
  };

  const handlePacketTransmitted = (packet: AcousticPacket) => {
    setAcousticPackets((prev) => [packet, ...prev].slice(0, 40));
    appendAudit(
      'ACOUSTIC',
      'INFO',
      role,
      `TX Acoustic ${packet.code} frame (${packet.durationMs}ms): "${packet.decodedText}"`,
      packet.vehicleId
    );
    pushTimelineSnapshot(
      `ACOUSTIC TX`,
      `Transmitted ${packet.code} frame for ${packet.vehicleId}`,
      vehicles,
      hazards.filter((h) => h.active).length,
      'ACOUSTIC',
      packet.vehicleId
    );
  };

  const handlePacketReceived = (packet: AcousticPacket) => {
    setAcousticPackets((prev) => [packet, ...prev].slice(0, 40));
    recordMutation(
      packet.vehicleId,
      'ACOUSTIC_BEACON',
      `Decoded RX Acoustic packet: ${packet.decodedText}`,
      { hex: packet.payloadHex, snrDb: packet.snrDb, crcValid: packet.crcValid }
    );
    appendAudit(
      'ACOUSTIC',
      'INFO',
      'VajraAcoustic RX',
      `RX decoded (${packet.crcValid ? 'CRC OK' : 'CRC FAIL'}, SNR ${packet.snrDb}dB): "${packet.decodedText}"`,
      packet.vehicleId
    );
    pushTimelineSnapshot(
      `ACOUSTIC RX`,
      `Decoded ${packet.code} frame (${packet.crcValid ? 'CRC OK' : 'CRC ERR'}) for ${packet.vehicleId}`,
      vehicles,
      hazards.filter((h) => h.active).length,
      'ACOUSTIC',
      packet.vehicleId
    );
    showToast(`Acoustic RX decoded & CRC-8 verified (${packet.vehicleId})`);
  };

  // Import & Custom Injection handlers
  const handleImportVehicles = (imported: Vehicle[], format: 'CSV' | 'JSON') => {
    setVehicles((prev) => {
      const existingIds = new Set(imported.map((v) => v.id));
      const merged = [...imported, ...prev.filter((v) => !existingIds.has(v.id))];
      return merged;
    });
    if (imported[0]) {
      setSelectedVehicleId(imported[0].id);
    }
    recordMutation(
      imported[0]?.id ?? 'FLEET',
      'FLEET_IMPORT',
      `Imported ${imported.length} vehicle(s) via ${format}`,
      { count: imported.length, ids: imported.map((v) => v.id) }
    );
    appendAudit(
      'SYSTEM',
      'INFO',
      role,
      `Imported ${imported.length} vehicle(s) via ${format} manifest (${imported
        .map((v) => v.id)
        .join(', ')}).`
    );
    showToast(`Imported ${imported.length} unit(s) into fleet & DuckDB`);
  };

  const handleInjectHazard = (hazard: CorridorHazard) => {
    setHazards((prev) => [hazard, ...prev]);
    setVehicles((prev) =>
      prev.map((v) =>
        v.corridor === hazard.corridor || v.currentNode === hazard.nodeId
          ? { ...v, delayRiskPct: Math.min(98, v.delayRiskPct + 15) }
          : v
      )
    );
    appendAudit(
      'HAZARD',
      hazard.severity === 'CRITICAL' ? 'CRITICAL' : 'WARN',
      role,
      `Injected hazard "${hazard.title}" at ${hazard.nodeId} (${hazard.radiusKm}km radius).`
    );
    showToast(`Injected hazard: ${hazard.title}`);
  };

  const handleSerialTelemetryParsed = (parsed: ParsedSerialTelemetry) => {
    const updatedVehicles = vehicles.map((v) => {
      if (v.id !== parsed.vehicleId) return v;
      const hasAlerts = parsed.anomalies.length > 0;
      const inDz =
        parsed.signalDbm !== undefined ? parsed.signalDbm <= -110 : v.inDeadZone;
      const nextRisk = hasAlerts
        ? Math.min(98, v.delayRiskPct + 6)
        : v.delayRiskPct;
      return {
        ...v,
        lat: parsed.lat ?? v.lat,
        lng: parsed.lng ?? v.lng,
        speedKmh: parsed.speedKmh ?? v.speedKmh,
        engineTempC: parsed.engineTempC ?? v.engineTempC,
        cargoTempC: parsed.cargoTempC ?? v.cargoTempC,
        roadRoughnessIri: parsed.roadRoughnessIri ?? v.roadRoughnessIri,
        signalDbm: parsed.signalDbm ?? v.signalDbm,
        inDeadZone: inDz,
        delayRiskPct: nextRisk,
        status: inDz ? ('DEAD_ZONE' as const) : hasAlerts ? ('DELAYED' as const) : v.status,
        anomalyFlags: Array.from(new Set([...v.anomalyFlags, ...parsed.anomalies])),
      };
    });
    setVehicles(updatedVehicles);
    pushTimelineSnapshot(
      `SERIAL ${parsed.vehicleId}`,
      parsed.summary,
      updatedVehicles,
      hazards.filter((h) => h.active).length,
      'SERIAL',
      parsed.vehicleId
    );
    appendAudit(
      'SERIAL',
      parsed.anomalies.length > 0 ? 'WARN' : 'INFO',
      'WebSerial Bridge',
      parsed.summary,
      parsed.vehicleId
    );
    showToast(
      parsed.anomalies.length > 0
        ? `Serial Alert (${parsed.vehicleId}): ${parsed.anomalies[0]}`
        : `Serial telemetry ingested (${parsed.vehicleId})`
    );
  };

  return (
    <div className="min-h-screen lg:h-screen lg:overflow-hidden flex flex-col bg-[#06090f] text-slate-100">
      <TopHeader
        health={health}
        role={role}
        onRoleChange={handleRoleChange}
        onSimulateDisruption={handleSimulateDisruption}
        onToggleDeadZone={handleToggleDeadZone}
        onResetDemo={handleResetDemo}
        disruptionStep={disruptionStep}
      />

      {/* Workspace Navigation Bar */}
      <nav className="border-b border-slate-800/90 bg-[#080e1a] px-3 lg:px-5 py-1.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {WORKSPACE_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  active
                    ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/50 shadow-[0_0_14px_rgba(6,182,212,0.16)]'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900 border border-transparent'
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${active ? 'text-cyan-300' : 'text-slate-400'}`} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="hidden md:flex items-center gap-2 text-[11px] font-mono-tech text-slate-400">
          <Sparkles className="h-3.5 w-3.5 text-cyan-400" />
          <span>
            Role: <strong className="text-slate-200">{role}</strong> · Selected:{' '}
            <strong className="text-cyan-300">{selectedVehicle.id}</strong>
          </span>
        </div>
      </nav>

      {/* Main Split Command Layout */}
      <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
        <RiskQueuePanel
          vehicles={vehicles}
          selectedVehicleId={selectedVehicle.id}
          filter={fleetFilter}
          pendingSyncCount={pendingSyncCount}
          onFilterChange={setFleetFilter}
          onSelectVehicle={(id) => {
            const v = vehicles.find((item) => item.id === id);
            const isAtRisk = Boolean(
              v && (v.delayRiskPct >= 60 || v.inDeadZone || v.status === 'DELAYED')
            );
            handleSelectVehicle(id, activeTab === 'command-map' && isAtRisk);
          }}
          onApproveProposal={handleApproveProposal}
          onOpenImportModal={() => setImportModalOpen(true)}
        />

        <main className="flex-1 overflow-y-auto p-3 lg:p-4 bg-[#06090f]">
          {activeTab === 'command-map' && (
            <CommandMapView
              vehicles={vehicles}
              hazards={hazards}
              selectedVehicle={selectedVehicle}
              role={role}
              simRunning={simRunning}
              networkOnline={health.networkOnline}
              globalDeadZone={health.deadZoneActive}
              duckdbLabel={health.duckdbEngineLabel}
              onToggleSim={() => setSimRunning((s) => !s)}
              onSelectVehicle={handleSelectVehicle}
              onOpenComparisonModal={() => setComparisonModalOpen(true)}
              onExecuteFleetWideFallback={handleExecuteFleetWideFallback}
              onToggleVehicleHold={handleToggleVehicleHold}
              onSendToAcoustic={handleSendToAcoustic}
              onToggleHazard={handleToggleHazard}
              onOpenImportModal={() => setImportModalOpen(true)}
            />
          )}

          {activeTab === 'driver-sync' && (
            <DriverOfflineSyncView
              vehicles={vehicles}
              selectedVehicle={selectedVehicle}
              mutations={mutations}
              isOfflineOrDeadZone={!health.networkOnline || health.deadZoneActive}
              autoSyncOnReconnect={autoSyncOnReconnect}
              lastSyncedAtIso={lastSyncedAtIso}
              swStatus={health.swStatus}
              onToggleAutoSync={() => setAutoSyncOnReconnect((a) => !a)}
              onSelectVehicle={setSelectedVehicleId}
              onDriverAction={handleDriverAction}
              onApproveProposal={handleApproveProposal}
              onAcknowledgeToken={handleAcknowledgeToken}
              onFlushSyncQueue={handleFlushSyncQueue}
              onResolveConflict={handleResolveConflict}
              onSendToAcoustic={handleSendToAcoustic}
            />
          )}

          {activeTab === 'vajra-acoustic' && (
            <VajraAcousticView
              vehicles={vehicles}
              hazards={hazards}
              selectedVehicle={selectedVehicle}
              packets={acousticPackets}
              initialDraftPayload={acousticDraft}
              onPacketTransmitted={handlePacketTransmitted}
              onPacketReceived={handlePacketReceived}
              onManifestSyncedFromPeer={({ vehiclesCount, hazardsCount, sourceSession }) => {
                appendAudit(
                  'ACOUSTIC',
                  'INFO',
                  'WebRTC Mesh Peer',
                  `Synced JSON manifest (${vehiclesCount} units, ${hazardsCount} hazards) via Acoustic-to-WebRTC session ${sourceSession}.`
                );
                showToast(`Manifest synced via WebRTC (${sourceSession})`);
              }}
              onClearInitialDraft={() => setAcousticDraft(null)}
            />
          )}

          {activeTab === 'replay-audit' && (
            <ReplayAuditView
              vehicles={vehicles}
              timeline={timeline}
              auditEvents={auditEvents}
              duckdbLabel={health.duckdbEngineLabel}
              onSerialTelemetryParsed={handleSerialTelemetryParsed}
              onSelectVehicleFromReplay={(vid) => {
                setSelectedVehicleId(vid);
                setActiveTab('command-map');
              }}
            />
          )}
        </main>
      </div>

      {/* Route Comparison Modal (Blocked vs Ranked Fallback Corridors) */}
      <RouteComparisonModal
        open={comparisonModalOpen}
        vehicle={selectedVehicle}
        atRiskCount={
          vehicles.filter(
            (v) => v.delayRiskPct >= 60 || v.inDeadZone || v.status === 'DELAYED'
          ).length
        }
        onClose={() => setComparisonModalOpen(false)}
        onApproveReroute={handleApproveReroute}
        onIgnoreReroute={handleIgnoreReroute}
        onExecuteFleetWideFallback={handleExecuteFleetWideFallback}
      />

      {/* Import / Custom Injection Modal */}
      <ImportInjectModal
        open={importModalOpen}
        vehicles={vehicles}
        onClose={() => setImportModalOpen(false)}
        onImportVehicles={handleImportVehicles}
        onInjectHazard={handleInjectHazard}
      />

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-4 right-4 z-50 rounded-xl border border-cyan-500/50 bg-[#0b1528]/95 px-4 py-2.5 text-xs font-medium text-cyan-100 shadow-[0_0_24px_rgba(6,182,212,0.28)] backdrop-blur">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
