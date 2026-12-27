import React, { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  Printer as PrinterIcon,
  Star,
  Sliders,
  MoreVertical,
  Trash2,
  Copy,
  CheckCircle2,
  AlertTriangle,
  AlertCircle,
  RefreshCw,
  Plus,
  Layers,
  Network,
  FileText,
  ScrollText,
} from 'lucide-react';
import type { Printer } from '../types/cups';
import type { ConfigModalTab } from './PrinterConfigModal';
import { formatAlert } from '../utils/format';
import { shownName } from '../utils/queueName';
import { isShownAlert, matchesIssueFilter, type IssueFilter } from '../utils/queueIssues';
import {
  SearchField,
  TableToolbar,
  tableCardClass,
  toolbarButtonClass,
  toolbarDangerButtonClass,
  toolbarPrimaryButtonClass,
} from './Toolbar';

interface PrinterTableProps {
  printers: Printer[];
  onPause: (name: string) => Promise<void>;
  onResume: (name: string) => Promise<void>;
  onSetDefault: (name: string) => Promise<void>;
  onPurge: (name: string) => Promise<void>;
  onConfigure: (printer: Printer, tab?: ConfigModalTab) => void;
  onDelete: (printer: Printer) => void;
  /** Queue names ticked in the list. They stay ticked when a search or filter hides them. */
  selected: ReadonlySet<string>;
  onSelectedChange: (next: Set<string>) => void;
  /** Opens the delete dialog for the ticked queues, in list order. */
  onDeleteSelected: (printers: Printer[]) => void;
  /** Opens the Set defaults dialog for the ticked queues, in list order. */
  onSetDefaultsSelected: (printers: Printer[]) => void;
  /** Opens the Update driver dialog for the ticked queues, in list order. */
  onUpdateDriverSelected: (printers: Printer[]) => void;
  /** The queues couldn't be loaded at all: the empty table must not say there are none. */
  loadFailed?: boolean;
  onDuplicate: (printer: Printer) => void;
  onAddPrinter: () => void;
  onOpenServerSettings: () => void;
  onPrintTestPage: (name: string) => Promise<void>;
  /** Opens the Logs page on this queue's entries. */
  onViewLogs: (printer: Printer) => void;
  /** The kind of issue a line of the Print queues box narrowed the list to, if any. */
  issueFilter?: IssueFilter | null;
  onClearIssueFilter?: () => void;
}

// Where the open "More options" menu sits in the window.
interface MenuPlacement {
  right: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
}

export const PrinterTable: React.FC<PrinterTableProps> = ({
  printers,
  onPause,
  onResume,
  onSetDefault,
  onPurge,
  onConfigure,
  onDelete,
  selected,
  onSelectedChange,
  onDeleteSelected,
  onSetDefaultsSelected,
  onUpdateDriverSelected,
  loadFailed = false,
  onDuplicate,
  onAddPrinter,
  onOpenServerSettings,
  onPrintTestPage,
  onViewLogs,
  issueFilter,
  onClearIssueFilter,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeKebab, setActiveKebab] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  // menuRef wraps the open row's "More options" button; popoverRef is the menu itself,
  // which is rendered on document.body so the table's scroll box can't cut it off.
  const menuRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [menuPlacement, setMenuPlacement] = useState<MenuPlacement | null>(null);

  // Puts keyboard focus back on the open menu's "More options" button.
  const focusMenuButton = () => menuRef.current?.querySelector('button')?.focus();

  // Close kebab menu when clicking outside or pressing Escape
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return;
      }
      setActiveKebab(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        focusMenuButton();
        setActiveKebab(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  // Place the open menu next to its button: below it when there is room, otherwise above.
  // The menu doesn't follow the page, so it closes when anything scrolls or the window resizes.
  useLayoutEffect(() => {
    if (!activeKebab) {
      setMenuPlacement(null);
      return;
    }
    const anchor = menuRef.current;
    const menu = popoverRef.current;
    if (!anchor || !menu) return;

    const gap = 8; // space between the button and the menu
    const margin = 8; // space kept between the menu and the window edge
    const rect = anchor.getBoundingClientRect();
    const viewportHeight = window.innerHeight;
    const viewportWidth = document.documentElement.clientWidth;
    const fullHeight = menu.scrollHeight + (menu.offsetHeight - menu.clientHeight);
    const roomBelow = viewportHeight - rect.bottom - gap - margin;
    const roomAbove = rect.top - gap - margin;
    const openUp = fullHeight > roomBelow && roomAbove > roomBelow;

    setMenuPlacement({
      right: Math.max(margin, viewportWidth - rect.right),
      top: openUp ? undefined : rect.bottom + gap,
      bottom: openUp ? viewportHeight - rect.top + gap : undefined,
      maxHeight: Math.max(openUp ? roomAbove : roomBelow, 0),
    });

    const closeMenu = (event: Event) => {
      // Scrolling inside the menu itself must not close it.
      if (event.target instanceof Node && popoverRef.current?.contains(event.target)) return;
      setActiveKebab(null);
    };
    window.addEventListener('scroll', closeMenu, true);
    window.addEventListener('resize', closeMenu);
    return () => {
      window.removeEventListener('scroll', closeMenu, true);
      window.removeEventListener('resize', closeMenu);
    };
  }, [activeKebab]);

  // The menu is the last thing on the page, not next to its button, so the Tab key alone
  // wouldn't reach it. Once the menu is in place, focus moves to its first item.
  useEffect(() => {
    if (!menuPlacement) return;
    const menu = popoverRef.current;
    if (menu && !menu.contains(document.activeElement)) {
      menu.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    }
  }, [menuPlacement]);

  // Keys inside the open menu. The arrow keys, Home and End move between the items. Tab
  // closes the menu and carries on from the "More options" button, as it would if the menu
  // sat next to it.
  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Tab') {
      focusMenuButton();
      setActiveKebab(null);
      return;
    }
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')
    );
    if (items.length === 0) return;
    const current = items.indexOf(document.activeElement as HTMLElement);
    let next: number;
    switch (event.key) {
      case 'ArrowDown':
        next = (current + 1) % items.length;
        break;
      case 'ArrowUp':
        next = current <= 0 ? items.length - 1 : current - 1;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = items.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault(); // otherwise the arrow keys would also scroll the page
    items[next].focus();
  };

  // In the order of the names users see; queues that show the same name follow their queue names.
  const byShownName = (a: Printer, b: Printer) =>
    shownName(a).localeCompare(shownName(b), undefined, { sensitivity: 'base' }) ||
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });

  const filteredPrinters = printers
    .filter((p) => !issueFilter || matchesIssueFilter(p, issueFilter))
    .filter((p) => {
      const q = searchQuery.toLowerCase();
      return (
        p.name.toLowerCase().includes(q) ||
        (p.info && p.info.toLowerCase().includes(q)) ||
        (p.location && p.location.toLowerCase().includes(q)) ||
        (p.uri && p.uri.toLowerCase().includes(q)) ||
        (p.arch_readiness && p.arch_readiness.label.toLowerCase().includes(q)) ||
        (p.arch_readiness?.driver_model && p.arch_readiness.driver_model.toLowerCase().includes(q))
      );
    })
    .sort(byShownName);

  // Selection. The header box works on the queues shown; ticked queues that a search or
  // filter hides stay ticked, and the toolbar says how many of them there are.
  const selectedPrinters = printers.filter((p) => selected.has(p.name)).sort(byShownName);
  const shownSelected = filteredPrinters.filter((p) => selected.has(p.name)).length;
  const hiddenSelected = selectedPrinters.length - shownSelected;
  const allShownSelected = filteredPrinters.length > 0 && shownSelected === filteredPrinters.length;
  const headerCheckboxRef = useRef<HTMLInputElement>(null);
  // Where the last click on a row's box was, for Shift-click ranges.
  const lastTickedRef = useRef<string | null>(null);

  useEffect(() => {
    if (headerCheckboxRef.current) {
      headerCheckboxRef.current.indeterminate = shownSelected > 0 && !allShownSelected;
    }
  }, [shownSelected, allShownSelected]);

  const toggleAllShown = () => {
    const next = new Set(selected);
    for (const p of filteredPrinters) {
      if (allShownSelected) next.delete(p.name);
      else next.add(p.name);
    }
    onSelectedChange(next);
  };

  // A Shift-click ticks or unticks every shown queue between it and the last box clicked.
  const toggleRow = (name: string, shiftKey: boolean) => {
    const tick = !selected.has(name);
    const next = new Set(selected);
    const from = lastTickedRef.current ? filteredPrinters.findIndex((p) => p.name === lastTickedRef.current) : -1;
    const to = filteredPrinters.findIndex((p) => p.name === name);
    const range = shiftKey && from >= 0 && to >= 0 ? filteredPrinters.slice(Math.min(from, to), Math.max(from, to) + 1) : [];
    for (const p of range.length ? range : [{ name }]) {
      if (tick) next.add(p.name);
      else next.delete(p.name);
    }
    lastTickedRef.current = name;
    onSelectedChange(next);
  };

  const isEnabledSince = (msg?: string) => {
    if (!msg) return false;
    const lower = msg.toLowerCase().trim();
    // These repeat what the status already says, so they are not shown again.
    return lower.startsWith('enabled since') || lower.startsWith('disabled since') || lower === 'ready to print';
  };

  const handleToggleState = async (printer: Printer) => {
    setActionLoading(printer.name);
    try {
      if (printer.state === 'stopped') {
        await onResume(printer.name);
      } else {
        await onPause(printer.name);
      }
    } finally {
      setActionLoading(null);
    }
  };

  const handleMakeDefault = async (printer: Printer) => {
    setActiveKebab(null);
    setActionLoading(printer.name);
    try {
      await onSetDefault(printer.name);
    } finally {
      setActionLoading(null);
    }
  };

  const handlePurge = async (printer: Printer) => {
    setActiveKebab(null);
    setActionLoading(printer.name);
    try {
      await onPurge(printer.name);
    } finally {
      setActionLoading(null);
    }
  };

  // Status is shown as a dot and a word. Green means healthy; red means the queue needs attention.
  const getStateBadge = (state: string) => {
    const healthy = 'bg-brand-600 dark:bg-brand-400';
    const problem = 'bg-red-600 dark:bg-red-400';
    switch (state) {
      case 'idle':
        return { dot: healthy, label: 'Ready' };
      case 'printing':
        return { dot: `${healthy} animate-pulse`, label: 'Printing' };
      case 'stopped':
        return { dot: problem, label: 'Paused' };
      case 'error':
      default:
        return { dot: problem, label: state === 'error' ? 'Error' : state };
    }
  };

  const getArchBadge = (printer: Printer) => {
    const plain = 'text-sm text-slate-600 dark:text-slate-300 group-hover:underline';
    if (!printer.arch_readiness) {
      return <span className={plain}>Driver (PPD)</span>;
    }

    const { status, label } = printer.arch_readiness;
    switch (status) {
      case 'universal':
      case 'native_arm64':
        return <span className={plain}>Universal</span>;
      case 'rosetta_dependent':
        return (
          <span className="inline-flex flex-col items-start text-left">
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-amber-700 dark:text-amber-400 group-hover:underline">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>Intel only</span>
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">Needs Rosetta 2</span>
          </span>
        );
      case 'driverless':
        return <span className={plain}>Driverless</span>;
      case 'missing_binary':
      default:
        return (
          <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-red-600 dark:text-red-400 group-hover:underline">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{label || 'Missing binary'}</span>
          </span>
        );
    }
  };

  return (
    <div className="space-y-4">
      <div className={tableCardClass}>
        <TableToolbar
          search={
            <SearchField
              id="printer-search-input"
              label="Search printer queues"
              value={searchQuery}
              onChange={setSearchQuery}
              placeholder="Search queues, drivers, locations…"
            />
          }
          actions={
            selectedPrinters.length > 0 ? (
              // While queues are ticked, the toolbar is about them: the count, Clear, and the bulk actions.
              <>
                <span className="text-sm text-slate-600 dark:text-slate-300 whitespace-nowrap">
                  <strong className="font-bold text-slate-900 dark:text-white">{selectedPrinters.length} selected</strong>
                  {hiddenSelected > 0 && ` (${hiddenSelected} not shown)`}
                </span>
                <span aria-hidden="true" className="text-slate-400">
                  ·
                </span>
                <button
                  type="button"
                  onClick={() => onSelectedChange(new Set())}
                  className="text-sm font-semibold text-brand-700 dark:text-brand-400 underline underline-offset-2 hover:text-brand-800 dark:hover:text-brand-300 cursor-pointer"
                >
                  Clear
                </button>
                <button type="button" onClick={() => onSetDefaultsSelected(selectedPrinters)} className={toolbarButtonClass}>
                  Set defaults…
                </button>
                <button type="button" onClick={() => onUpdateDriverSelected(selectedPrinters)} className={toolbarButtonClass}>
                  Update driver…
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteSelected(selectedPrinters)}
                  className={toolbarDangerButtonClass}
                >
                  <Trash2 className="w-4 h-4" aria-hidden="true" />
                  <span>
                    Delete {selectedPrinters.length} {selectedPrinters.length === 1 ? 'queue' : 'queues'}…
                  </span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onOpenServerSettings}
                  className={toolbarButtonClass}
                  title="Configure CUPS daemon parameters (cupsctl)"
                >
                  CUPS settings
                </button>
                <button
                  type="button"
                  onClick={onAddPrinter}
                  className={toolbarPrimaryButtonClass}
                  title="Create a new CUPS printer queue"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  <span>Add print queue</span>
                </button>
              </>
            )
          }
        />
        {/* Always on the page, so screen readers announce the first tick too. */}
        <p role="status" className="sr-only">
          {selectedPrinters.length > 0
            ? `${selectedPrinters.length} ${selectedPrinters.length === 1 ? 'queue' : 'queues'} selected`
            : ''}
        </p>
        {issueFilter && (
          <p className="px-4 sm:px-5 py-2.5 border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 text-[13px] text-slate-600 dark:text-slate-300">
            Showing{' '}
            <strong className="font-semibold text-slate-900 dark:text-white">
              {printers.filter((p) => matchesIssueFilter(p, issueFilter)).length} of {printers.length}
            </strong>{' '}
            queues {issueFilter.description}.{' '}
            <button
              type="button"
              onClick={onClearIssueFilter}
              className="font-semibold text-brand-700 dark:text-brand-400 hover:underline cursor-pointer"
            >
              Show all
            </button>
          </p>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 dark:bg-slate-900/60 text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider border-b border-slate-200 dark:border-slate-700">
                <th className="w-0 py-3 pl-4 sm:pl-5 pr-0">
                  <input
                    ref={headerCheckboxRef}
                    type="checkbox"
                    checked={allShownSelected}
                    onChange={toggleAllShown}
                    disabled={filteredPrinters.length === 0}
                    aria-label={`Select all ${filteredPrinters.length} shown ${filteredPrinters.length === 1 ? 'queue' : 'queues'}`}
                    className="block w-4 h-4 accent-brand-600 cursor-pointer disabled:cursor-default"
                  />
                </th>
                <th className="py-3 px-4">Printer</th>
                <th className="hidden sm:table-cell py-3 px-4">Status</th>
                <th className="hidden xl:table-cell py-3 px-4">Driver</th>
                <th className="hidden lg:table-cell py-3 px-4">Location &amp; Connection</th>
                <th className="hidden md:table-cell py-3 px-4 text-right">Jobs</th>
                <th className="py-3 px-4 sm:px-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-700">
              {filteredPrinters.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-500 dark:text-slate-400">
                    <PrinterIcon className="w-8 h-8 mx-auto mb-2 opacity-40" aria-hidden="true" />
                    {printers.length === 0 && loadFailed ? (
                      <>
                        <p className="font-semibold text-sm text-slate-900 dark:text-white">Couldn’t load the print queues</p>
                        <p className="text-[13px] mt-0.5">The message above says why. The list fills in once CUPS answers.</p>
                      </>
                    ) : printers.length === 0 ? (
                      <>
                        <p className="font-semibold text-sm text-slate-900 dark:text-white">No print queues yet</p>
                        <p className="text-[13px] mt-0.5">Add print queue sets one up for a printer.</p>
                      </>
                    ) : issueFilter && !searchQuery.trim() ? (
                      // The issue was fixed after the list was narrowed to it.
                      <p className="font-semibold text-sm text-slate-900 dark:text-white">
                        No queues {issueFilter.description} now
                      </p>
                    ) : (
                      <>
                        <p className="font-semibold text-sm text-slate-900 dark:text-white">
                          No printers match “{searchQuery.trim()}”
                        </p>
                        <p className="text-[13px] mt-0.5">Search by name, queue name, driver, location or address.</p>
                      </>
                    )}
                  </td>
                </tr>
              ) : (
                filteredPrinters.map((printer) => {
                  const stateStyle = getStateBadge(printer.state);
                  const isMenuOpen = activeKebab === printer.name;
                  const shown = shownName(printer);
                  // "Paused" is already in the Status column, so it isn't repeated under the name.
                  const alerts = (printer.alerts ?? []).filter(isShownAlert);
                  // Names this row in labels; the queue name tells apart queues that show the same name.
                  const rowLabel = shown !== printer.name ? `${shown} (${printer.name})` : shown;
                  const isSelected = selected.has(printer.name);

                  return (
                    <tr
                      key={printer.name}
                      className={`transition-colors ${
                        isSelected
                          ? 'bg-brand-50/70 dark:bg-brand-950/30'
                          : 'hover:bg-slate-50/60 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      {/* The tick carries the meaning; the row's tint only helps scanning. */}
                      <td className="w-0 py-3 pl-4 sm:pl-5 pr-0 align-top">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => {}}
                          onClick={(e) => toggleRow(printer.name, e.shiftKey)}
                          aria-label={`Select ${rowLabel}`}
                          className="block mt-0.5 w-4 h-4 accent-brand-600 cursor-pointer"
                        />
                      </td>
                      {/* Printer column: the name users see, with the queue name under it. It takes the
                          remaining width and truncates, so long names never push Actions out of view */}
                      <td className="py-3 px-4 w-full max-w-0 align-top">
                        <div className="flex items-center space-x-3 min-w-[11rem]">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center space-x-2 flex-wrap gap-y-1">
                              <span
                                className="font-semibold text-[15px] leading-5 font-[family-name:var(--font-display)] text-slate-900 dark:text-white truncate min-w-0 max-w-full"
                                title={shown}
                              >
                                {shown}
                              </span>

                              {/* Compact Status Indicator for screens where Status column is hidden (< sm) */}
                              <span
                                className="sm:hidden inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 shrink-0"
                              >
                                <span className={`w-2 h-2 rounded-full ${stateStyle.dot}`} aria-hidden="true" />
                                <span>{stateStyle.label}</span>
                              </span>

                              {printer.is_default && (
                                <span className="inline-flex items-center px-1.5 py-px rounded-sm text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700 shrink-0">
                                  Default
                                </span>
                              )}

                              {printer.is_class && (
                                <span className="inline-flex items-center px-1.5 py-px rounded-sm text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 border border-slate-200 dark:border-slate-700 shrink-0">
                                  Pool
                                </span>
                              )}
                            </div>

                            {/* The queue name, on every row so the list reads the same throughout */}
                            <p
                              className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate"
                              title={`Queue name: ${printer.name}`}
                            >
                              {printer.name}
                            </p>

                            {/* Alerts on one line. Each has a shape as well as a colour: a circle
                                for errors (red), a triangle for warnings (amber), none for others */}
                            {alerts.length > 0 && (
                              <p
                                className="text-[13px] mt-0.5 truncate"
                                title={alerts.map((a) => formatAlert(a).label).join(' · ')}
                              >
                                {alerts.map((alert, index) => {
                                  const { label, severity } = formatAlert(alert);
                                  const Icon =
                                    severity === 'error' ? AlertCircle : severity === 'warning' ? AlertTriangle : null;
                                  return (
                                    <span
                                      key={alert}
                                      className={
                                        severity === 'error'
                                          ? 'text-red-600 dark:text-red-400'
                                          : severity === 'warning'
                                            ? 'text-amber-700 dark:text-amber-400'
                                            : 'text-slate-500 dark:text-slate-400'
                                      }
                                    >
                                      {index > 0 && <span className="text-slate-400"> · </span>}
                                      {Icon && (
                                        <Icon className="inline w-3.5 h-3.5 mr-1 -mt-0.5 align-middle" aria-hidden="true" />
                                      )}
                                      {label}
                                    </span>
                                  );
                                })}
                              </p>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* Status Column: Hidden on < sm */}
                      <td className="hidden sm:table-cell py-3 px-4 whitespace-nowrap align-top">
                        <div className="flex items-center gap-2 text-sm text-slate-900 dark:text-white">
                          <span className={`w-2 h-2 rounded-full shrink-0 ${stateStyle.dot}`} />
                          <span>{stateStyle.label}</span>
                        </div>

                        {printer.diagnostic && (
                          <p
                            className="ml-4 flex items-center gap-1 text-[13px] text-red-600 dark:text-red-400 max-w-[190px]"
                            title={`${printer.diagnostic.title}: ${printer.diagnostic.explanation}`}
                          >
                            <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span className="truncate">{printer.diagnostic.title}</span>
                          </p>
                        )}

                        {printer.state_message && !isEnabledSince(printer.state_message) && !printer.diagnostic && (
                          <p
                            className="ml-4 text-[13px] text-slate-500 dark:text-slate-400 max-w-[170px] truncate"
                            title={printer.state_message}
                          >
                            {printer.state_message}
                          </p>
                        )}
                      </td>

                      {/* Driver (PPD) & Arch Readiness: Hidden on < xl */}
                      <td className="hidden xl:table-cell py-3 px-4 whitespace-nowrap align-top">
                        <button
                          type="button"
                          onClick={() => onConfigure(printer, 'audit')}
                          className="group flex items-center text-left hover:opacity-85 transition cursor-pointer"
                          title="Click to view Mach-O architecture & driver audit"
                        >
                          {getArchBadge(printer)}
                        </button>
                      </td>

                      {/* Location & Connection Column: Hidden on < lg */}
                      <td className="hidden lg:table-cell py-3 px-4 align-top">
                        <div className="text-sm text-slate-600 dark:text-slate-300">
                          <span className="block truncate max-w-[240px]" title={printer.location || 'Not set'}>
                            {printer.location || 'Not set'}
                          </span>
                        </div>
                        <div
                          className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate max-w-[240px]"
                          title={printer.uri}
                        >
                          {printer.uri}
                        </div>
                      </td>

                      {/* Jobs Column: Hidden on < md */}
                      <td className="hidden md:table-cell py-3 px-4 text-right whitespace-nowrap align-top tabular-nums text-sm">
                        <span
                          className={
                            printer.queued_jobs_count > 0
                              ? 'font-semibold text-slate-900 dark:text-white'
                              : 'text-slate-500 dark:text-slate-400'
                          }
                          title={`${printer.queued_jobs_count} ${printer.queued_jobs_count === 1 ? 'job' : 'jobs'} queued`}
                        >
                          {printer.queued_jobs_count}
                        </span>
                      </td>

                      {/* Actions Column: Always visible */}
                      <td className="py-1.5 px-4 sm:px-5 text-right whitespace-nowrap align-top">
                        <div className="inline-flex items-center space-x-2">
                          {/* Inline Pause / Resume Toggle */}
                          <button
                            type="button"
                            onClick={() => handleToggleState(printer)}
                            disabled={actionLoading === printer.name}
                            className={`inline-flex items-center justify-center h-8 min-w-[4.5rem] px-3 rounded-md text-[13px] font-semibold transition-colors cursor-pointer ${
                              printer.state === 'stopped'
                                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700 hover:border-brand-600 dark:hover:border-brand-400'
                                : 'text-brand-700 dark:text-brand-400 hover:bg-slate-100 dark:hover:bg-slate-700/60'
                            }`}
                            title={printer.state === 'stopped' ? 'Resume printer queue' : 'Pause printer queue'}
                          >
                            {printer.state === 'stopped' ? 'Resume' : 'Pause'}
                          </button>

                          {/* Kebab Menu Container */}
                          <div className="relative inline-block text-left" ref={isMenuOpen ? menuRef : undefined}>
                            <button
                              type="button"
                              onClick={() => setActiveKebab(isMenuOpen ? null : printer.name)}
                              className="p-2 rounded-md text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition cursor-pointer"
                              title="More options"
                              aria-label={`More options for ${rowLabel}`}
                              aria-haspopup="menu"
                              aria-expanded={isMenuOpen}
                            >
                              <MoreVertical className="w-4 h-4" aria-hidden="true" />
                            </button>

                            {/* Dropdown Popover: rendered on document.body with a fixed position,
                                because the table's scroll box would cut it off. It stays hidden
                                for the first render, until its position has been worked out. */}
                            {isMenuOpen && createPortal(
                              <div
                                ref={popoverRef}
                                role="menu"
                                aria-label={`Actions for ${rowLabel}`}
                                onKeyDown={handleMenuKeyDown}
                                // Choosing an item puts focus back on the ⋮ button before the item
                                // runs, so a dialog it opens returns focus there when it closes.
                                onClickCapture={(e) => {
                                  if ((e.target as Element).closest('[role="menuitem"]')) focusMenuButton();
                                }}
                                style={
                                  menuPlacement
                                    ? {
                                        top: menuPlacement.top,
                                        bottom: menuPlacement.bottom,
                                        right: menuPlacement.right,
                                        maxHeight: menuPlacement.maxHeight,
                                      }
                                    : { top: 0, right: 0, visibility: 'hidden' }
                                }
                                className="fixed w-52 overflow-y-auto text-left rounded-2xl shadow-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 py-1.5 z-40"
                              >
                                <div className="px-3 py-1.5 border-b border-slate-100 dark:border-slate-700 mb-1">
                                  <p className="text-[13px] font-semibold text-slate-900 dark:text-white truncate" title={shown}>
                                    {shown}
                                  </p>
                                  <p className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate" title={printer.name}>
                                    {printer.name}
                                  </p>
                                </div>

                                {/* Print test page */}
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setActiveKebab(null);
                                    onPrintTestPage(printer.name);
                                  }}
                                  className="w-full text-left px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/70 flex items-center space-x-2.5 transition cursor-pointer"
                                >
                                  <FileText className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                                  <span>Print test page</span>
                                </button>

                                {/* View Logs: the Logs page narrowed to this queue */}
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setActiveKebab(null);
                                    onViewLogs(printer);
                                  }}
                                  className="w-full text-left px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/70 flex items-center space-x-2.5 transition cursor-pointer"
                                >
                                  <ScrollText className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                                  <span>View logs</span>
                                </button>

                                {/* Default options */}
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setActiveKebab(null);
                                    onConfigure(printer, 'preferences');
                                  }}
                                  className="w-full text-left px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/70 flex items-center space-x-2.5 transition cursor-pointer"
                                >
                                  <Sliders className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                                  <span>Default options...</span>
                                </button>

                                {/* Queue Details Option */}
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setActiveKebab(null);
                                    onConfigure(printer, 'details');
                                  }}
                                  className="w-full text-left px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/70 flex items-center space-x-2.5 transition cursor-pointer"
                                >
                                  <Network className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                                  <span>Queue details &amp; URI...</span>
                                </button>

                                {/* Swap Driver Option */}
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setActiveKebab(null);
                                    onConfigure(printer, 'driver');
                                  }}
                                  className="w-full text-left px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/70 flex items-center space-x-2.5 transition cursor-pointer"
                                >
                                  <Layers className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                                  <span>Swap driver / PPD...</span>
                                </button>

                                {/* Make default */}
                                {!printer.is_default ? (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => handleMakeDefault(printer)}
                                    className="w-full text-left px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/70 flex items-center space-x-2.5 transition cursor-pointer"
                                  >
                                    <Star className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                                    <span>Make default</span>
                                  </button>
                                ) : (
                                  <div className="w-full text-left px-3.5 py-2 text-xs font-medium text-slate-500 dark:text-slate-400 flex items-center space-x-2.5 cursor-default">
                                    <CheckCircle2 className="w-3.5 h-3.5 text-brand-600" aria-hidden="true" />
                                    <span>Current default</span>
                                  </div>
                                )}

                                {/* Purge Jobs (if queue has jobs) */}
                                {printer.queued_jobs_count > 0 && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => handlePurge(printer)}
                                    className="w-full text-left px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/70 flex items-center space-x-2.5 transition cursor-pointer"
                                  >
                                    <RefreshCw className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                                    <span>Purge all jobs ({printer.queued_jobs_count})</span>
                                  </button>
                                )}

                                <div className="border-t border-slate-100 dark:border-slate-700 my-1" />

                                {/* Duplicate queue (classes can't be duplicated) */}
                                {!printer.is_class && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setActiveKebab(null);
                                      onDuplicate(printer);
                                    }}
                                    className="w-full text-left px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700/70 flex items-center space-x-2.5 transition cursor-pointer"
                                  >
                                    <Copy className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                                    <span>Duplicate queue...</span>
                                  </button>
                                )}

                                {/* Delete queue */}
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setActiveKebab(null);
                                    onDelete(printer);
                                  }}
                                  className="w-full text-left px-3.5 py-2 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center space-x-2.5 transition cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" aria-hidden="true" />
                                  <span>Delete queue...</span>
                                </button>
                              </div>,
                              document.body
                            )}
                          </div>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
