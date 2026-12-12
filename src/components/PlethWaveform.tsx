import React, { useEffect, useRef } from 'react';
import { PI_THRESHOLD, SignalQuality } from '../lib/oximetryEngine';

interface PlethWaveformProps {
  perfusionIndex: number;
  signalQuality: SignalQuality;
  isStreaming: boolean;
  isPaused: boolean;
  spo2: number;
}

// Synthesize a realistic arterial pulse oximetry PPG waveform (systolic peak + dicrotic notch)
function ppgSample(phase: number, pi: number, poorSignal: boolean, noiseSeed: number): number {
  const p = phase % 1;
  // Primary systolic upstroke & peak around 0.22
  const systolic = Math.exp(-Math.pow((p - 0.22) / 0.085, 2));
  // Dicrotic notch / diastolic wave around 0.46
  const diastolic = 0.42 * Math.exp(-Math.pow((p - 0.48) / 0.13, 2));
  const cleanWave = systolic + diastolic;

  const amp = Math.min(1, Math.max(0.14, pi / 3.2));
  if (poorSignal) {
    const jitter =
      Math.sin(noiseSeed * 19.3) * 0.28 +
      Math.cos(noiseSeed * 43.7) * 0.22 +
      Math.sin(noiseSeed * 7.1) * 0.15;
    return cleanWave * 0.22 + jitter;
  }
  return cleanWave * amp;
}

export const PlethWaveform: React.FC<PlethWaveformProps> = ({
  perfusionIndex,
  signalQuality,
  isStreaming,
  isPaused,
  spo2,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef({
    perfusionIndex,
    signalQuality,
    isStreaming,
    isPaused,
    spo2,
  });

  useEffect(() => {
    stateRef.current = { perfusionIndex, signalQuality, isStreaming, isPaused, spo2 };
  }, [perfusionIndex, signalQuality, isStreaming, isPaused, spo2]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let rafId = 0;
    let startTime = performance.now();

    const renderFrame = (now: number) => {
      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(240, rect.width);
      const height = Math.max(96, rect.height);

      if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, height);

      // Background subtle clinical grid
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1;
      const step = 24;
      ctx.beginPath();
      for (let x = 0; x <= width; x += step) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
      }
      for (let y = 0; y <= height; y += step) {
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
      }
      ctx.stroke();

      const {
        perfusionIndex: pi,
        signalQuality: quality,
        isStreaming: streaming,
        isPaused: paused,
      } = stateRef.current;

      const baselineY = height * 0.78;
      const maxAmplitude = height * 0.62;

      if (!streaming) {
        // Flat baseline when oximeter is stopped
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.75;
        ctx.beginPath();
        ctx.moveTo(0, baselineY);
        ctx.lineTo(width, baselineY);
        ctx.stroke();
        ctx.restore();
        return;
      }

      const elapsed = paused || prefersReducedMotion ? 1.8 : (now - startTime) / 1000;
      const poor = quality === 'POOR_SIGNAL';

      ctx.strokeStyle = poor ? '#d97706' : '#0284c7';
      ctx.lineWidth = 2;
      ctx.lineJoin = 'round';
      ctx.beginPath();

      const samples = 220;
      const cyclesAcross = 3.2;
      for (let i = 0; i <= samples; i++) {
        const x = (i / samples) * width;
        const phase = (i / samples) * cyclesAcross - elapsed * 1.15;
        const positivePhase = ((phase % 1) + 1) % 1;
        const val = ppgSample(positivePhase, pi, poor, i * 0.37 + elapsed * 3.1);
        const y = baselineY - val * maxAmplitude;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      ctx.restore();

      if (!prefersReducedMotion && streaming && !paused) {
        rafId = requestAnimationFrame(renderFrame);
      }
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [isStreaming, isPaused, perfusionIndex, signalQuality]);

  const isPoor = signalQuality === 'POOR_SIGNAL';
  const piPercentWidth = Math.min(100, Math.max(4, (perfusionIndex / 4.0) * 100));

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-slate-600">
          <span className="font-semibold text-slate-900">Photoplethysmograph (PPG) & Perfusion Gate</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">Gate ≥ {PI_THRESHOLD.toFixed(1)}% PI</span>
        </div>
        <div
          className={`flex items-center gap-1.5 font-mono text-xs font-semibold tabular-nums ${
            !isStreaming
              ? 'text-slate-500'
              : isPoor
                ? 'text-amber-700'
                : 'text-emerald-700'
          }`}
        >
          <span>{!isStreaming ? '○ OFFLINE' : isPoor ? '▲ POOR_SIGNAL' : '● GOOD_SIGNAL'}</span>
          <span aria-hidden="true" className="text-slate-300">/</span>
          <span>PI {perfusionIndex.toFixed(2)}%</span>
        </div>
      </div>

      <div className="relative h-28 w-full overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
        <canvas ref={canvasRef} className="h-full w-full block" />
        {!isStreaming && (
          <div className="absolute inset-0 flex items-center justify-center bg-slate-50/75 text-xs font-medium text-slate-500">
            Start virtual oximeter in Terminal 4 to stream PPG pulse waveform
          </div>
        )}
      </div>

      {/* Perfusion Index Signal Quality Meter */}
      <div className="flex items-center gap-3">
        <span className="text-xs font-medium text-slate-600 whitespace-nowrap">Perfusion Index</span>
        <div className="relative h-2 flex-1 overflow-hidden rounded-full bg-slate-200">
          {/* Threshold marker at 0.5 / 4.0 = 12.5% */}
          <div
            className="absolute top-0 bottom-0 z-10 w-0.5 bg-slate-700"
            style={{ left: '12.5%' }}
            title="POOR_SIGNAL threshold (0.50% PI)"
          />
          <div
            className={`h-full transition-all duration-150 ${
              isPoor ? 'bg-amber-500' : 'bg-sky-600'
            }`}
            style={{ width: `${piPercentWidth}%` }}
          />
        </div>
        <span className="w-16 text-right font-mono text-xs font-semibold tabular-nums text-slate-800">
          {perfusionIndex.toFixed(2)}%
        </span>
      </div>
    </div>
  );
};
