import React from 'react';
import { AlertTriangle, Check } from 'lucide-react';
import { EdgeStatus } from '../lib/oximetryEngine';

interface StepProgress {
  restartedServer: boolean;
  startedOximeter: boolean;
  sawPoorSignal: boolean;
  smoothed30Readings: boolean;
  sawMildRange: boolean;
  sawModerateOrSevere: boolean;
}

interface CaseStudyGuideProps {
  progress: StepProgress;
  currentStatus: EdgeStatus;
  onRestartEdgeServer: () => void;
  onStartOximeter: () => void;
  onInjectPoorSignal: () => void;
  isStreaming: boolean;
}

export const CaseStudyGuide: React.FC<CaseStudyGuideProps> = ({
  progress,
  currentStatus,
  onRestartEdgeServer,
  onStartOximeter,
  onInjectPoorSignal,
  isStreaming,
}) => {
  const steps = [
    {
      num: '01',
      title: 'Start the virtual oximeter',
      detail:
        'First restart the edge server in Terminal 2 to clear old readings. Then, in Terminal 4, simulate a patient on 40% oxygen whose SpO2 slowly falls (python simulate.py oximeter).',
      done: progress.restartedServer && progress.startedOximeter,
      actionLabel: !progress.restartedServer
        ? 'Restart Edge Server'
        : !isStreaming
          ? 'Run simulate.py'
          : undefined,
      onAction: !progress.restartedServer
        ? onRestartEdgeServer
        : !isStreaming
          ? onStartOximeter
          : undefined,
    },
    {
      num: '02',
      title: 'Filter poor signals',
      detail:
        'The edge server marks weak readings (perfusion index below 0.50%) as POOR_SIGNAL and excludes them from the rolling window.',
      done: progress.sawPoorSignal,
      actionLabel: isStreaming && !progress.sawPoorSignal ? 'Trigger Poor Signal' : undefined,
      onAction: isStreaming && !progress.sawPoorSignal ? onInjectPoorSignal : undefined,
    },
    {
      num: '03',
      title: 'Smooth the data',
      detail:
        'Takes the median of 30 good readings (~30 seconds at 1x speed) before releasing the WARMING_UP gate.',
      done: progress.smoothed30Readings,
    },
    {
      num: '04',
      title: 'Classify oxygenation',
      detail:
        'Evaluated when median SpO2 is 97% or lower: Mild (> 235 to 315), Moderate (> 148 to 235), Severe (148 or lower).',
      done: progress.sawMildRange,
    },
    {
      num: '05',
      title: 'Observe the alerts',
      detail:
        'Watch the status and S/F value change in Terminal 2 from WARMING_UP into MILD_RANGE and later MODERATE_RANGE.',
      done: progress.sawMildRange && progress.sawModerateOrSevere,
    },
  ];

  const classifications = [
    {
      range: 'S/F > 315',
      status: 'NORMAL_RANGE',
      alert: 'No Alert',
      tone: 'text-emerald-700',
      active: currentStatus === 'NORMAL_RANGE' || currentStatus === 'ABOVE_97_THRESHOLD',
    },
    {
      range: '235 < S/F ≤ 315',
      status: 'MILD_RANGE',
      alert: 'Alert Active',
      tone: 'text-amber-700',
      active: currentStatus === 'MILD_RANGE',
    },
    {
      range: '148 < S/F ≤ 235',
      status: 'MODERATE_RANGE',
      alert: 'Alert Active',
      tone: 'text-orange-700',
      active: currentStatus === 'MODERATE_RANGE',
    },
    {
      range: 'S/F ≤ 148',
      status: 'SEVERE_RANGE',
      alert: 'Critical Alert',
      tone: 'text-rose-700',
      active: currentStatus === 'SEVERE_RANGE',
    },
  ];

  return (
    <section
      id="classification"
      className="grid grid-cols-1 gap-6 lg:grid-cols-12"
    >
      {/* Left 7 cols: 5 Steps Walkthrough */}
      <div className="rounded-lg border border-slate-200 bg-white p-6 lg:col-span-7">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-slate-900">
            Case Study Procedure & Verification
          </h2>
          <span className="font-mono text-xs text-slate-500 tabular-nums">
            {steps.filter((s) => s.done).length}/5 steps observed
          </span>
        </div>

        <ol className="divide-y divide-slate-200">
          {steps.map((step) => (
            <li key={step.num} className="flex items-start justify-between gap-4 py-3.5 first:pt-0 last:pb-0">
              <div className="flex items-start gap-3">
                <span
                  className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded border font-mono text-xs font-semibold ${
                    step.done
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                      : 'border-slate-200 bg-slate-50 text-slate-500'
                  }`}
                >
                  {step.done ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : step.num}
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">{step.title}</h3>
                  <p className="mt-0.5 text-sm leading-relaxed text-slate-600">{step.detail}</p>
                </div>
              </div>
              {step.actionLabel && step.onAction && (
                <button
                  type="button"
                  onClick={step.onAction}
                  className="shrink-0 rounded-md border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-sky-700 hover:bg-sky-100 transition-colors whitespace-nowrap cursor-pointer"
                >
                  {step.actionLabel}
                </button>
              )}
            </li>
          ))}
        </ol>
      </div>

      {/* Right 5 cols: Classification Table & Clinical Scope */}
      <div className="flex flex-col justify-between gap-6 rounded-lg border border-slate-200 bg-white p-6 lg:col-span-5">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            S/F Ratio Classification Matrix
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Edge Logic: <span className="font-mono text-slate-800">S/F = SpO2 ÷ FiO2</span> (checked only when SpO2 ≤ 97%).
          </p>

          <div className="mt-4 overflow-hidden rounded-lg border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">S/F Threshold</th>
                  <th className="px-3 py-2.5 font-semibold">Edge Status</th>
                  <th className="px-3 py-2.5 font-semibold">Alert</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 font-mono tabular-nums">
                {classifications.map((row) => (
                  <tr
                    key={row.status}
                    className={row.active ? 'bg-sky-50/70' : 'bg-white'}
                  >
                    <td className="px-3 py-2.5 text-slate-800">{row.range}</td>
                    <td className={`px-3 py-2.5 font-semibold ${row.tone}`}>
                      {row.status}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600">{row.alert}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
            <div className="text-xs leading-relaxed text-slate-700">
              <p className="font-semibold text-slate-900">Expected Result & Clinical Scope</p>
              <p className="mt-1">
                Status moves from <span className="font-mono font-medium">WARMING_UP</span> into{' '}
                <span className="font-mono font-medium">MILD_RANGE</span> and later{' '}
                <span className="font-mono font-medium">MODERATE_RANGE</span>. This screens oxygen
                levels only; diagnosing ARDS also needs clinical history and chest imaging.
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
