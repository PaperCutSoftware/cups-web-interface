import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, Loader2 } from 'lucide-react';
import type { AccessoryReport, DriverInfo, DriverOptionsResponse, Printer, PrinterOptionsResponse } from '../types/cups';
import { api } from '../api/client';
import { shownName } from '../utils/queueName';
import { joinNames, plural, useBulkRun } from '../utils/bulkRun';
import { accessoriesSetOn, compareDrivers, type SwapReport, type SwapRow } from '../utils/driverSwap';
import { DialogShell } from './DialogShell';
import { DriverPicker } from './DriverPicker';
import { DriverArchNote } from './DriverArchNote';
import { BulkProgress, NamedQueues, QueueName, RefusedList } from './BulkRun';
import { hintClass, primaryButtonClass, secondaryButtonClass, titleClass } from './queueFormStyles';

/*
 * Gives several queues the same driver, the way the Swap Driver tab does for
 * one: after each swap, paper size, colour and sides are set to the new
 * driver's choice that means the same, and the queue is read back.
 *
 *   loading  reads each queue's options and accessories;
 *   confirm  the driver to use, and what changes on each queue, grouped;
 *   running  one queue at a time, with a count and a bar;
 *   result   shown only if a queue was refused or didn't keep everything.
 */

export interface BulkDriverOutcome {
  updated: string[];
  failed: string[];
  /** True when every queue was updated and kept paper size, colour, sides and accessories. */
  complete: boolean;
}

interface BulkDriverModalProps {
  /** The ticked queues, as they were when the dialog opened. */
  printers: Printer[];
  isOpen: boolean;
  onClose: () => void;
  onFinished: (outcome: BulkDriverOutcome) => void;
}

type Phase = 'loading' | 'confirm' | 'running' | 'result';

/** Queues read at the same time when the dialog opens. */
const READ_AT_ONCE = 4;

interface QueueState {
  options: PrinterOptionsResponse;
  /** Accessories set on the queue, when its Hardware Accessories report says. */
  setAccessories?: Set<string>;
}

/** What a queue kept, read back after its swap. */
interface QueueResult {
  report: SwapReport | null;
  setAgainError?: string;
  /** The driver changed, but a step after it failed, such as putting accessories back. */
  warning?: string;
}

const driverOf = (p: Printer) => p.arch_readiness?.driver_model || 'Unknown driver';

/** What needs a look on one queue: settings that changed meaning, accessories to set again. */
function issues(r: SwapReport): string[] {
  return [
    ...r.rows.filter((x) => !x.kept).map((x) => `${x.setting}: ${x.after}${x.note ? `: ${x.note}` : ''}`),
    ...(r.lostAccessories.length ? [`Hardware Accessories to set again: ${r.lostAccessories.join('; ')}`] : []),
  ];
}

const Cell: React.FC<{ row?: SwapRow }> = ({ row }) => {
  if (!row) return <span className="text-slate-500 dark:text-slate-400">—</span>;
  return row.kept ? (
    <span className="flex items-start gap-1.5 text-slate-700 dark:text-slate-300">
      <Check className="w-3.5 h-3.5 mt-0.5 shrink-0 text-brand-600 dark:text-brand-400" aria-label="Kept" />
      <span>{row.after}</span>
    </span>
  ) : (
    <span className="flex items-start gap-1.5 text-amber-800 dark:text-amber-300">
      <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-label="Changes" />
      <span>
        {row.after}
        {row.note && <span className="block text-xs">{row.note}</span>}
      </span>
    </span>
  );
};

export const BulkDriverModal: React.FC<BulkDriverModalProps> = ({ printers, isOpen, onClose, onFinished }) => {
  const titleId = useId();
  const [phase, setPhase] = useState<Phase>('loading');
  const [targets, setTargets] = useState<Printer[]>(printers);
  const [read, setRead] = useState(0);
  const [queues, setQueues] = useState<Map<string, QueueState>>(new Map());
  const [driver, setDriver] = useState<DriverInfo | null>(null);
  const [newDriver, setNewDriver] = useState<{ name: string; answer: DriverOptionsResponse | null } | null>(null);
  // What each updated queue kept, filled in as the run goes.
  const results = useRef<Map<string, QueueResult>>(new Map());
  const titleRef = useRef<HTMLHeadingElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  // Read every queue's options and accessories once, a few at a time.
  useEffect(() => {
    let live = true;
    const found = new Map<string, QueueState>();
    const queue = [...printers];
    const worker = async () => {
      for (let p = queue.shift(); p && live; p = queue.shift()) {
        const [options, accessories] = await Promise.all([
          api.getPrinterOptions(p.name).catch(() => null),
          api.getAccessories(p.name).catch((): AccessoryReport | null => null),
        ]);
        if (options) found.set(p.name, { options, setAccessories: accessoriesSetOn(accessories) });
        if (live) setRead((n) => n + 1);
      }
    };
    Promise.all(Array.from({ length: READ_AT_ONCE }, worker)).then(() => {
      if (!live) return;
      setQueues(found);
      setPhase('confirm');
    });
    return () => {
      live = false;
    };
  }, [printers]);

  // Read the chosen driver, to show what each queue keeps.
  useEffect(() => {
    if (!driver) return;
    let live = true;
    api
      .getDriverOptions(driver.name)
      .then((answer) => live && setNewDriver({ name: driver.name, answer }))
      .catch((err) => {
        console.error('Failed to read driver options:', err);
        if (live) setNewDriver({ name: driver.name, answer: null });
      });
    return () => {
      live = false;
    };
  }, [driver]);

  // An answer for an earlier choice is never shown for this one.
  const chosen = driver && newDriver?.name === driver.name ? newDriver : null;
  const newOptions = chosen?.answer?.readable ? chosen.answer.options : undefined;

  const predicted = useMemo(() => {
    const m = new Map<string, SwapReport>();
    if (!newOptions) return m;
    for (const p of targets) {
      const q = queues.get(p.name);
      if (q) m.set(p.name, compareDrivers(q.options, newOptions, 'predict', q.setAccessories));
    }
    return m;
  }, [targets, queues, newOptions]);

  // Current drivers, largest group first.
  const drivers = useMemo(() => {
    const m = new Map<string, Printer[]>();
    for (const p of targets) m.set(driverOf(p), [...(m.get(driverOf(p)) ?? []), p]);
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length);
  }, [targets]);
  const preferMake = drivers[0]?.[0].split(' ')[0];

  const bulk = useBulkRun(async (p) => {
    const before = queues.get(p.name);
    const { warning } = (await api.setPrinterDriver(p.name, driver!.name)) ?? {};
    let after = await api.getPrinterOptions(p.name).catch(() => null);
    if (!before || !after) {
      results.current.set(p.name, { report: null, warning });
      return;
    }
    let setAgainError: string | undefined;
    const { set } = compareDrivers(before.options, after, 'result', before.setAccessories);
    if (Object.keys(set).length > 0) {
      try {
        await api.setPrinterOptions(p.name, set);
        after = await api.getPrinterOptions(p.name).catch(() => after);
      } catch (err) {
        setAgainError = err instanceof Error ? err.message : String(err);
      }
    }
    const report = compareDrivers(before.options, after!, 'result', before.setAccessories);
    results.current.set(p.name, { report, setAgainError, warning });
  }, 'CUPS refused to change this queue’s driver.');

  useEffect(() => {
    if (phase === 'running') titleRef.current?.focus();
    else if (phase === 'result') closeRef.current?.focus();
  }, [phase]);

  const [finalResults, setFinalResults] = useState<Map<string, QueueResult>>(new Map());
  const needsALook = (r: QueueResult | undefined) =>
    !r?.report || !!r.setAgainError || !!r.warning || issues(r.report).length > 0;

  // Decided over every queue updated so far, so a Try again that succeeds
  // doesn't hide what an earlier run couldn't carry over.
  const run = async (queue: Printer[]) => {
    setPhase('running');
    const { failed } = await bulk.run(queue);
    const all = new Map(results.current);
    const complete = failed.size === 0 && ![...all.values()].some(needsALook);
    onFinished({ updated: [...all.keys()], failed: [...failed.keys()], complete });
    setFinalResults(all);
    if (complete) onClose();
    else setPhase('result');
  };

  const busy = phase === 'running';
  const n = targets.length;
  const unreadable = targets.filter((p) => !queues.has(p.name));
  const refused = bulk.targets.filter((p) => bulk.errors.has(p.name));
  // Every queue updated in this dialog, in list order, whichever run did it.
  const updated = targets.filter((p) => finalResults.has(p.name));
  const needsLook = updated.filter((p) => needsALook(finalResults.get(p.name)));

  let title = n === 1 ? `Update the driver on ${shownName(targets[0])}` : `Update the driver on ${n} queues`;
  if (phase === 'result') {
    title = refused.length
      ? `Driver updated on ${updated.length} of ${n} queues`
      : `Driver updated on ${plural(updated.length, 'queue', 'queues')}`;
  }

  // "What changes on each queue": grouped by current driver and by what changes.
  const groups = useMemo(() => {
    const m = new Map<string, { driver: string; printers: Printer[]; report: SwapReport; others: number }>();
    for (const p of targets) {
      const r = predicted.get(p.name);
      if (!r) continue;
      // Only what the table shows: queues that differ only in today's values,
      // such as one in colour and one in black and white, end up the same.
      const shown = r.rows.map((x) => [x.setting, x.after, x.kept, x.note]);
      const key = JSON.stringify([driverOf(p), shown, r.lostAccessories, r.noOptions]);
      const g = m.get(key) ?? { driver: driverOf(p), printers: [], report: r, others: 0 };
      g.printers.push(p);
      g.others = Math.max(g.others, r.gone.length + r.reset.length);
      m.set(key, g);
    }
    const needs = (g: { report: SwapReport }) => (issues(g.report).length ? 1 : 0);
    return [...m.values()].sort((a, b) => needs(b) - needs(a) || b.printers.length - a.printers.length);
  }, [targets, predicted]);

  const settings: SwapRow['setting'][] = ['Paper size', 'Colour', 'Sides'];

  return (
    <DialogShell
      open={isOpen}
      onClose={() => !busy && onClose()}
      variant="modal"
      labelledBy={titleId}
      layerClassName="flex items-center justify-center p-4"
      backdropClassName="bg-slate-950/50 backdrop-blur-xs"
      panelClassName="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl max-w-2xl w-full p-6 space-y-5 max-h-[90vh] overflow-y-auto"
    >
      <div>
        <h3 id={titleId} ref={titleRef} tabIndex={-1} className={`${titleClass} focus:outline-none`}>
          {title}
        </h3>
        {phase === 'loading' && (
          <p className="text-[13px] text-slate-600 dark:text-slate-300 mt-1.5 flex items-center gap-2" aria-live="polite">
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            Reading each queue’s settings… {read} of {printers.length}
          </p>
        )}
        {phase === 'confirm' && (
          <p className="text-[13px] text-slate-600 dark:text-slate-300 mt-1.5 leading-snug">
            Each queue gets the new driver. Paper size, colour and sides are then set to its choice that means the same;
            other settings are kept where it has the same option and choice.
          </p>
        )}
        {phase === 'running' && (
          <>
            <p className="text-[13px] text-slate-600 dark:text-slate-300 mt-1.5" aria-live="polite">
              Updating the driver on {Math.min(bulk.done + 1, bulk.targets.length)} of {bulk.targets.length}…
            </p>
            <p className={`${hintClass} mt-1`}>
              Each queue gets the new driver, then its paper size, colour and sides, then a read-back.
            </p>
          </>
        )}
        {phase === 'result' && updated.length > 0 && driver && (
          <p className="text-[13px] text-slate-600 dark:text-slate-300 mt-1.5 leading-snug">
            {updated.length === 1 ? 'It now uses' : updated.length === 2 ? 'Both now use' : `All ${updated.length} now use`} {driver.model}. Read back from each
            queue’s driver file.
          </p>
        )}
      </div>

      {phase === 'confirm' && (
        <>
          {n > 1 && <NamedQueues printers={targets} />}

          {drivers.length > 1 && (
            <div className="p-3 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-[13px] text-amber-900 dark:text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
              <div className="space-y-1.5">
                <p>
                  These queues use {drivers.length} different drivers. A driver fits one printer model: a queue given
                  another model’s driver may print nothing, or unreadable pages.
                </p>
                <button
                  type="button"
                  onClick={() => setTargets(drivers[0][1])}
                  className="font-semibold underline underline-offset-2 cursor-pointer"
                >
                  Keep only the {plural(drivers[0][1].length, `${drivers[0][0]} queue`, `${drivers[0][0]} queues`)}
                </button>
              </div>
            </div>
          )}

          <section className="space-y-2" aria-labelledby={`${titleId}-new`}>
            <div>
              <h4 id={`${titleId}-new`} className="text-sm font-semibold text-slate-900 dark:text-white">
                New driver
              </h4>
              <p className={hintClass}>
                {drivers.length === 1
                  ? `${n === 1 ? 'It uses' : n === 2 ? 'Both use' : `All ${n} use`} ${drivers[0][0]} now.`
                  : `Now: ${drivers.map(([d, ps]) => `${d} (${ps.length})`).join(', ')}.`}
              </p>
            </div>
            <DriverPicker searchId={`${titleId}-search`} selected={driver} onSelect={setDriver} preferMake={preferMake} />
            <DriverArchNote driver={driver?.name ?? null} />
          </section>

          {driver && !chosen && (
            <p className="flex items-center gap-1.5 text-[13px] text-slate-500 dark:text-slate-400" role="status">
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              <span>Reading the new driver…</span>
            </p>
          )}
          {chosen && !newOptions && (
            <p className="text-[13px] text-slate-700 dark:text-slate-300">
              {chosen.answer && !chosen.answer.readable
                ? 'A driverless driver is made from what each printer reports when its queue is set up, so what carries over can’t be shown before the update.'
                : 'What carries over can’t be shown before the update: the new driver couldn’t be read.'}{' '}
              Paper size, colour and sides are still set by meaning straight after it, and the result shows what each
              queue took.
            </p>
          )}

          {groups.length > 0 && (
            <section className="space-y-2">
              <div>
                <h4 id={`${titleId}-gets`} className="text-sm font-semibold text-slate-900 dark:text-white">
                  What changes on each queue
                </h4>
                <p className={hintClass}>Checked against both driver files before anything changes.</p>
              </div>
              <div
                role="region"
                aria-labelledby={`${titleId}-gets`}
                tabIndex={0}
                className="max-h-72 overflow-y-auto rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
              >
                <table className="w-full text-[13px]">
                  <thead className="sticky top-0 bg-white dark:bg-slate-900">
                    <tr className="text-left text-xs text-slate-500 dark:text-slate-400 [&>th]:shadow-[inset_0_-1px_0_var(--color-slate-200)] dark:[&>th]:shadow-[inset_0_-1px_0_var(--color-slate-700)]">
                      <th className="py-1.5 pr-3 font-semibold">Driver now and queues</th>
                      {settings.map((s) => (
                        <th key={s} className="py-1.5 pr-3 font-semibold min-w-[6.5rem]">
                          {s}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {groups.map((g) => (
                      <tr key={g.printers[0].name} className="border-b border-slate-100 dark:border-slate-800 align-top">
                        <td className="py-1.5 pr-3">
                          <span className="block text-slate-900 dark:text-white">{g.driver}</span>
                          <span className="block text-xs text-slate-500 dark:text-slate-400">
                            {joinNames(g.printers.map(shownName))}
                          </span>
                          {g.report.lostAccessories.length > 0 && (
                            <span className="mt-1 flex items-start gap-1 text-xs text-amber-800 dark:text-amber-300">
                              <AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" aria-hidden="true" />
                              <span>Can’t keep: {g.report.lostAccessories.join('; ')}</span>
                            </span>
                          )}
                          {g.others > 0 && (
                            <span className="block text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                              {plural(g.others, 'other option changes', 'other options change')}
                            </span>
                          )}
                        </td>
                        {settings.map((s) => (
                          <td key={s} className="py-1.5 pr-3">
                            <Cell row={g.report.rows.find((r) => r.setting === s)} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {unreadable.length > 0 && (
            <p className="flex items-start gap-1.5 text-[13px] text-amber-800 dark:text-amber-300">
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
              <span>
                {joinNames(unreadable.map(shownName))}: CUPS didn’t give {unreadable.length === 1 ? 'its' : 'their'}{' '}
                settings, so what changes can’t be shown. The driver is still updated.
              </span>
            </p>
          )}

          <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
            Runs lpadmin -p {n === 1 ? targets[0].name : '<queue>'} -m {driver ? `'${driver.name}'` : '<driver>'} for each
            queue, then sets paper size, colour and sides and reads its driver file back
          </p>
        </>
      )}

      {phase === 'running' && (
        <BulkProgress
          total={bulk.targets.length}
          done={bulk.done}
          current={bulk.current}
          failedSoFar={bulk.errors.size}
          failedText="couldn’t be updated"
        />
      )}

      {phase === 'result' && (
        <div className="space-y-4">
          {needsLook.length > 0 && (
            <section className="space-y-1">
              <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                Settings that didn’t carry over ({needsLook.length})
              </h4>
              <ul className="border-t border-slate-100 dark:border-slate-800 max-h-64 overflow-y-auto">
                {needsLook.map((p) => {
                  const r = finalResults.get(p.name);
                  const lines = r?.report
                    ? issues(r.report)
                    : ['Its settings couldn’t be read back. Check its Default Options tab.'];
                  if (r?.setAgainError) lines.unshift(`Paper size, colour and sides couldn’t be set again: ${r.setAgainError}`);
                  if (r?.warning) lines.unshift(r.warning);
                  return (
                    <li key={p.name} className="py-2 border-b border-slate-100 dark:border-slate-800 flex items-start gap-2.5">
                      <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" />
                      <div className="min-w-0">
                        <QueueName printer={p} />
                        {lines.map((l) => (
                          <p key={l} className="text-[13px] text-slate-600 dark:text-slate-300 mt-0.5">
                            {l}
                          </p>
                        ))}
                      </div>
                    </li>
                  );
                })}
              </ul>
              <p className={hintClass}>
                To set paper size, colour or sides on several queues at once, tick them and choose Set defaults….
              </p>
            </section>
          )}
          {refused.length > 0 && (
            <section className="space-y-1">
              <h4 className="text-sm font-semibold text-slate-900 dark:text-white">Not updated ({refused.length})</h4>
              <p className={hintClass}>
                {refused.length === 1 ? 'It keeps its driver and stays ticked in the list.' : 'They keep their drivers and stay ticked in the list.'}
              </p>
              <RefusedList printers={refused} errors={bulk.errors} />
            </section>
          )}
        </div>
      )}

      <div className="flex items-center justify-end gap-2">
        {phase === 'result' ? (
          <>
            <button type="button" ref={closeRef} onClick={onClose} className={secondaryButtonClass}>
              Close
            </button>
            {refused.length > 0 && (
              <button type="button" onClick={() => run(refused)} className={primaryButtonClass}>
                Try again
              </button>
            )}
          </>
        ) : (
          <>
            <button type="button" onClick={onClose} disabled={busy} className={secondaryButtonClass}>
              Cancel
            </button>
            <button
              type="button"
              onClick={() => run(targets)}
              disabled={phase !== 'confirm' || !driver || n === 0}
              className={primaryButtonClass}
            >
              {busy ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  <span>Updating…</span>
                </>
              ) : n === 1 ? (
                'Update driver'
              ) : (
                `Update driver on ${n} queues`
              )}
            </button>
          </>
        )}
      </div>
    </DialogShell>
  );
};
