import React, { useEffect, useRef, useState } from 'react';
import { Play, RotateCcw, Square, Terminal, Zap } from 'lucide-react';
import { TerminalLogEntry } from '../lib/oximetryEngine';

interface TerminalSplitViewProps {
  terminal2Logs: TerminalLogEntry[];
  terminal4Logs: TerminalLogEntry[];
  isStreaming: boolean;
  edgeServerRestarted: boolean;
  onRestartEdgeServer: () => void;
  onToggleOximeter: () => void;
  onInjectPoorSignal: () => void;
  onClearTerminal2: () => void;
  onRunCommand: (cmd: string) => void;
}

export const TerminalSplitView: React.FC<TerminalSplitViewProps> = ({
  terminal2Logs,
  terminal4Logs,
  isStreaming,
  edgeServerRestarted,
  onRestartEdgeServer,
  onToggleOximeter,
  onInjectPoorSignal,
  onClearTerminal2,
  onRunCommand,
}) => {
  const t2ScrollRef = useRef<HTMLDivElement | null>(null);
  const t4ScrollRef = useRef<HTMLDivElement | null>(null);
  const [cmdInput, setCmdInput] = useState('');

  useEffect(() => {
    if (t2ScrollRef.current) {
      t2ScrollRef.current.scrollTop = t2ScrollRef.current.scrollHeight;
    }
  }, [terminal2Logs]);

  useEffect(() => {
    if (t4ScrollRef.current) {
      t4ScrollRef.current.scrollTop = t4ScrollRef.current.scrollHeight;
    }
  }, [terminal4Logs]);

  const handleCommandSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = cmdInput.trim();
    if (!trimmed) return;
    onRunCommand(trimmed);
    setCmdInput('');
  };

  const levelColor = (level: TerminalLogEntry['level']) => {
    switch (level) {
      case 'ALERT':
        return 'text-rose-400';
      case 'WARN':
        return 'text-amber-400';
      case 'CMD':
        return 'text-sky-400';
      case 'DATA':
        return 'text-emerald-300';
      default:
        return 'text-slate-300';
    }
  };

  return (
    <section id="terminals" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Live Terminal Consoles (Terminal 2 & Terminal 4)
          </h2>
          <p className="text-sm text-slate-600">
            Restart the edge server in Terminal 2 to clear old readings, then run{' '}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-800">
              python simulate.py oximeter
            </code>{' '}
            in Terminal 4.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Terminal 2: Edge Server */}
        <div className="flex flex-col overflow-hidden rounded-lg border border-slate-800 bg-[#0b1120] text-slate-100">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/90 px-4 py-2.5">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-200">
              <Terminal className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
              <span className="font-mono">Terminal 2 · Edge Server</span>
              <span className="text-slate-500" aria-hidden="true">|</span>
              <span className="font-mono text-slate-400">
                {edgeServerRestarted ? 'Clean buffer' : 'Old readings loaded'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClearTerminal2}
                className="rounded border border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-300 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Clear Log
              </button>
              <button
                type="button"
                onClick={onRestartEdgeServer}
                className="inline-flex items-center gap-1.5 rounded bg-sky-600 px-3 py-1 text-xs font-semibold text-white hover:bg-sky-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                Restart Edge Server
              </button>
            </div>
          </div>

          <div
            ref={t2ScrollRef}
            className="h-72 overflow-y-auto p-4 font-mono text-xs leading-relaxed tabular-nums"
          >
            {terminal2Logs.map((entry) => (
              <div key={entry.id} className="mb-1 flex gap-2">
                <span className="shrink-0 text-slate-500">[{entry.time}]</span>
                <span className={`break-words ${levelColor(entry.level)}`}>
                  {entry.message}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Terminal 4: Virtual Oximeter Simulator */}
        <div className="flex flex-col overflow-hidden rounded-lg border border-slate-800 bg-[#0b1120] text-slate-100">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/90 px-4 py-2.5">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-200">
              <Terminal className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
              <span className="font-mono">Terminal 4 · Virtual Oximeter</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onInjectPoorSignal}
                disabled={!isStreaming}
                className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-300 hover:bg-amber-500/20 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                title="Simulate temporary probe motion / weak perfusion (< 0.5% PI)"
              >
                <Zap className="h-3 w-3" aria-hidden="true" />
                Inject Poor Signal
              </button>
              <button
                type="button"
                onClick={onToggleOximeter}
                className={`inline-flex items-center gap-1.5 rounded px-3 py-1 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isStreaming
                    ? 'bg-rose-600 hover:bg-rose-500'
                    : 'bg-emerald-600 hover:bg-emerald-500'
                }`}
              >
                {isStreaming ? (
                  <>
                    <Square className="h-3 w-3" aria-hidden="true" />
                    Stop Oximeter
                  </>
                ) : (
                  <>
                    <Play className="h-3 w-3" aria-hidden="true" />
                    Run simulate.py
                  </>
                )}
              </button>
            </div>
          </div>

          <div
            ref={t4ScrollRef}
            className="h-60 overflow-y-auto p-4 font-mono text-xs leading-relaxed tabular-nums"
          >
            {terminal4Logs.map((entry) => (
              <div key={entry.id} className="mb-1 flex gap-2">
                <span className="shrink-0 text-slate-500">[{entry.time}]</span>
                <span className={`break-words ${levelColor(entry.level)}`}>
                  {entry.message}
                </span>
              </div>
            ))}
          </div>

          <form
            onSubmit={handleCommandSubmit}
            className="flex items-center gap-2 border-t border-slate-800 bg-slate-950/60 px-4 py-2 font-mono text-xs"
          >
            <span className="shrink-0 text-emerald-400">lab@edge:~$</span>
            <input
              type="text"
              value={cmdInput}
              onChange={(e) => setCmdInput(e.target.value)}
              placeholder="python simulate.py oximeter"
              aria-label="Terminal 4 command input"
              className="w-full bg-transparent text-slate-100 placeholder:text-slate-500 focus:outline-none"
            />
            <button
              type="submit"
              className="rounded border border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Execute
            </button>
          </form>
        </div>
      </div>
    </section>
  );
};
