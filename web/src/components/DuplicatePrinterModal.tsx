import React, { useState, useId, useRef, useEffect } from 'react';
import { X, Loader2, CheckCircle2, AlertTriangle, AlertCircle, Copy } from 'lucide-react';
import type { Printer } from '../types/cups';
import { api } from '../api/client';
import { DialogShell } from './DialogShell';
import { Select } from './Select';
import {
  deriveQueueName,
  queueNameBytes,
  queueNameProblem,
  queuesShowingName,
  sanitizeQueueName,
  truncateQueueName,
  uniqueQueueName,
} from '../utils/queueName';
import { SameNameWarning } from './SameNameWarning';
import { PROTOCOLS, USES_PORT, buildDeviceURI, parseDeviceURI, type DeviceAddress, type ProtocolType } from '../utils/deviceUri';
import {
  inputClass,
  labelClass,
  hintClass,
  titleClass,
  headingClass,
  primaryButtonClass,
  secondaryButtonClass,
  linkButtonClass,
  drawerPanelClass,
  drawerHeaderClass,
  drawerFooterClass,
  closeButtonClass,
  noAutofill,
} from './queueFormStyles';

interface DuplicatePrinterModalProps {
  /** Shown while true; stays mounted while it animates closed. */
  isOpen: boolean;
  /** The queue to copy. */
  printer: Printer;
  /** The queues that exist now, to keep the copy's queue name free and spot a shared shown name. */
  existingPrinters: Printer[];
  onClose: () => void;
  /** Called once the copy exists, so the list can refresh. */
  onDuplicated: (newName: string) => void;
  /** Opens the copy's settings, to check the default options it was given. */
  onEditCopy: (copy: Printer) => void;
}

/** Longest description or location CUPS stores, in bytes of UTF-8. */
const MAX_TEXT_BYTES = 127;

/** A copy keeps the original's driver, so driverless isn't offered as a protocol. */
const DUPLICATE_PROTOCOLS = PROTOCOLS.filter((p) => p.id !== 'everywhere');

/** Suggests "<name>_copy", then "<name>_copy2"… until the name is free. */
function suggestName(source: string, existing: string[]): string {
  return uniqueQueueName(`${truncateQueueName(source, 119)}_copy`, existing);
}

/** The queue name for a shown name: built from its letters and digits, else from the original's name. */
function queueNameFor(shownName: string, source: string, existing: string[]): string {
  const derived = deriveQueueName(shownName);
  return derived ? uniqueQueueName(derived, existing) : suggestName(source, existing);
}

/** The copy's first shown name: the original's with " copy" after it, within CUPS's limit. */
function firstShownName(printer: Printer): string {
  return `${truncateQueueName(printer.info.trim() || printer.name, MAX_TEXT_BYTES - 5)} copy`;
}

/**
 * Creates a copy of a queue, with the same drawer, groups and sizes as Add
 * print queue. The copy keeps the original's driver, default options and
 * accessories; its name, location, address and sharing can be changed. Give
 * it a new `key` each time it opens, so each use starts from the original's
 * values, and keep it mounted while it closes so it can animate out.
 */
export const DuplicatePrinterModal: React.FC<DuplicatePrinterModalProps> = ({
  isOpen,
  printer,
  existingPrinters,
  onClose,
  onDuplicated,
  onEditCopy,
}) => {
  const originalAddress = parseDeviceURI(printer.uri);
  const originalLocation = printer.location ?? '';

  const existingNames = existingPrinters.map((p) => p.name);
  const [description, setDescription] = useState(() => firstShownName(printer));
  const [name, setName] = useState(() => queueNameFor(firstShownName(printer), printer.name, existingNames));
  const [queueNameEdited, setQueueNameEdited] = useState(false);
  const [editingQueueName, setEditingQueueName] = useState(false);
  const [location, setLocation] = useState(originalLocation);
  const [shared, setShared] = useState(printer.is_shared);
  const [address, setAddress] = useState<DeviceAddress>(originalAddress);
  // The original's URI is sent back untouched unless a box is changed, so
  // splitting it into boxes can never alter it by itself.
  const [addressEdited, setAddressEdited] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    name: string;
    description: string;
    uri: string;
    location: string;
    sharesName: boolean;
    warnings: string[];
  } | null>(null);
  const titleId = useId();
  const composingRef = useRef(false);
  // The first time the name field gets focus its text is selected, so typing
  // the copy's real name replaces the suggestion.
  const selectedOnceRef = useRef(false);

  // The queue list doesn't always carry the driver's name, so ask for it.
  const [driver, setDriver] = useState({
    model: printer.arch_readiness?.driver_model ?? '',
    ppdPath: printer.arch_readiness?.ppd_path ?? '',
    status: printer.arch_readiness?.status ?? '',
  });
  useEffect(() => {
    let cancelled = false;
    api
      .getPrinterAudit(printer.name)
      .then((a) => {
        if (!cancelled) setDriver({ model: a.driver_model, ppdPath: a.ppd_path, status: a.status });
      })
      .catch(() => {
        // Keep what the queue list said; the copy is made the same either way.
      });
    return () => {
      cancelled = true;
    };
  }, [printer.name]);

  // Escape, the backdrop and Cancel must not dismiss the drawer while the
  // copy is being made: the result, an error or the warnings would never be shown.
  const closeUnlessBusy = () => {
    if (!loading) onClose();
  };

  const trimmedName = sanitizeQueueName(name.trim());
  const clash = existingNames.find((n) => n.toLowerCase() === trimmedName.toLowerCase());
  const trimmedDescription = description.trim();
  const descriptionChanged = trimmedDescription !== printer.info.trim();
  const trimmedLocation = location.trim();
  const locationChanged = trimmedLocation !== originalLocation.trim();
  const sharedChanged = shared !== printer.is_shared;
  const uri = addressEdited ? buildDeviceURI(address) : printer.uri;
  const addressChanged = uri.trim() !== printer.uri.trim();
  const needsQueueName = trimmedDescription !== '' && trimmedName === '' && !queueNameEdited;
  const sameName = queuesShowingName(description, existingPrinters);
  const showQueueNameField = editingQueueName || needsQueueName || Boolean(clash);

  const driverLabel =
    driver.status === 'driverless' ? 'Driverless (from the printer)' : driver.model || "The original's driver";
  const driverFile = driver.status === 'driverless' ? '' : driver.ppdPath;

  // The queue name follows the shown name until the admin edits it.
  const handleDescriptionChange = (val: string) => {
    setDescription(val);
    if (!queueNameEdited) setName(queueNameFor(val, printer.name, existingNames));
  };

  const updateAddress = (changes: Partial<DeviceAddress>) => {
    setAddress((a) => ({ ...a, ...changes }));
    setAddressEdited(true);
  };

  const selectProtocol = (id: ProtocolType) => {
    const p = PROTOCOLS.find((x) => x.id === id);
    updateAddress({
      protocol: id,
      port: p?.port ?? '',
      path: p?.path ?? '',
      // Switching to Custom URI starts from the address as it stands.
      ...(id === 'custom' ? { customURI: buildDeviceURI(address) || printer.uri } : {}),
    });
  };

  const useOriginalAddress = () => {
    setAddress(originalAddress);
    setAddressEdited(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmedDescription) {
      setError('Enter a name.');
      return;
    }
    const nameProblem = trimmedName ? queueNameProblem(trimmedName) : 'Enter a queue name for the copy.';
    if (nameProblem) {
      setError(nameProblem);
      setEditingQueueName(true);
      return;
    }
    if (clash) {
      setError(`A queue named "${clash}" already exists. CUPS ignores upper and lower case in queue names.`);
      setEditingQueueName(true);
      return;
    }
    for (const [what, text] of [
      ['name', trimmedDescription],
      ['location', trimmedLocation],
    ] as const) {
      const bytes = queueNameBytes(text);
      if (bytes > MAX_TEXT_BYTES) {
        setError(
          `The ${what} is ${bytes} bytes long; CUPS allows ${MAX_TEXT_BYTES}. Letters outside the basic Latin alphabet take 2 to 4 bytes each.`,
        );
        return;
      }
    }
    if (!uri.trim()) {
      setError(address.protocol === 'custom' ? 'Enter a device URI.' : "Enter the printer's address.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await api.duplicatePrinter(printer.name, trimmedName, {
        ...(addressChanged ? { uri: uri.trim() } : {}),
        ...(descriptionChanged ? { description: trimmedDescription } : {}),
        ...(locationChanged ? { location: trimmedLocation } : {}),
        ...(sharedChanged ? { shared } : {}),
      });
      setResult({
        name: res.name,
        description: trimmedDescription || res.name,
        uri: uri.trim(),
        location: trimmedLocation,
        sharesName: sameName.length > 0,
        warnings: res.warnings ?? [],
      });
      onDuplicated(res.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to duplicate the printer queue');
    } finally {
      setLoading(false);
    }
  };

  const handleEditCopy = () => {
    if (!result) return;
    onClose();
    onEditCopy({
      ...printer,
      name: result.name,
      uri: result.uri,
      info: result.description,
      location: result.location,
      is_shared: shared,
      is_default: false,
      queued_jobs_count: 0,
      alerts: undefined,
      diagnostic: undefined,
    });
  };

  const usesPort = USES_PORT.includes(address.protocol);
  const protocolHint = PROTOCOLS.find((p) => p.id === address.protocol)?.hint;
  const defaultPort = PROTOCOLS.find((p) => p.id === address.protocol)?.port;

  return (
    <DialogShell
      open={isOpen}
      onClose={closeUnlessBusy}
      variant="drawer"
      labelledBy={titleId}
      layerClassName="overflow-hidden"
      backdropClassName="bg-slate-900/60 backdrop-blur-xs"
      panelClassName={drawerPanelClass}
    >
        <div className={drawerHeaderClass}>
          <h2 id={titleId} className={titleClass}>
            Duplicate print queue
          </h2>
          <button
            type="button"
            onClick={closeUnlessBusy}
            disabled={loading}
            className={closeButtonClass}
            title="Close"
            aria-label="Close dialog"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {result ? (
          <>
            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              <div role="status" className="flex items-start gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-brand-600 dark:text-brand-400 shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <h3 className={`${headingClass} break-words`}>{result.description} is ready</h3>
                  <p className={`${hintClass} mt-0.5`}>
                    A copy of <span className="font-mono text-xs text-slate-700 dark:text-slate-200">{printer.name}</span>,
                    accepting jobs. The original wasn't changed.
                  </p>
                </div>
              </div>
              <dl className="grid grid-cols-[7rem_1fr] gap-y-1.5 pl-7.5 text-[13px]">
                <dt className="text-slate-500 dark:text-slate-400">Queue name</dt>
                <dd className="font-mono text-xs text-slate-700 dark:text-slate-200 self-center break-all">{result.name}</dd>
                <dt className="text-slate-500 dark:text-slate-400">Device URI</dt>
                <dd className="font-mono text-xs text-slate-700 dark:text-slate-200 self-center break-all">{result.uri}</dd>
                <dt className="text-slate-500 dark:text-slate-400">Driver</dt>
                <dd className="text-slate-900 dark:text-white break-words">{driverLabel}</dd>
                {result.location && (
                  <>
                    <dt className="text-slate-500 dark:text-slate-400">Location</dt>
                    <dd className="text-slate-900 dark:text-white break-words">{result.location}</dd>
                  </>
                )}
              </dl>
              {result.sharesName && (
                <p className={hintClass}>
                  Another queue shows the same name, so they look alike in print dialogs until you change one.
                </p>
              )}
              {result.warnings.length > 0 && (
                <div className="flex items-start gap-2 p-3 rounded-lg border border-amber-300 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 text-[13px] text-amber-900 dark:text-amber-200">
                  <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="font-semibold">
                      {result.warnings.length === 1
                        ? "One setting couldn't be copied exactly. Check it on the copy:"
                        : "Some settings couldn't be copied exactly. Check them on the copy:"}
                    </p>
                    <ul className="list-disc pl-4 mt-1 space-y-0.5 break-words">
                      {result.warnings.map((w) => (
                        <li key={w}>{w}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
              <div className="border-t border-slate-100 dark:border-slate-800 pt-5">
                <h3 className={headingClass}>Next: check the default options</h3>
                <p className={`${hintClass} mt-1`}>
                  They were copied from the original. Change any that should differ for this printer, such as the paper
                  tray or colour.
                </p>
              </div>
            </div>
            <div className={drawerFooterClass}>
              <button type="button" onClick={onClose} className={secondaryButtonClass}>
                Done
              </button>
              <button type="button" onClick={handleEditCopy} className={primaryButtonClass}>
                Check default options
              </button>
            </div>
          </>
        ) : (
          <form onSubmit={handleSubmit} autoComplete="off" className="flex-1 min-h-0 flex flex-col">
            <div className="flex-1 overflow-y-auto p-6 space-y-7">
              <p className={hintClass}>
                Copies <span className="font-semibold text-slate-900 dark:text-white">{printer.info || printer.name}</span>{' '}
                <span className="font-mono text-xs text-slate-700 dark:text-slate-200">{printer.name}</span> with its
                driver, default options and accessories. The original isn't changed.
              </p>

              {error && (
                <div
                  role="alert"
                  className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900/60 flex items-start gap-2.5"
                >
                  <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <p className="text-[13px] text-rose-800 dark:text-rose-300 leading-snug break-words">{error}</p>
                </div>
              )}

              {/* Print queue: what people see */}
              <section className="space-y-2.5" aria-labelledby="duplicate-queue-heading">
                <h3 id="duplicate-queue-heading" className={headingClass}>Print queue</h3>
                <div>
                  <label htmlFor="duplicate-description" className={labelClass}>
                    Name users see
                  </label>
                  <input
                    id="duplicate-description"
                    {...noAutofill}
                    aria-describedby={`duplicate-description-hint${sameName.length ? ' duplicate-same-name' : ''}`}
                    type="text"
                    value={description}
                    onChange={(e) => handleDescriptionChange(e.target.value)}
                    onFocus={(e) => {
                      if (!selectedOnceRef.current) {
                        selectedOnceRef.current = true;
                        e.currentTarget.select();
                      }
                    }}
                    className={inputClass}
                    autoFocus
                    required
                  />
                  <p id="duplicate-description-hint" className={`${hintClass} mt-1`}>
                    Shown in the print dialog. Spaces and any language are fine.
                  </p>
                  <SameNameWarning id="duplicate-same-name" matches={sameName} />
                </div>

                {showQueueNameField ? (
                  <div>
                    <label htmlFor="duplicate-name" className={labelClass}>
                      Queue name
                    </label>
                    <input
                      id="duplicate-name"
                      {...noAutofill}
                      aria-describedby="duplicate-name-hint"
                      aria-invalid={Boolean(clash)}
                      type="text"
                      value={name}
                      onChange={(e) => {
                        // While an input method is composing (Japanese, Chinese,
                        // Korean), cleaning up the text would break the
                        // composition. It is cleaned up when composing ends.
                        setName(composingRef.current ? e.target.value : sanitizeQueueName(e.target.value));
                        setQueueNameEdited(true);
                      }}
                      onCompositionStart={() => {
                        composingRef.current = true;
                      }}
                      onCompositionEnd={(e) => {
                        composingRef.current = false;
                        setName(sanitizeQueueName(e.currentTarget.value));
                      }}
                      className={`${inputClass} font-mono`}
                    />
                    <p
                      id="duplicate-name-hint"
                      className={`${hintClass} mt-1 ${clash ? 'text-rose-700 dark:text-rose-300' : ''}`}
                    >
                      {clash
                        ? `A queue named "${clash}" already exists. CUPS ignores upper and lower case in queue names.`
                        : needsQueueName
                          ? 'This name has no letters A–Z or digits to build a queue name from, so type one, such as OfficeLevel3.'
                          : 'Used by CUPS and print management software, and hard to change later. Letters and digits are safest.'}
                    </p>
                  </div>
                ) : (
                  <p className={hintClass}>
                    Queue name <span className="font-mono text-xs text-slate-700 dark:text-slate-200">{name}</span>
                    {' · '}
                    <button type="button" onClick={() => setEditingQueueName(true)} className={linkButtonClass}>
                      Edit
                    </button>
                  </p>
                )}

                <div>
                  <label htmlFor="duplicate-location" className={labelClass}>
                    Location <span className="font-normal text-slate-500 dark:text-slate-400">optional</span>
                  </label>
                  <input
                    id="duplicate-location"
                    {...noAutofill}
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    className={inputClass}
                  />
                </div>
              </section>

              {/* Printer: where the copy prints, and the driver it keeps */}
              <section className="space-y-2.5" aria-labelledby="duplicate-printer-heading">
                <h3 id="duplicate-printer-heading" className={headingClass}>Printer</h3>
                <div
                  className={`grid grid-cols-1 gap-3 ${usesPort ? 'sm:grid-cols-[1fr_9.5rem_5.5rem]' : 'sm:grid-cols-[1fr_9.5rem]'}`}
                >
                  {address.protocol !== 'custom' ? (
                    <div>
                      <label htmlFor="duplicate-host" className={labelClass}>
                        Address
                      </label>
                      <input
                        id="duplicate-host"
                        {...noAutofill}
                        aria-describedby="duplicate-address-hint"
                        type="text"
                        value={address.host}
                        onChange={(e) => updateAddress({ host: e.target.value })}
                        className={inputClass}
                        required
                      />
                    </div>
                  ) : (
                    <div>
                      <label htmlFor="duplicate-uri" className={labelClass}>
                        Device URI
                      </label>
                      <input
                        id="duplicate-uri"
                        {...noAutofill}
                        aria-describedby="duplicate-address-hint"
                        type="text"
                        value={address.customURI}
                        onChange={(e) => updateAddress({ customURI: e.target.value })}
                        className={`${inputClass} font-mono`}
                        required
                      />
                    </div>
                  )}
                  <div>
                    <label htmlFor="duplicate-protocol" className={labelClass}>
                      Protocol
                    </label>
                    <Select
                      id="duplicate-protocol"
                      value={address.protocol}
                      onChange={(e) => selectProtocol(e.target.value as ProtocolType)}
                      wrapperClassName="w-full"
                    >
                      {DUPLICATE_PROTOCOLS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </Select>
                  </div>
                  {usesPort && (
                    <div>
                      <label htmlFor="duplicate-port" className={labelClass}>
                        Port
                      </label>
                      <input
                        id="duplicate-port"
                        {...noAutofill}
                        type="text"
                        inputMode="numeric"
                        value={address.port}
                        onChange={(e) => updateAddress({ port: e.target.value })}
                        className={`${inputClass} font-mono`}
                      />
                    </div>
                  )}
                </div>
                <p id="duplicate-address-hint" className={hintClass}>
                  {addressChanged ? (
                    <>
                      Original <span className="font-mono text-xs text-slate-700 dark:text-slate-200 break-all">{printer.uri}</span>
                      {' · '}
                      <button type="button" onClick={useOriginalAddress} className={linkButtonClass}>
                        Use the original address
                      </button>
                    </>
                  ) : address.protocol === 'custom' ? (
                    "Same address as the original. Change it to point the copy at another printer of the same model. If the original's address has a password, type it in full: CUPS doesn't reveal it."
                  ) : (
                    <>
                      Same address as the original. Change it to point the copy at another printer of the same model.{' '}
                      {usesPort && !address.port.trim() ? `No port is given, so the usual ${defaultPort} is used.` : protocolHint}
                    </>
                  )}
                </p>
                {address.protocol !== 'custom' && uri && (
                  <p className={hintClass}>
                    Device URI <span className="font-mono text-xs text-slate-700 dark:text-slate-200 break-all">{uri}</span>
                  </p>
                )}

                <div className="pt-1.5">
                  <span className={labelClass}>Driver</span>
                  <div className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60">
                    <Copy className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">{driverLabel}</div>
                      {driverFile && (
                        <div className="font-mono text-xs text-slate-500 dark:text-slate-400 truncate">{driverFile}</div>
                      )}
                    </div>
                    <span className="text-[13px] text-slate-500 dark:text-slate-400">Copied</span>
                  </div>
                  <p className={`${hintClass} mt-1.5`}>
                    The copy keeps the original's driver, default options and installed accessories. To use another
                    driver, add a new queue instead.
                  </p>
                </div>
              </section>

              <div className="pt-5 border-t border-slate-100 dark:border-slate-800 space-y-3">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={shared}
                    onChange={(e) => setShared(e.target.checked)}
                    aria-describedby="duplicate-shared-hint"
                    className="rounded border-slate-300 text-brand-600 focus:ring-brand-600 w-4 h-4 mt-0.5 cursor-pointer"
                  />
                  <span>
                    <span className="block text-[13px] text-slate-700 dark:text-slate-300">Share on the network</span>
                    <span id="duplicate-shared-hint" className={`block ${hintClass} mt-0.5`}>
                      Starts as the original's setting ({printer.is_shared ? 'on' : 'off'}). Usually off when print management
                      software shares the printer instead.
                    </span>
                  </span>
                </label>
                <p className={hintClass}>
                  Not copied: print jobs and job history, default-printer status, and class membership.
                </p>
              </div>
            </div>

            <div className={drawerFooterClass}>
              <button type="button" onClick={closeUnlessBusy} disabled={loading} className={secondaryButtonClass}>
                Cancel
              </button>
              <button type="submit" disabled={loading || !trimmedName || !uri.trim()} className={primaryButtonClass}>
                {loading && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                <span>{loading ? 'Duplicating…' : 'Duplicate queue'}</span>
              </button>
            </div>
          </form>
        )}
    </DialogShell>
  );
};
