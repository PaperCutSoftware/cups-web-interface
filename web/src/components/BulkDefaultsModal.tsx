import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import type { Printer, PrinterOption } from '../types/cups';
import { api } from '../api/client';
import { shownName } from '../utils/queueName';
import { joinNames, plural, useBulkRun } from '../utils/bulkRun';
import { commonSizeLabels, findEverydayOptions, startingValue } from '../utils/everydayDefaults';
import { planQueue, picksInWords, type BulkPicks, type BulkRow, type LeftOutReason, type QueuePlan } from '../utils/bulkDefaults';
import { DialogShell } from './DialogShell';
import { Select } from './Select';
import { BulkProgress, NamedQueues, QueueName, RefusedList } from './BulkRun';
import { hintClass, primaryButtonClass, secondaryButtonClass, titleClass } from './queueFormStyles';

/*
 * Sets paper size, colour and sides on many queues at once, in their driver
 * files only. Each row starts at No change. A queue that can't take a choice
 * is left out of that row, not failed. Each queue is read back from its driver
 * file before the next one starts, since CUPS accepts a choice it doesn't
 * change without complaint.
 *
 *   loading  reads each queue's driver options;
 *   confirm  the three rows, who each reaches, and what each driver gets;
 *   running  one queue at a time, with a count and a bar;
 *   result   shown only if a queue was left out or refused.
 */

export interface BulkDefaultsOutcome {
  set: string[];
  failed: string[];
  /** True when every queue took every choice. */
  complete: boolean;
}

interface BulkDefaultsModalProps {
  /** The ticked queues, as they were when the dialog opened. */
  printers: Printer[];
  isOpen: boolean;
  onClose: () => void;
  onFinished: (outcome: BulkDefaultsOutcome) => void;
}

type Phase = 'loading' | 'confirm' | 'running' | 'result';

/** Queues whose options are read at the same time when the dialog opens. */
const READ_AT_ONCE = 4;

const ROWS: { row: BulkRow; label: string }[] = [
  { row: 'size', label: 'Paper size' },
  { row: 'colour', label: 'Colour' },
  { row: 'sides', label: 'Sides' },
];

const rowClass = 'grid grid-cols-[7rem_minmax(0,1fr)] gap-x-4 gap-y-1 items-start';
const rowLabelClass = 'text-[13px] font-semibold text-slate-900 dark:text-white pt-2';

const Warning: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="flex items-start gap-1.5 text-[13px] leading-snug text-amber-800 dark:text-amber-300">
    <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
    <span>{children}</span>
  </p>
);

/** "Warehouse mono prints only in black and white, so it's left out." */
function leftOutSentence(left: { printer: Printer; why: LeftOutReason }[]): string {
  const names = joinNames(left.map((l) => shownName(l.printer)));
  const same = left.every((l) => l.why.one === left[0].why.one);
  if (left.length === 1) return `${names} ${left[0].why.one}, so it's left out.`;
  return same ? `${names} ${left[0].why.many}, so they're left out.` : `${names} can't take this, so they're left out.`;
}

export const BulkDefaultsModal: React.FC<BulkDefaultsModalProps> = ({ printers, isOpen, onClose, onFinished }) => {
  const titleId = useId();
  const [phase, setPhase] = useState<Phase>('loading');
  const [read, setRead] = useState(0);
  const [options, setOptions] = useState<Map<string, PrinterOption[]>>(new Map());
  const [unreadable, setUnreadable] = useState<Map<string, string>>(new Map());
  const [picks, setPicks] = useState<BulkPicks>({ size: '', colour: '', sides: '' });
  const titleRef = useRef<HTMLHeadingElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  // Read every queue's options once, a few at a time.
  useEffect(() => {
    let current = true;
    const found = new Map<string, PrinterOption[]>();
    const failed = new Map<string, string>();
    const queue = [...printers];
    const worker = async () => {
      for (let p = queue.shift(); p && current; p = queue.shift()) {
        try {
          found.set(p.name, (await api.getPrinterOptions(p.name)).general);
        } catch (err) {
          failed.set(p.name, err instanceof Error ? err.message : 'Its driver options couldn’t be read.');
        }
        if (current) setRead((n) => n + 1);
      }
    };
    Promise.all(Array.from({ length: READ_AT_ONCE }, worker)).then(() => {
      if (!current) return;
      setOptions(found);
      setUnreadable(failed);
      setPhase('confirm');
    });
    return () => {
      current = false;
    };
  }, [printers]);

  const plans = useMemo(() => {
    const m = new Map<string, QueuePlan>();
    for (const p of printers) {
      const general = options.get(p.name);
      if (general) m.set(p.name, planQueue(general, picks));
    }
    return m;
  }, [printers, options, picks]);

  const sizeLabels = useMemo(
    () =>
      commonSizeLabels(
        printers.map((p) => findEverydayOptions(options.get(p.name) ?? []).size).filter((o): o is PrinterOption => !!o),
      ),
    [printers, options],
  );

  const readable = printers.filter((p) => plans.has(p.name));
  const willChange = readable.filter((p) => Object.keys(plans.get(p.name)!.options).length > 0);
  const picked = ROWS.filter(({ row }) => picks[row]);

  const bulk = useBulkRun(async (p) => {
    const sent = plans.get(p.name)!.options;
    await api.setPrinterOptions(p.name, sent);
    let general: PrinterOption[];
    try {
      general = (await api.getPrinterOptions(p.name)).general;
    } catch {
      throw new Error('Saved, but its driver file couldn’t be read back to check it.');
    }
    const byKey = new Map(general.map((o) => [o.key, o]));
    const notTaken = Object.keys(sent).filter((k) => {
      const o = byKey.get(k);
      return !o || startingValue(o) !== sent[k];
    });
    if (notTaken.length) {
      const names = notTaken.map((k) => byKey.get(k)?.display_name ?? k);
      throw new Error(`CUPS didn’t change ${joinNames(names)}. The driver file still has its earlier value.`);
    }
  }, 'CUPS refused to change this queue.');

  useEffect(() => {
    if (phase === 'running') titleRef.current?.focus();
    else if (phase === 'result') closeRef.current?.focus();
  }, [phase]);

  const leftOutOf = (row: BulkRow) =>
    readable.flatMap((p) => {
      const why = plans.get(p.name)!.leftOut[row];
      return why ? [{ printer: p, why }] : [];
    });

  // Queues left out of at least one picked row, and queues whose options couldn't be read.
  const leftOutQueues = printers.filter((p) => unreadable.has(p.name) || Object.keys(plans.get(p.name)?.leftOut ?? {}).length);

  const run = async (queue: Printer[]) => {
    setPhase('running');
    const { done, failed } = await bulk.run(queue);
    const complete = failed.size === 0 && leftOutQueues.length === 0;
    onFinished({ set: done, failed: [...failed.keys()], complete });
    if (complete) onClose();
    else setPhase('result');
  };

  const busy = phase === 'running';
  const n = printers.length;
  const refused = bulk.targets.filter((p) => bulk.errors.has(p.name));
  const setCount = willChange.length - refused.length;

  let title = n === 1 ? `Set defaults on ${shownName(printers[0])}` : `Set defaults on ${n} queues`;
  if (phase === 'result') {
    title = refused.length ? `Defaults set on ${setCount} of ${willChange.length} queues` : `Defaults set on ${plural(setCount, 'queue', 'queues')}`;
  }
  const partlyLeftOut = willChange.some((p) => Object.keys(plans.get(p.name)!.leftOut).length);

  // "What each queue gets": queues grouped by driver and by what they get.
  const byGroup = new Map<string, { driver: string; printers: Printer[]; plan: QueuePlan }>();
  for (const p of readable) {
    const plan = plans.get(p.name)!;
    const driver = p.arch_readiness?.driver_model || 'Unknown driver';
    const key = JSON.stringify([driver, plan.labels, Object.keys(plan.leftOut)]);
    const g = byGroup.get(key) ?? { driver, printers: [], plan };
    g.printers.push(p);
    byGroup.set(key, g);
  }
  // Every group is shown, since each one is a mapping to check: groups that leave queues
  // out first, then the largest. Queues are grouped, so the rows grow with drivers, not queues.
  const hasLeftOut = (g: { plan: QueuePlan }) => (Object.keys(g.plan.leftOut).length ? 1 : 0);
  const groups = [...byGroup.values()].sort((a, b) => hasLeftOut(b) - hasLeftOut(a) || b.printers.length - a.printers.length);

  const ownSides = readable.filter((p) => plans.get(p.name)!.ownSidesOption);
  const ownSidesNames = [...new Set(ownSides.map((p) => plans.get(p.name)!.ownSidesOption!))];

  const rowSummary = (row: BulkRow) => {
    if (!picks[row]) return null;
    const left = leftOutOf(row);
    const reach = readable.length - left.length;
    if (left.length === 0) return <p className={hintClass}>{reach === 1 ? 'Reaches this queue.' : `Reaches all ${reach} queues.`}</p>;
    return (
      <Warning>
        {plural(reach, 'queue', 'queues')}. {leftOutSentence(left)}
      </Warning>
    );
  };

  const choose = (row: BulkRow, value: string) => setPicks((prev) => ({ ...prev, [row]: value }));

  return (
    <DialogShell
      open={isOpen}
      onClose={() => !busy && onClose()}
      variant="modal"
      labelledBy={titleId}
      layerClassName="flex items-center justify-center p-4"
      backdropClassName="bg-slate-950/50 backdrop-blur-xs"
      panelClassName="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl max-w-xl w-full p-6 space-y-5 max-h-[90vh] overflow-y-auto"
    >
      <div>
        <h3 id={titleId} ref={titleRef} tabIndex={-1} className={`${titleClass} focus:outline-none`}>
          {title}
        </h3>
        {phase === 'loading' && (
          <p className="text-[13px] text-slate-600 dark:text-slate-300 mt-1.5 flex items-center gap-2" aria-live="polite">
            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            Reading each queue’s driver options… {read} of {n}
          </p>
        )}
        {phase === 'confirm' && (
          <p className="text-[13px] text-slate-600 dark:text-slate-300 mt-1.5 leading-snug">
            Saved in each queue’s driver file, so they go with the queue when it’s copied to other Macs. Macs that add a
            queue over the network take only the paper size; their colour and sides start from their own settings. Rows
            left at No change, and every other option, stay as each queue has them.
          </p>
        )}
        {phase === 'running' && (
          <>
            <p className="text-[13px] text-slate-600 dark:text-slate-300 mt-1.5" aria-live="polite">
              Setting defaults on {Math.min(bulk.done + 1, bulk.targets.length)} of {bulk.targets.length}…
            </p>
            <p className={`${hintClass} mt-1`}>Each queue is read back from its driver file before the next one starts.</p>
          </>
        )}
        {phase === 'result' && setCount > 0 && (
          <p className="text-[13px] text-slate-600 dark:text-slate-300 mt-1.5 leading-snug">
            Read back from {setCount === 1 ? 'its driver file' : 'their driver files'}: {picksInWords(picks)}.
            {partlyLeftOut && ' A queue left out of a choice keeps its earlier value for it.'} Check one in a Mac’s print
            dialog with Presets set to Default Settings.
          </p>
        )}
      </div>

      {phase === 'confirm' && (
        <>
          {n > 1 && <NamedQueues printers={printers} />}

          <div className="space-y-4">
            <div className={rowClass}>
              <label htmlFor="bulk-size" className={rowLabelClass}>
                Paper size
              </label>
              <Select id="bulk-size" value={picks.size} onChange={(e) => choose('size', e.target.value)} wrapperClassName="w-full">
                <option value="">No change</option>
                {sizeLabels.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </Select>
              <div className="col-start-2">
                {rowSummary('size') ?? (
                  <p className={hintClass}>
                    {sizeLabels.length ? `Lists the sizes all ${plural(readable.length, 'queue', 'queues')} offer.` : 'These queues have no paper size in common.'}
                  </p>
                )}
              </div>
            </div>

            <div className={rowClass}>
              <label htmlFor="bulk-colour" className={rowLabelClass}>
                Colour
              </label>
              <Select id="bulk-colour" value={picks.colour} onChange={(e) => choose('colour', e.target.value)} wrapperClassName="w-full">
                <option value="">No change</option>
                <option value="grey">Black and white</option>
                <option value="colour">Colour</option>
              </Select>
              <div className="col-start-2">{rowSummary('colour')}</div>
            </div>

            <div className={rowClass}>
              <label htmlFor="bulk-sides" className={rowLabelClass}>
                Sides
              </label>
              <Select id="bulk-sides" value={picks.sides} onChange={(e) => choose('sides', e.target.value)} wrapperClassName="w-full">
                <option value="">No change</option>
                <option value="one">1-sided</option>
                <option value="long">2-sided, long edge</option>
                <option value="short">2-sided, short edge</option>
              </Select>
              <div className="col-start-2 space-y-1">
                {rowSummary('sides')}
                {ownSides.length > 0 && (
                  <Warning>
                    {ownSides.length === 1
                      ? `${shownName(ownSides[0])} sets this with its driver’s own “${ownSidesNames[0]}” option.`
                      : `${joinNames(ownSides.map(shownName))} set this with ${
                          ownSidesNames.length === 1 ? `their driver’s own “${ownSidesNames[0]}” option` : 'their drivers’ own options'
                        }.`}{' '}
                    Macs printing over the network are offered 1-sided only.
                  </Warning>
                )}
              </div>
            </div>
          </div>

          {unreadable.size > 0 && (
            <Warning>
              {joinNames(printers.filter((p) => unreadable.has(p.name)).map(shownName))}{' '}
              {unreadable.size === 1 ? 'is' : 'are'} left out: CUPS didn’t give {unreadable.size === 1 ? 'its' : 'their'} driver
              options.
            </Warning>
          )}

          {picked.length > 0 && groups.length > 0 && (
            <section className="space-y-2">
              <div>
                <h4 id={`${titleId}-gets`} className="text-sm font-semibold text-slate-900 dark:text-white">
                  What each queue gets
                </h4>
                <p className={hintClass}>The choice each driver uses, so you can check before saving.</p>
              </div>
              {/* Scrolls inside the dialog when there are many drivers; focusable so the keyboard can scroll it. */}
              <div
                role="region"
                aria-labelledby={`${titleId}-gets`}
                tabIndex={0}
                className="max-h-64 overflow-y-auto rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
              >
                <table className="w-full text-[13px]">
                  <thead className="sticky top-0 bg-white dark:bg-slate-900">
                    {/* The line is a shadow on the cells: a table border doesn't stay with a sticky header. */}
                    <tr className="text-left text-xs text-slate-500 dark:text-slate-400 [&>th]:shadow-[inset_0_-1px_0_var(--color-slate-200)] dark:[&>th]:shadow-[inset_0_-1px_0_var(--color-slate-700)]">
                      <th className="py-1.5 pr-3 font-semibold">Driver and queues</th>
                      {picked.map(({ row, label }) => (
                        <th key={row} className="py-1.5 pr-3 font-semibold">
                          {label}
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
                        </td>
                        {picked.map(({ row }) => (
                          <td key={row} className="py-1.5 pr-3">
                            {g.plan.leftOut[row] ? (
                              <span className="text-amber-800 dark:text-amber-300">Left out</span>
                            ) : (
                              <span className="text-slate-700 dark:text-slate-300">{g.plan.labels[row]}</span>
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
            Runs lpadmin -p {n === 1 ? printers[0].name : '<queue>'} -o … for each queue, then reads its driver file back
          </p>
        </>
      )}

      {phase === 'running' && (
        <BulkProgress
          total={bulk.targets.length}
          done={bulk.done}
          current={bulk.current}
          failedSoFar={bulk.errors.size}
          failedText="couldn’t be set"
        />
      )}

      {phase === 'result' && (
        <div className="space-y-4">
          {leftOutQueues.length > 0 && (
            <section className="space-y-1">
              <h4 className="text-sm font-semibold text-slate-900 dark:text-white">Left out ({leftOutQueues.length})</h4>
              <ul className="border-t border-slate-100 dark:border-slate-800 max-h-64 overflow-y-auto">
                {leftOutQueues.map((p) => {
                  const plan = plans.get(p.name);
                  const reasons = plan ? Object.values(plan.leftOut).map((r) => r!.one) : [];
                  const changed = plan && Object.keys(plan.options).length > 0;
                  return (
                    <li key={p.name} className="py-2 border-b border-slate-100 dark:border-slate-800 flex items-start gap-2.5">
                      <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" />
                      <div className="min-w-0">
                        <QueueName printer={p} />
                        <p className="text-[13px] text-slate-600 dark:text-slate-300 mt-0.5">
                          {plan
                            ? `It ${reasons.join(', and ')}. ${changed ? 'Its other choices were set.' : 'Nothing was changed.'}`
                            : `CUPS didn’t give its driver options: ${unreadable.get(p.name)} Nothing was changed.`}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          {refused.length > 0 && (
            <section className="space-y-1">
              <h4 className="text-sm font-semibold text-slate-900 dark:text-white">Not set ({refused.length})</h4>
              <p className={hintClass}>
                {refused.length === 1 ? 'It stays ticked in the list.' : 'They stay ticked in the list.'}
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
              onClick={() => run(willChange)}
              disabled={phase !== 'confirm' || willChange.length === 0}
              className={primaryButtonClass}
            >
              {busy ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  <span>Setting…</span>
                </>
              ) : (
                'Set defaults'
              )}
            </button>
          </>
        )}
      </div>
    </DialogShell>
  );
};
