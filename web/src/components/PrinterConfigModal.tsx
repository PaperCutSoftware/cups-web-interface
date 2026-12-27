import React, { useState, useEffect, useId, useMemo } from 'react';
import {
  X,
  Sliders,
  Box,
  Cpu,
  CheckCircle2,
  AlertTriangle,
  Save,
  Loader2,
  Sparkles,
  Layers,
  Upload,
  Search,
  Network,
  Star,
} from 'lucide-react';
import type {
  Printer,
  PrinterOptionsResponse,
  ArchAuditResult,
  DriverInfo,
  PPDValidationResult,
  ModifyPrinterParams,
  AccessoryReport,
} from '../types/cups';
import { api } from '../api/client';
import { DialogShell } from './DialogShell';
import { AccessoriesPanel } from './AccessoriesPanel';
import { installedCount } from '../utils/accessories';
import { DriverArchNote } from './DriverArchNote';
import { DefaultOptionsPanel, type DefaultsSaveResult } from './DefaultOptionsPanel';
import { colourChoiceLabel, findEverydayOptions, startingValue } from '../utils/everydayDefaults';
import { SwapDriverPreview, SwapDriverReport } from './SwapDriverReport';
import { accessoriesSetOn, compareDrivers, type SwapReport } from '../utils/driverSwap';

/** What a driver swap did, read back from the queue. */
interface SwapResult {
  driver: string;
  /** Null when the queue's options couldn't be read before or after. */
  report: SwapReport | null;
  /** From the server, for an uploaded driver. */
  warning?: string;
  /** Why paper size, colour and sides couldn't be set again. */
  setAgainError?: string;
}

export type ConfigModalTab = 'preferences' | 'accessories' | 'audit' | 'details' | 'driver';

interface PrinterConfigModalProps {
  printer: Printer | null;
  initialTab?: ConfigModalTab;
  isOpen: boolean;
  onClose: () => void;
  onSaveSuccess?: () => void;
}

export const PrinterConfigModal: React.FC<PrinterConfigModalProps> = ({
  printer,
  initialTab = 'preferences',
  isOpen,
  onClose,
  onSaveSuccess,
}) => {
  const [activeTab, setActiveTab] = useState<ConfigModalTab>(initialTab);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [options, setOptions] = useState<PrinterOptionsResponse | null>(null);
  const [audit, setAudit] = useState<ArchAuditResult | null>(null);
  const [accessoryReport, setAccessoryReport] = useState<AccessoryReport | null>(null);
  // Bumped after a driver swap so the accessories tab remounts with the new PPD's options.
  const [accessoryPanelVersion, setAccessoryPanelVersion] = useState(0);
  const [formValues, setFormValues] = useState<Record<string, string>>({});
  // The values the form was loaded with, to count and send only what changed.
  const [savedValues, setSavedValues] = useState<Record<string, string>>({});
  // An option the admin picked for Sides when the driver has no standard one.
  const [sidesKey, setSidesKey] = useState<string | undefined>(undefined);
  const [defaultsResult, setDefaultsResult] = useState<DefaultsSaveResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Queue Details Edit State
  const [detailsURI, setDetailsURI] = useState('');
  const [detailsDescription, setDetailsDescription] = useState('');
  const [detailsLocation, setDetailsLocation] = useState('');
  const [detailsShared, setDetailsShared] = useState(false);

  // Driver Swapping State
  const [driverCatalog, setDriverCatalog] = useState<DriverInfo[]>([]);
  const [driverSearch, setDriverSearch] = useState('');
  const [selectedDriver, setSelectedDriver] = useState<DriverInfo | null>(null);
  const [loadingDrivers, setLoadingDrivers] = useState(false);
  const [uploadedPPD, setUploadedPPD] = useState<File | null>(null);
  const [ppdValidation, setPpdValidation] = useState<PPDValidationResult | null>(null);
  const [validatingPPD, setValidatingPPD] = useState(false);
  const [swapResult, setSwapResult] = useState<SwapResult | null>(null);
  const ppdFileInputId = useId();
  const titleId = useId();

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  useEffect(() => {
    if (!isOpen || !printer) return;

    setError(null);
    setSuccessMessage(null);
    setLoading(true);
    setAccessoryReport(null);
    setSidesKey(undefined);
    setDefaultsResult(null);
    setSwapResult(null);

    // Seed queue details
    setDetailsURI(printer.uri || '');
    setDetailsDescription(printer.info || '');
    setDetailsLocation(printer.location || '');
    setDetailsShared(printer.is_shared || false);

    Promise.all([
      api.getPrinterOptions(printer.name).catch((err) => {
        console.error('Failed to load printer options:', err);
        return null;
      }),
      api.getPrinterAudit(printer.name).catch((err) => {
        console.error('Failed to load printer audit:', err);
        return null;
      }),
      api.getAccessories(printer.name).catch((err) => {
        console.error('Failed to load accessories:', err);
        return null;
      }),
    ])
      .then(([optsData, auditData, accessoryData]) => {
        setAccessoryReport(accessoryData);
        if (optsData) {
          applyOptions(optsData);
        }
        if (auditData) {
          setAudit(auditData);
        }
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to fetch printer configurations');
      })
      .finally(() => {
        setLoading(false);
      });
  }, [isOpen, printer]);

  function applyOptions(optsData: PrinterOptionsResponse) {
    setOptions(optsData);
    const initialValues: Record<string, string> = {};
    // The driver file's default is what a copy of the queue starts from, so the form
    // shows it rather than the logged-in user's own lpoptions.
    optsData.general.forEach((opt) => {
      initialValues[opt.key] = startingValue(opt);
    });
    optsData.accessories.forEach((opt) => {
      initialValues[opt.key] = opt.current_value || opt.default_value;
    });
    setFormValues(initialValues);
    setSavedValues(initialValues);
  }

  // Lazy load drivers when driver tab is selected
  useEffect(() => {
    if (activeTab === 'driver' && driverCatalog.length === 0) {
      loadDrivers('');
    }
  }, [activeTab, driverCatalog.length]);

  const loadDrivers = async (search: string) => {
    setLoadingDrivers(true);
    try {
      const list = await api.getDrivers(search);
      setDriverCatalog(list);
    } catch (err) {
      console.error('Failed to load drivers:', err);
    } finally {
      setLoadingDrivers(false);
    }
  };

  const everyday = useMemo(() => findEverydayOptions(options?.general ?? [], sidesKey), [options, sidesKey]);
  const twinKeys = new Set(everyday.colourTwins.map((o) => o.key));
  // A colour choice also moves its twin, so the two count as one change.
  const changedKeys = (options?.general ?? [])
    .map((o) => o.key)
    .filter((k) => formValues[k] !== savedValues[k]);
  const changeCount = changedKeys.filter((k) => !twinKeys.has(k)).length;

  if (!printer) return null;

  const handleDefaultsChange = (changes: Record<string, string>) => {
    setFormValues((prev) => ({ ...prev, ...changes }));
    setDefaultsResult(null);
  };

  // Save default options: only what changed, then read the driver file back.
  const handleSaveOptions = async () => {
    if (!printer || !options) return;
    setSaving(true);
    setError(null);
    setDefaultsResult(null);

    try {
      // Only general options: installable options are hardware settings saved
      // (with a warning and provenance) in the Hardware Accessories tab.
      const sent: Record<string, string> = {};
      changedKeys.forEach((k) => (sent[k] = formValues[k]));
      const { colour, size, sides } = everyday;
      await api.setPrinterOptions(printer.name, sent);
      if (onSaveSuccess) onSaveSuccess();

      let updated: PrinterOptionsResponse;
      try {
        updated = await api.getPrinterOptions(printer.name);
      } catch {
        // Saved, but not checked: the form keeps what was sent.
        setSavedValues({ ...formValues });
        setDefaultsResult({ summary: '', notTaken: [], checked: false });
        return;
      }
      applyOptions(updated);
      const byKey = new Map(updated.general.map((o) => [o.key, o]));
      const valueOf = (key: string) => {
        const o = byKey.get(key);
        return o ? startingValue(o) : undefined;
      };
      const labelOf = (key: string) => {
        const o = byKey.get(key);
        const c = o?.choices.find((x) => x.name === valueOf(key));
        return o && c ? (key === colour?.key ? colourChoiceLabel(o, c) : c.label) : '';
      };
      const notTaken = Object.keys(sent)
        .filter((k) => byKey.get(k)?.driver_default !== undefined && valueOf(k) !== sent[k])
        .map((k) => byKey.get(k)!.display_name);
      // Only a value read from the driver file itself counts as checked.
      const checked = Object.keys(sent).every((k) => byKey.get(k)?.driver_default !== undefined);
      const parts = [size, colour, sides].filter(Boolean).map((o) => labelOf(o!.key)).filter(Boolean);
      const everydayKeys = new Set([size, colour, sides, ...everyday.colourTwins].filter(Boolean).map((o) => o!.key));
      const others = Object.keys(sent).filter((k) => !everydayKeys.has(k)).length;
      if (others) parts.push(others === 1 ? 'and 1 other option' : `and ${others} other options`);
      setDefaultsResult({ summary: parts.join(', '), notTaken, checked });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save options');
    } finally {
      setSaving(false);
    }
  };

  // Save Queue Details
  const handleSaveDetails = async () => {
    if (!printer) return;
    setSaving(true);
    setError(null);
    setSuccessMessage(null);

    try {
      const params: ModifyPrinterParams = {
        uri: detailsURI.trim(),
        description: detailsDescription.trim(),
        location: detailsLocation.trim(),
        // Send sharing only when the admin changed it. The value shown comes
        // from the queue list, and if CUPS couldn't be asked it reads as "not
        // shared"; sending it back unchanged would then switch sharing off.
        ...(detailsShared !== (printer.is_shared || false) ? { shared: detailsShared } : {}),
      };
      await api.modifyPrinter(printer.name, params);
      setSuccessMessage('Queue details updated successfully!');
      if (onSaveSuccess) onSaveSuccess();
      setTimeout(() => setSuccessMessage(null), 3500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update queue details');
    } finally {
      setSaving(false);
    }
  };

  // Handle PPD Upload
  const handlePPDFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadedPPD(file);
    setValidatingPPD(true);
    setPpdValidation(null);
    setError(null);

    try {
      const res = await api.validatePPD(file);
      setPpdValidation(res);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to validate PPD file';
      setError(msg);
    } finally {
      setValidatingPPD(false);
    }
  };

  // Swap Driver, then set paper size, colour and sides again by meaning and
  // report what the queue kept, read back from it.
  const handleSwapDriver = async () => {
    if (!printer) return;
    if (!selectedDriver && !uploadedPPD) {
      setError('Please select a driver from the catalog or upload a custom PPD.');
      return;
    }
    setSaving(true);
    setError(null);
    setSuccessMessage(null);
    setSwapResult(null);
    const before = options;
    const setAccessories = accessoriesSetOn(accessoryReport);

    try {
      let warning: string | undefined;
      let driver: string;
      if (selectedDriver) {
        await api.setPrinterDriver(printer.name, selectedDriver.name);
        driver = selectedDriver.model || selectedDriver.name;
      } else {
        // The file itself goes to the server; its name alone isn't a driver.
        const res = await api.setPrinterDriverPPD(printer.name, uploadedPPD!);
        warning = res?.warning;
        driver = ppdValidation?.model || uploadedPPD!.name;
      }

      let after = await api.getPrinterOptions(printer.name).catch(() => null);
      let setAgainError: string | undefined;
      if (before && after) {
        const { set } = compareDrivers(before, after, 'result', setAccessories);
        if (Object.keys(set).length > 0) {
          try {
            await api.setPrinterOptions(printer.name, set);
            after = await api.getPrinterOptions(printer.name).catch(() => after);
          } catch (err) {
            setAgainError = err instanceof Error ? err.message : String(err);
          }
        }
      }

      // The new PPD changes the audit, the default options and the
      // accessories (manual values were re-applied by the server): reload all.
      const [updatedAudit, updatedAccessories] = await Promise.all([
        api.getPrinterAudit(printer.name).catch(() => null),
        api.getAccessories(printer.name).catch(() => null),
      ]);
      if (updatedAudit) setAudit(updatedAudit);
      if (after) applyOptions(after);
      setAccessoryReport(updatedAccessories);
      setAccessoryPanelVersion((v) => v + 1);
      setSelectedDriver(null);
      setUploadedPPD(null);
      setPpdValidation(null);
      setSwapResult({
        driver,
        report: before && after ? compareDrivers(before, after, 'result', setAccessories) : null,
        warning,
        setAgainError,
      });
      if (onSaveSuccess) onSaveSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update driver');
    } finally {
      setSaving(false);
    }
  };

  return (
    <DialogShell
      open={isOpen}
      onClose={onClose}
      variant="drawer"
      labelledBy={titleId}
      layerClassName="overflow-hidden"
      backdropClassName="bg-slate-900/60 backdrop-blur-xs"
      panelClassName="fixed inset-y-0 right-0 max-w-2xl w-full bg-white dark:bg-slate-900 shadow-2xl flex flex-col border-l border-slate-200 dark:border-slate-800"
    >
        
        {/* Header */}
        <div className="px-6 py-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md">
          <div className="flex items-center space-x-3">
            <div className="p-2.5 bg-brand-50 dark:bg-brand-950/60 text-brand-600 dark:text-brand-400 rounded-2xl">
              <Sliders className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <h2 id={titleId} className="text-base font-bold text-slate-900 dark:text-white">
                  {printer.name}
                </h2>
                <span className="text-xs px-2 py-0.5 rounded-full font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                  CUPS Queue
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate max-w-sm">
                {printer.info || printer.name}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
            aria-label="Close dialog"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Tab Navigation */}
        <div
          role="tablist"
          aria-label="Queue configuration sections"
          className="flex overflow-x-auto border-b border-slate-200 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-900/50 px-6 pt-2 shrink-0"
        >
          <button
            type="button"
            role="tab"
            id="config-tab-preferences"
            aria-selected={activeTab === 'preferences'}
            aria-controls="config-tabpanel-preferences"
            onClick={() => setActiveTab('preferences')}
            className={`flex items-center space-x-2 py-2.5 px-3 text-xs font-semibold border-b-2 transition -mb-px shrink-0 cursor-pointer ${
              activeTab === 'preferences'
                ? 'border-brand-600 text-slate-900 dark:text-white dark:border-brand-400 font-bold'
                : 'border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            <Sliders className={`w-3.5 h-3.5 ${activeTab === 'preferences' ? 'text-brand-600 dark:text-brand-400' : 'text-slate-500 dark:text-slate-400'}`} aria-hidden="true" />
            <span>Default Options</span>
          </button>

          <button
            type="button"
            role="tab"
            id="config-tab-accessories"
            aria-selected={activeTab === 'accessories'}
            aria-controls="config-tabpanel-accessories"
            onClick={() => setActiveTab('accessories')}
            className={`flex items-center space-x-2 py-2.5 px-3 text-xs font-semibold border-b-2 transition -mb-px shrink-0 cursor-pointer ${
              activeTab === 'accessories'
                ? 'border-brand-600 text-slate-900 dark:text-white dark:border-brand-400 font-bold'
                : 'border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            <Box className={`w-3.5 h-3.5 ${activeTab === 'accessories' ? 'text-brand-600 dark:text-brand-400' : 'text-slate-500 dark:text-slate-400'}`} aria-hidden="true" />
            <span>Hardware Accessories</span>
            {installedCount(accessoryReport) !== null && (
              <span
                title={`${installedCount(accessoryReport)} of ${accessoryReport?.options.length} accessories installed`}
                className="ml-1 px-1.5 py-0.2 rounded-full text-xs font-bold bg-brand-100 dark:bg-slate-700 text-brand-800 dark:text-white border border-brand-200 dark:border-slate-600"
              >
                {installedCount(accessoryReport)}
              </span>
            )}
          </button>

          <button
            type="button"
            role="tab"
            id="config-tab-details"
            aria-selected={activeTab === 'details'}
            aria-controls="config-tabpanel-details"
            onClick={() => setActiveTab('details')}
            className={`flex items-center space-x-2 py-2.5 px-3 text-xs font-semibold border-b-2 transition -mb-px shrink-0 cursor-pointer ${
              activeTab === 'details'
                ? 'border-brand-600 text-slate-900 dark:text-white dark:border-brand-400 font-bold'
                : 'border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            <Network className={`w-3.5 h-3.5 ${activeTab === 'details' ? 'text-brand-600 dark:text-brand-400' : 'text-slate-500 dark:text-slate-400'}`} aria-hidden="true" />
            <span>Queue Details</span>
          </button>

          <button
            type="button"
            role="tab"
            id="config-tab-driver"
            aria-selected={activeTab === 'driver'}
            aria-controls="config-tabpanel-driver"
            onClick={() => setActiveTab('driver')}
            className={`flex items-center space-x-2 py-2.5 px-3 text-xs font-semibold border-b-2 transition -mb-px shrink-0 cursor-pointer ${
              activeTab === 'driver'
                ? 'border-brand-600 text-slate-900 dark:text-white dark:border-brand-400 font-bold'
                : 'border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            <Layers className={`w-3.5 h-3.5 ${activeTab === 'driver' ? 'text-brand-600 dark:text-brand-400' : 'text-slate-500 dark:text-slate-400'}`} aria-hidden="true" />
            <span>Swap Driver</span>
          </button>

          <button
            type="button"
            role="tab"
            id="config-tab-audit"
            aria-selected={activeTab === 'audit'}
            aria-controls="config-tabpanel-audit"
            onClick={() => setActiveTab('audit')}
            className={`flex items-center space-x-2 py-2.5 px-3 text-xs font-semibold border-b-2 transition -mb-px shrink-0 cursor-pointer ${
              activeTab === 'audit'
                ? 'border-brand-600 text-slate-900 dark:text-white dark:border-brand-400 font-bold'
                : 'border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            <Cpu className={`w-3.5 h-3.5 ${activeTab === 'audit' ? 'text-brand-600 dark:text-brand-400' : 'text-slate-500 dark:text-slate-400'}`} aria-hidden="true" />
            <span>Rosetta 2 &amp; Audit</span>
            {printer.arch_readiness?.rosetta_required && (
              <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" aria-hidden="true" />
            )}
          </button>
        </div>

        {/* Status Alerts */}
        {error && (
          <div
            role="alert"
            className="mx-6 mt-4 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center space-x-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}
        {successMessage && (
          <div
            role="status"
            aria-live="polite"
            className="mx-6 mt-4 p-3 rounded-xl bg-brand-50 dark:bg-brand-950/50 border border-brand-200 dark:border-brand-800 text-brand-700 dark:text-brand-300 text-xs flex items-center space-x-2"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{successMessage}</span>
          </div>
        )}

        {/* Tab Content Body */}
        <div
          id={`config-tabpanel-${activeTab}`}
          role="tabpanel"
          aria-labelledby={`config-tab-${activeTab}`}
          className="p-6 overflow-y-auto flex-1 space-y-6"
        >
          {loading ? (
            <div className="flex flex-col items-center justify-center py-12 text-slate-500 dark:text-slate-400 space-y-2">
              <Loader2 className="w-6 h-6 animate-spin text-brand-600" aria-hidden="true" />
              <p className="text-xs">Inspecting PPD driver and hardware options...</p>
            </div>
          ) : activeTab === 'preferences' ? (
            /* Tab 1: Default Options */
            <DefaultOptionsPanel
              options={options?.general ?? []}
              values={formValues}
              everyday={everyday}
              onChange={handleDefaultsChange}
              onPickSides={(key) => {
                setSidesKey(key);
                setDefaultsResult(null);
              }}
              result={defaultsResult}
            />
          ) : activeTab === 'accessories' ? (
            /* Tab 2: Hardware Accessories (installable options) */
            <AccessoriesPanel
              key={`${printer.name}-${accessoryPanelVersion}`}
              printerName={printer.name}
              initialReport={accessoryReport}
              onChanged={onSaveSuccess}
              onReport={setAccessoryReport}
            />
          ) : activeTab === 'details' ? (
            /* Tab 3: Queue Details */
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="config-queue-name"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Queue Name (CUPS Identifier)
                </label>
                <input
                  id="config-queue-name"
                  type="text"
                  value={printer.name}
                  disabled
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800/60 text-xs text-slate-500 dark:text-slate-400 font-mono cursor-not-allowed"
                />
              </div>

              <div>
                <label
                  htmlFor="config-device-uri"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Device Connection URI
                </label>
                <input
                  id="config-device-uri"
                  type="text"
                  value={detailsURI}
                  onChange={(e) => setDetailsURI(e.target.value)}
                  placeholder="socket://192.168.1.50:9100"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400 font-mono focus:outline-none focus:ring-2 focus:ring-brand-600"
                />
              </div>

              <div>
                <label
                  htmlFor="config-description"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Description / Human Friendly Name
                </label>
                <input
                  id="config-description"
                  type="text"
                  value={detailsDescription}
                  onChange={(e) => setDetailsDescription(e.target.value)}
                  placeholder="e.g. 2nd Floor Color Copier"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-600"
                />
              </div>

              <div>
                <label
                  htmlFor="config-location"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Physical Location
                </label>
                <input
                  id="config-location"
                  type="text"
                  value={detailsLocation}
                  onChange={(e) => setDetailsLocation(e.target.value)}
                  placeholder="e.g. Room 204"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-600"
                />
              </div>

              <div className="pt-2">
                <label className="inline-flex items-center space-x-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={detailsShared}
                    onChange={(e) => setDetailsShared(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-brand-600 focus:ring-brand-600 cursor-pointer"
                  />
                  <div>
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      Share printer queue via Bonjour / mDNS
                    </span>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Controls CUPS <code>-u allow:all</code> vs <code>-u default:deny</code> publishing.
                    </p>
                  </div>
                </label>
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-700">
                <div className="flex items-center justify-between">
                  <div>
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 block">
                      System Default Destination
                    </span>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Target queue used when print jobs don't specify a printer destination.
                    </p>
                  </div>
                  {printer.is_default ? (
                    <span className="inline-flex items-center space-x-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-brand-100 text-brand-700 dark:bg-brand-950 dark:text-brand-300 border border-brand-200 dark:border-brand-800 shrink-0">
                      <Star className="w-3 h-3 fill-current" aria-hidden="true" />
                      <span>Current Default</span>
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await api.setDefaultPrinter(printer.name);
                          if (onSaveSuccess) onSaveSuccess();
                        } catch (err) {
                          setError(err instanceof Error ? err.message : 'Failed to set default printer');
                        }
                      }}
                      className="px-3 py-1.5 text-xs font-semibold rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-600 cursor-pointer flex items-center space-x-1.5 transition"
                    >
                      <Star className="w-3.5 h-3.5 text-amber-500" aria-hidden="true" />
                      <span>Set as Default</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : activeTab === 'driver' ? (
            /* Tab 4: Swap Driver / PPD */
            <div className="space-y-4">
              {swapResult && (
                <div
                  role="status"
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 space-y-3"
                >
                  <p className="flex items-start gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                    <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-brand-600 dark:text-brand-400" aria-hidden="true" />
                    <span>Driver swapped to {swapResult.driver}</span>
                  </p>
                  {swapResult.warning && (
                    <p className="text-[13px] text-amber-800 dark:text-amber-300">{swapResult.warning}</p>
                  )}
                  {swapResult.setAgainError && (
                    <p className="flex items-start gap-1.5 text-[13px] text-amber-800 dark:text-amber-300">
                      <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
                      <span>Paper size, colour and sides couldn’t be set again: {swapResult.setAgainError}</span>
                    </p>
                  )}
                  {swapResult.report ? (
                    <>
                      <SwapDriverReport
                        report={swapResult.report}
                        mode="result"
                        onOpenAccessories={() => setActiveTab('accessories')}
                      />
                      <p className="text-xs text-slate-500 dark:text-slate-400">Read back from the new driver file.</p>
                    </>
                  ) : (
                    <p className="text-[13px] text-slate-500 dark:text-slate-400">
                      The queue’s options couldn’t be read, so what it kept isn’t shown. Check the Default Options tab.
                    </p>
                  )}
                </div>
              )}
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-start justify-between gap-4 text-xs">
                <div className="min-w-0 space-y-1">
                  <span className="text-slate-500 dark:text-slate-400 text-xs uppercase tracking-wider font-bold block">
                    Current Driver in Use
                  </span>
                  <span className="text-sm font-bold text-slate-900 dark:text-white block">
                    {audit?.driver_model || printer.arch_readiness?.driver_model || 'PostScript Printer Driver (PPD)'}
                  </span>
                  {(audit?.ppd_path || printer.arch_readiness?.ppd_path) && (
                    <span className="text-xs font-mono text-slate-500 dark:text-slate-400 block truncate">
                      {audit?.ppd_path || printer.arch_readiness?.ppd_path}
                    </span>
                  )}
                </div>
                <div className="shrink-0 pt-0.5">
                  {(audit?.rosetta_required ?? printer.arch_readiness?.rosetta_required) ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                      <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span>Intel only</span>
                    </span>
                  ) : (audit?.status || printer.arch_readiness?.status) === 'missing_binary' ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                      <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span>Programs missing</span>
                    </span>
                  ) : (
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {(audit?.status || printer.arch_readiness?.status) === 'driverless' ? 'Driverless' : 'Universal'}
                    </span>
                  )}
                </div>
              </div>

              {/* Driver search input */}
              <div className="relative">
                <label htmlFor="config-driver-search" className="sr-only">
                  Search installed drivers by make, model, or file
                </label>
                <Search className="w-4 h-4 text-slate-500 dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                <input
                  id="config-driver-search"
                  type="text"
                  value={driverSearch}
                  onChange={(e) => {
                    setDriverSearch(e.target.value);
                    loadDrivers(e.target.value);
                  }}
                  placeholder="Search installed drivers by make, model, or file..."
                  aria-label="Search installed drivers by make, model, or file"
                  className="w-full pl-9 pr-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white placeholder-slate-500 dark:placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-600"
                />
              </div>

              {/* Drivers list */}
              <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-800">
                {loadingDrivers ? (
                  <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400 flex items-center justify-center space-x-2">
                    <Loader2 className="w-4 h-4 animate-spin text-brand-600" aria-hidden="true" />
                    <span>Searching drivers...</span>
                  </div>
                ) : driverCatalog.length === 0 ? (
                  <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">
                    No drivers found.
                  </div>
                ) : (
                  driverCatalog.map((d) => {
                    const isSelected = selectedDriver?.name === d.name;
                    return (
                      <button
                        key={d.name}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => {
                          setSelectedDriver(d);
                          setSwapResult(null);
                        }}
                        className={`w-full text-left p-2.5 flex items-center justify-between text-xs transition cursor-pointer ${
                          isSelected
                            ? 'bg-brand-50/80 dark:bg-brand-950/40 text-brand-900 dark:text-brand-100'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <div className="truncate pr-3">
                          <div className="font-semibold text-slate-900 dark:text-white truncate">
                            {d.model}
                          </div>
                          <div className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                            {d.name}
                          </div>
                        </div>

                      </button>
                    );
                  })
                )}
              </div>

              <DriverArchNote driver={selectedDriver?.name ?? null} />

              {selectedDriver && (
                <SwapDriverPreview
                  current={options}
                  driver={selectedDriver.name}
                  setAccessories={accessoriesSetOn(accessoryReport)}
                />
              )}

              {/* Or upload custom PPD */}
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                <label
                  htmlFor={ppdFileInputId}
                  className="border border-dashed border-slate-300 dark:border-slate-700 hover:border-brand-600 rounded-xl p-3 text-center flex items-center justify-center space-x-2 cursor-pointer transition bg-slate-50/50 dark:bg-slate-800/30"
                >
                  <input
                    id={ppdFileInputId}
                    type="file"
                    accept=".ppd,.ppd.gz,.gz"
                    onChange={handlePPDFileChange}
                    className="sr-only"
                  />
                  <Upload className="w-4 h-4 text-brand-600 dark:text-brand-400" aria-hidden="true" />
                  <span className="text-xs text-slate-700 dark:text-slate-300">
                    {uploadedPPD ? uploadedPPD.name : 'Or upload custom .ppd file'}
                  </span>
                </label>

                {validatingPPD && (
                  <div className="p-2 text-center text-xs text-slate-500 dark:text-slate-400 flex items-center justify-center space-x-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-brand-600" aria-hidden="true" />
                    <span>Validating PPD syntax...</span>
                  </div>
                )}

                {ppdValidation && (
                  <div
                    role={ppdValidation.valid ? 'status' : 'alert'}
                    className={`p-3 rounded-xl border text-xs space-y-1 ${
                      ppdValidation.valid
                        ? 'bg-brand-50 dark:bg-brand-950/40 border-brand-200 dark:border-brand-800 text-brand-900 dark:text-brand-200'
                        : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
                    }`}
                  >
                    <div className="flex items-center space-x-1.5 font-semibold">
                      {ppdValidation.valid ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5 text-brand-600 dark:text-brand-400" aria-hidden="true" />
                          <span>Valid PPD: {ppdValidation.model}</span>
                        </>
                      ) : (
                        <>
                          <AlertTriangle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" aria-hidden="true" />
                          <span>PPD Validation Failed</span>
                        </>
                      )}
                    </div>
                    {ppdValidation.errors && ppdValidation.errors.length > 0 && (
                      <p className="text-xs text-rose-700 dark:text-rose-300 font-mono">
                        {ppdValidation.errors[0]}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* Tab 5: Mach-O Architecture & Rosetta 2 Audit */
            <div className="space-y-5">
              {audit ? (
                <>
                  {/* Current Driver Callout */}
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-start justify-between gap-4">
                    <div className="min-w-0 space-y-1">
                      <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
                        Current Driver in Use
                      </span>
                      <span className="text-sm font-bold text-slate-900 dark:text-white block">
                        {audit.driver_model || 'PostScript Printer Driver (PPD)'}
                      </span>
                      {audit.ppd_path ? (
                        <span className="text-xs font-mono text-slate-500 dark:text-slate-400 block truncate">
                          {audit.ppd_path}
                        </span>
                      ) : (
                        <span className="text-xs text-slate-500 dark:text-slate-400 block">
                          No local PPD file (Driverless / System Proxy)
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => setActiveTab('driver')}
                      className="shrink-0 text-xs font-semibold text-brand-600 dark:text-brand-400 hover:underline cursor-pointer"
                    >
                      Swap Driver →
                    </button>
                  </div>

                  <div
                    className={`p-4 rounded-2xl border ${
                      audit.rosetta_required
                        ? 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800'
                        : 'bg-brand-50/80 dark:bg-brand-950/30 border-brand-200 dark:border-brand-800'
                    }`}
                  >
                    <div className="flex items-center space-x-3">
                      <div
                        className={`p-2.5 rounded-xl ${
                          audit.rosetta_required
                            ? 'bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-300'
                            : 'bg-brand-100 dark:bg-brand-900/60 text-brand-700 dark:text-brand-300'
                        }`}
                      >
                        <Cpu className="w-5 h-5" aria-hidden="true" />
                      </div>
                      <div>
                        <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                          {audit.label}
                        </h4>
                        <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                          {audit.migration_advice}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <h5 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                      Compiled Mach-O Binaries &amp; Architecture Slices
                    </h5>
                    {audit.binaries && audit.binaries.length > 0 ? (
                      audit.binaries.map((bin) => (
                        <div
                          key={bin.path}
                          className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-850/60 text-xs space-y-1.5"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-slate-900 dark:text-white">
                              {bin.name}
                            </span>
                            <div className="flex items-center space-x-1">
                              {bin.slices.map((slice) => (
                                <span
                                  key={slice}
                                  className="px-1.5 py-0.5 rounded text-xs font-mono font-semibold bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-300"
                                >
                                  {slice}
                                </span>
                              ))}
                            </div>
                          </div>
                          <p className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
                            {bin.path}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {bin.recommendation}
                          </p>
                        </div>
                      ))
                    ) : (
                      <div className="p-4 rounded-xl border border-dashed border-slate-200 dark:border-slate-700 text-center text-xs text-slate-500 dark:text-slate-400">
                        <Sparkles className="w-5 h-5 mx-auto mb-1 text-sky-500" aria-hidden="true" />
                        No external vendor filter binaries required. Uses native system PDF rasterization.
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="text-center py-8 text-slate-500 dark:text-slate-400 text-xs">
                  No architecture audit data available.
                </div>
              )}
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-4 bg-slate-50 dark:bg-slate-900/80 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {activeTab === 'audit'
              ? 'Audit verified via debug/macho'
              : activeTab === 'accessories'
                ? 'Installable options are read from the queue PPD in CUPS'
                : activeTab === 'preferences'
                  ? changeCount > 0
                    ? `${changeCount} unsaved ${changeCount === 1 ? 'change' : 'changes'}`
                    : ''
                  : 'Changes apply immediately to CUPS queue'}
          </span>

          <div className="flex items-center space-x-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 transition cursor-pointer"
            >
              Close
            </button>
            {activeTab === 'details' && (
              <button
                type="button"
                onClick={handleSaveDetails}
                disabled={saving}
                className="inline-flex items-center space-x-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 disabled:opacity-50 transition shadow-xs cursor-pointer"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>Save Queue Details</span>
              </button>
            )}
            {activeTab === 'driver' && (
              <button
                type="button"
                onClick={handleSwapDriver}
                disabled={
                  saving ||
                  (!selectedDriver && (!uploadedPPD || validatingPPD || ppdValidation?.valid === false))
                }
                className="inline-flex items-center space-x-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 disabled:opacity-50 transition shadow-xs cursor-pointer"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Layers className="w-3.5 h-3.5" />}
                <span>Apply Driver Swap</span>
              </button>
            )}
            {activeTab === 'preferences' && (
              <button
                type="button"
                onClick={handleSaveOptions}
                disabled={saving || loading || changeCount === 0}
                className="inline-flex items-center space-x-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 disabled:opacity-50 transition shadow-xs cursor-pointer"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>Save default options</span>
              </button>
            )}
          </div>
        </div>

    </DialogShell>
  );
};
