import React, { useEffect, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import { api } from '../api/client';
import type { DriverInfo } from '../types/cups';

interface DriverPickerProps {
  /** Id of the search box, for its label. */
  searchId: string;
  selected: DriverInfo | null;
  onSelect: (driver: DriverInfo) => void;
  /** A maker whose drivers are listed first, such as the queues' current one. Nothing is preselected. */
  preferMake?: string;
}

/** Searches the drivers installed on this Mac (lpinfo -m) and lets the admin pick one. */
export const DriverPicker: React.FC<DriverPickerProps> = ({ searchId, selected, onSelect, preferMake }) => {
  const [search, setSearch] = useState('');
  const [drivers, setDrivers] = useState<DriverInfo[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    api
      .getDrivers(search)
      .then((list) => live && setDrivers(list))
      .catch((err) => {
        console.error('Failed to load drivers:', err);
        if (live) setDrivers([]);
      })
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [search]);

  const prefer = preferMake?.toLowerCase();
  const fromMaker = (d: DriverInfo) =>
    !!prefer && (d.make.toLowerCase() === prefer || d.model.toLowerCase().startsWith(prefer));
  const shown = prefer ? [...drivers.filter(fromMaker), ...drivers.filter((d) => !fromMaker(d))] : drivers;

  return (
    <div className="space-y-2">
      <div className="relative">
        <label htmlFor={searchId} className="sr-only">
          Search installed drivers by make, model, or file
        </label>
        <Search className="w-4 h-4 text-slate-500 dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
        <input
          id={searchId}
          type="text"
          value={search}
          onChange={(e) => {
            setLoading(true);
            setSearch(e.target.value);
          }}
          placeholder="Search installed drivers by make, model, or file..."
          className="w-full pl-9 pr-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-600"
        />
      </div>

      <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-800">
        {loading ? (
          <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400 flex items-center justify-center space-x-2">
            <Loader2 className="w-4 h-4 animate-spin text-brand-600" aria-hidden="true" />
            <span>Searching drivers...</span>
          </div>
        ) : shown.length === 0 ? (
          <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">No drivers found.</div>
        ) : (
          shown.map((d) => {
            const isSelected = selected?.name === d.name;
            return (
              <button
                key={d.name}
                type="button"
                aria-pressed={isSelected}
                onClick={() => onSelect(d)}
                className={`w-full text-left p-2.5 flex items-center justify-between text-xs transition cursor-pointer ${
                  isSelected
                    ? 'bg-brand-50/80 dark:bg-brand-950/40 text-brand-900 dark:text-brand-100'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-300'
                }`}
              >
                <div className="truncate pr-3">
                  <div className="font-semibold text-slate-900 dark:text-white truncate">{d.model}</div>
                  <div className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">{d.name}</div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
};
