export type AcousticMode = 'ULTRASONIC_18K' | 'AUDIBLE_DEMO';

export interface AcousticConfig {
  mode: AcousticMode;
  label: string;
  bandRangeLabel: string;
  preambleHz: number;
  spaceHz: number;
  markHz: number;
  bitDurationMs: number;
}

export function getAcousticConfig(
  mode: AcousticMode,
  bitDurationMs = 28
): AcousticConfig {
  const clampedBitMs = Math.max(14, Math.min(80, Math.round(bitDurationMs)));
  if (mode === 'AUDIBLE_DEMO') {
    return {
      mode,
      label: 'Audible Demo Band',
      bandRangeLabel: '4.2 kHz – 6.8 kHz',
      spaceHz: 4200,
      markHz: 5500,
      preambleHz: 6800,
      bitDurationMs: clampedBitMs,
    };
  }
  return {
    mode: 'ULTRASONIC_18K',
    label: 'Near-Ultrasonic Band',
    bandRangeLabel: '17.5 kHz – 19.2 kHz',
    preambleHz: 17500,
    spaceHz: 18350,
    markHz: 19200,
    bitDurationMs: clampedBitMs,
  };
}

export function computeCrc8(bytes: Uint8Array): number {
  let crc = 0x00;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x80) !== 0) {
        crc = ((crc << 1) ^ 0x07) & 0xff;
      } else {
        crc = (crc << 1) & 0xff;
      }
    }
  }
  return crc;
}

export interface EncodedAcousticFrame {
  frameBytes: Uint8Array;
  payloadHex: string;
  crcHex: string;
  bitCount: number;
  durationMs: number;
}

export function encodeAcousticPayload(
  text: string,
  bitDurationMs: number
): EncodedAcousticFrame {
  const encoder = new TextEncoder();
  const body = encoder.encode(text.slice(0, 64));
  const crc = computeCrc8(body);
  // Frame: [0xAA, 0x55, len, ...body, crc]
  const frame = new Uint8Array(4 + body.length);
  frame[0] = 0xaa;
  frame[1] = 0x55;
  frame[2] = body.length;
  frame.set(body, 3);
  frame[3 + body.length] = crc;

  const hexParts = Array.from(frame).map((b) =>
    b.toString(16).padStart(2, '0').toUpperCase()
  );
  const bitCount = frame.length * 8;
  return {
    frameBytes: frame,
    payloadHex: hexParts.join(' '),
    crcHex: crc.toString(16).padStart(2, '0').toUpperCase(),
    bitCount,
    durationMs: Math.round(bitCount * bitDurationMs + 160),
  };
}

export function decodeAcousticFrame(frameBytes: Uint8Array): {
  valid: boolean;
  decodedText: string;
  crcValid: boolean;
} {
  if (frameBytes.length < 5 || frameBytes[0] !== 0xaa || frameBytes[1] !== 0x55) {
    return { valid: false, decodedText: '', crcValid: false };
  }
  const len = frameBytes[2];
  if (frameBytes.length < 4 + len) {
    return { valid: false, decodedText: '', crcValid: false };
  }
  const body = frameBytes.slice(3, 3 + len);
  const rxCrc = frameBytes[3 + len];
  const expectedCrc = computeCrc8(body);
  const crcValid = rxCrc === expectedCrc;
  const decodedText = new TextDecoder().decode(body);
  return { valid: true, decodedText, crcValid };
}

export function getBinEnergyDb(
  freqDb: Float32Array,
  sampleRate: number,
  targetHz: number
): number {
  const nyquist = sampleRate / 2;
  const binCount = freqDb.length;
  const centerBin = Math.round((targetHz / nyquist) * binCount);
  let maxDb = -140;
  for (let b = Math.max(0, centerBin - 2); b <= Math.min(binCount - 1, centerBin + 2); b++) {
    if (freqDb[b] > maxDb) maxDb = freqDb[b];
  }
  return maxDb;
}

export type RxDecoderState = 'IDLE' | 'PREAMBLE_LOCK' | 'RECEIVING_BITS';

export interface RxLiveSample {
  peakHz: number;
  peakDb: number;
  preambleDb: number;
  markDb: number;
  spaceDb: number;
  snrDb: number;
  state: RxDecoderState;
}

/**
 * Real-time FSK frame demodulator sampling AnalyserNode frequency bins.
 */
export class AcousticRxDemodulator {
  private state: RxDecoderState = 'IDLE';
  private preambleStartMs = 0;
  private bitAnchorMs = 0;
  private bits: number[] = [];
  private lastSampledBitIndex = -1;

  reset() {
    this.state = 'IDLE';
    this.preambleStartMs = 0;
    this.bitAnchorMs = 0;
    this.bits = [];
    this.lastSampledBitIndex = -1;
  }

  process(
    freqDb: Float32Array,
    sampleRate: number,
    config: AcousticConfig,
    nowMs: number
  ): {
    telemetry: RxLiveSample;
    decoded?: { text: string; crcValid: boolean; hex: string; snrDb: number };
  } {
    const nyquist = sampleRate / 2;
    let peakBin = 0;
    let peakDb = -140;
    let sumDb = 0;
    for (let i = 1; i < freqDb.length; i++) {
      const v = freqDb[i];
      sumDb += v;
      if (v > peakDb) {
        peakDb = v;
        peakBin = i;
      }
    }
    const noiseFloorDb = sumDb / Math.max(1, freqDb.length - 1);
    const peakHz = Math.round((peakBin * nyquist) / freqDb.length);

    const preambleDb = getBinEnergyDb(freqDb, sampleRate, config.preambleHz);
    const markDb = getBinEnergyDb(freqDb, sampleRate, config.markHz);
    const spaceDb = getBinEnergyDb(freqDb, sampleRate, config.spaceHz);
    const snrDb = Number(Math.max(0, Math.max(preambleDb, markDb, spaceDb) - noiseFloorDb).toFixed(1));

    const signalThresholdDb = Math.max(-72, noiseFloorDb + 12);

    if (this.state === 'IDLE') {
      if (preambleDb > signalThresholdDb && preambleDb >= markDb && preambleDb >= spaceDb) {
        this.state = 'PREAMBLE_LOCK';
        this.preambleStartMs = nowMs;
        this.bits = [];
        this.lastSampledBitIndex = -1;
      }
    } else if (this.state === 'PREAMBLE_LOCK') {
      const elapsed = nowMs - this.preambleStartMs;
      // Wait for preamble burst (~140ms) to end and FSK data tones to begin
      if (elapsed >= 135 && (markDb > signalThresholdDb || spaceDb > signalThresholdDb)) {
        this.state = 'RECEIVING_BITS';
        this.bitAnchorMs = nowMs;
        this.lastSampledBitIndex = -1;
      } else if (elapsed > 450 && preambleDb < signalThresholdDb) {
        this.reset();
      }
    } else if (this.state === 'RECEIVING_BITS') {
      const bitIndex = Math.floor((nowMs - this.bitAnchorMs) / config.bitDurationMs);
      if (bitIndex > this.lastSampledBitIndex) {
        this.lastSampledBitIndex = bitIndex;
        if (markDb < signalThresholdDb - 10 && spaceDb < signalThresholdDb - 10) {
          // Carrier ended; attempt decode if enough bits gathered
          const result = this.tryFinalizeBits(snrDb);
          this.reset();
          return {
            telemetry: {
              peakHz,
              peakDb: Number(peakDb.toFixed(1)),
              preambleDb: Number(preambleDb.toFixed(1)),
              markDb: Number(markDb.toFixed(1)),
              spaceDb: Number(spaceDb.toFixed(1)),
              snrDb,
              state: this.state,
            },
            decoded: result ?? undefined,
          };
        }

        const bit = markDb >= spaceDb ? 1 : 0;
        this.bits.push(bit);

        if (this.bits.length >= 24) {
          const byteCount = Math.floor(this.bits.length / 8);
          if (byteCount >= 4) {
            const lenByte = this.readByte(2);
            const expectedTotalBits = (4 + lenByte) * 8;
            if (lenByte > 0 && lenByte <= 64 && this.bits.length >= expectedTotalBits) {
              const result = this.tryFinalizeBits(snrDb);
              this.reset();
              return {
                telemetry: {
                  peakHz,
                  peakDb: Number(peakDb.toFixed(1)),
                  preambleDb: Number(preambleDb.toFixed(1)),
                  markDb: Number(markDb.toFixed(1)),
                  spaceDb: Number(spaceDb.toFixed(1)),
                  snrDb,
                  state: this.state,
                },
                decoded: result ?? undefined,
              };
            }
          }
        }

        if (this.bits.length > 600) {
          this.reset();
        }
      }
    }

    return {
      telemetry: {
        peakHz,
        peakDb: Number(peakDb.toFixed(1)),
        preambleDb: Number(preambleDb.toFixed(1)),
        markDb: Number(markDb.toFixed(1)),
        spaceDb: Number(spaceDb.toFixed(1)),
        snrDb,
        state: this.state,
      },
    };
  }

  private readByte(byteIdx: number): number {
    let val = 0;
    const offset = byteIdx * 8;
    for (let b = 0; b < 8; b++) {
      val = (val << 1) | (this.bits[offset + b] ?? 0);
    }
    return val;
  }

  private tryFinalizeBits(snrDb: number) {
    const byteCount = Math.floor(this.bits.length / 8);
    if (byteCount < 5) return null;
    const bytes = new Uint8Array(byteCount);
    for (let i = 0; i < byteCount; i++) {
      bytes[i] = this.readByte(i);
    }
    const decoded = decodeAcousticFrame(bytes);
    if (!decoded.valid) return null;
    const hex = Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
      .join(' ');
    return {
      text: decoded.decodedText,
      crcValid: decoded.crcValid,
      hex,
      snrDb,
    };
  }
}

export async function transmitAcousticFrame(
  ctx: AudioContext,
  analyser: AnalyserNode,
  frame: EncodedAcousticFrame,
  config: AcousticConfig,
  volume = 0.28
): Promise<void> {
  if (ctx.state === 'suspended') {
    await ctx.resume();
  }

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.connect(gain);
  gain.connect(analyser);
  analyser.connect(ctx.destination);

  const now = ctx.currentTime + 0.03;
  const bitSec = config.bitDurationMs / 1000;

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.02, volume), now + 0.02);

  // Sync preamble burst (140ms)
  osc.frequency.setValueAtTime(config.preambleHz, now);
  let cursor = now + 0.14;

  for (let byteIdx = 0; byteIdx < frame.frameBytes.length; byteIdx++) {
    const byte = frame.frameBytes[byteIdx];
    for (let bit = 7; bit >= 0; bit--) {
      const isOne = ((byte >> bit) & 1) === 1;
      osc.frequency.setValueAtTime(isOne ? config.markHz : config.spaceHz, cursor);
      cursor += bitSec;
    }
  }

  gain.gain.setValueAtTime(Math.max(0.02, volume), cursor);
  gain.gain.exponentialRampToValueAtTime(0.0001, cursor + 0.03);

  osc.start(now);
  osc.stop(cursor + 0.04);

  return new Promise((resolve) => {
    osc.onended = () => {
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {
        // Ignore cleanup errors
      }
      resolve();
    };
  });
}
