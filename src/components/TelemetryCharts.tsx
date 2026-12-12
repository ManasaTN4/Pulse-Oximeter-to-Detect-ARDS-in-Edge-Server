import React, { useMemo, useState } from 'react';
import {
  MEDIAN_WINDOW_SIZE,
  OximeterReading,
  SF_ALERT_THRESHOLD,
  SF_CHECK_SPO2_MAX,
  SF_MODERATE_THRESHOLD,
  SF_SEVERE_THRESHOLD,
  computeMedian,
  getStatusMetadata,
} from '../lib/oximetryEngine';

interface TelemetryChartsProps {
  readings: OximeterReading[];
  goodBuffer: number[];
  rejectedCount: number;
}

export const TelemetryCharts: React.FC<TelemetryChartsProps> = ({
  readings,
  goodBuffer,
  rejectedCount,
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const visibleReadings = useMemo(() => readings.slice(-90), [readings]);

  const bufferStats = useMemo(() => {
    if (goodBuffer.length === 0) {
      return { min: null, max: null, median: null };
    }
    const sorted = [...goodBuffer].sort((a, b) => a - b);
    return {
      min: sorted[0],
      max: sorted[sorted.length - 1],
      median: computeMedian(goodBuffer),
    };
  }, [goodBuffer]);

  // SVG Chart coordinate system
  const width = 760;
  const spo2Height = 165;
  const sfHeight = 195;
  const padLeft = 46;
  const padRight = 18;
  const padTop = 14;
  const padBottom = 22;

  const plotWidth = width - padLeft - padRight;

  // SpO2 y-axis: 78% to 101%
  const spo2Min = 78;
  const spo2Max = 101;
  const mapSpo2Y = (val: number) => {
    const clamped = Math.min(spo2Max, Math.max(spo2Min, val));
    return (
      padTop +
      ((spo2Max - clamped) / (spo2Max - spo2Min)) * (spo2Height - padTop - padBottom)
    );
  };

  // S/F y-axis: 100 to 460
  const sfMin = 100;
  const sfMax = 460;
  const mapSfY = (val: number) => {
    const clamped = Math.min(sfMax, Math.max(sfMin, val));
    return (
      padTop + ((sfMax - clamped) / (sfMax - sfMin)) * (sfHeight - padTop - padBottom)
    );
  };

  const count = visibleReadings.length;
  const mapX = (index: number) => {
    if (count <= 1) return padLeft + plotWidth * 0.5;
    return padLeft + (index / Math.max(1, count - 1)) * plotWidth;
  };

  const rawSpo2Path = useMemo(() => {
    if (visibleReadings.length === 0) return '';
    return visibleReadings
      .map((r, idx) => `${idx === 0 ? 'M' : 'L'} ${mapX(idx).toFixed(1)} ${mapSpo2Y(r.rawSpo2).toFixed(1)}`)
      .join(' ');
  }, [visibleReadings]);

  const medianSpo2Path = useMemo(() => {
    const pts = visibleReadings
      .map((r, idx) => (r.medianSpo2 !== null ? { idx, val: r.medianSpo2 } : null))
      .filter((x): x is { idx: number; val: number } => x !== null);
    if (pts.length === 0) return '';
    return pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${mapX(p.idx).toFixed(1)} ${mapSpo2Y(p.val).toFixed(1)}`)
      .join(' ');
  }, [visibleReadings]);

  const sfPath = useMemo(() => {
    let path = '';
    let penDown = false;
    visibleReadings.forEach((r, idx) => {
      if (r.sfRatio !== null) {
        const cmd = penDown ? 'L' : 'M';
        path += `${cmd} ${mapX(idx).toFixed(1)} ${mapSfY(r.sfRatio).toFixed(1)} `;
        penDown = true;
      } else {
        penDown = false;
      }
    });
    return path.trim();
  }, [visibleReadings]);

  const hoveredReading =
    hoverIdx !== null && visibleReadings[hoverIdx] ? visibleReadings[hoverIdx] : null;

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (visibleReadings.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * width;
    const ratio = (relX - padLeft) / plotWidth;
    if (ratio < 0 || ratio > 1) {
      setHoverIdx(null);
      return;
    }
    const idx = Math.round(ratio * Math.max(0, visibleReadings.length - 1));
    setHoverIdx(Math.min(visibleReadings.length - 1, Math.max(0, idx)));
  };

  return (
    <div id="telemetry" className="flex flex-col gap-6">
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Time-Series Telemetry & S/F Ratio Classification
          </h2>
          <p className="text-sm text-slate-600">
            Raw oximeter stream filtered for poor perfusion, smoothed over 30 good readings, and evaluated when SpO2 ≤ 97%.
          </p>
        </div>
        {hoveredReading ? (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs tabular-nums text-slate-700">
            <span className="font-semibold text-slate-900">t+{hoveredReading.elapsedSec}s</span>
            <span aria-hidden="true">·</span>
            <span>Raw {hoveredReading.rawSpo2.toFixed(1)}%</span>
            <span aria-hidden="true">·</span>
            <span>
              Med{' '}
              {hoveredReading.medianSpo2 !== null
                ? `${hoveredReading.medianSpo2.toFixed(1)}%`
                : '--'}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              S/F {hoveredReading.sfRatio !== null ? hoveredReading.sfRatio.toFixed(1) : '--'}
            </span>
            <span aria-hidden="true">·</span>
            <span className={getStatusMetadata(hoveredReading.status).textColor}>
              {hoveredReading.signalQuality === 'POOR_SIGNAL'
                ? 'POOR_SIGNAL'
                : hoveredReading.status}
            </span>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500">
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-4 bg-slate-400" />
              Raw SpO2
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-4 bg-sky-600" />
              30-Reading Median
            </span>
            <span className="flex items-center gap-1.5">
              <span className="font-mono font-bold text-amber-600">×</span>
              POOR_SIGNAL
            </span>
          </div>
        )}
      </div>

      {/* Chart 1: SpO2 Raw vs Median */}
      <div className="rounded-lg border border-slate-200 bg-white p-3">
        <div className="mb-1 flex items-center justify-between px-1 text-xs text-slate-500">
          <span className="font-medium text-slate-700">SpO2 Oxygen Saturation (%)</span>
          <span className="font-mono tabular-nums">97.0% S/F evaluation gate</span>
        </div>
        <svg
          viewBox={`0 0 ${width} ${spo2Height}`}
          className="h-44 w-full cursor-crosshair select-none"
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverIdx(null)}
          role="img"
          aria-label="SpO2 raw and 30-reading median time series chart"
        >
          {/* Horizontal grid lines */}
          {[100, 97, 94, 90, 85, 80].map((tick) => {
            const y = mapSpo2Y(tick);
            const isGate = tick === SF_CHECK_SPO2_MAX;
            return (
              <g key={tick}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke={isGate ? '#0284c7' : '#e2e8f0'}
                  strokeWidth={isGate ? 1.25 : 1}
                  strokeDasharray={isGate ? '4 4' : undefined}
                />
                <text
                  x={padLeft - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  className={`font-mono text-[10px] ${
                    isGate ? 'fill-sky-700 font-semibold' : 'fill-slate-400'
                  }`}
                >
                  {tick}%
                </text>
              </g>
            );
          })}

          {visibleReadings.length === 0 ? (
            <text
              x={width / 2}
              y={spo2Height / 2}
              textAnchor="middle"
              className="fill-slate-400 text-xs"
            >
              Awaiting oximeter packets...
            </text>
          ) : (
            <>
              {/* Raw SpO2 trace */}
              <path
                d={rawSpo2Path}
                fill="none"
                stroke="#94a3b8"
                strokeWidth="1.5"
                strokeDasharray="3 2"
              />
              {/* Median SpO2 trace */}
              {medianSpo2Path && (
                <path
                  d={medianSpo2Path}
                  fill="none"
                  stroke="#0284c7"
                  strokeWidth="2.5"
                  strokeLinejoin="round"
                />
              )}
              {/* POOR_SIGNAL x-markers */}
              {visibleReadings.map((r, idx) =>
                r.signalQuality === 'POOR_SIGNAL' ? (
                  <g
                    key={r.id}
                    transform={`translate(${mapX(idx)}, ${mapSpo2Y(r.rawSpo2)})`}
                  >
                    <line x1="-3.5" y1="-3.5" x2="3.5" y2="3.5" stroke="#d97706" strokeWidth="1.8" />
                    <line x1="3.5" y1="-3.5" x2="-3.5" y2="3.5" stroke="#d97706" strokeWidth="1.8" />
                  </g>
                ) : null
              )}
              {/* Hover crosshair */}
              {hoverIdx !== null && visibleReadings[hoverIdx] && (
                <line
                  x1={mapX(hoverIdx)}
                  y1={padTop}
                  x2={mapX(hoverIdx)}
                  y2={spo2Height - padBottom}
                  stroke="#0f172a"
                  strokeWidth="1"
                  strokeDasharray="2 2"
                />
              )}
            </>
          )}
        </svg>
      </div>

      {/* Chart 2: S/F Ratio & Oxygenation Classification Bands */}
      <div className="rounded-lg border border-slate-200 bg-white p-3">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate-500">
          <span className="font-medium text-slate-700">
            S/F Ratio (Median SpO2 ÷ FiO2) & ARDS Severity Thresholds
          </span>
          <span className="font-mono tabular-nums">
            Mild ≤ {SF_ALERT_THRESHOLD} · Moderate ≤ {SF_MODERATE_THRESHOLD} · Severe ≤ {SF_SEVERE_THRESHOLD}
          </span>
        </div>
        <svg
          viewBox={`0 0 ${width} ${sfHeight}`}
          className="h-48 w-full cursor-crosshair select-none"
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverIdx(null)}
          role="img"
          aria-label="S/F ratio time series chart with mild, moderate, and severe threshold bands"
        >
          {/* Shaded classification bands */}
          {/* Mild band: 235 to 315 */}
          <rect
            x={padLeft}
            y={mapSfY(SF_ALERT_THRESHOLD)}
            width={plotWidth}
            height={mapSfY(SF_MODERATE_THRESHOLD) - mapSfY(SF_ALERT_THRESHOLD)}
            fill="#fef3c7"
            fillOpacity="0.45"
          />
          {/* Moderate band: 148 to 235 */}
          <rect
            x={padLeft}
            y={mapSfY(SF_MODERATE_THRESHOLD)}
            width={plotWidth}
            height={mapSfY(SF_SEVERE_THRESHOLD) - mapSfY(SF_MODERATE_THRESHOLD)}
            fill="#ffedd5"
            fillOpacity="0.55"
          />
          {/* Severe band: 100 to 148 */}
          <rect
            x={padLeft}
            y={mapSfY(SF_SEVERE_THRESHOLD)}
            width={plotWidth}
            height={mapSfY(sfMin) - mapSfY(SF_SEVERE_THRESHOLD)}
            fill="#ffe4e6"
            fillOpacity="0.55"
          />

          {/* Threshold lines */}
          {[
            { val: 400, label: '400', color: '#e2e8f0', text: 'fill-slate-400', tag: '' },
            { val: 315, label: '315', color: '#d97706', text: 'fill-amber-700 font-semibold', tag: 'MILD ≤ 315' },
            { val: 235, label: '235', color: '#ea580c', text: 'fill-orange-700 font-semibold', tag: 'MODERATE ≤ 235' },
            { val: 148, label: '148', color: '#e11d48', text: 'fill-rose-700 font-semibold', tag: 'SEVERE ≤ 148' },
          ].map((line) => {
            const y = mapSfY(line.val);
            return (
              <g key={line.val}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke={line.color}
                  strokeWidth={line.tag ? 1.25 : 1}
                  strokeDasharray={line.tag ? '5 3' : undefined}
                />
                <text
                  x={padLeft - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  className={`font-mono text-[10px] ${line.text}`}
                >
                  {line.label}
                </text>
                {line.tag && (
                  <text
                    x={width - padRight - 4}
                    y={y - 4}
                    textAnchor="end"
                    className={`font-mono text-[9.5px] ${line.text}`}
                  >
                    {line.tag}
                  </text>
                )}
              </g>
            );
          })}

          {sfPath ? (
            <path
              d={sfPath}
              fill="none"
              stroke="#0f172a"
              strokeWidth="2.25"
              strokeLinejoin="round"
            />
          ) : (
            <text
              x={width / 2}
              y={sfHeight / 2}
              textAnchor="middle"
              className="fill-slate-400 text-xs"
            >
              {goodBuffer.length < MEDIAN_WINDOW_SIZE
                ? `Warming up median window (${goodBuffer.length}/${MEDIAN_WINDOW_SIZE} good readings)...`
                : 'S/F ratio checked once median SpO2 drops to 97.0% or lower'}
            </text>
          )}

          {/* Plot latest point */}
          {visibleReadings.length > 0 &&
            visibleReadings[visibleReadings.length - 1].sfRatio !== null && (
              <circle
                cx={mapX(visibleReadings.length - 1)}
                cy={mapSfY(visibleReadings[visibleReadings.length - 1].sfRatio!)}
                r="4"
                fill="#0284c7"
                stroke="#ffffff"
                strokeWidth="1.5"
              />
            )}

          {hoverIdx !== null && visibleReadings[hoverIdx] && (
            <line
              x1={mapX(hoverIdx)}
              y1={padTop}
              x2={mapX(hoverIdx)}
              y2={sfHeight - padBottom}
              stroke="#0f172a"
              strokeWidth="1"
              strokeDasharray="2 2"
            />
          )}
        </svg>
      </div>

      {/* Step 3: 30-Sample Rolling Median Buffer Inspector */}
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs">
            <span className="font-semibold text-slate-900">
              Rolling 30-Reading Good-Signal Buffer
            </span>
            <span aria-hidden="true" className="text-slate-400">·</span>
            <span className="font-mono tabular-nums text-slate-600">
              {goodBuffer.length}/{MEDIAN_WINDOW_SIZE} slots filled
            </span>
            <span aria-hidden="true" className="text-slate-400">·</span>
            <span className="font-mono tabular-nums text-amber-700">
              {rejectedCount} POOR_SIGNAL rejected
            </span>
          </div>
          <div className="font-mono text-xs tabular-nums text-slate-700">
            {bufferStats.median !== null ? (
              <span>
                Min {bufferStats.min?.toFixed(1)}% · Median{' '}
                <strong className="text-sky-700">{bufferStats.median.toFixed(1)}%</strong> · Max{' '}
                {bufferStats.max?.toFixed(1)}%
              </span>
            ) : (
              <span>Buffer empty</span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-10 sm:grid-cols-15 md:grid-cols-30 gap-1">
          {Array.from({ length: MEDIAN_WINDOW_SIZE }).map((_, idx) => {
            const val = goodBuffer[idx];
            const isFilled = val !== undefined;
            return (
              <div
                key={idx}
                title={isFilled ? `Slot ${idx + 1}: ${val.toFixed(1)}% SpO2` : `Slot ${idx + 1}: Empty`}
                className={`flex h-7 items-center justify-center rounded border font-mono text-[10px] tabular-nums transition-colors ${
                  isFilled
                    ? val <= SF_CHECK_SPO2_MAX
                      ? 'border-sky-300 bg-sky-100 text-sky-900 font-medium'
                      : 'border-emerald-300 bg-emerald-100 text-emerald-900 font-medium'
                    : 'border-slate-200 bg-white text-slate-300'
                }`}
              >
                {isFilled ? Math.round(val) : '·'}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
