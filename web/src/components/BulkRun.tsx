import React from 'react';
import { XCircle } from 'lucide-react';
import type { Printer } from '../types/cups';
import { shownName } from '../utils/queueName';
import { NAMED_QUEUES, plural } from '../utils/bulkRun';

/*
 * What every bulk action on queues shares (see DESIGN.md, "Selection and bulk
 * actions"): a confirmation that names the first few queues, then a count;
 * one queue at a time with a count and a bar; and a result that lists only
 * the queues that failed.
 */

export const QueueName: React.FC<{ printer: Printer }> = ({ printer }) => (
  <div className="min-w-0">
    <p className="text-sm font-semibold text-slate-900 dark:text-white truncate" title={shownName(printer)}>
      {shownName(printer)}
    </p>
    <p className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate" title={printer.name}>
      {printer.name}
    </p>
  </div>
);

/** The first few queues by name, then "and 47 more queues". */
export const NamedQueues: React.FC<{ printers: Printer[] }> = ({ printers }) => (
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
);

/** The bar, the queue being worked on, and how many have failed so far. */
export const BulkProgress: React.FC<{
  total: number;
  done: number;
  current: Printer | null;
  failedSoFar: number;
  /** "couldn’t be deleted" */
  failedText: string;
}> = ({ total, done, current, failedSoFar, failedText }) => (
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
    {failedSoFar > 0 && (
      <p className="flex items-start gap-2 text-[13px] text-red-700 dark:text-red-400">
        <XCircle className="w-4 h-4 mt-px shrink-0" aria-hidden="true" />
        <span>
          {plural(failedSoFar, 'queue', 'queues')} {failedText} so far. You’ll see why when it finishes.
        </span>
      </p>
    )}
  </div>
);

/** Each queue CUPS refused, with its reason. */
export const RefusedList: React.FC<{ printers: Printer[]; errors: Map<string, string> }> = ({ printers, errors }) => (
  <ul className="border-t border-slate-100 dark:border-slate-800 max-h-64 overflow-y-auto">
    {printers.map((p) => (
      <li key={p.name} className="py-2 border-b border-slate-100 dark:border-slate-800 flex items-start gap-2.5">
        <XCircle className="w-4 h-4 mt-0.5 shrink-0 text-red-700 dark:text-red-400" aria-hidden="true" />
        <div className="min-w-0">
          <QueueName printer={p} />
          <p className="text-[13px] text-red-700 dark:text-red-400 mt-0.5">{errors.get(p.name)}</p>
        </div>
      </li>
    ))}
  </ul>
);
