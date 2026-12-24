import React, { useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, XCircle, Loader2 } from 'lucide-react';
import type { Printer } from '../types/cups';
import { shownName } from '../utils/queueName';
import { DialogShell } from './DialogShell';
import { dangerButtonClass, secondaryButtonClass, titleClass } from './queueFormStyles';

/*
 * Deletes one print queue or many, in three steps:
 *
 *   confirm  names the queues (the first few, then a count) and warns about
 *            what CUPS will do that the admin may not expect;
 *   running  deletes them one after another, with a count and a bar;
 *   result   shown only if CUPS refused some: each refused queue with its
 *            reason, and Try again for just those.
 *
 * If every queue goes, the dialog closes and the page shows a toast.
 *
 * The queues are a snapshot taken when the dialog opened, so the list doesn't
 * change under the admin while they read it, and the dialog doesn't flash
 * "Delete 0 queues" while it animates out.
 */

/** How many queues the confirmation names before it gives a count instead. */
const NAMED_QUEUES = 3;

export interface DeleteOutcome {
  deleted: string[];
  failed: string[];
}

interface DeletePrinterModalProps {
  /** The queues to delete, as they were when the dialog opened. */
  printers: Printer[];
  isOpen: boolean;
  onClose: () => void;
  /** Deletes one queue; rejects with CUPS's reason if it can't. */
  deleteQueue: (name: string) => Promise<void>;
  /** Called after each run, so the page can refresh and update its selection. */
  onFinished: (outcome: DeleteOutcome) => void;
  /** The queues came from the list's selection, which keeps any CUPS refused. */
  fromSelection?: boolean;
}

type Phase = 'confirm' | 'running' | 'result';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "A", "A and B", "A, B and C", or "A, B, C and 2 others". */
function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length <= NAMED_QUEUES) {
    return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  }
  const rest = names.length - NAMED_QUEUES;
  return `${names.slice(0, NAMED_QUEUES).join(', ')} and ${plural(rest, 'other', 'others')}`;
}

const QueueName: React.FC<{ printer: Printer }> = ({ printer }) => (
  <div className="min-w-0">
    <p className="text-sm font-semibold text-slate-900 dark:text-white truncate" title={shownName(printer)}>
      {shownName(printer)}
    </p>
    <p className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate" title={printer.name}>
      {printer.name}
    </p>
  </div>
);

const Warning: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="flex items-start gap-2 text-[13px] leading-snug text-amber-800 dark:text-amber-300">
    <AlertTriangle className="w-4 h-4 mt-px shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
    <span>{children}</span>
  </p>
);

export const DeletePrinterModal: React.FC<DeletePrinterModalProps> = ({
  printers,
  isOpen,
  onClose,
  deleteQueue,
  onFinished,
  fromSelection = false,
}) => {
  const titleId = useId();
  const [phase, setPhase] = useState<Phase>('confirm');
  // The queues the current run works through: all of them, or the refused ones on Try again.
  const [targets, setTargets] = useState<Printer[]>(printers);
  const [done, setDone] = useState(0);
  const [current, setCurrent] = useState<Printer | null>(null);
  const [errors, setErrors] = useState<Map<string, string>>(new Map());

  const titleRef = useRef<HTMLHeadingElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  // The button that had focus is disabled while it runs and replaced when it ends, which
  // would drop focus out of the dialog. Keep it inside: on the title while it runs (so the
  // count is read out), then on Close.
  useEffect(() => {
    if (phase === 'running') titleRef.current?.focus();
    else if (phase === 'result') closeRef.current?.focus();
  }, [phase]);

  const busy = phase === 'running';
  const closeUnlessBusy = () => {
    if (!busy) onClose();
  };

  const run = async (queue: Printer[]) => {
    setTargets(queue);
    setPhase('running');
    setDone(0);
    setErrors(new Map());
    const deleted: string[] = [];
    const refused = new Map<string, string>();
    // One at a time: lpadmin removes one queue per call, and the count stays honest.
    for (const printer of queue) {
      setCurrent(printer);
      try {
        await deleteQueue(printer.name);
        deleted.push(printer.name);
      } catch (err) {
        refused.set(printer.name, err instanceof Error ? err.message : 'CUPS refused to delete this queue.');
        setErrors(new Map(refused));
      }
      setDone((n) => n + 1);
    }
    setCurrent(null);
    onFinished({ deleted, failed: [...refused.keys()] });
    if (refused.size === 0) {
      onClose();
    } else {
      setPhase('result');
    }
  };

  const total = targets.length;
  const refusedPrinters = targets.filter((p) => errors.has(p.name));

  // What the admin may not expect: waiting jobs are cancelled, and the default printer goes.
  const withJobs = printers.filter((p) => p.queued_jobs_count > 0);
  const defaultPrinter = printers.find((p) => p.is_default);
  const jobsWarning =
    withJobs.length > 1 && withJobs.length === printers.length
      ? `All ${printers.length} queues have jobs waiting. They’ll be cancelled.`
      : withJobs.length === 1
      ? `${shownName(withJobs[0])} has ${plural(withJobs[0].queued_jobs_count, 'job', 'jobs')} waiting. ${
          withJobs[0].queued_jobs_count === 1 ? 'It' : 'They'
        }’ll be cancelled.`
      : `${joinNames(withJobs.map(shownName))} have jobs waiting. They’ll be cancelled.`;

  let title: string;
  if (phase === 'confirm') {
    title = printers.length === 1 ? 'Delete print queue' : `Delete ${printers.length} print queues`;
  } else if (phase === 'running') {
    title = total === 1 ? 'Deleting print queue' : `Deleting ${total} print queues`;
  } else {
    const ok = total - refusedPrinters.length;
    title = total === 1 ? 'Print queue not deleted' : `${ok} of ${total} queues deleted`;
  }

  return (
    <DialogShell
      open={isOpen}
      onClose={closeUnlessBusy}
      variant="modal"
      labelledBy={titleId}
      layerClassName="flex items-center justify-center p-4"
      backdropClassName="bg-slate-950/50 backdrop-blur-xs"
      panelClassName="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl max-w-md w-full p-6 space-y-5"
    >
      <div>
        <h3 id={titleId} ref={titleRef} tabIndex={-1} className={`${titleClass} focus:outline-none`}>
          {title}
        </h3>
        {phase === 'confirm' && (
          <p className="text-[13px] text-slate-600 dark:text-slate-300 mt-1.5 leading-snug">
            {printers.length === 1
              ? 'This queue and its settings will be removed from CUPS.'
              : 'These queues and their settings will be removed from CUPS.'}
          </p>
        )}
        {phase === 'running' && (
          <p className="text-[13px] text-slate-600 dark:text-slate-300 mt-1.5" aria-live="polite">
            Deleting {Math.min(done + 1, total)} of {total}…
          </p>
        )}
        {phase === 'result' && (
          <p className="text-[13px] text-slate-600 dark:text-slate-300 mt-1.5 leading-snug">
            {refusedPrinters.length === 1 ? 'CUPS refused it.' : `CUPS refused these ${refusedPrinters.length}.`}
            {fromSelection && (refusedPrinters.length === 1 ? ' It stays selected in the list.' : ' They stay selected in the list.')}
          </p>
        )}
      </div>

      {phase === 'confirm' && (
        <>
          <ul className="border-t border-slate-100 dark:border-slate-800">
            {printers.slice(0, NAMED_QUEUES).map((p) => (
              <li key={p.name} className="py-2 border-b border-slate-100 dark:border-slate-800">
                <QueueName printer={p} />
              </li>
            ))}
            {printers.length > NAMED_QUEUES && (
              <li className="py-2 text-[13px] text-slate-600 dark:text-slate-300">
                and {plural(printers.length - NAMED_QUEUES, 'more queue', 'more queues')}
              </li>
            )}
          </ul>
          {(withJobs.length > 0 || defaultPrinter) && (
            <div className="space-y-2">
              {withJobs.length > 0 && <Warning>{jobsWarning}</Warning>}
              {defaultPrinter && (
                <Warning>
                  {shownName(defaultPrinter)} is the default printer. Choose another default afterwards, or jobs
                  that don’t name a printer will fail.
                </Warning>
              )}
            </div>
          )}
          <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
            {printers.length === 1 ? `Runs lpadmin -x ${printers[0].name}` : 'Runs lpadmin -x for each queue'}
          </p>
        </>
      )}

      {phase === 'running' && (
        <div className="space-y-2">
          <div
            role="progressbar"
            aria-label="Queues processed"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={done}
            className="h-2 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden"
          >
            <div
              className="h-full bg-brand-600 dark:bg-brand-400 transition-[width] duration-200"
              style={{ width: `${total ? (done / total) * 100 : 0}%` }}
            />
          </div>
          {current && (
            <p className="text-[13px] text-slate-500 dark:text-slate-400 truncate">
              Now: {shownName(current)} <span className="font-mono text-xs">{current.name}</span>
            </p>
          )}
          {errors.size > 0 && (
            <p className="flex items-start gap-2 text-[13px] text-red-700 dark:text-red-400">
              <XCircle className="w-4 h-4 mt-px shrink-0" aria-hidden="true" />
              <span>
                {plural(errors.size, 'queue', 'queues')} couldn’t be deleted so far. You’ll see why when it finishes.
              </span>
            </p>
          )}
        </div>
      )}

      {phase === 'result' && (
        <ul className="border-t border-slate-100 dark:border-slate-800 max-h-64 overflow-y-auto">
          {refusedPrinters.map((p) => (
            <li key={p.name} className="py-2 border-b border-slate-100 dark:border-slate-800 flex items-start gap-2.5">
              <XCircle className="w-4 h-4 mt-0.5 shrink-0 text-red-700 dark:text-red-400" aria-hidden="true" />
              <div className="min-w-0">
                <QueueName printer={p} />
                <p className="text-[13px] text-red-700 dark:text-red-400 mt-0.5">{errors.get(p.name)}</p>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="flex items-center justify-end gap-2">
        {phase === 'result' ? (
          <>
            <button type="button" ref={closeRef} onClick={onClose} className={secondaryButtonClass}>
              Close
            </button>
            <button type="button" onClick={() => run(refusedPrinters)} className={dangerButtonClass}>
              Try again
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={onClose} disabled={busy} className={secondaryButtonClass}>
              Cancel
            </button>
            <button type="button" onClick={() => run(printers)} disabled={busy} className={dangerButtonClass}>
              {busy ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  <span>Deleting…</span>
                </>
              ) : printers.length === 1 ? (
                'Delete queue'
              ) : (
                `Delete ${printers.length} queues`
              )}
            </button>
          </>
        )}
      </div>
    </DialogShell>
  );
};
