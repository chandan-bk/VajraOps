import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Compass,
  Layers,
  Navigation,
  Pause,
  Play,
  Radio,
  WifiOff,
} from 'lucide-react';
import {
  CORRIDOR_EDGES,
  CORRIDOR_NODES,
  DEAD_ZONE_POLYGONS,
} from '../data/corridorSeed';
import type { CorridorHazard, Vehicle } from '../types/vajra';

interface LeafletCorridorMapProps {
  vehicles: Vehicle[];
  hazards: CorridorHazard[];
  selectedVehicle: Vehicle;
  simRunning: boolean;
  networkOnline: boolean;
  globalDeadZone: boolean;
  onToggleSim: () => void;
  onSelectVehicle: (id: string, openComparisonIfAtRisk?: boolean) => void;
  onToggleHazard: (hazardId: string) => void;
}

class TacticalGridLayer extends L.GridLayer {
  createTile(coords: L.Coords): HTMLElement {
    const tile = document.createElement('canvas');
    const size = this.getTileSize();
    tile.width = size.x;
    tile.height = size.y;
    const ctx = tile.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#060d1a';
      ctx.fillRect(0, 0, size.x, size.y);

      ctx.strokeStyle = 'rgba(34, 211, 238, 0.08)';
      ctx.lineWidth = 1;
      for (let i = 0; i <= size.x; i += 32) {
        ctx.beginPath();
        ctx.moveTo(i, 0);
        ctx.lineTo(i, size.y);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(0, i);
        ctx.lineTo(size.x, i);
        ctx.stroke();
      }

      ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
      ctx.strokeRect(0, 0, size.x, size.y);

      ctx.fillStyle = 'rgba(100, 116, 139, 0.35)';
      ctx.font = '9px monospace';
      ctx.fillText(`Z${coords.z} ${coords.x}:${coords.y}`, 8, 14);
    }
    return tile;
  }
}

export const LeafletCorridorMap: React.FC<LeafletCorridorMapProps> = ({
  vehicles,
  hazards,
  selectedVehicle,
  simRunning,
  networkOnline,
  globalDeadZone,
  onToggleSim,
  onSelectVehicle,
  onToggleHazard,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const layersRef = useRef<{
    corridors: L.LayerGroup;
    deadZones: L.LayerGroup;
    routes: L.LayerGroup;
    hazards: L.LayerGroup;
    nodes: L.LayerGroup;
    vehicles: L.LayerGroup;
  } | null>(null);

  const [showDeadZones, setShowDeadZones] = useState(true);
  const [showBypassRoutes, setShowBypassRoutes] = useState(true);
  const [showRelayNodes, setShowRelayNodes] = useState(true);
  const [forceVectorFallback, setForceVectorFallback] = useState(false);
  const [tileErrorDetected, setTileErrorDetected] = useState(false);

  const nodeMap = useMemo(() => new Map(CORRIDOR_NODES.map((n) => [n.id, n])), []);

  const usingOfflineGrid =
    forceVectorFallback || !networkOnline || globalDeadZone || tileErrorDetected;

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [12.66, 76.88],
      zoom: 9,
      zoomControl: false,
      attributionControl: true,
    });

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    // Offline tactical canvas grid always sits at base z-index
    const gridLayer = new TacticalGridLayer({ zIndex: 1 });
    gridLayer.addTo(map);

    // Dark-filtered OpenStreetMap basemap tile layer (auto-hidden when offline/blocked)
    const darkTiles = L.tileLayer(
      'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      {
        attribution: '&copy; OpenStreetMap · VajraOps Offline Vector Fallback',
        maxZoom: 18,
        zIndex: 2,
      }
    );

    darkTiles.on('tileerror', () => {
      setTileErrorDetected(true);
    });
    darkTiles.on('tileload', () => {
      setTileErrorDetected(false);
    });

    if (networkOnline && !globalDeadZone) {
      darkTiles.addTo(map);
    }

    const corridors = L.layerGroup().addTo(map);
    const deadZones = L.layerGroup().addTo(map);
    const routes = L.layerGroup().addTo(map);
    const hazardLayer = L.layerGroup().addTo(map);
    const nodes = L.layerGroup().addTo(map);
    const vehicleLayer = L.layerGroup().addTo(map);

    mapRef.current = map;
    tileLayerRef.current = darkTiles;
    layersRef.current = {
      corridors,
      deadZones,
      routes,
      hazards: hazardLayer,
      nodes,
      vehicles: vehicleLayer,
    };

    return () => {
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      layersRef.current = null;
    };
  }, []);

  // Toggle external tile layer vs offline tactical grid cleanly
  useEffect(() => {
    const map = mapRef.current;
    const tiles = tileLayerRef.current;
    if (!map || !tiles) return;

    if (usingOfflineGrid) {
      if (map.hasLayer(tiles)) {
        map.removeLayer(tiles);
      }
    } else if (!map.hasLayer(tiles)) {
      tiles.addTo(map);
    }
  }, [usingOfflineGrid]);

  // Draw corridor highways & nodes
  useEffect(() => {
    const layers = layersRef.current;
    if (!layers) return;

    layers.corridors.clearLayers();
    for (const edge of CORRIDOR_EDGES) {
      const from = nodeMap.get(edge.from);
      const to = nodeMap.get(edge.to);
      if (!from || !to) continue;

      const color =
        edge.highway === 'NH-275'
          ? '#22d3ee'
          : edge.highway === 'NH-948'
            ? '#10b981'
            : edge.highway === 'NH-75'
              ? '#a78bfa'
              : '#64748b';

      L.polyline(
        [
          [from.lat, from.lng],
          [to.lat, to.lng],
        ],
        {
          color,
          weight: edge.highway === 'SH-17A' ? 2 : 3.5,
          opacity: edge.highway === 'SH-17A' ? 0.5 : 0.68,
          dashArray: edge.highway === 'SH-17A' ? '5, 5' : undefined,
        }
      )
        .bindTooltip(`${edge.highway}: ${from.shortLabel} ↔ ${to.shortLabel} (${edge.distanceKm} km)`, {
          className: 'vajra-tooltip',
          sticky: true,
        })
        .addTo(layers.corridors);
    }

    layers.nodes.clearLayers();
    for (const n of CORRIDOR_NODES) {
      if (!showRelayNodes && n.kind !== 'HUB') continue;
      const isPesce = n.id === 'MDY';
      const isHub = n.kind === 'HUB';

      L.circleMarker([n.lat, n.lng], {
        radius: isPesce ? 7 : isHub ? 5.5 : 3.8,
        color: '#06090f',
        weight: 1.5,
        fillColor: isPesce ? '#22d3ee' : isHub ? '#f8fafc' : '#94a3b8',
        fillOpacity: 0.95,
      })
        .bindTooltip(`${n.shortLabel} (${n.highway})`, {
          permanent: isHub,
          direction: 'top',
          offset: [0, -6],
          className: 'vajra-tooltip',
        })
        .addTo(layers.nodes);
    }
  }, [nodeMap, showRelayNodes]);

  // Draw Dead-Zones
  useEffect(() => {
    const layers = layersRef.current;
    if (!layers) return;
    layers.deadZones.clearLayers();
    if (!showDeadZones) return;

    for (const dz of DEAD_ZONE_POLYGONS) {
      L.polygon(
        dz.points.map((p) => [p.lat, p.lng] as [number, number]),
        {
          color: '#f59e0b',
          weight: 1.5,
          dashArray: '6, 5',
          fillColor: '#f59e0b',
          fillOpacity: 0.12,
        }
      )
        .bindTooltip(`RF DEAD-ZONE: ${dz.name}`, {
          className: 'vajra-tooltip',
          sticky: true,
        })
        .addTo(layers.deadZones);
    }
  }, [showDeadZones]);

  // Draw Selected Vehicle Route + Ranked Fallback Bypass Route
  useEffect(() => {
    const layers = layersRef.current;
    if (!layers) return;
    layers.routes.clearLayers();

    const primaryLatLngs = selectedVehicle.routeWaypoints
      .map((id) => nodeMap.get(id))
      .filter((n): n is NonNullable<typeof n> => Boolean(n))
      .map((n) => [n.lat, n.lng] as [number, number]);

    if (primaryLatLngs.length > 1) {
      L.polyline(primaryLatLngs, {
        color: selectedVehicle.status === 'REROUTED' ? '#10b981' : '#38bdf8',
        weight: 5,
        opacity: 0.85,
      }).addTo(layers.routes);
    }

    if (showBypassRoutes && selectedVehicle.alternateWaypoints?.length) {
      const altLatLngs = selectedVehicle.alternateWaypoints
        .map((id) => nodeMap.get(id))
        .filter((n): n is NonNullable<typeof n> => Boolean(n))
        .map((n) => [n.lat, n.lng] as [number, number]);

      if (altLatLngs.length > 1) {
        L.polyline(altLatLngs, {
          color: '#34d399',
          weight: 4,
          dashArray: '8, 6',
          opacity: 0.95,
        })
          .bindTooltip(
            `Ranked Fallback: ${
              selectedVehicle.fallbackOptions[0]?.corridorName ?? 'NH-948 Bypass'
            }`,
            { className: 'vajra-tooltip', sticky: true }
          )
          .addTo(layers.routes);
      }
    }
  }, [selectedVehicle, nodeMap, showBypassRoutes]);

  // Draw Active Hazards
  useEffect(() => {
    const layers = layersRef.current;
    if (!layers) return;
    layers.hazards.clearLayers();

    for (const hz of hazards) {
      if (!hz.active) continue;
      const color =
        hz.severity === 'CRITICAL'
          ? '#ef4444'
          : hz.severity === 'HIGH'
            ? '#f59e0b'
            : '#eab308';

      const circle = L.circle([hz.lat, hz.lng], {
        radius: hz.radiusKm * 1000,
        color,
        weight: 1.5,
        dashArray: '4, 4',
        fillColor: color,
        fillOpacity: 0.14,
      });
      circle.on('click', () => onToggleHazard(hz.id));
      circle.bindTooltip(`[${hz.severity}] ${hz.title} (click to toggle)`, {
        className: 'vajra-tooltip',
      });
      circle.addTo(layers.hazards);

      const icon = L.divIcon({
        className: '',
        html: `<div style="width:20px;height:20px;border-radius:50%;background:${color};border:2px solid #06090f;color:#06090f;font-weight:900;font-size:11px;display:flex;align-items:center;justify-content:center;box-shadow:0 0 12px ${color};">!</div>`,
        iconSize: [20, 20],
        iconAnchor: [10, 10],
      });
      const marker = L.marker([hz.lat, hz.lng], { icon });
      marker.on('click', () => onToggleHazard(hz.id));
      marker.addTo(layers.hazards);
    }
  }, [hazards, onToggleHazard]);

  // Draw Live Moving Vehicles
  useEffect(() => {
    const layers = layersRef.current;
    if (!layers) return;
    layers.vehicles.clearLayers();

    for (const v of vehicles) {
      const isSelected = v.id === selectedVehicle.id;
      const isCritical = v.delayRiskPct >= 75;
      const isWarn = v.delayRiskPct >= 50 && v.delayRiskPct < 75;
      const fill = v.inDeadZone
        ? '#f59e0b'
        : v.status === 'REROUTED'
          ? '#10b981'
          : isCritical
            ? '#ef4444'
            : isWarn
              ? '#fb923c'
              : '#22d3ee';

      const ringStyle = isSelected
        ? 'box-shadow:0 0 0 3px rgba(34,211,238,0.85), 0 0 16px rgba(34,211,238,0.9);'
        : 'box-shadow:0 2px 8px rgba(0,0,0,0.7);';

      const html = `
        <div style="display:flex;align-items:center;gap:4px;transform:translate(-8px,-10px);cursor:pointer;">
          <div style="width:14px;height:14px;border-radius:50%;background:${fill};border:2px solid #06090f;${ringStyle}"></div>
          <div style="background:rgba(6,11,22,0.94);border:1px solid ${isSelected ? '#22d3ee' : '#334155'};color:${isSelected ? '#67e8f9' : '#f1f5f9'};padding:1px 5px;border-radius:4px;font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:700;white-space:nowrap;">
            ${v.id} ${v.delayRiskPct}%
          </div>
        </div>
      `;

      const icon = L.divIcon({
        className: '',
        html,
        iconSize: [78, 22],
        iconAnchor: [8, 10],
      });

      const marker = L.marker([v.lat, v.lng], { icon });
      marker.on('click', () => {
        const isAtRisk = v.delayRiskPct >= 60 || v.inDeadZone || v.status === 'DELAYED';
        onSelectVehicle(v.id, isAtRisk);
      });
      marker.bindTooltip(
        `${v.callsign} · ${v.speedKmh} km/h · SLA ${v.slaSurvivalPct}%`,
        { className: 'vajra-tooltip', offset: [0, -10] }
      );
      marker.addTo(layers.vehicles);
    }
  }, [vehicles, selectedVehicle.id, onSelectVehicle]);

  return (
    <div className="flex flex-col rounded-2xl border border-slate-800/90 bg-[#080f1d] overflow-hidden shadow-xl">
      {/* Map Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/90 bg-slate-950/75 px-3.5 py-2">
        <div className="flex items-center gap-2 flex-wrap">
          <Compass className="h-4 w-4 text-cyan-400" />
          <span className="font-display text-xs font-bold tracking-wider text-slate-100">
            LEAFLET TACTICAL CORRIDOR MAP (NH-275 · NH-948 · NH-75)
          </span>
          {usingOfflineGrid ? (
            <span className="inline-flex items-center gap-1 rounded bg-amber-500/20 border border-amber-500/40 px-1.5 py-0.5 font-mono-tech text-[10px] text-amber-300">
              <WifiOff className="h-2.5 w-2.5" />
              OFFLINE VECTOR GRID
            </span>
          ) : (
            <span className="rounded bg-emerald-500/15 border border-emerald-500/40 px-1.5 py-0.5 font-mono-tech text-[10px] text-emerald-300">
              OSM DARK TILES
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowDeadZones((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] cursor-pointer ${
              showDeadZones
                ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                : 'border-slate-700 bg-slate-900 text-slate-400'
            }`}
          >
            <Layers className="h-3 w-3" />
            <span>Dead-Zones</span>
          </button>
          <button
            type="button"
            onClick={() => setShowBypassRoutes((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] cursor-pointer ${
              showBypassRoutes
                ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                : 'border-slate-700 bg-slate-900 text-slate-400'
            }`}
          >
            <Navigation className="h-3 w-3" />
            <span>Fallback Corridor</span>
          </button>
          <button
            type="button"
            onClick={() => setShowRelayNodes((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] cursor-pointer ${
              showRelayNodes
                ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                : 'border-slate-700 bg-slate-900 text-slate-400'
            }`}
          >
            <Radio className="h-3 w-3" />
            <span>Nodes</span>
          </button>
          <button
            type="button"
            onClick={() => setForceVectorFallback((f) => !f)}
            className="rounded-md border border-slate-700 bg-slate-900 hover:bg-slate-800 px-2 py-1 font-mono-tech text-[11px] text-slate-300 cursor-pointer"
            title="Toggle between dark online tiles and offline canvas grid"
          >
            {usingOfflineGrid ? 'Tile Mode' : 'Offline Grid'}
          </button>
          <button
            type="button"
            onClick={onToggleSim}
            className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
              simRunning
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : 'border-slate-700 bg-slate-900 text-slate-300'
            }`}
          >
            {simRunning ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
            <span>{simRunning ? 'Live Tick' : 'Paused'}</span>
          </button>
        </div>
      </div>

      {/* Leaflet Canvas */}
      <div className="relative h-[370px] lg:h-[405px] w-full">
        <div ref={containerRef} className="h-full w-full z-0" />

        {/* Map Legend */}
        <div className="pointer-events-none absolute bottom-2.5 left-2.5 z-[400] flex flex-wrap items-center gap-3 rounded-lg border border-slate-800/90 bg-slate-950/90 px-2.5 py-1 text-[10px] font-mono-tech text-slate-300 backdrop-blur">
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full bg-red-500" /> Disrupted
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-400" /> Dead-Zone
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" /> Rerouted
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-0.5 w-4 bg-emerald-400 inline-block" /> NH-948 / Fallback
          </span>
          <span className="text-cyan-300">Click at-risk unit to compare routes</span>
        </div>
      </div>
    </div>
  );
};
