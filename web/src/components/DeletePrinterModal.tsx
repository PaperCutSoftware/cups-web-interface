import React, { useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import type { Printer } from '../types/cups';
import { shownName } from '../utils/queueName';
import { DialogShell } from './DialogShell';
import { BulkProgress, NamedQueues, RefusedList } from './BulkRun';
import { joinNames, plural, useBulkRun } from '../utils/bulkRun';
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
  // The current run works through all the queues, or the refused ones on Try again.
  const bulk = useBulkRun((p) => deleteQueue(p.name), 'CUPS refused to delete this queue.');
  const { done, current, errors } = bulk;
  const targets = bulk.targets.length ? bulk.targets : printers;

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
    setPhase('running');
    const { done: deleted, failed: refused } = await bulk.run(queue);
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
          <NamedQueues printers={printers} />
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
        <BulkProgress total={total} done={done} current={current} failedSoFar={errors.size} failedText="couldn’t be deleted" />
      )}

      {phase === 'result' && <RefusedList printers={refusedPrinters} errors={errors} />}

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
