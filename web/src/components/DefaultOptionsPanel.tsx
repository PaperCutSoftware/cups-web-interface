import React, { useMemo, useState } from 'react';
import { AlertTriangle, Check, Search } from 'lucide-react';
import type { PrinterOption } from '../types/cups';
import { Select } from './Select';
import { headingClass, hintClass, linkButtonClass } from './queueFormStyles';
import { colourChoiceLabel, twinValues, type EverydayOptions } from '../utils/everydayDefaults';

/** What the last save left in the driver file. */
export interface DefaultsSaveResult {
  /** "A4, Gray Scale, 2-Sided, and 1 other option" */
  summary: string;
  /** Labels of options CUPS didn't change, if any. */
  notTaken: string[];
  /** False when the driver file couldn't be read back, so nothing was checked. */
  checked: boolean;
}

interface DefaultOptionsPanelProps {
  options: PrinterOption[];
  values: Record<string, string>;
  everyday: EverydayOptions;
  onChange: (changes: Record<string, string>) => void;
  /** Uses another option for Sides, chosen by the admin. */
  onPickSides: (key: string) => void;
  result: DefaultsSaveResult | null;
}

const rowClass = 'grid grid-cols-[minmax(0,1fr)_16rem] gap-4 items-start';
const rowLabelClass = 'text-[13px] font-semibold text-slate-900 dark:text-white pt-2';

/**
 * The Default options tab: paper size, colour and sides first, then every
 * driver option with a search. Each row has one label; a driver key shows only
 * where two options share a label, and otherwise on hover.
 */
export const DefaultOptionsPanel: React.FC<DefaultOptionsPanelProps> = ({
  options,
  values,
  everyday,
  onChange,
  onPickSides,
  result,
}) => {
  const [search, setSearch] = useState('');
  const [pickingSides, setPickingSides] = useState(false);
  const { size, colour, colourTwins, sides, sidesStandard } = everyday;

  // The everyday rows set these, so the full list leaves them out.
  const used = useMemo(
    () => new Set([size, colour, sides, ...colourTwins].filter(Boolean).map((o) => o!.key)),
    [size, colour, sides, colourTwins],
  );
  const listed = options.filter((o) => !used.has(o.key));
  const labelCount = new Map<string, number>();
  listed.forEach((o) => labelCount.set(o.display_name, (labelCount.get(o.display_name) ?? 0) + 1));
  const term = search.trim().toLowerCase();
  const shown = term
    ? listed.filter((o) => `${o.display_name} ${o.key}`.toLowerCase().includes(term))
    : listed;

  if (options.length === 0) {
    return <p className={`${hintClass} text-center py-10`}>This driver has no default options to set.</p>;
  }

  const select = (o: PrinterOption, id: string, label?: (c: PrinterOption['choices'][number]) => string) => (
    <Select id={id} value={values[o.key] ?? ''} onChange={(e) => onChange({ [o.key]: e.target.value })} wrapperClassName="w-full">
      {o.choices
        // lpoptions lists "Custom.WIDTHxHEIGHT" where the driver takes custom sizes: not a choice to pick.
        .filter((c) => !c.name.startsWith('Custom.') || c.name === values[o.key])
        .map((c) => (
          <option key={c.name} value={c.name}>
            {label ? label(c) : c.label}
          </option>
        ))}
    </Select>
  );

  return (
    <div className="space-y-7">
      {result && (
        <div role="status" className="flex gap-2 items-start">
          {result.notTaken.length === 0 ? (
            <Check className="w-4 h-4 shrink-0 mt-0.5 text-brand-600 dark:text-brand-400" aria-hidden="true" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700 dark:text-amber-400" aria-hidden="true" />
          )}
          <div className="space-y-0.5">
            <p className="text-[13px] font-semibold text-slate-900 dark:text-white">
              {result.checked
                ? `Saved and read back from the driver file: ${result.summary}.`
                : "Saved. The driver file couldn't be read back to check it."}
            </p>
            {result.notTaken.length > 0 && (
              <p className="text-[13px] text-amber-700 dark:text-amber-400">
                CUPS didn't change {result.notTaken.join(', ')}. The driver file still has its earlier value.
              </p>
            )}
            <p className={hintClass}>Check it in a Mac's print dialog with Presets set to Default Settings.</p>
          </div>
        </div>
      )}
      {(size || colour || sides || pickingSides) && (
        <section aria-labelledby="everyday-heading">
          <h3 id="everyday-heading" className={headingClass}>
            Everyday defaults
          </h3>
          <p className={`${hintClass} mt-1`}>
            Saved in the queue's driver file, so they go with the queue when it's copied to other Macs. Macs that add it over
            the network take only the paper size; their colour and sides start from their own settings.
          </p>

          <div className="mt-4 space-y-4">
            {size && (
              <div className={rowClass}>
                <label htmlFor="everyday-size" className={rowLabelClass}>
                  Paper size
                </label>
                {select(size, 'everyday-size')}
              </div>
            )}

            {colour && (
              <div className={rowClass}>
                <label htmlFor="everyday-colour" className={rowLabelClass}>
                  Colour
                </label>
                <Select
                  id="everyday-colour"
                  value={values[colour.key] ?? ''}
                  onChange={(e) =>
                    onChange({ [colour.key]: e.target.value, ...twinValues(colour, e.target.value, colourTwins) })
                  }
                  wrapperClassName="w-full"
                >
                  {colour.choices.map((c) => (
                    <option key={c.name} value={c.name}>
                      {colourChoiceLabel(colour, c)}
                    </option>
                  ))}
                </Select>
              </div>
            )}

            {(sides || pickingSides) && (
              <div className={rowClass}>
                <div className="space-y-1">
                  <label htmlFor="everyday-sides" className={rowLabelClass}>
                    Sides
                  </label>
                  {pickingSides ? (
                    <p className={hintClass}>
                      Which driver option sets 2-sided printing?{' '}
                      {sides && (
                        <button type="button" className={linkButtonClass} onClick={() => setPickingSides(false)}>
                          Cancel
                        </button>
                      )}
                    </p>
                  ) : (
                    sides &&
                    !sidesStandard && (
                      <p className="flex gap-1.5 items-start text-[13px] leading-snug text-amber-700 dark:text-amber-400">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>
                          Uses the driver's “{sides.display_name}” option. Macs printing over the network are offered
                          1-sided only.{' '}
                          <button type="button" className={linkButtonClass} onClick={() => setPickingSides(true)}>
                            Change
                          </button>
                        </span>
                      </p>
                    )
                  )}
                </div>
                {pickingSides ? (
                  <Select
                    id="everyday-sides"
                    value=""
                    onChange={(e) => {
                      onPickSides(e.target.value);
                      setPickingSides(false);
                    }}
                    wrapperClassName="w-full"
                  >
                    <option value="" disabled>
                      Choose an option…
                    </option>
                    {options
                      .filter((o) => o.key !== sides?.key && o.key !== size?.key && o.key !== colour?.key)
                      .map((o) => (
                        <option key={o.key} value={o.key}>
                          {o.display_name} ({o.key}): {o.choices.map((c) => c.label).join(', ')}
                        </option>
                      ))}
                  </Select>
                ) : (
                  sides && select(sides, 'everyday-sides')
                )}
              </div>
            )}
          </div>

        </section>
      )}

      {listed.length > 0 && (
        <section aria-labelledby="all-options-heading" className="space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <h3 id="all-options-heading" className={headingClass}>
              All driver options <span className="font-normal text-slate-500 dark:text-slate-400">({listed.length})</span>
            </h3>
            <label className="relative w-64">
              <span className="sr-only">Search options</span>
              <Search
                className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500 dark:text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search options"
                autoComplete="off"
                className="w-full h-9 pl-8 pr-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-600"
              />
            </label>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {shown.map((o) => (
              <div key={o.key} className="flex items-center justify-between gap-4 py-1.5">
                <label htmlFor={`pref-opt-${o.key}`} title={o.key} className="text-[13px] text-slate-800 dark:text-slate-200 min-w-0">
                  {o.display_name}
                  {(labelCount.get(o.display_name) ?? 0) > 1 && (
                    <span className="ml-1.5 font-mono text-xs text-slate-500 dark:text-slate-400">{o.key}</span>
                  )}
                </label>
                <div className="w-64 shrink-0">{select(o, `pref-opt-${o.key}`)}</div>
              </div>
            ))}
            {shown.length === 0 && <p className={`${hintClass} py-3`}>No options match “{search.trim()}”.</p>}
          </div>
        </section>
      )}
    </div>
  );
};
