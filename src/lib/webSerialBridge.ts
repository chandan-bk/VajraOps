export interface ParsedSerialTelemetry {
  raw: string;
  vehicleId: string;
  lat?: number;
  lng?: number;
  speedKmh?: number;
  engineTempC?: number;
  cargoTempC?: number;
  roadRoughnessIri?: number;
  signalDbm?: number;
  anomalies: string[];
  summary: string;
}

export function isWebSerialSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serial' in navigator;
}

const SIMULATED_SERIAL_FRAMES = [
  '$VAJRA,VO-082,LAT:12.574,LNG:77.015,SPD:19,ENG:98.6,TEMP:6.6,IRI:6.1,RSSI:-115,CRC:8F*',
  '$VAJRA,VO-041,LAT:12.439,LNG:76.738,SPD:28,ENG:93.4,TEMP:7.2,IRI:4.9,RSSI:-91,CRC:4B*',
  '$VAJRA,VO-119,LAT:12.926,LNG:76.330,SPD:14,ENG:91.0,IRI:6.8,RSSI:-120,CRC:C2*',
  '$VAJRA,VO-114,LAT:12.701,LNG:77.258,SPD:32,ENG:95.2,TEMP:18.9,IRI:4.2,RSSI:-84,CRC:19*',
];

export function getSimulatedSerialFrame(stepIndex: number): string {
  return SIMULATED_SERIAL_FRAMES[stepIndex % SIMULATED_SERIAL_FRAMES.length];
}

/**
 * Parses incoming UART/LoRa NMEA-like frames ($VAJRA,...) or JSON lines into structured telemetry + anomaly flags.
 */
export function parseSerialLine(rawLine: string): ParsedSerialTelemetry {
  const trimmed = rawLine.trim();
  let vehicleId = 'VO-082';
  let lat: number | undefined;
  let lng: number | undefined;
  let speedKmh: number | undefined;
  let engineTempC: number | undefined;
  let cargoTempC: number | undefined;
  let roadRoughnessIri: number | undefined;
  let signalDbm: number | undefined;

  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      if (obj.vehicleId || obj.id) vehicleId = String(obj.vehicleId ?? obj.id).toUpperCase();
      if (typeof obj.lat === 'number') lat = obj.lat;
      if (typeof obj.lng === 'number') lng = obj.lng;
      if (typeof obj.speedKmh === 'number') speedKmh = obj.speedKmh;
      if (typeof obj.engineTempC === 'number') engineTempC = obj.engineTempC;
      if (typeof obj.cargoTempC === 'number') cargoTempC = obj.cargoTempC;
      if (typeof obj.roadRoughnessIri === 'number') roadRoughnessIri = obj.roadRoughnessIri;
      if (typeof obj.signalDbm === 'number') signalDbm = obj.signalDbm;
    } catch {
      // Fallback to token parsing
    }
  } else {
    const clean = trimmed.replace(/\*$/, '');
    const tokens = clean.split(',').map((t) => t.trim());
    for (const tok of tokens) {
      if (/^VO-\d+/i.test(tok)) {
        vehicleId = tok.toUpperCase();
        continue;
      }
      const [kRaw, vRaw] = tok.split(':');
      if (!vRaw) continue;
      const key = kRaw.toUpperCase();
      const num = parseFloat(vRaw);
      if (Number.isNaN(num)) continue;
      if (key === 'LAT') lat = num;
      else if (key === 'LNG' || key === 'LON') lng = num;
      else if (key === 'SPD' || key === 'SPEED') speedKmh = Math.round(num);
      else if (key === 'ENG' || key === 'ETEMP') engineTempC = Number(num.toFixed(1));
      else if (key === 'TEMP' || key === 'CTEMP') cargoTempC = Number(num.toFixed(1));
      else if (key === 'IRI' || key === 'ROUGH') roadRoughnessIri = Number(num.toFixed(2));
      else if (key === 'RSSI' || key === 'DBM') signalDbm = Math.round(num);
    }
  }

  const anomalies: string[] = [];
  if (engineTempC !== undefined && engineTempC > 92) anomalies.push('ENGINE_OVERHEAT');
  if (cargoTempC !== undefined && cargoTempC > 5.5 && cargoTempC < 12) anomalies.push('THERMAL_EXCURSION');
  if (roadRoughnessIri !== undefined && roadRoughnessIri > 4.5) anomalies.push('HIGH_ROUGHNESS');
  if (speedKmh !== undefined && speedKmh < 25) anomalies.push('SPEED_DROP');
  if (signalDbm !== undefined && signalDbm <= -110) anomalies.push('RF_SHADOW');

  const parts: string[] = [];
  if (speedKmh !== undefined) parts.push(`${speedKmh} km/h`);
  if (engineTempC !== undefined) parts.push(`Eng ${engineTempC}°C`);
  if (cargoTempC !== undefined) parts.push(`Cargo ${cargoTempC}°C`);
  if (roadRoughnessIri !== undefined) parts.push(`IRI ${roadRoughnessIri}`);
  if (signalDbm !== undefined) parts.push(`${signalDbm} dBm`);

  return {
    raw: trimmed,
    vehicleId,
    lat,
    lng,
    speedKmh,
    engineTempC,
    cargoTempC,
    roadRoughnessIri,
    signalDbm,
    anomalies,
    summary: `${vehicleId} UART Telemetry (${parts.join(' · ') || 'frame parsed'})${
      anomalies.length > 0 ? ` [ALERTS: ${anomalies.join(', ')}]` : ''
    }`,
  };
}

export interface SerialBridgeHandle {
  close: () => Promise<void>;
}

export async function connectWebSerialPort(
  baudRate: number,
  onLine: (line: string) => void,
  onDisconnect: (reason?: string) => void
): Promise<SerialBridgeHandle> {
  if (!isWebSerialSupported()) {
    throw new Error('WebSerial API is not supported in this browser (use Chrome/Edge or Simulated Serial Stream).');
  }

  const navSerial = navigator as unknown as {
    serial: {
      requestPort: () => Promise<{
        open: (opts: { baudRate: number }) => Promise<void>;
        close: () => Promise<void>;
        readable: ReadableStream<Uint8Array> | null;
      }>;
    };
  };

  const port = await navSerial.serial.requestPort();
  await port.open({ baudRate });

  let cancelled = false;
  let reader: ReadableStreamDefaultReader<string> | null = null;

  if (port.readable) {
    const decoder = new TextDecoderStream();
    port.readable.pipeTo(decoder.writable as WritableStream<Uint8Array>).catch(() => undefined);
    reader = decoder.readable.getReader();

    let buffer = '';
    (async () => {
      try {
        while (!cancelled && reader) {
          const { value, done } = await reader.read();
          if (done) break;
          if (!value) continue;
          buffer += value;
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            if (line.trim()) onLine(line.trim());
          }
        }
      } catch (err) {
        if (!cancelled) {
          onDisconnect(err instanceof Error ? err.message : 'Serial stream interrupted');
        }
      }
    })();
  }

  return {
    close: async () => {
      cancelled = true;
      try {
        await reader?.cancel();
      } catch {
        // Ignore
      }
      try {
        await port.close();
      } catch {
        // Ignore
      }
      onDisconnect('Disconnected');
    },
  };
}
