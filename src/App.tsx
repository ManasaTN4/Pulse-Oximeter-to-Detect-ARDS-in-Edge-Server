import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  SlidersHorizontal,
  Zap,
} from 'lucide-react';
import { TopNav } from './components/TopNav';
import { PlethWaveform } from './components/PlethWaveform';
import { TelemetryCharts } from './components/TelemetryCharts';
import { TerminalSplitView } from './components/TerminalSplitView';
import { CaseStudyGuide } from './components/CaseStudyGuide';
import {
  EdgeStatus,
  MEDIAN_WINDOW_SIZE,
  OximeterReading,
  PI_THRESHOLD,
  SCENARIOS,
  SignalQuality,
  TerminalLogEntry,
  classifyEdgeStatus,
  computeMedian,
  formatClockTime,
  getStatusMetadata,
} from './lib/oximetryEngine';

const INITIAL_SCENARIO = SCENARIOS[0];

function createLog(
  level: TerminalLogEntry['level'],
  message: string
): TerminalLogEntry {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    time: formatClockTime(),
    level,
    message,
  };
}

function getInitialTerminal2Logs(): TerminalLogEntry[] {
  return [
    createLog('INFO', 'Edge server listening on tcp://0.0.0.0:8080 (ARDS S/F monitor)'),
    createLog(
      'INFO',
      'Loaded stale session cache: buffer=30/30 | Status=NORMAL_RANGE | S/F=382.4'
    ),
    createLog(
      'WARN',
      'Old readings present in rolling window. Click "Restart Edge Server" to clear buffer.'
    ),
  ];
}

function getInitialTerminal4Logs(): TerminalLogEntry[] {
  return [
    createLog('INFO', 'Virtual oximeter environment ready (~patient-sim).'),
    createLog(
      'INFO',
      'Run "python simulate.py oximeter" or click Run simulate.py to stream SpO2, FiO2, and PI.'
    ),
  ];
}

export default function App() {
  // Scenario & patient parameters
  const [scenarioId, setScenarioId] = useState<string>(INITIAL_SCENARIO.id);
  const [fio2Pct, setFio2Pct] = useState<number>(Math.round(INITIAL_SCENARIO.initialFio2 * 100));
  const [patientSpo2, setPatientSpo2] = useState<number>(INITIAL_SCENARIO.initialSpo2);
  const [driftRate, setDriftRate] = useState<number>(INITIAL_SCENARIO.spo2DriftPerSec);
  const [basePi, setBasePi] = useState<number>(INITIAL_SCENARIO.basePi);
  const [speedMultiplier, setSpeedMultiplier] = useState<1 | 3 | 5>(1);

  // Simulation runtime state
  const [edgeServerRestarted, setEdgeServerRestarted] = useState<boolean>(false);
  const [isStreaming, setIsStreaming] = useState<boolean>(false);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [elapsedSec, setElapsedSec] = useState<number>(0);

  // Edge buffer & readings
  const [goodBuffer, setGoodBuffer] = useState<number[]>([]);
  const [rejectedCount, setRejectedCount] = useState<number>(0);
  const [readings, setReadings] = useState<OximeterReading[]>([]);
  const [currentStatus, setCurrentStatus] = useState<EdgeStatus>('IDLE');
  const [currentSfRatio, setCurrentSfRatio] = useState<number | null>(null);
  const [currentMedianSpo2, setCurrentMedianSpo2] = useState<number | null>(null);
  const [latestRawSpo2, setLatestRawSpo2] = useState<number>(INITIAL_SCENARIO.initialSpo2);
  const [latestPi, setLatestPi] = useState<number>(INITIAL_SCENARIO.basePi);
  const [latestSignalQuality, setLatestSignalQuality] = useState<SignalQuality>('GOOD');

  // Terminal logs
  const [terminal2Logs, setTerminal2Logs] = useState<TerminalLogEntry[]>(getInitialTerminal2Logs);
  const [terminal4Logs, setTerminal4Logs] = useState<TerminalLogEntry[]>(getInitialTerminal4Logs);

  // Progress tracking for the 5-step case study guide
  const [sawPoorSignal, setSawPoorSignal] = useState<boolean>(false);
  const [smoothed30Readings, setSmoothed30Readings] = useState<boolean>(false);
  const [sawMildRange, setSawMildRange] = useState<boolean>(false);
  const [sawModerateOrSevere, setSawModerateOrSevere] = useState<boolean>(false);

  // Refs for deterministic tick execution inside setInterval
  const poorBurstTicksRef = useRef<number>(0);
  const prevStatusRef = useRef<EdgeStatus>('IDLE');
  const readingIdRef = useRef<number>(1);

  const activeScenario = SCENARIOS.find((s) => s.id === scenarioId) ?? INITIAL_SCENARIO;

  const appendT2 = useCallback((level: TerminalLogEntry['level'], message: string) => {
    setTerminal2Logs((prev) => [...prev.slice(-140), createLog(level, message)]);
  }, []);

  const appendT4 = useCallback((level: TerminalLogEntry['level'], message: string) => {
    setTerminal4Logs((prev) => [...prev.slice(-140), createLog(level, message)]);
  }, []);

  // Keep mutable simulation snapshot in a ref so 1Hz/3Hz/5Hz ticks always read fresh values
  const simRef = useRef({
    patientSpo2,
    fio2Pct,
    driftRate,
    basePi,
    elapsedSec,
    goodBuffer,
    activeScenario,
  });

  useEffect(() => {
    simRef.current = {
      patientSpo2,
      fio2Pct,
      driftRate,
      basePi,
      elapsedSec,
      goodBuffer,
      activeScenario,
    };
  }, [patientSpo2, fio2Pct, driftRate, basePi, elapsedSec, goodBuffer, activeScenario]);

  const executeTick = useCallback(() => {
    const snap = simRef.current;
    const nextSec = snap.elapsedSec + 1;
    const fio2 = Math.max(0.21, Math.min(1.0, snap.fio2Pct / 100));

    // Update underlying patient SpO2 according to drift rate (clamped at scenario min or 70%)
    const minClamp = Math.min(snap.activeScenario.minSpo2, 70);
    const nextBaseSpo2 = Math.max(
      minClamp,
      Math.min(100, snap.patientSpo2 + snap.driftRate)
    );

    // Add tiny physiological oximeter measurement jitter (±0.25%)
    const spo2Noise = (Math.random() - 0.5) * 0.45;
    const measuredSpo2 = Number(
      Math.max(70, Math.min(100, nextBaseSpo2 + spo2Noise)).toFixed(1)
    );

    // Determine Perfusion Index (PI) — either manual poor burst, scenario artifact, or base PI + jitter
    let measuredPi: number;
    const isScheduledArtifact = snap.activeScenario.autoArtifactSeconds.includes(nextSec);
    if (poorBurstTicksRef.current > 0 || isScheduledArtifact) {
      if (poorBurstTicksRef.current > 0) {
        poorBurstTicksRef.current -= 1;
      }
      measuredPi = Number((0.18 + Math.random() * 0.24).toFixed(2));
    } else {
      measuredPi = Number(
        Math.max(0.1, snap.basePi + (Math.random() - 0.5) * 0.35).toFixed(2)
      );
    }

    const signalQuality: SignalQuality = measuredPi < PI_THRESHOLD ? 'POOR_SIGNAL' : 'GOOD';

    let nextBuffer = snap.goodBuffer;
    if (signalQuality === 'GOOD') {
      nextBuffer = [...snap.goodBuffer, measuredSpo2].slice(-MEDIAN_WINDOW_SIZE);
    } else {
      setRejectedCount((c) => c + 1);
      setSawPoorSignal(true);
    }

    const medianSpo2 =
      nextBuffer.length >= MEDIAN_WINDOW_SIZE
        ? Number(computeMedian(nextBuffer).toFixed(1))
        : nextBuffer.length > 0
          ? Number(computeMedian(nextBuffer).toFixed(1))
          : null;

    const classification = classifyEdgeStatus(nextBuffer.length, medianSpo2, fio2);

    // Persist state updates
    setPatientSpo2(nextBaseSpo2);
    setElapsedSec(nextSec);
    setGoodBuffer(nextBuffer);
    setLatestRawSpo2(measuredSpo2);
    setLatestPi(measuredPi);
    setLatestSignalQuality(signalQuality);
    setCurrentMedianSpo2(nextBuffer.length >= MEDIAN_WINDOW_SIZE ? medianSpo2 : null);
    setCurrentSfRatio(classification.sfRatio);
    setCurrentStatus(classification.status);

    if (nextBuffer.length >= MEDIAN_WINDOW_SIZE) {
      setSmoothed30Readings(true);
    }
    if (classification.status === 'MILD_RANGE') {
      setSawMildRange(true);
    }
    if (
      classification.status === 'MODERATE_RANGE' ||
      classification.status === 'SEVERE_RANGE'
    ) {
      setSawModerateOrSevere(true);
    }

    const reading: OximeterReading = {
      id: readingIdRef.current++,
      timestamp: formatClockTime(),
      elapsedSec: nextSec,
      rawSpo2: measuredSpo2,
      fio2,
      perfusionIndex: measuredPi,
      signalQuality,
      medianSpo2: nextBuffer.length >= MEDIAN_WINDOW_SIZE ? medianSpo2 : null,
      sfRatio: classification.sfRatio,
      status: classification.status,
      alertActive: classification.alertActive,
      bufferCount: nextBuffer.length,
    };

    setReadings((prev) => [...prev.slice(-180), reading]);

    // Stream Terminal 4 packet output
    appendT4(
      'DATA',
      `t=${String(nextSec).padStart(3, '0')}s | SpO2=${measuredSpo2.toFixed(
        1
      )}% | FiO2=${fio2.toFixed(2)} | PI=${measuredPi.toFixed(2)}%`
    );

    // Stream Terminal 2 Edge Server evaluation output
    if (signalQuality === 'POOR_SIGNAL') {
      appendT2(
        'WARN',
        `POOR_SIGNAL | PI=${measuredPi.toFixed(2)}% (<${PI_THRESHOLD.toFixed(
          2
        )}%) | reading rejected | buffer=${nextBuffer.length}/${MEDIAN_WINDOW_SIZE}`
      );
    } else {
      const prevStatus = prevStatusRef.current;
      const statusChanged = prevStatus !== classification.status && prevStatus !== 'IDLE';
      prevStatusRef.current = classification.status;

      if (classification.status === 'WARMING_UP') {
        if (nextBuffer.length === 1 || nextBuffer.length % 5 === 0 || nextBuffer.length === 29) {
          appendT2(
            'INFO',
            `Status: WARMING_UP | good_samples=${nextBuffer.length}/${MEDIAN_WINDOW_SIZE} | raw=${measuredSpo2.toFixed(
              1
            )}%`
          );
        }
      } else if (statusChanged) {
        const level = classification.alertActive ? 'ALERT' : 'INFO';
        appendT2(
          level,
          `TRANSITION: ${prevStatus} -> ${classification.status} | med_SpO2=${medianSpo2?.toFixed(
            1
          )}% | FiO2=${fio2.toFixed(2)} | S/F=${
            classification.sfRatio !== null ? classification.sfRatio.toFixed(1) : 'N/A (>97%)'
          }`
        );
      } else if (nextSec % 3 === 0 || classification.alertActive) {
        appendT2(
          classification.alertActive ? 'ALERT' : 'INFO',
          `Status: ${classification.status} | med_SpO2=${medianSpo2?.toFixed(
            1
          )}% | S/F=${
            classification.sfRatio !== null ? classification.sfRatio.toFixed(1) : '--'
          } | buffer=${nextBuffer.length}/${MEDIAN_WINDOW_SIZE}`
        );
      }
    }
  }, [appendT2, appendT4]);

  // Simulation interval timer
  useEffect(() => {
    if (!isStreaming || isPaused) return;
    const intervalMs = Math.round(1000 / speedMultiplier);
    const id = window.setInterval(executeTick, intervalMs);
    return () => window.clearInterval(id);
  }, [isStreaming, isPaused, speedMultiplier, executeTick]);

  // Actions
  const handleRestartEdgeServer = useCallback(() => {
    setGoodBuffer([]);
    setRejectedCount(0);
    setReadings([]);
    setCurrentMedianSpo2(null);
    setCurrentSfRatio(null);
    setCurrentStatus('WARMING_UP');
    setEdgeServerRestarted(true);
    setSmoothed30Readings(false);
    setSawMildRange(false);
    setSawModerateOrSevere(false);
    prevStatusRef.current = 'WARMING_UP';

    setTerminal2Logs([
      createLog('CMD', '$ systemctl restart edge-oximeter-server'),
      createLog('INFO', 'Cleared old readings and reset 30-sample median buffer (0/30).'),
      createLog(
        'INFO',
        `Edge logic armed: PI >= ${PI_THRESHOLD.toFixed(
          2
        )}% | S/F checked when SpO2 <= 97% | Alert <= 315`
      ),
      createLog('INFO', 'Status: WARMING_UP — waiting for incoming oximeter packets...'),
    ]);
  }, []);

  const handleStartOximeter = useCallback(() => {
    if (!edgeServerRestarted) {
      // Automatically note in Terminal 2 if started before restarting, or keep old buffer visible
      appendT2('INFO', 'Incoming stream connected from Terminal 4 virtual oximeter.');
    }
    setIsStreaming(true);
    setIsPaused(false);
    setTerminal4Logs((prev) => [
      ...prev.slice(-120),
      createLog('CMD', '$ python simulate.py oximeter'),
      createLog(
        'INFO',
        `Simulating patient on ${fio2Pct}% O2 (FiO2=${(fio2Pct / 100).toFixed(
          2
        )}) | initial SpO2=${patientSpo2.toFixed(1)}% | drift=${driftRate.toFixed(2)}%/s`
      ),
    ]);
  }, [appendT2, driftRate, edgeServerRestarted, fio2Pct, patientSpo2]);

  const handleToggleOximeter = useCallback(() => {
    if (isStreaming) {
      setIsStreaming(false);
      setIsPaused(false);
      appendT4('WARN', 'Process interrupted (^C). Virtual oximeter stopped.');
    } else {
      handleStartOximeter();
    }
  }, [appendT4, handleStartOximeter, isStreaming]);

  const handleInjectPoorSignal = useCallback(() => {
    poorBurstTicksRef.current = 4;
    appendT4('WARN', 'Injecting motion artifact / low perfusion burst (4 readings < 0.50% PI)...');
  }, [appendT4]);

  const handleSelectScenario = useCallback(
    (newScenarioId: string) => {
      const found = SCENARIOS.find((s) => s.id === newScenarioId);
      if (!found) return;
      setScenarioId(found.id);
      setFio2Pct(Math.round(found.initialFio2 * 100));
      setPatientSpo2(found.initialSpo2);
      setDriftRate(found.spo2DriftPerSec);
      setBasePi(found.basePi);
      setElapsedSec(0);
      setLatestRawSpo2(found.initialSpo2);
      setLatestPi(found.basePi);
      setGoodBuffer([]);
      setRejectedCount(0);
      setReadings([]);
      setCurrentMedianSpo2(null);
      setCurrentSfRatio(null);
      setCurrentStatus(isStreaming ? 'WARMING_UP' : 'IDLE');
      prevStatusRef.current = isStreaming ? 'WARMING_UP' : 'IDLE';
      setSmoothed30Readings(false);
      setSawMildRange(false);
      setSawModerateOrSevere(false);
      setSawPoorSignal(false);

      appendT4('INFO', `Loaded profile: ${found.label}`);
    },
    [appendT4, isStreaming]
  );

  const handleResetLab = useCallback(() => {
    const def = SCENARIOS[0];
    setIsStreaming(false);
    setIsPaused(false);
    setScenarioId(def.id);
    setFio2Pct(Math.round(def.initialFio2 * 100));
    setPatientSpo2(def.initialSpo2);
    setDriftRate(def.spo2DriftPerSec);
    setBasePi(def.basePi);
    setSpeedMultiplier(1);
    setElapsedSec(0);
    setGoodBuffer([]);
    setRejectedCount(0);
    setReadings([]);
    setCurrentStatus('IDLE');
    setCurrentSfRatio(null);
    setCurrentMedianSpo2(null);
    setLatestRawSpo2(def.initialSpo2);
    setLatestPi(def.basePi);
    setLatestSignalQuality('GOOD');
    setEdgeServerRestarted(false);
    setSawPoorSignal(false);
    setSmoothed30Readings(false);
    setSawMildRange(false);
    setSawModerateOrSevere(false);
    poorBurstTicksRef.current = 0;
    prevStatusRef.current = 'IDLE';
    setTerminal2Logs(getInitialTerminal2Logs());
    setTerminal4Logs(getInitialTerminal4Logs());
  }, []);

  const handleRunCommand = useCallback(
    (rawCmd: string) => {
      const cmd = rawCmd.toLowerCase();
      appendT4('CMD', `$ ${rawCmd}`);
      if (cmd.includes('simulate.py') || cmd === 'start' || cmd === 'run') {
        if (!isStreaming) {
          handleStartOximeter();
        } else {
          appendT4('INFO', 'simulate.py oximeter is already running.');
        }
      } else if (cmd === 'stop' || cmd === 'exit') {
        if (isStreaming) {
          handleToggleOximeter();
        } else {
          appendT4('INFO', 'Oximeter simulator is not running.');
        }
      } else if (cmd === 'restart') {
        handleRestartEdgeServer();
        appendT4('INFO', 'Sent restart signal to Terminal 2 Edge Server.');
      } else if (cmd === 'poor-signal' || cmd === 'artifact') {
        handleInjectPoorSignal();
      } else if (cmd === 'clear') {
        setTerminal4Logs([]);
      } else if (cmd === 'help') {
        appendT4(
          'INFO',
          'Available commands: python simulate.py oximeter | poor-signal | restart | stop | clear'
        );
      } else {
        appendT4(
          'WARN',
          `Unknown command "${rawCmd}". Try "python simulate.py oximeter" or "help".`
        );
      }
    },
    [
      appendT4,
      handleInjectPoorSignal,
      handleRestartEdgeServer,
      handleStartOximeter,
      handleToggleOximeter,
      isStreaming,
    ]
  );

  const statusMeta = getStatusMetadata(currentStatus);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <TopNav onResetLab={handleResetLab} />

      <main className="mx-auto flex max-w-[1400px] flex-col gap-8 px-6 py-8">
        {/* Overview & Top Telemetry Strip */}
        <section id="overview" className="flex flex-col gap-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="max-w-3xl">
              <div className="mb-1.5 flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500">
                <span>Case Study I</span>
                <span aria-hidden="true">·</span>
                <span>Biomedical Edge Telemetry</span>
                <span aria-hidden="true">·</span>
                <span>SpO2 / FiO2 ARDS Oxygenation Screening</span>
              </div>
              <h1 className="text-3xl font-bold tracking-tight text-slate-900 text-balance">
                Pulse Oximeter Edge Detection for ARDS Screening
              </h1>
              <p className="mt-2 text-base leading-relaxed text-slate-600">
                Stream virtual SpO2, FiO2, and perfusion index readings, filter out poor-signal motion
                artifacts, smooth 30 good samples with a rolling median, and classify hypoxemia
                severity in real time.
              </p>
            </div>

            {/* Quick Playback Controls */}
            <div className="flex flex-wrap items-center gap-2">
              <div
                className="flex items-center rounded-lg border border-slate-200 bg-white p-1"
                role="group"
                aria-label="Simulation speed"
              >
                {([1, 3, 5] as const).map((spd) => (
                  <button
                    key={spd}
                    type="button"
                    onClick={() => setSpeedMultiplier(spd)}
                    className={`rounded-md px-2.5 py-1.5 font-mono text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      speedMultiplier === spd
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {spd}x
                  </button>
                ))}
              </div>

              {isStreaming ? (
                <button
                  type="button"
                  onClick={() => setIsPaused((p) => !p)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isPaused ? (
                    <>
                      <Play className="h-3.5 w-3.5 text-sky-600" aria-hidden="true" />
                      Resume
                    </>
                  ) : (
                    <>
                      <Pause className="h-3.5 w-3.5 text-slate-700" aria-hidden="true" />
                      Pause
                    </>
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleStartOximeter}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  Start Oximeter
                </button>
              )}

              <button
                type="button"
                onClick={executeTick}
                title="Advance simulation by 1 reading"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
                Step +1s
              </button>
            </div>
          </div>

          {/* 4-Column Primary Telemetry Strip */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">30-Sample Median SpO2</div>
              <div className="mt-1.5 flex items-baseline gap-1.5">
                <span className="font-mono text-3xl font-bold tabular-nums text-slate-900">
                  {currentMedianSpo2 !== null ? currentMedianSpo2.toFixed(1) : '--'}
                </span>
                <span className="font-mono text-xs font-medium text-slate-400">%</span>
              </div>
              <div className="mt-2 font-mono text-xs tabular-nums text-slate-500">
                Raw: {latestRawSpo2.toFixed(1)}% · Buffer: {goodBuffer.length}/{MEDIAN_WINDOW_SIZE}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">Inspired Oxygen (FiO2)</div>
              <div className="mt-1.5 flex items-baseline gap-1.5">
                <span className="font-mono text-3xl font-bold tabular-nums text-slate-900">
                  {fio2Pct}
                </span>
                <span className="font-mono text-xs font-medium text-slate-400">
                  % ({(fio2Pct / 100).toFixed(2)})
                </span>
              </div>
              <div className="mt-2 font-mono text-xs tabular-nums text-slate-500">
                {fio2Pct === 21 ? 'Room air baseline' : 'Supplemental O2'} · t+{elapsedSec}s
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">S/F Ratio (SpO2 ÷ FiO2)</div>
              <div className="mt-1.5 flex items-baseline gap-1.5">
                <span className="font-mono text-3xl font-bold tabular-nums text-slate-900">
                  {currentSfRatio !== null ? currentSfRatio.toFixed(1) : '--'}
                </span>
                <span className="font-mono text-xs font-medium text-slate-400">ratio</span>
              </div>
              <div className="mt-2 font-mono text-xs tabular-nums text-slate-500">
                {currentMedianSpo2 !== null && currentMedianSpo2 > 97
                  ? 'Deferred (SpO2 > 97%)'
                  : 'Alert threshold: ≤ 315.0'}
              </div>
            </div>

            <div
              className={`rounded-lg border p-4 transition-colors ${statusMeta.borderColor} ${statusMeta.bgTint}`}
            >
              <div className="text-xs font-medium text-slate-600">Edge Classification</div>
              <div
                className={`mt-1.5 flex items-center gap-2 font-mono text-xl font-bold tracking-tight ${statusMeta.textColor}`}
              >
                <span aria-hidden="true">{statusMeta.glyph}</span>
                <span className="truncate">{statusMeta.label}</span>
              </div>
              <div className="mt-2 text-xs leading-snug text-slate-700">
                {statusMeta.shortDesc}
              </div>
            </div>
          </div>
        </section>

        {/* Two-Zone Asymmetric Sandbox: Left Parameter Deck + Right Telemetry Stage */}
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          {/* Left Control & Patient Parameter Column (4 cols) */}
          <aside className="flex flex-col gap-5 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4 text-sky-600" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-slate-900">
                  Virtual Patient & Sensor Controls
                </h2>
              </div>
              <button
                type="button"
                onClick={handleRestartEdgeServer}
                className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:text-sky-800 cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                Restart Server
              </button>
            </div>

            {/* Scenario Selector */}
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="scenario-select"
                className="text-xs font-semibold text-slate-700"
              >
                Clinical Simulation Profile
              </label>
              <select
                id="scenario-select"
                value={scenarioId}
                onChange={(e) => handleSelectScenario(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-900 focus:border-sky-500 focus:outline-none"
              >
                {SCENARIOS.map((sc) => (
                  <option key={sc.id} value={sc.id}>
                    {sc.label}
                  </option>
                ))}
              </select>
              <p className="text-xs leading-relaxed text-slate-500">
                {activeScenario.description}
              </p>
            </div>

            <div className="border-t border-slate-200 pt-4 flex flex-col gap-4">
              {/* FiO2 Slider */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="fio2-slider" className="font-medium text-slate-700">
                    Inspired Oxygen (FiO2)
                  </label>
                  <span className="font-mono font-semibold tabular-nums text-slate-900">
                    {fio2Pct}% ({(fio2Pct / 100).toFixed(2)})
                  </span>
                </div>
                <input
                  id="fio2-slider"
                  type="range"
                  min={21}
                  max={100}
                  step={1}
                  value={fio2Pct}
                  onChange={(e) => setFio2Pct(Number(e.target.value))}
                  className="clinical-slider w-full"
                />
                <div className="flex justify-between font-mono text-[10px] text-slate-400">
                  <span>21% Room Air</span>
                  <span>40% Case I</span>
                  <span>100%</span>
                </div>
              </div>

              {/* SpO2 Manual Override / Current Target */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="spo2-slider" className="font-medium text-slate-700">
                    Patient SpO2 Level
                  </label>
                  <span className="font-mono font-semibold tabular-nums text-slate-900">
                    {patientSpo2.toFixed(1)}%
                  </span>
                </div>
                <input
                  id="spo2-slider"
                  type="range"
                  min={78}
                  max={100}
                  step={0.1}
                  value={patientSpo2}
                  onChange={(e) => setPatientSpo2(Number(e.target.value))}
                  className="clinical-slider w-full"
                />
                <div className="flex justify-between font-mono text-[10px] text-slate-400">
                  <span>78%</span>
                  <span>94% Mod</span>
                  <span>97% Gate</span>
                  <span>100%</span>
                </div>
              </div>

              {/* SpO2 Drift Rate */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="drift-slider" className="font-medium text-slate-700">
                    SpO2 Desaturation Drift
                  </label>
                  <span className="font-mono font-semibold tabular-nums text-slate-900">
                    {driftRate.toFixed(2)}%/s
                  </span>
                </div>
                <input
                  id="drift-slider"
                  type="range"
                  min={-0.3}
                  max={0.1}
                  step={0.01}
                  value={driftRate}
                  onChange={(e) => setDriftRate(Number(e.target.value))}
                  className="clinical-slider w-full"
                />
                <div className="flex justify-between font-mono text-[10px] text-slate-400">
                  <span>-0.30%/s Fast</span>
                  <span>-0.11%/s Case I</span>
                  <span>+0.10%/s</span>
                </div>
              </div>

              {/* Perfusion Index */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="pi-slider" className="font-medium text-slate-700">
                    Baseline Perfusion Index (Signal)
                  </label>
                  <span className="font-mono font-semibold tabular-nums text-slate-900">
                    {basePi.toFixed(2)}%
                  </span>
                </div>
                <input
                  id="pi-slider"
                  type="range"
                  min={0.2}
                  max={4.5}
                  step={0.1}
                  value={basePi}
                  onChange={(e) => setBasePi(Number(e.target.value))}
                  className="clinical-slider w-full"
                />
                <div className="flex justify-between font-mono text-[10px] text-slate-400">
                  <span>0.2% Poor</span>
                  <span>0.5% Gate</span>
                  <span>4.5% Strong</span>
                </div>
              </div>
            </div>

            {/* Action buttons */}
            <div className="border-t border-slate-200 pt-4 flex flex-col gap-2">
              <button
                type="button"
                onClick={handleToggleOximeter}
                className={`flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold text-white transition-colors cursor-pointer ${
                  isStreaming
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-sky-600 hover:bg-sky-700'
                }`}
              >
                <Activity className="h-4 w-4" aria-hidden="true" />
                {isStreaming ? 'Stop Virtual Oximeter' : 'Run Virtual Oximeter'}
              </button>

              <button
                type="button"
                onClick={handleInjectPoorSignal}
                disabled={!isStreaming}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                <Zap className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
                Inject Motion Artifact (POOR_SIGNAL)
              </button>
            </div>
          </aside>

          {/* Right Stage: Live PPG Waveform + Time-Series Charts + 30-Sample Buffer (8 cols) */}
          <div className="flex flex-col gap-6 rounded-lg border border-slate-200 bg-white p-6 lg:col-span-8">
            <PlethWaveform
              perfusionIndex={latestPi}
              signalQuality={latestSignalQuality}
              isStreaming={isStreaming}
              isPaused={isPaused}
              spo2={latestRawSpo2}
            />

            <div className="border-t border-slate-200 pt-6">
              <TelemetryCharts
                readings={readings}
                goodBuffer={goodBuffer}
                rejectedCount={rejectedCount}
              />
            </div>
          </div>
        </section>

        {/* Interactive Dual Terminals (Terminal 2 & Terminal 4) */}
        <TerminalSplitView
          terminal2Logs={terminal2Logs}
          terminal4Logs={terminal4Logs}
          isStreaming={isStreaming}
          edgeServerRestarted={edgeServerRestarted}
          onRestartEdgeServer={handleRestartEdgeServer}
          onToggleOximeter={handleToggleOximeter}
          onInjectPoorSignal={handleInjectPoorSignal}
          onClearTerminal2={() => setTerminal2Logs([])}
          onRunCommand={handleRunCommand}
        />

        {/* Guided 5-Step Procedure & Classification Matrix */}
        <CaseStudyGuide
          progress={{
            restartedServer: edgeServerRestarted,
            startedOximeter: isStreaming || readings.length > 0,
            sawPoorSignal,
            smoothed30Readings,
            sawMildRange,
            sawModerateOrSevere,
          }}
          currentStatus={currentStatus}
          onRestartEdgeServer={handleRestartEdgeServer}
          onStartOximeter={handleStartOximeter}
          onInjectPoorSignal={handleInjectPoorSignal}
          isStreaming={isStreaming}
        />
      </main>

      <footer className="border-t border-slate-200 bg-white py-6">
        <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-4 px-6 text-xs text-slate-500">
          <span>Case Study I · Pulse Oximeter ARDS Screening Edge Simulator</span>
          <span>
            Oxygenation screening only — clinical diagnosis requires medical history and chest imaging.
          </span>
        </div>
      </footer>
    </div>
  );
}
