import React from 'react';
import { Search, X } from 'lucide-react';

/*
 * The toolbar every table uses (Printers & Queues, Print Jobs, Logs &
 * Diagnostics), so the same controls sit in the same place with the same look:
 *
 *   [filters for this table] [search]                 [actions for this table]
 *   (optional extra line, such as the log's source and level)
 *
 * Every control in it is 36px tall (h-9).
 */

interface TableToolbarProps {
  /** Filters that narrow the table, shown before the search field. */
  filters?: React.ReactNode;
  /** The search field, always right after the filters. */
  search: React.ReactNode;
  /** Actions for this table, on the right. */
  actions?: React.ReactNode;
  /** An optional second line under the controls. */
  children?: React.ReactNode;
  /** Lets the filters and search take the free width, for a search field with `grow`. */
  growSearch?: boolean;
}

export const TableToolbar: React.FC<TableToolbarProps> = ({ filters, search, actions, children, growSearch }) => (
  <div className="px-4 py-3 space-y-3 border-b border-slate-200 dark:border-slate-700">
    {/* Top-aligned: if the filters wrap onto two rows, the actions stay on the first. */}
    <div className="flex flex-col lg:flex-row lg:items-start gap-3">
      <div className={`flex flex-col sm:flex-row sm:items-center gap-3 flex-wrap ${growSearch ? 'lg:flex-1 min-w-0' : ''}`}>
        {filters}
        {search}
      </div>
      {actions && <div className="flex items-center gap-2 lg:ml-auto">{actions}</div>}
    </div>
    {children}
  </div>
);

interface SearchFieldProps {
  id: string;
  /** What is searched, for screen readers, such as "Search print jobs". */
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  maxLength?: number;
  /** Takes the free width of the row instead of a fixed one. */
  grow?: boolean;
}

/** The search field all tables share: same size, style and clear button. */
export const SearchField: React.FC<SearchFieldProps> = ({ id, label, value, onChange, placeholder, maxLength, grow }) => (
  <div className={`relative w-full ${grow ? 'sm:flex-1 sm:min-w-56' : 'sm:w-72'}`}>
    <label htmlFor={id} className="sr-only">
      {label}
    </label>
    <Search
      className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500 dark:text-slate-400"
      aria-hidden="true"
    />
    <input
      id={id}
      type="search"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      maxLength={maxLength}
      placeholder={placeholder}
      className="w-full h-9 pl-9 pr-8 rounded-lg text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-600 [&::-webkit-search-cancel-button]:appearance-none"
    />
    {value && (
      <button
        type="button"
        onClick={() => onChange('')}
        aria-label={`Clear: ${label}`}
        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    )}
  </div>
);

export interface SegmentOption<K extends string> {
  key: K;
  label: string;
  /** Shown as a badge; muted when zero. Omit for no badge. */
  count?: number;
  /** Badge colours when the count is above zero. */
  tone?: 'neutral' | 'error' | 'warning' | 'info';
}

const TONES: Record<NonNullable<SegmentOption<string>['tone']>, string> = {
  neutral: 'bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200',
  error: 'bg-red-100 dark:bg-red-950 text-red-800 dark:text-red-300',
  warning: 'bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300',
  info: 'bg-brand-100 dark:bg-brand-950 text-brand-800 dark:text-brand-300',
};

interface SegmentedControlProps<K extends string> {
  /** What the choice is, for screen readers, such as "Log level". */
  label: string;
  options: SegmentOption<K>[];
  value: K;
  onChange: (key: K) => void;
  /** Hides the counts until they are known. */
  countsLoading?: boolean;
}

/** One-of-several filter with counts, the same on every table. */
export function SegmentedControl<K extends string>({
  label,
  options,
  value,
  onChange,
  countsLoading,
}: SegmentedControlProps<K>) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="inline-flex h-9 items-stretch gap-1 self-start sm:self-auto bg-slate-100 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 p-0.5 rounded-lg"
    >
      {options.map((o) => {
        const selected = value === o.key;
        return (
          <button
            key={o.key}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(o.key)}
            className={`px-3 text-sm font-semibold rounded-md transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
              selected
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs border border-slate-200 dark:border-slate-600'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border border-transparent'
            }`}
          >
            <span>{o.label}</span>
            {o.count !== undefined && (
              <span
                className={`px-1.5 rounded-full text-xs font-bold tabular-nums ${
                  o.count > 0 ? TONES[o.tone ?? 'neutral'] : 'text-slate-400 dark:text-slate-500 font-medium'
                }`}
              >
                {countsLoading ? '–' : o.count.toLocaleString()}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Secondary toolbar button, matching the other 36px controls. */
export const toolbarButtonClass =
  'inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-sm font-semibold bg-white dark:bg-slate-900 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50';

/**
 * Toolbar button for an action that deletes something: white with red text, so it
 * never looks like the green primary button that usually sits in its place.
 */
export const toolbarDangerButtonClass =
  'inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-sm font-semibold bg-white dark:bg-slate-900 text-rose-700 dark:text-rose-400 border border-slate-300 dark:border-slate-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer whitespace-nowrap';

/** Primary toolbar button, for the one main action of a table. */
export const toolbarPrimaryButtonClass =
  'inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-sm font-semibold bg-brand-600 hover:bg-brand-700 text-white transition-colors cursor-pointer whitespace-nowrap';

/** The card every table sits in, with its toolbar at the top. */
export const tableCardClass =
  'bg-white dark:bg-slate-800 rounded-md border border-slate-200 dark:border-slate-700 overflow-hidden';
