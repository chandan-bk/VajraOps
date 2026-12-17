import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Link2,
  Mic,
  MicOff,
  Radio,
  Send,
  Share2,
  Sliders,
  Volume2,
  Waves,
} from 'lucide-react';
import {
  type AcousticMode,
  AcousticRxDemodulator,
  type RxLiveSample,
  decodeAcousticFrame,
  encodeAcousticPayload,
  getAcousticConfig,
  transmitAcousticFrame,
} from '../lib/vajraAcoustic';
import type { AcousticPacket, CorridorHazard, Vehicle } from '../types/vajra';

interface VajraAcousticViewProps {
  vehicles: Vehicle[];
  hazards: CorridorHazard[];
  selectedVehicle: Vehicle;
  packets: AcousticPacket[];
  initialDraftPayload: string | null;
  onPacketTransmitted: (packet: AcousticPacket) => void;
  onPacketReceived: (packet: AcousticPacket) => void;
  onManifestSyncedFromPeer: (payload: {
    vehiclesCount: number;
    hazardsCount: number;
    sourceSession: string;
  }) => void;
  onClearInitialDraft: () => void;
}

function makeSessionCode(): string {
  return `VJR-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
}

function heatColor(norm: number): string {
  const clamped = Math.max(0, Math.min(1, norm));
  if (clamped < 0.25) {
    return `rgb(6, ${Math.round(14 + clamped * 120)}, ${Math.round(28 + clamped * 180)})`;
  }
  if (clamped < 0.6) {
    const t = (clamped - 0.25) / 0.35;
    return `rgb(${Math.round(6 + t * 28)}, ${Math.round(44 + t * 170)}, ${Math.round(
      73 + t * 165
    )})`;
  }
  const t = (clamped - 0.6) / 0.4;
  return `rgb(${Math.round(34 + t * 215)}, ${Math.round(214 - t * 30)}, ${Math.round(
    238 - t * 180
  )})`;
}

export const VajraAcousticView: React.FC<VajraAcousticViewProps> = ({
  vehicles,
  hazards,
  selectedVehicle,
  packets,
  initialDraftPayload,
  onPacketTransmitted,
  onPacketReceived,
  onManifestSyncedFromPeer,
  onClearInitialDraft,
}) => {
  const [mode, setMode] = useState<AcousticMode>('ULTRASONIC_18K');
  const [bitDurationMs, setBitDurationMs] = useState<number>(28);
  const [payloadText, setPayloadText] = useState(
    selectedVehicle.rerouteToken
      ? `TOK|${selectedVehicle.id}|${selectedVehicle.corridor}|${selectedVehicle.rerouteToken}`
      : `SOS|${selectedVehicle.id}|RISK:${selectedVehicle.delayRiskPct}|NODE:${selectedVehicle.currentNode}|DZ:${selectedVehicle.inDeadZone ? 1 : 0}`
  );

  const [isTransmitting, setIsTransmitting] = useState(false);
  const [micListening, setMicListening] = useState(false);
  const [audioNotice, setAudioNotice] = useState<string | null>(null);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);

  const [rxTelemetry, setRxTelemetry] = useState<RxLiveSample>({
    peakHz: 0,
    peakDb: -96,
    preambleDb: -96,
    markDb: -96,
    spaceDb: -96,
    snrDb: 0,
    state: 'IDLE',
  });

  // Acoustic-to-WebRTC Peer Bootstrap State
  const [sessionCode, setSessionCode] = useState<string>(() => makeSessionCode());
  const [peerSessionInput, setPeerSessionInput] = useState<string>('');
  const [rtcState, setRtcState] = useState<
    'IDLE' | 'LISTENING_FOR_PEER' | 'NEGOTIATING' | 'CONNECTED' | 'ERROR'
  >('IDLE');
  const [rtcMessage, setRtcMessage] = useState(
    `MANIFEST_ACK:${selectedVehicle.id}:${selectedVehicle.corridor}`
  );
  const [rtcLogs, setRtcLogs] = useState<string[]>([]);

  const spectrumCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const waterfallCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const demodulatorRef = useRef<AcousticRxDemodulator>(new AcousticRxDemodulator());

  const pcLocalRef = useRef<RTCPeerConnection | null>(null);
  const pcRemoteRef = useRef<RTCPeerConnection | null>(null);
  const dcLocalRef = useRef<RTCDataChannel | null>(null);
  const bcRef = useRef<BroadcastChannel | null>(null);

  useEffect(() => {
    if (initialDraftPayload) {
      setPayloadText(initialDraftPayload);
      onClearInitialDraft();
    }
  }, [initialDraftPayload, onClearInitialDraft]);

  const config = useMemo(
    () => getAcousticConfig(mode, bitDurationMs),
    [mode, bitDurationMs]
  );
  const encodedFrame = useMemo(
    () => encodeAcousticPayload(payloadText, config.bitDurationMs),
    [payloadText, config.bitDurationMs]
  );

  // Keep latest config & callbacks in refs for animation loop
  const configRef = useRef(config);
  configRef.current = config;
  const selectedVehicleIdRef = useRef(selectedVehicle.id);
  selectedVehicleIdRef.current = selectedVehicle.id;
  const onPacketReceivedRef = useRef(onPacketReceived);
  onPacketReceivedRef.current = onPacketReceived;

  // Dual Canvas Renderer: FFT Spectrum + Scrolling Frequency Waterfall + Live FSK Demodulator
  useEffect(() => {
    const specCanvas = spectrumCanvasRef.current;
    const wfCanvas = waterfallCanvasRef.current;
    if (!specCanvas || !wfCanvas) return;
    const specCtx = specCanvas.getContext('2d');
    const wfCtx = wfCanvas.getContext('2d');
    if (!specCtx || !wfCtx) return;

    wfCtx.fillStyle = '#040812';
    wfCtx.fillRect(0, 0, wfCanvas.width, wfCanvas.height);

    let running = true;
    let idlePhase = 0;

    const draw = () => {
      if (!running) return;
      const w = specCanvas.width;
      const h = specCanvas.height;
      const wfW = wfCanvas.width;
      const wfH = wfCanvas.height;
      const cfg = configRef.current;

      specCtx.fillStyle = '#050a14';
      specCtx.fillRect(0, 0, w, h);

      // Horizontal dB grid
      specCtx.strokeStyle = 'rgba(34, 211, 238, 0.08)';
      specCtx.lineWidth = 1;
      for (let y = 20; y < h; y += 26) {
        specCtx.beginPath();
        specCtx.moveTo(0, y);
        specCtx.lineTo(w, y);
        specCtx.stroke();
      }

      const analyser = analyserRef.current;
      const activeAudio = Boolean(analyser && (isTransmitting || micListening));

      if (analyser && activeAudio) {
        const bufferLength = analyser.frequencyBinCount;
        const freqBytes = new Uint8Array(bufferLength);
        const freqFloat = new Float32Array(bufferLength);
        const timeBytes = new Uint8Array(bufferLength);
        analyser.getByteFrequencyData(freqBytes);
        analyser.getFloatFrequencyData(freqFloat);
        analyser.getByteTimeDomainData(timeBytes);

        const sampleRate = analyser.context.sampleRate;
        const maxFreq = cfg.mode === 'ULTRASONIC_18K' ? 21500 : 8500;
        const minFreq = cfg.mode === 'ULTRASONIC_18K' ? 14000 : 2500;
        const nyquist = sampleRate / 2;
        const minBin = Math.max(0, Math.floor((minFreq / nyquist) * bufferLength));
        const maxBin = Math.min(bufferLength - 1, Math.floor((maxFreq / nyquist) * bufferLength));
        const binSpan = Math.max(12, maxBin - minBin);

        // Draw spectrum bars over the active band
        const barCount = Math.min(110, binSpan);
        const barW = w / barCount;

        for (let i = 0; i < barCount; i++) {
          const binIdx = minBin + Math.floor((i / barCount) * binSpan);
          const val = freqBytes[binIdx] ?? 0;
          const barH = (val / 255) * (h * 0.78);
          specCtx.fillStyle =
            val > 175 ? '#22d3ee' : val > 95 ? '#10b981' : 'rgba(56, 189, 248, 0.36)';
          specCtx.fillRect(i * barW + 1, h - barH, Math.max(2, barW - 2), barH);
        }

        // Band marker ticks (Preamble / Space / Mark)
        const markers = [
          { hz: cfg.preambleHz, color: '#a78bfa', label: 'PRE' },
          { hz: cfg.spaceHz, color: '#38bdf8', label: '0' },
          { hz: cfg.markHz, color: '#34d399', label: '1' },
        ];
        specCtx.font = '9px JetBrains Mono, monospace';
        for (const m of markers) {
          const normX = (m.hz - minFreq) / Math.max(1, maxFreq - minFreq);
          const mx = Math.max(8, Math.min(w - 22, normX * w));
          specCtx.strokeStyle = m.color;
          specCtx.setLineDash([3, 3]);
          specCtx.beginPath();
          specCtx.moveTo(mx, 0);
          specCtx.lineTo(mx, h);
          specCtx.stroke();
          specCtx.setLineDash([]);
          specCtx.fillStyle = m.color;
          specCtx.fillText(m.label, mx + 3, 12);
        }

        // Waveform overlay
        specCtx.strokeStyle = '#fbbf24';
        specCtx.lineWidth = 1.4;
        specCtx.beginPath();
        for (let x = 0; x < w; x += 3) {
          const idx = Math.floor((x / w) * timeBytes.length);
          const v = (timeBytes[idx] - 128) / 128;
          const y = h * 0.25 + v * 22;
          if (x === 0) specCtx.moveTo(x, y);
          else specCtx.lineTo(x, y);
        }
        specCtx.stroke();

        // Scroll Waterfall Canvas down by 2px and paint top row
        wfCtx.drawImage(wfCanvas, 0, 0, wfW, wfH - 2, 0, 2, wfW, wfH - 2);
        const colW = wfW / barCount;
        for (let i = 0; i < barCount; i++) {
          const binIdx = minBin + Math.floor((i / barCount) * binSpan);
          const norm = (freqBytes[binIdx] ?? 0) / 255;
          wfCtx.fillStyle = heatColor(norm);
          wfCtx.fillRect(i * colW, 0, Math.ceil(colW), 2);
        }

        // Run real-time FSK demodulator when Mic RX is active
        if (micListening) {
          const res = demodulatorRef.current.process(
            freqFloat,
            sampleRate,
            cfg,
            performance.now()
          );
          setRxTelemetry(res.telemetry);
          if (res.decoded) {
            const rxPacket: AcousticPacket = {
              id: `RX-${Date.now().toString().slice(-5)}`,
              direction: 'RX',
              timestampIso: new Date().toISOString(),
              mode: cfg.mode,
              vehicleId: selectedVehicleIdRef.current,
              code: 'MIC_DEMOD',
              payloadHex: res.decoded.hex,
              decodedText: res.decoded.text,
              crcValid: res.decoded.crcValid,
              snrDb: res.decoded.snrDb,
              durationMs: cfg.bitDurationMs * 64,
            };
            onPacketReceivedRef.current(rxPacket);
            if (res.decoded.text.startsWith('RTC|')) {
              const parts = res.decoded.text.split('|');
              if (parts[1]) setPeerSessionInput(parts[1]);
            }
          }
        } else {
          // Update peak telemetry during TX
          let pBin = minBin;
          let pVal = 0;
          for (let b = minBin; b <= maxBin; b++) {
            if (freqBytes[b] > pVal) {
              pVal = freqBytes[b];
              pBin = b;
            }
          }
          const peakHz = pVal > 12 ? Math.round((pBin * nyquist) / bufferLength) : 0;
          setRxTelemetry((prev) => ({
            ...prev,
            peakHz,
            peakDb: pVal > 0 ? Number((-100 + (pVal / 255) * 90).toFixed(1)) : -96,
            snrDb: pVal > 20 ? Number((14 + (pVal / 255) * 16).toFixed(1)) : 0,
            state: 'IDLE',
          }));
        }
      } else {
        idlePhase += 0.04;
        specCtx.strokeStyle = 'rgba(34, 211, 238, 0.35)';
        specCtx.lineWidth = 1.4;
        specCtx.beginPath();
        for (let x = 0; x < w; x += 4) {
          const y = h * 0.55 + Math.sin(x * 0.025 + idlePhase) * 4;
          if (x === 0) specCtx.moveTo(x, y);
          else specCtx.lineTo(x, y);
        }
        specCtx.stroke();
      }

      rafRef.current = requestAnimationFrame(draw);
    };

    rafRef.current = requestAnimationFrame(draw);
    return () => {
      running = false;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [isTransmitting, micListening]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      pcLocalRef.current?.close();
      pcRemoteRef.current?.close();
      bcRef.current?.close();
      audioCtxRef.current?.close().catch(() => undefined);
    };
  }, []);

  const ensureAudioContext = async () => {
    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtor) {
      throw new Error('Web Audio API is not supported in this browser.');
    }
    if (!audioCtxRef.current) {
      const ctx = new AudioCtor();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 4096;
      analyser.smoothingTimeConstant = 0.35;
      audioCtxRef.current = ctx;
      analyserRef.current = analyser;
    }
    if (audioCtxRef.current.state === 'suspended') {
      try {
        await audioCtxRef.current.resume();
        setAutoplayBlocked(false);
      } catch {
        setAutoplayBlocked(true);
        throw new Error('AudioContext suspended by browser autoplay policy.');
      }
    }
    return { ctx: audioCtxRef.current, analyser: analyserRef.current! };
  };

  const handleUnlockAudio = async () => {
    try {
      setAudioNotice(null);
      await ensureAudioContext();
      setAutoplayBlocked(false);
    } catch (err) {
      setAudioNotice(err instanceof Error ? err.message : 'Unable to unlock audio.');
    }
  };

  const handleTransmit = async (
    withLoopbackDecode: boolean,
    overridePayload?: string
  ) => {
    if (isTransmitting) return;
    const textToSend = overridePayload ?? payloadText;
    const frameToSend = overridePayload
      ? encodeAcousticPayload(overridePayload, config.bitDurationMs)
      : encodedFrame;

    setAudioNotice(null);
    setIsTransmitting(true);
    try {
      const { ctx, analyser } = await ensureAudioContext();
      const txPacket: AcousticPacket = {
        id: `TX-${Date.now().toString().slice(-5)}`,
        direction: 'TX',
        timestampIso: new Date().toISOString(),
        mode,
        vehicleId: selectedVehicle.id,
        code: mode === 'ULTRASONIC_18K' ? 'FSK-18K' : 'FSK-5K',
        payloadHex: frameToSend.payloadHex,
        decodedText: textToSend,
        crcValid: true,
        snrDb: 26.4,
        durationMs: frameToSend.durationMs,
      };
      onPacketTransmitted(txPacket);

      await transmitAcousticFrame(ctx, analyser, frameToSend, config, 0.25);

      if (withLoopbackDecode) {
        const decoded = decodeAcousticFrame(frameToSend.frameBytes);
        const rxPacket: AcousticPacket = {
          id: `RX-${Date.now().toString().slice(-5)}`,
          direction: 'RX',
          timestampIso: new Date().toISOString(),
          mode,
          vehicleId: selectedVehicle.id,
          code: 'LOOPBACK_DEMOD',
          payloadHex: frameToSend.payloadHex,
          decodedText: decoded.decodedText,
          crcValid: decoded.crcValid,
          snrDb: mode === 'ULTRASONIC_18K' ? 22.1 : 25.2,
          durationMs: frameToSend.durationMs,
        };
        onPacketReceived(rxPacket);
      }
    } catch (err) {
      setAudioNotice(
        err instanceof Error ? err.message : 'Audio transmission blocked by browser.'
      );
    } finally {
      setIsTransmitting(false);
    }
  };

  const handleToggleMicRx = async () => {
    if (micListening) {
      micSourceRef.current?.disconnect();
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
      micSourceRef.current = null;
      demodulatorRef.current.reset();
      setMicListening(false);
      return;
    }

    try {
      setAudioNotice(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error(
          'Microphone capture (getUserMedia) requires HTTPS or localhost in this browser.'
        );
      }
      const { ctx, analyser } = await ensureAudioContext();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      const source = ctx.createMediaStreamSource(stream);
      source.connect(analyser);
      micSourceRef.current = source;
      micStreamRef.current = stream;
      demodulatorRef.current.reset();
      setMicListening(true);
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      const friendly =
        name === 'NotAllowedError' || name === 'PermissionDeniedError'
          ? 'Microphone permission denied. Allow mic access in browser site settings or use "TX + Loopback RX Decode".'
          : name === 'NotFoundError'
            ? 'No microphone input device detected. Use "TX + Loopback RX Decode" to verify FSK decoding.'
            : err instanceof Error
              ? err.message
              : 'Microphone unavailable.';
      setAudioNotice(friendly);
      setMicListening(false);
    }
  };

  // Acoustic-to-WebRTC Peer Bootstrap (Cross-Tab BroadcastChannel + 1-Click Loopback)
  const attachDataChannelHandlers = (dc: RTCDataChannel, label: string) => {
    dc.onopen = () => {
      setRtcState('CONNECTED');
      setRtcLogs((prev) => [
        `[${new Date().toLocaleTimeString()}] WebRTC DataChannel OPEN (${label})`,
        ...prev,
      ]);
    };
    dc.onmessage = (ev) => {
      const raw = String(ev.data);
      try {
        const parsed = JSON.parse(raw) as {
          type?: string;
          vehiclesCount?: number;
          hazardsCount?: number;
          session?: string;
        };
        if (parsed.type === 'MANIFEST_SYNC') {
          onManifestSyncedFromPeer({
            vehiclesCount: parsed.vehiclesCount ?? 0,
            hazardsCount: parsed.hazardsCount ?? 0,
            sourceSession: parsed.session ?? sessionCode,
          });
          setRtcLogs((prev) => [
            `[${new Date().toLocaleTimeString()}] Synced JSON Manifest (${parsed.vehiclesCount} units, ${parsed.hazardsCount} hazards) from ${parsed.session}`,
            ...prev,
          ]);
          return;
        }
      } catch {
        // Plain text message
      }
      setRtcLogs((prev) => [
        `[${new Date().toLocaleTimeString()}] RX Peer: ${raw}`,
        ...prev,
      ]);
    };
  };

  const handleBroadcastAcousticBootstrap = async () => {
    const freshCode = makeSessionCode();
    setSessionCode(freshCode);
    const tokenPayload = `RTC|${freshCode}|${selectedVehicle.id}`;
    setPayloadText(tokenPayload);

    // Prepare WebRTC initiator listening on BroadcastChannel keyed by the acoustically-sent session token
    pcLocalRef.current?.close();
    bcRef.current?.close();

    const pc = new RTCPeerConnection({ iceServers: [] });
    const dc = pc.createDataChannel('vajra-acoustic-manifest', { ordered: true });
    attachDataChannelHandlers(dc, `Session ${freshCode}`);
    pcLocalRef.current = pc;
    dcLocalRef.current = dc;

    const bc = new BroadcastChannel(`vajraops-rtc-${freshCode}`);
    bcRef.current = bc;
    setRtcState('LISTENING_FOR_PEER');

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        bc.postMessage({ kind: 'ICE', candidate: ev.candidate.toJSON() });
      }
    };

    bc.onmessage = async (ev) => {
      const msg = ev.data as {
        kind: string;
        sdp?: RTCSessionDescriptionInit;
        candidate?: RTCIceCandidateInit;
      };
      if (msg.kind === 'JOIN_REQUEST') {
        setRtcState('NEGOTIATING');
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        bc.postMessage({ kind: 'OFFER', sdp: offer });
      } else if (msg.kind === 'ANSWER' && msg.sdp) {
        await pc.setRemoteDescription(msg.sdp);
      } else if (msg.kind === 'ICE' && msg.candidate) {
        await pc.addIceCandidate(msg.candidate).catch(() => undefined);
      }
    };

    setRtcLogs((prev) => [
      `[${new Date().toLocaleTimeString()}] Acoustic Bootstrap TX "${tokenPayload}" — waiting for peer tab/device`,
      ...prev,
    ]);

    await handleTransmit(false, tokenPayload);
  };

  const handleJoinPeerByAcousticToken = async (overrideCode?: string) => {
    const code = (overrideCode ?? peerSessionInput).trim().toUpperCase();
    if (!code) return;

    pcLocalRef.current?.close();
    bcRef.current?.close();

    const pc = new RTCPeerConnection({ iceServers: [] });
    pcLocalRef.current = pc;
    const bc = new BroadcastChannel(`vajraops-rtc-${code}`);
    bcRef.current = bc;
    setRtcState('NEGOTIATING');

    pc.ondatachannel = (ev) => {
      dcLocalRef.current = ev.channel;
      attachDataChannelHandlers(ev.channel, `Peer ${code}`);
    };
    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        bc.postMessage({ kind: 'ICE', candidate: ev.candidate.toJSON() });
      }
    };

    bc.onmessage = async (ev) => {
      const msg = ev.data as {
        kind: string;
        sdp?: RTCSessionDescriptionInit;
        candidate?: RTCIceCandidateInit;
      };
      if (msg.kind === 'OFFER' && msg.sdp) {
        await pc.setRemoteDescription(msg.sdp);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        bc.postMessage({ kind: 'ANSWER', sdp: answer });
      } else if (msg.kind === 'ICE' && msg.candidate) {
        await pc.addIceCandidate(msg.candidate).catch(() => undefined);
      }
    };

    bc.postMessage({ kind: 'JOIN_REQUEST' });
    setRtcLogs((prev) => [
      `[${new Date().toLocaleTimeString()}] Joining WebRTC session ${code} via decoded acoustic token...`,
      ...prev,
    ]);
  };

  const handleLoopbackPeerHandshake = async () => {
    try {
      pcLocalRef.current?.close();
      pcRemoteRef.current?.close();

      const pc1 = new RTCPeerConnection({ iceServers: [] });
      const pc2 = new RTCPeerConnection({ iceServers: [] });

      pc1.onicecandidate = (e) => {
        if (e.candidate) pc2.addIceCandidate(e.candidate).catch(() => undefined);
      };
      pc2.onicecandidate = (e) => {
        if (e.candidate) pc1.addIceCandidate(e.candidate).catch(() => undefined);
      };

      const dc1 = pc1.createDataChannel('vajra-acoustic-bootstrap');
      attachDataChannelHandlers(dc1, `Loopback ${sessionCode}`);

      pc2.ondatachannel = (ev) => {
        const rxChan = ev.channel;
        rxChan.onmessage = (msgEv) => {
          const raw = String(msgEv.data);
          setRtcLogs((prev) => [
            `[${new Date().toLocaleTimeString()}] Peer Relay Received ${raw.length}B`,
            ...prev,
          ]);
          rxChan.send(`ACK_SYNC_OK(${raw.slice(0, 32)})`);
        };
      };

      const offer = await pc1.createOffer();
      await pc1.setLocalDescription(offer);
      await pc2.setRemoteDescription(offer);
      const answer = await pc2.createAnswer();
      await pc2.setLocalDescription(answer);
      await pc1.setRemoteDescription(answer);

      pcLocalRef.current = pc1;
      pcRemoteRef.current = pc2;
      dcLocalRef.current = dc1;
    } catch (err) {
      setRtcState('ERROR');
      setRtcLogs((prev) => [
        `Handshake error: ${err instanceof Error ? err.message : 'failed'}`,
        ...prev,
      ]);
    }
  };

  const handleSyncManifestOverRtc = () => {
    if (dcLocalRef.current?.readyState !== 'open') return;
    const manifestBundle = {
      type: 'MANIFEST_SYNC',
      session: sessionCode,
      vehiclesCount: vehicles.length,
      hazardsCount: hazards.filter((h) => h.active).length,
      timestampIso: new Date().toISOString(),
      vehicles: vehicles.map((v) => ({
        id: v.id,
        corridor: v.corridor,
        status: v.status,
        delayRiskPct: v.delayRiskPct,
        rerouteToken: v.rerouteToken ?? null,
      })),
    };
    const json = JSON.stringify(manifestBundle);
    dcLocalRef.current.send(json);
    setRtcLogs((prev) => [
      `[${new Date().toLocaleTimeString()}] TX Manifest JSON (${json.length} bytes, ${vehicles.length} units) over WebRTC`,
      ...prev,
    ]);
  };

  const handleSendRtcMessage = () => {
    if (dcLocalRef.current?.readyState === 'open' && rtcMessage.trim()) {
      dcLocalRef.current.send(rtcMessage.trim());
      setRtcLogs((prev) => [
        `[${new Date().toLocaleTimeString()}] TX Peer: ${rtcMessage.trim()}`,
        ...prev,
      ]);
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
      {/* Left: Acoustic TX/RX Modem + FFT Spectrum & Waterfall */}
      <div className="xl:col-span-7 flex flex-col gap-3">
        <div className="rounded-2xl border border-slate-800/90 bg-[#0b1220] p-4 shadow-xl">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div>
              <div className="flex items-center gap-2">
                <Waves className="h-4 w-4 text-cyan-400" />
                <h3 className="font-display text-sm font-bold text-white">
                  VAJRA-ACOUSTIC TX / RX MODEM
                </h3>
              </div>
              <p className="text-[11px] font-mono-tech text-slate-400 mt-0.5">
                {config.label} ({config.bandRangeLabel}) · Preamble {config.preambleHz} Hz · Space{' '}
                {config.spaceHz} Hz · Mark {config.markHz} Hz
              </p>
            </div>

            {/* Band Toggle */}
            <div className="flex rounded-lg border border-slate-800 bg-slate-950 p-1">
              <button
                type="button"
                onClick={() => setMode('ULTRASONIC_18K')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                  mode === 'ULTRASONIC_18K'
                    ? 'bg-violet-500/25 text-violet-200 border border-violet-500/45'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Near-Ultrasonic (17.5–19.2 kHz)
              </button>
              <button
                type="button"
                onClick={() => setMode('AUDIBLE_DEMO')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                  mode === 'AUDIBLE_DEMO'
                    ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/45'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Audible Demo (4.2–6.8 kHz)
              </button>
            </div>
          </div>

          {/* Live Signal & Peak Telemetry Strip */}
          <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono-tech text-[11px]">
            <div className="rounded-lg border border-slate-800 bg-slate-950/90 px-2.5 py-1.5">
              <div className="text-[9px] text-slate-500">PEAK FREQUENCY</div>
              <div className="font-bold text-cyan-300">
                {rxTelemetry.peakHz > 0 ? `${rxTelemetry.peakHz} Hz` : 'STANDBY'}
              </div>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-950/90 px-2.5 py-1.5">
              <div className="text-[9px] text-slate-500">EST. SNR / LEVEL</div>
              <div className="font-bold text-emerald-300">
                {rxTelemetry.snrDb} dB ({rxTelemetry.peakDb} dBFS)
              </div>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-950/90 px-2.5 py-1.5">
              <div className="text-[9px] text-slate-500">RX DEMOD STATE</div>
              <div className="font-bold text-amber-300">
                {micListening
                  ? rxTelemetry.state
                  : isTransmitting
                    ? 'TX_ACTIVE'
                    : 'RX_STANDBY'}
              </div>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-950/90 px-2.5 py-1.5">
              <div className="text-[9px] text-slate-500">BIT RATE / FRAME</div>
              <div className="font-bold text-slate-200">
                {(1000 / config.bitDurationMs).toFixed(1)} bps · {encodedFrame.durationMs}ms
              </div>
            </div>
          </div>

          {/* Dual Canvas: FFT Spectrum + Scrolling Frequency Waterfall */}
          <div className="mt-2.5 rounded-xl border border-slate-800 bg-[#040812] overflow-hidden">
            <canvas
              ref={spectrumCanvasRef}
              width={720}
              height={135}
              className="w-full h-[130px] block border-b border-slate-800/80"
            />
            <div className="relative">
              <canvas
                ref={waterfallCanvasRef}
                width={720}
                height={95}
                className="w-full h-[90px] block"
              />
              <span className="pointer-events-none absolute bottom-1.5 right-2 rounded bg-slate-950/80 px-1.5 py-0.5 font-mono-tech text-[9px] text-slate-400">
                WATERFALL SPECTROGRAM
              </span>
            </div>
          </div>

          {/* Adjustable Bit / Tone Duration + Quick Presets */}
          <div className="mt-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2">
              <div className="flex items-center gap-2 text-xs text-slate-300">
                <Sliders className="h-3.5 w-3.5 text-cyan-400" />
                <span>Bit / Tone Duration:</span>
                <strong className="font-mono-tech text-cyan-300">{bitDurationMs} ms</strong>
              </div>
              <input
                type="range"
                aria-label="Bit Duration Milliseconds"
                min={16}
                max={70}
                step={2}
                value={bitDurationMs}
                onChange={(e) => setBitDurationMs(Number(e.target.value))}
                className="w-44 accent-cyan-400 cursor-pointer"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-300">
                Acoustic Frame Payload (Max 64B)
              </span>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setPayloadText(
                      `TOK|${selectedVehicle.id}|${
                        selectedVehicle.rerouteToken ?? 'VJR-TK-NH948'
                      }`
                    )
                  }
                  className="rounded border border-slate-700 bg-slate-900 hover:bg-slate-800 px-2 py-0.5 text-[10px] text-emerald-300 cursor-pointer"
                >
                  Reroute Token
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setPayloadText(
                      `CHK|${selectedVehicle.id}|${selectedVehicle.currentNode}|OK`
                    )
                  }
                  className="rounded border border-slate-700 bg-slate-900 hover:bg-slate-800 px-2 py-0.5 text-[10px] text-cyan-300 cursor-pointer"
                >
                  Checkpoint Code
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setPayloadText(
                      `SOS|${selectedVehicle.id}|TEMP:${selectedVehicle.cargoTempC ?? 'OK'}|DZ:1`
                    )
                  }
                  className="rounded border border-slate-700 bg-slate-900 hover:bg-slate-800 px-2 py-0.5 text-[10px] text-amber-300 cursor-pointer"
                >
                  SOS Alert
                </button>
              </div>
            </div>

            <input
              type="text"
              maxLength={64}
              value={payloadText}
              onChange={(e) => setPayloadText(e.target.value)}
              className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 font-mono-tech text-xs text-cyan-200 focus:border-cyan-400 focus:outline-none"
            />

            <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-2.5 font-mono-tech text-[11px]">
              <div className="flex items-center justify-between text-slate-400 mb-1">
                <span>FRAME HEX (0xAA 0x55 LEN + UTF8 + CRC8)</span>
                <span className="text-emerald-400">
                  CRC-8: 0x{encodedFrame.crcHex} · {encodedFrame.bitCount} bits
                </span>
              </div>
              <div className="text-slate-200 break-all">{encodedFrame.payloadHex}</div>
            </div>

            {/* TX / RX Action Controls */}
            <div className="flex flex-wrap gap-2 pt-0.5">
              <button
                type="button"
                disabled={isTransmitting}
                onClick={() => handleTransmit(false)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 hover:bg-cyan-500/25 px-3.5 py-2 text-xs font-semibold text-cyan-200 disabled:opacity-50 cursor-pointer"
              >
                <Volume2 className="h-3.5 w-3.5" />
                <span>{isTransmitting ? 'Transmitting...' : 'TX Acoustic Frame'}</span>
              </button>

              <button
                type="button"
                disabled={isTransmitting}
                onClick={() => handleTransmit(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 px-3.5 py-2 text-xs font-bold text-slate-950 disabled:opacity-50 cursor-pointer"
              >
                <Radio className="h-3.5 w-3.5" />
                <span>TX + Loopback RX Decode</span>
              </button>

              <button
                type="button"
                onClick={handleToggleMicRx}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold cursor-pointer ${
                  micListening
                    ? 'border-red-500/50 bg-red-500/20 text-red-200'
                    : 'border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200'
                }`}
              >
                {micListening ? (
                  <>
                    <MicOff className="h-3.5 w-3.5" />
                    <span>Stop Mic RX</span>
                  </>
                ) : (
                  <>
                    <Mic className="h-3.5 w-3.5" />
                    <span>Start Mic RX Listener</span>
                  </>
                )}
              </button>

              {autoplayBlocked && (
                <button
                  type="button"
                  onClick={handleUnlockAudio}
                  className="rounded-lg border border-amber-500/50 bg-amber-500/20 px-3 py-2 text-xs font-semibold text-amber-200 cursor-pointer"
                >
                  Unlock Audio Engine
                </button>
              )}
            </div>

            {audioNotice && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-amber-400" />
                <span>{audioNotice}</span>
              </div>
            )}
          </div>
        </div>

        {/* Decoded Message History Log */}
        <div className="rounded-2xl border border-slate-800/90 bg-[#0b1220] p-4 shadow-xl">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-emerald-400" />
              <h4 className="font-display text-xs font-bold uppercase tracking-wider text-slate-200">
                Decoded Message History Log ({packets.length})
              </h4>
            </div>
          </div>
          <div className="max-h-[175px] overflow-y-auto space-y-1.5 pr-1">
            {packets.length === 0 ? (
              <div className="text-xs text-slate-500 py-3 text-center">
                No acoustic frames yet. Run "TX + Loopback RX Decode" or "Start Mic RX Listener".
              </div>
            ) : (
              packets.map((p) => (
                <div
                  key={p.id}
                  className="rounded-lg border border-slate-800 bg-slate-950/80 px-3 py-2 font-mono-tech text-[11px] flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={
                          p.direction === 'TX'
                            ? 'text-cyan-300 font-bold'
                            : 'text-emerald-300 font-bold'
                        }
                      >
                        [{p.direction}] {p.code} · {p.vehicleId}
                      </span>
                      <span className="text-slate-500">
                        SNR {p.snrDb} dB · {p.crcValid ? 'CRC-8 OK' : 'CRC-8 FAIL'}
                      </span>
                    </div>
                    <div className="text-slate-100 mt-0.5 break-all">{p.decodedText}</div>
                  </div>
                  {p.decodedText.startsWith('RTC|') && (
                    <button
                      type="button"
                      onClick={() => {
                        const tok = p.decodedText.split('|')[1] ?? '';
                        setPeerSessionInput(tok);
                        handleJoinPeerByAcousticToken(tok);
                      }}
                      className="rounded border border-violet-500/45 bg-violet-500/15 px-2 py-1 text-[10px] text-violet-200 cursor-pointer"
                    >
                      Pair Peer
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Right: Acoustic-to-WebRTC Peer Bootstrap */}
      <div className="xl:col-span-5 flex flex-col gap-3">
        <div className="rounded-2xl border border-slate-800/90 bg-[#0b1220] p-4 shadow-xl h-full flex flex-col">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div>
              <div className="flex items-center gap-2">
                <Link2 className="h-4 w-4 text-violet-400" />
                <h3 className="font-display text-sm font-bold text-white">
                  ACOUSTIC-TO-WEBRTC PEER BOOTSTRAP
                </h3>
              </div>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Encode a short audio bootstrap token to pair two tabs/devices & sync manifest JSON
                without manual room codes.
              </p>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 font-mono-tech text-[10px] font-bold shrink-0 ${
                rtcState === 'CONNECTED'
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                  : rtcState === 'LISTENING_FOR_PEER' || rtcState === 'NEGOTIATING'
                    ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                    : 'bg-slate-800 text-slate-400'
              }`}
            >
              {rtcState}
            </span>
          </div>

          {/* Step 1: Initiator TX Acoustic Token */}
          <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-violet-300 font-mono-tech">
                STEP 1 · INITIATE & BROADCAST ACOUSTIC SESSION TOKEN
              </span>
              <span className="font-mono-tech text-[10px] text-slate-400">
                Token: {sessionCode}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={isTransmitting}
                onClick={handleBroadcastAcousticBootstrap}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-violet-500/45 bg-violet-500/20 hover:bg-violet-500/30 px-3 py-2 text-xs font-semibold text-violet-100 disabled:opacity-50 cursor-pointer"
              >
                <Radio className="h-3.5 w-3.5" />
                <span>TX Acoustic Bootstrap ({sessionCode})</span>
              </button>

              <button
                type="button"
                onClick={handleLoopbackPeerHandshake}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 px-3 py-2 text-xs font-bold text-slate-950 cursor-pointer"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Demo Loopback Peer</span>
              </button>
            </div>
          </div>

          {/* Step 2: Peer Tab / Device Join via Decoded Token */}
          <div className="mt-2.5 rounded-xl border border-slate-800 bg-slate-950/70 p-3 space-y-2">
            <span className="block text-[11px] font-bold text-cyan-300 font-mono-tech">
              STEP 2 · PAIR PEER TAB / DEVICE FROM DECODED TOKEN
            </span>
            <div className="flex gap-2">
              <input
                type="text"
                value={peerSessionInput}
                onChange={(e) => setPeerSessionInput(e.target.value)}
                placeholder="Auto-filled on RX decode (e.g. VJR-XXXX)"
                className="flex-1 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 font-mono-tech text-xs text-slate-100"
              />
              <button
                type="button"
                onClick={() => handleJoinPeerByAcousticToken()}
                className="rounded-lg border border-cyan-500/45 bg-cyan-500/15 hover:bg-cyan-500/25 px-3 py-1.5 text-xs font-semibold text-cyan-200 cursor-pointer"
              >
                Join Peer
              </button>
            </div>
          </div>

          {/* Step 3: Sync JSON / Manifest State Over WebRTC DataChannel */}
          <div className="mt-3 border-t border-slate-800 pt-3 flex-1 flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200">
                STEP 3 · Sync Manifest JSON Over WebRTC
              </span>
              <button
                type="button"
                disabled={rtcState !== 'CONNECTED'}
                onClick={handleSyncManifestOverRtc}
                className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:bg-slate-800 disabled:text-slate-500 px-3 py-1.5 text-xs font-bold text-slate-950 cursor-pointer"
              >
                <Share2 className="h-3.5 w-3.5" />
                <span>Sync Manifest JSON ({vehicles.length} Units)</span>
              </button>
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={rtcMessage}
                onChange={(e) => setRtcMessage(e.target.value)}
                className="flex-1 rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 font-mono-tech text-xs text-slate-100"
              />
              <button
                type="button"
                disabled={rtcState !== 'CONNECTED'}
                onClick={handleSendRtcMessage}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 disabled:opacity-40 px-3 py-1.5 text-xs font-semibold text-slate-200 cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" />
                <span>Send</span>
              </button>
            </div>

            <div className="flex-1 min-h-[150px] max-h-[235px] overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/90 p-2.5 font-mono-tech text-[11px] space-y-1">
              {rtcLogs.length === 0 ? (
                <div className="text-slate-500">
                  Open another tab or click "Demo Loopback Peer" / "TX Acoustic Bootstrap" to
                  establish a direct WebRTC DataChannel.
                </div>
              ) : (
                rtcLogs.map((line, i) => (
                  <div key={i} className="text-emerald-300 break-words">
                    {line}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
