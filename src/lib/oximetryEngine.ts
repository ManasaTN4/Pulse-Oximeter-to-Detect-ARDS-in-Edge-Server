export type EdgeStatus =
  | 'IDLE'
  | 'WARMING_UP'
  | 'ABOVE_97_THRESHOLD'
  | 'NORMAL_RANGE'
  | 'MILD_RANGE'
  | 'MODERATE_RANGE'
  | 'SEVERE_RANGE';

export type SignalQuality = 'GOOD' | 'POOR_SIGNAL';

export interface OximeterReading {
  id: number;
  timestamp: string;
  elapsedSec: number;
  rawSpo2: number;
  fio2: number; // 0.21 to 1.00
  perfusionIndex: number; // % e.g. 0.1 to 5.0
  signalQuality: SignalQuality;
  medianSpo2: number | null;
  sfRatio: number | null;
  status: EdgeStatus;
  alertActive: boolean;
  bufferCount: number;
}

export interface TerminalLogEntry {
  id: string;
  time: string;
  level: 'INFO' | 'WARN' | 'ALERT' | 'CMD' | 'DATA';
  message: string;
}

export interface SimulationScenario {
  id: string;
  label: string;
  description: string;
  initialSpo2: number;
  spo2DriftPerSec: number;
  minSpo2: number;
  initialFio2: number;
  basePi: number;
  autoArtifactSeconds: number[];
}

export const PI_THRESHOLD = 0.5; // Perfusion index < 0.5% is marked POOR_SIGNAL
export const MEDIAN_WINDOW_SIZE = 30;
export const SF_CHECK_SPO2_MAX = 97.0;
export const SF_ALERT_THRESHOLD = 315;
export const SF_MODERATE_THRESHOLD = 235;
export const SF_SEVERE_THRESHOLD = 148;

export const SCENARIOS: SimulationScenario[] = [
  {
    id: 'case_study_1',
    label: 'Case Study I: Falling SpO2 on 40% O2',
    description:
      'Patient on 40% FiO2 whose SpO2 gradually declines from 98.6%, crossing from WARMING_UP into MILD_RANGE and later MODERATE_RANGE.',
    initialSpo2: 98.6,
    spo2DriftPerSec: -0.11,
    minSpo2: 86.0,
    initialFio2: 0.4,
    basePi: 2.4,
    autoArtifactSeconds: [9, 10, 24, 41, 42],
  },
  {
    id: 'motion_artifact',
    label: 'Motion Artifact & Weak Perfusion',
    description:
      'Frequent perfusion drops (< 0.5% PI) demonstrate how POOR_SIGNAL filtering prevents corrupted readings from entering the 30-sample median.',
    initialSpo2: 96.4,
    spo2DriftPerSec: -0.05,
    minSpo2: 91.0,
    initialFio2: 0.4,
    basePi: 1.4,
    autoArtifactSeconds: [4, 5, 6, 13, 14, 21, 22, 23, 33, 34],
  },
  {
    id: 'severe_escalation',
    label: 'Rapid Hypoxemia (60% FiO2)',
    description:
      'Patient on 60% oxygen with steeper desaturation advancing through MILD_RANGE, MODERATE_RANGE, and into SEVERE_RANGE (S/F <= 148).',
    initialSpo2: 96.5,
    spo2DriftPerSec: -0.22,
    minSpo2: 81.0,
    initialFio2: 0.6,
    basePi: 2.1,
    autoArtifactSeconds: [11, 28],
  },
  {
    id: 'room_air_healthy',
    label: 'Stable Room Air Baseline (21% O2)',
    description:
      'Healthy oxygenation on 21% room air (SpO2 ~98%), showing S/F calculation deferred when SpO2 > 97%.',
    initialSpo2: 98.2,
    spo2DriftPerSec: 0,
    minSpo2: 97.5,
    initialFio2: 0.21,
    basePi: 3.2,
    autoArtifactSeconds: [16],
  },
];

export function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }
  return sorted[mid];
}

export function classifyEdgeStatus(
  bufferLength: number,
  medianSpo2: number | null,
  fio2: number
): { status: EdgeStatus; sfRatio: number | null; alertActive: boolean } {
  if (bufferLength < MEDIAN_WINDOW_SIZE || medianSpo2 === null) {
    return { status: 'WARMING_UP', sfRatio: null, alertActive: false };
  }

  // Edge logic: S/F ratio = SpO2 ÷ FiO2, checked when SpO2 is 97% or lower
  if (medianSpo2 > SF_CHECK_SPO2_MAX) {
    return { status: 'ABOVE_97_THRESHOLD', sfRatio: null, alertActive: false };
  }

  const sfRatio = Number((medianSpo2 / fio2).toFixed(1));

  if (sfRatio <= SF_SEVERE_THRESHOLD) {
    return { status: 'SEVERE_RANGE', sfRatio, alertActive: true };
  }
  if (sfRatio <= SF_MODERATE_THRESHOLD) {
    return { status: 'MODERATE_RANGE', sfRatio, alertActive: true };
  }
  if (sfRatio <= SF_ALERT_THRESHOLD) {
    return { status: 'MILD_RANGE', sfRatio, alertActive: true };
  }

  return { status: 'NORMAL_RANGE', sfRatio, alertActive: false };
}

export function formatClockTime(date: Date = new Date()): string {
  return date.toTimeString().slice(0, 8);
}

export interface StatusMetadata {
  label: string;
  shortDesc: string;
  textColor: string;
  bgTint: string;
  borderColor: string;
  glyph: string;
}

export function getStatusMetadata(status: EdgeStatus): StatusMetadata {
  switch (status) {
    case 'IDLE':
      return {
        label: 'IDLE',
        shortDesc: 'Edge server ready — awaiting oximeter stream',
        textColor: 'text-slate-600',
        bgTint: 'bg-slate-100',
        borderColor: 'border-slate-200',
        glyph: '○',
      };
    case 'WARMING_UP':
      return {
        label: 'WARMING_UP',
        shortDesc: 'Collecting 30 good readings for median smoothing',
        textColor: 'text-sky-700',
        bgTint: 'bg-sky-50',
        borderColor: 'border-sky-200',
        glyph: '◐',
      };
    case 'ABOVE_97_THRESHOLD':
      return {
        label: 'NORMAL_SAT (>97%)',
        shortDesc: 'SpO2 above 97% — S/F ratio check deferred',
        textColor: 'text-emerald-700',
        bgTint: 'bg-emerald-50',
        borderColor: 'border-emerald-200',
        glyph: '●',
      };
    case 'NORMAL_RANGE':
      return {
        label: 'NORMAL_RANGE',
        shortDesc: 'S/F above 315 — no oxygenation alert',
        textColor: 'text-emerald-700',
        bgTint: 'bg-emerald-50',
        borderColor: 'border-emerald-200',
        glyph: '●',
      };
    case 'MILD_RANGE':
      return {
        label: 'MILD_RANGE',
        shortDesc: 'Alert: S/F > 235 up to 315 (Mild hypoxemia range)',
        textColor: 'text-amber-700',
        bgTint: 'bg-amber-50',
        borderColor: 'border-amber-300',
        glyph: '▲',
      };
    case 'MODERATE_RANGE':
      return {
        label: 'MODERATE_RANGE',
        shortDesc: 'Alert: S/F > 148 up to 235 (Moderate hypoxemia range)',
        textColor: 'text-orange-700',
        bgTint: 'bg-orange-50',
        borderColor: 'border-orange-300',
        glyph: '▲',
      };
    case 'SEVERE_RANGE':
      return {
        label: 'SEVERE_RANGE',
        shortDesc: 'Critical Alert: S/F 148 or lower (Severe hypoxemia range)',
        textColor: 'text-rose-700',
        bgTint: 'bg-rose-50',
        borderColor: 'border-rose-300',
        glyph: '✖',
      };
  }
}
