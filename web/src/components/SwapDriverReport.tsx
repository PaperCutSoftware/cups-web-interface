import React, { useEffect, useState } from 'react';
import { AlertTriangle, Check, Loader2 } from 'lucide-react';
import { api } from '../api/client';
import type { PrinterOptionsResponse } from '../types/cups';
import { compareDrivers, keepsEverything, type SwapReport } from '../utils/driverSwap';
import { plural } from '../utils/bulkRun';

type Mode = 'predict' | 'result';

interface SwapDriverReportProps {
  report: SwapReport;
  mode: Mode;
  /** Opens the Hardware Accessories tab, offered when accessories need setting again. */
  onOpenAccessories?: () => void;
}

/**
 * What a driver swap changes on a queue, before it (predicted from both
 * driver files) or after it (read back from the queue). Only what needs a look
 * stands out: paper size, colour and sides in a table, lost accessories in a
 * callout, everything else folded away.
 */
export const SwapDriverReport: React.FC<SwapDriverReportProps> = ({ report, mode, onOpenAccessories }) => {
  const before = mode === 'predict';

  if (report.noOptions) {
    return (
      <p className="text-[13px] text-slate-700 dark:text-slate-300">
        {before
          ? 'A raw queue has no options, so none of this queue’s settings carry over.'
          : 'A raw queue has no options, so none of this queue’s settings carried over.'}
      </p>
    );
  }

  if (keepsEverything(report)) {
    return (
      <p className="flex items-start gap-1.5 text-[13px] text-slate-700 dark:text-slate-300">
        <Check className="w-3.5 h-3.5 mt-0.5 shrink-0 text-brand-600 dark:text-brand-400" aria-hidden="true" />
        <span>
          {before
            ? 'Everything carries over: the new driver has every option and choice this queue uses.'
            : 'Everything carried over.'}
        </span>
      </p>
    );
  }

  const others = report.gone.length + report.reset.length;
  const summary = [
    report.gone.length > 0 &&
      `${plural(report.gone.length, 'other option', 'other options')} ${
        report.gone.length === 1 ? (before ? 'isn’t' : 'wasn’t') : before ? 'aren’t' : 'weren’t'
      } in the new driver`,
    report.reset.length > 0 &&
      `${report.reset.length} ${before ? (report.reset.length === 1 ? 'goes' : 'go') : 'went'} back to its defaults`,
  ]
    .filter(Boolean)
    .join(', and ');

  return (
    <div className="space-y-3">
      {report.rows.length > 0 && (
        <section className="space-y-1.5" aria-labelledby={`swap-${mode}-heading`}>
          <div>
            <h3 id={`swap-${mode}-heading`} className="text-sm font-semibold text-slate-900 dark:text-white">
              {before ? 'What changes on this queue' : 'What the queue kept'}
            </h3>
            {before && (
              <p className="text-[13px] text-slate-500 dark:text-slate-400">
                Paper size, colour and sides get the new driver’s own choice that means the same. Other settings are
                kept where the new driver has the same option and choice.
              </p>
            )}
          </div>
          <table className="w-full text-[13px]">
            <thead>
              <tr className="text-left text-xs text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700">
                <th scope="col" className="py-1.5 pr-3 font-semibold w-1/4">Setting</th>
                <th scope="col" className="py-1.5 pr-3 font-semibold w-1/4">{before ? 'Now' : 'Before'}</th>
                <th scope="col" className="py-1.5 pr-3 font-semibold">{before ? 'After the swap' : 'Now'}</th>
              </tr>
            </thead>
            <tbody>
              {report.rows.map((r) => (
                <tr key={r.setting} className="border-b border-slate-100 dark:border-slate-800 last:border-0 align-top">
                  <th scope="row" className="py-1.5 pr-3 text-left font-semibold text-slate-900 dark:text-white">
                    {r.setting}
                  </th>
                  <td className="py-1.5 pr-3 text-slate-700 dark:text-slate-300">{r.now}</td>
                  <td className="py-1.5 pr-3">
                    {r.kept ? (
                      <span className="flex items-start gap-1.5 text-slate-700 dark:text-slate-300">
                        <Check className="w-3.5 h-3.5 mt-0.5 shrink-0 text-brand-600 dark:text-brand-400" aria-label="Kept" />
                        <span>
                          {r.after}
                          {r.itsName && <span className="text-slate-500 dark:text-slate-400"> · its “{r.itsName}”</span>}
                        </span>
                      </span>
                    ) : (
                      <span className="flex items-start gap-1.5 text-amber-800 dark:text-amber-300">
                        <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-label="Changes" />
                        <span>
                          {r.after}
                          {r.note && `: ${r.note}`}
                        </span>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {report.lostAccessories.length > 0 && (
        <div
          className="p-3 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-[13px] text-amber-900 dark:text-amber-200 flex items-start gap-2"
        >
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
          <div className="space-y-1.5">
            <p>
              {before
                ? 'The new driver can’t keep these Hardware Accessories, so they need setting again after the swap: '
                : 'Set these Hardware Accessories again for the new driver: '}
              {report.lostAccessories.join('; ')}.
            </p>
            {onOpenAccessories && (
              <button
                type="button"
                onClick={onOpenAccessories}
                className="font-semibold underline underline-offset-2 cursor-pointer"
              >
                Open Hardware Accessories
              </button>
            )}
          </div>
        </div>
      )}

      {others > 0 && (
        <details className="text-[13px] text-slate-700 dark:text-slate-300">
          <summary className="cursor-pointer font-semibold">{summary}</summary>
          <div className="mt-1.5 space-y-1 text-slate-500 dark:text-slate-400 max-h-40 overflow-y-auto">
            {report.gone.length > 0 && (
              <p>
                Not in the new driver: 
                {report.gone.join(', ')}
              </p>
            )}
            {report.reset.length > 0 && <p>Back to the new driver’s default: {report.reset.join(', ')}</p>}
          </div>
        </details>
      )}
    </div>
  );
};

interface SwapDriverPreviewProps {
  /** The queue's options now; null while they load. */
  current: PrinterOptionsResponse | null;
  /** The chosen driver from the list. */
  driver: string;
  /** Accessories set on this queue (see accessoriesSetOn). */
  setAccessories?: Set<string>;
}

/** Reads the chosen driver and shows what the swap would change, before anything is changed. */
export const SwapDriverPreview: React.FC<SwapDriverPreviewProps> = ({ current, driver, setAccessories }) => {
  const [answer, setAnswer] = useState<{
    driver: string;
    options?: PrinterOptionsResponse;
    readable: boolean;
    error?: string;
  } | null>(null);

  useEffect(() => {
    let live = true;
    api
      .getDriverOptions(driver)
      .then((res) => live && setAnswer({ driver, readable: res.readable, options: res.options }))
      .catch((err) => {
        // The reason is CUPS's own wording; the page just says it couldn't be read.
        console.error('Failed to read driver options:', err);
        if (live) setAnswer({ driver, readable: false, error: err instanceof Error ? err.message : String(err) });
      });
    return () => {
      live = false;
    };
  }, [driver]);

  // An answer for an earlier choice is never shown for this one.
  const shown = answer?.driver === driver ? answer : null;

  if (!current) return null;
  if (!shown) {
    return (
      <p className="flex items-center gap-1.5 text-[13px] text-slate-500 dark:text-slate-400" role="status">
        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
        <span>Reading the new driver…</span>
      </p>
    );
  }
  if (shown.error) {
    return (
      <p className="text-[13px] text-slate-700 dark:text-slate-300">
        What carries over can’t be shown before the swap: the new driver couldn’t be read. Paper size,
        colour and sides are still set by meaning straight after it, and the result shows what the new driver took.
      </p>
    );
  }
  if (!shown.readable || !shown.options) {
    return (
      <div className="space-y-1 text-[13px] text-slate-700 dark:text-slate-300">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">What changes on this queue</h3>
        <p>
          A driverless driver is made from what the printer reports when the queue is set up, so what carries over
          can’t be shown before the swap.
        </p>
        <p>
          Straight after it, paper size, colour and sides are set by meaning, and the result shows what the new driver
          took.
        </p>
      </div>
    );
  }
  return <SwapDriverReport report={compareDrivers(current, shown.options, 'predict', setAccessories)} mode="predict" />;
};
