import React, { useState, useEffect, useId, useRef } from 'react';
import { X, Check, CheckCircle2, AlertTriangle, AlertCircle, Upload, Search, Loader2 } from 'lucide-react';
import type { Printer, DriverInfo, PPDValidationResult, AddPrinterParams } from '../types/cups';
import { api } from '../api/client';
import { DialogShell } from './DialogShell';
import { Select } from './Select';
import { PROTOCOLS, USES_PORT, buildDeviceURI, type ProtocolType } from '../utils/deviceUri';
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
import { deriveQueueName, queueNameProblem, queuesShowingName, sanitizeQueueName, uniqueQueueName } from '../utils/queueName';
import { SameNameWarning } from './SameNameWarning';

interface AddPrinterModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (printerName: string) => void;
  onConfigureCreated: (printer: Printer) => void;
  /** The queues that exist now, to keep the new queue name free and spot a shared shown name. */
  existingPrinters: Printer[];
}

/** The driver name CUPS uses for a driverless (IPP Everywhere) queue. */
const DRIVERLESS = 'everywhere';

export const AddPrinterModal: React.FC<AddPrinterModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  onConfigureCreated,
  existingPrinters,
}) => {
  // Connection. AppSocket is the default: it suits almost every network printer.
  const [protocol, setProtocol] = useState<ProtocolType>('socket');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('9100');
  const [queuePath, setQueuePath] = useState('ipp/print');
  const [customURI, setCustomURI] = useState('');

  // Queue details. The admin types the name users see (CUPS calls it the
  // description); the queue name is built from it until they edit it.
  const [description, setDescription] = useState('');
  const [name, setName] = useState('');
  const [queueNameEdited, setQueueNameEdited] = useState(false);
  const [editingQueueName, setEditingQueueName] = useState(false);
  const [location, setLocation] = useState('');
  const [shared, setShared] = useState(false); // Default to unshared

  // Driver / PPD State
  const [driverMode, setDriverMode] = useState<'catalog' | 'upload'>('catalog');
  const [drivers, setDrivers] = useState<DriverInfo[]>([]);
  const [driverSearch, setDriverSearch] = useState('');
  const [selectedDriver, setSelectedDriver] = useState<DriverInfo | null>(null);
  const [loadingDrivers, setLoadingDrivers] = useState(false);

  // Custom PPD Upload State
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [ppdValidation, setPpdValidation] = useState<PPDValidationResult | null>(null);
  const [validatingPPD, setValidatingPPD] = useState(false);

  // Creation State
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdPrinterName, setCreatedPrinterName] = useState<string | null>(null);
  const [createdDriverLabel, setCreatedDriverLabel] = useState('');
  const [createdSharesName, setCreatedSharesName] = useState(false);

  const composingRef = useRef(false);
  // Each driver search is numbered so a slow answer to an older search can't
  // replace the list for what was typed since.
  const driverSearchRef = useRef(0);
  const fileInputId = useId();
  const titleId = useId();

  // Reset state when modal opens
  useEffect(() => {
    if (isOpen) {
      setProtocol('socket');
      setHost('');
      setPort('9100');
      setQueuePath('ipp/print');
      setCustomURI('');
      setDescription('');
      setName('');
      setQueueNameEdited(false);
      setEditingQueueName(false);
      setLocation('');
      setShared(false);
      setDriverMode('catalog');
      setSelectedDriver(null);
      setUploadedFile(null);
      setPpdValidation(null);
      setError(null);
      setCreatedPrinterName(null);
      setCreatedDriverLabel('');
      setCreatedSharesName(false);
      setDriverSearch('');
      loadDrivers('');
    }
  }, [isOpen]);

  // Load driver catalog
  const loadDrivers = async (search: string) => {
    const request = ++driverSearchRef.current;
    setLoadingDrivers(true);
    try {
      const data = await api.getDrivers(search);
      // Nothing is picked for the admin: a guessed driver is rarely the right one.
      if (request === driverSearchRef.current) setDrivers(data);
    } catch (err) {
      console.error('Failed to load drivers:', err);
    } finally {
      if (request === driverSearchRef.current) setLoadingDrivers(false);
    }
  };

  // Escape, the backdrop and Cancel must not dismiss the drawer while the
  // queue is being created: the result or an error would never be shown.
  const closeUnlessBusy = () => {
    if (!submitting) onClose();
  };

  // The queue name follows the shown name until the admin edits it.
  const handleDescriptionChange = (val: string) => {
    setDescription(val);
    if (!queueNameEdited) {
      const derived = deriveQueueName(val);
      setName(derived ? uniqueQueueName(derived, existingPrinters.map((p) => p.name)) : '');
    }
  };

  const handleQueueNameChange = (val: string) => {
    setName(sanitizeQueueName(val));
    setQueueNameEdited(true);
  };

  const selectProtocol = (id: ProtocolType) => {
    const p = PROTOCOLS.find((x) => x.id === id);
    setProtocol(id);
    if (p?.port) setPort(p.port);
    if (p?.path) setQueuePath(p.path);
  };

  const computeURI = (): string => buildDeviceURI({ protocol, host, port, path: queuePath, customURI });

  // Handle custom PPD file selection
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadedFile(file);
    setValidatingPPD(true);
    setPpdValidation(null);
    setError(null);

    try {
      const result = await api.validatePPD(file);
      setPpdValidation(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to validate PPD file';
      setError(msg);
    } finally {
      setValidatingPPD(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!description.trim()) {
      setError('Enter a name.');
      return;
    }
    const finalName = name.trim();
    const nameProblem = queueNameProblem(finalName);
    if (nameProblem) {
      setError(nameProblem);
      setEditingQueueName(true);
      return;
    }

    const finalURI = computeURI();
    if (!finalURI) {
      setError(protocol === 'custom' ? 'Enter a device URI.' : 'Enter the printer\'s address.');
      return;
    }

    const driverless = protocol === 'everywhere';
    if (!driverless && driverMode === 'upload' && (!ppdValidation || !ppdValidation.valid)) {
      setError('Upload a PPD file that passes the check.');
      return;
    }
    if (!driverless && driverMode === 'catalog' && !selectedDriver) {
      setError('Choose a driver.');
      return;
    }

    setSubmitting(true);
    try {
      const params: AddPrinterParams = {
        name: finalName,
        description: description.trim() || finalName,
        uri: finalURI,
        location: location.trim(),
        shared: shared,
        model: driverless ? DRIVERLESS : driverMode === 'catalog' && selectedDriver ? selectedDriver.name : undefined,
        make: !driverless && driverMode === 'catalog' && selectedDriver ? selectedDriver.make : undefined,
      };

      await api.addPrinter(params, !driverless && driverMode === 'upload' && uploadedFile ? uploadedFile : undefined);
      setCreatedDriverLabel(
        driverless ? 'Driverless (from the printer)' : driverMode === 'upload' ? uploadedFile?.name ?? '' : selectedDriver?.model ?? '',
      );
      setCreatedSharesName(queuesShowingName(description, existingPrinters).length > 0);
      setCreatedPrinterName(finalName);
      onSuccess(finalName);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create printer queue';
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenConfigForCreated = () => {
    if (!createdPrinterName) return;
    const dummyPrinter: Printer = {
      name: createdPrinterName,
      uri: computeURI(),
      info: description.trim() || createdPrinterName,
      location: location,
      state: 'idle',
      state_message: 'Ready to print',
      is_default: false,
      is_shared: shared,
      is_class: false,
      accepting_jobs: true,
      queued_jobs_count: 0,
    };
    onClose();
    onConfigureCreated(dummyPrinter);
  };

  const driverless = protocol === 'everywhere';
  const usesPort = USES_PORT.includes(protocol);
  const protocolHint = PROTOCOLS.find((p) => p.id === protocol)?.hint;
  const uri = computeURI();
  // Driverless is chosen with the protocol, so it isn't offered again as a driver.
  const listedDrivers = drivers.filter((d) => d.name !== DRIVERLESS);
  // A shown name with no letters A-Z or digits gives no queue name, so the
  // field to type one opens by itself.
  const needsQueueName = description.trim() !== '' && name === '';
  const showQueueNameField = editingQueueName || needsQueueName;
  const sameName = queuesShowingName(description, existingPrinters);
  const hasDriver = driverless || (driverMode === 'catalog' ? selectedDriver !== null : ppdValidation?.valid === true);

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
            Add print queue
          </h2>
          <button
            type="button"
            onClick={closeUnlessBusy}
            disabled={submitting}
            className={closeButtonClass}
            title="Close"
            aria-label="Close dialog"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {createdPrinterName ? (
          <>
            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              <div role="status" className="flex items-start gap-2.5">
                <CheckCircle2 className="w-5 h-5 text-brand-600 dark:text-brand-400 shrink-0" aria-hidden="true" />
                <div>
                  <h3 className={headingClass}>{description.trim() || createdPrinterName} is ready</h3>
                  <p className={`${hintClass} mt-0.5`}>The queue is set up in CUPS and accepting jobs.</p>
                </div>
              </div>
              <dl className="grid grid-cols-[7rem_1fr] gap-y-1.5 pl-7.5 text-[13px]">
                <dt className="text-slate-500 dark:text-slate-400">Queue name</dt>
                <dd className="font-mono text-xs text-slate-700 dark:text-slate-200 self-center">{createdPrinterName}</dd>
                <dt className="text-slate-500 dark:text-slate-400">Device URI</dt>
                <dd className="font-mono text-xs text-slate-700 dark:text-slate-200 self-center break-all">{uri}</dd>
                <dt className="text-slate-500 dark:text-slate-400">Driver</dt>
                <dd className="text-slate-900 dark:text-white">{createdDriverLabel}</dd>
                {location.trim() && (
                  <>
                    <dt className="text-slate-500 dark:text-slate-400">Location</dt>
                    <dd className="text-slate-900 dark:text-white">{location.trim()}</dd>
                  </>
                )}
              </dl>
              {createdSharesName && (
                <p className={hintClass}>
                  Another queue shows the same name, so they look alike in print dialogs until you change one.
                </p>
              )}
              <div className="border-t border-slate-100 dark:border-slate-800 pt-5">
                <h3 className={headingClass}>Next: default options</h3>
                <p className={`${hintClass} mt-1`}>
                  Set two-sided printing, paper size and colour now, so every job starts from them, and they go with the queue when it's copied to other Macs.
                </p>
              </div>
            </div>
            <div className={drawerFooterClass}>
              <button type="button" onClick={onClose} className={secondaryButtonClass}>
                Done
              </button>
              <button type="button" onClick={handleOpenConfigForCreated} className={primaryButtonClass}>
                Set default options
              </button>
            </div>
          </>
        ) : (
          <form onSubmit={handleSubmit} autoComplete="off" className="flex-1 min-h-0 flex flex-col">
            <div className="flex-1 overflow-y-auto p-6 space-y-7">
              {error && (
                <div
                  role="alert"
                  className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900/60 flex items-start gap-2.5"
                >
                  <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <p className="text-[13px] text-rose-800 dark:text-rose-300 leading-snug">{error}</p>
                </div>
              )}

              {/* Print queue: what people see */}
              <section className="space-y-2.5" aria-labelledby="add-printer-queue-heading">
                <h3 id="add-printer-queue-heading" className={headingClass}>Print queue</h3>
                <div>
                  <label htmlFor="add-printer-description" className={labelClass}>
                    Name users see
                  </label>
                  <input
                    id="add-printer-description"
                    {...noAutofill}
                    aria-describedby={`add-printer-description-hint${sameName.length ? ' add-printer-same-name' : ''}`}
                    type="text"
                    value={description}
                    onChange={(e) => handleDescriptionChange(e.target.value)}
                    className={inputClass}
                    autoFocus
                    required
                  />
                  <p id="add-printer-description-hint" className={`${hintClass} mt-1`}>
                    Shown in the print dialog, such as Office LaserJet 2. Spaces and any language are fine.
                  </p>
                  <SameNameWarning id="add-printer-same-name" matches={sameName} />
                </div>

                {showQueueNameField ? (
                  <div>
                    <label htmlFor="add-printer-name" className={labelClass}>
                      Queue name
                    </label>
                    <input
                      id="add-printer-name"
                      {...noAutofill}
                      aria-describedby="add-printer-name-hint"
                      type="text"
                      value={name}
                      onChange={(e) => {
                        // While an input method is composing (Japanese, Chinese,
                        // Korean), cleaning up the text would break the
                        // composition. It is cleaned up when composing ends.
                        if (composingRef.current) {
                          setName(e.target.value);
                          setQueueNameEdited(true);
                        } else {
                          handleQueueNameChange(e.target.value);
                        }
                      }}
                      onCompositionStart={() => {
                        composingRef.current = true;
                      }}
                      onCompositionEnd={(e) => {
                        composingRef.current = false;
                        handleQueueNameChange(e.currentTarget.value);
                      }}
                      className={`${inputClass} font-mono`}
                    />
                    <p id="add-printer-name-hint" className={`${hintClass} mt-1`}>
                      {needsQueueName
                        ? 'This name has no letters A–Z or digits to build a queue name from, so type one, such as TokyoOffice.'
                        : 'Used by CUPS and print management software, and hard to change later. Letters and digits are safest.'}
                    </p>
                  </div>
                ) : (
                  name && (
                    <p className={hintClass}>
                      Queue name <span className="font-mono text-xs text-slate-700 dark:text-slate-200">{name}</span>
                      {' · '}
                      <button type="button" onClick={() => setEditingQueueName(true)} className={linkButtonClass}>
                        Edit
                      </button>
                    </p>
                  )
                )}

                <div>
                  <label htmlFor="add-printer-location" className={labelClass}>
                    Location <span className="font-normal text-slate-500 dark:text-slate-400">optional</span>
                  </label>
                  <input
                    id="add-printer-location"
                    {...noAutofill}
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    className={inputClass}
                  />
                </div>
              </section>

              {/* Printer: how to reach it and which driver */}
              <section className="space-y-2.5" aria-labelledby="add-printer-printer-heading">
                <h3 id="add-printer-printer-heading" className={headingClass}>Printer</h3>
                <div
                  className={`grid grid-cols-1 gap-3 ${usesPort ? 'sm:grid-cols-[1fr_9.5rem_5.5rem]' : 'sm:grid-cols-[1fr_9.5rem]'}`}
                >
                  {protocol !== 'custom' ? (
                    <div>
                      <label htmlFor="add-printer-host" className={labelClass}>
                        Address
                      </label>
                      <input
                        id="add-printer-host"
                        {...noAutofill}
                        aria-describedby="add-printer-connection-hint"
                        type="text"
                        value={host}
                        onChange={(e) => setHost(e.target.value)}
                        className={inputClass}
                        required
                      />
                    </div>
                  ) : (
                    <div>
                      <label htmlFor="add-printer-custom-uri" className={labelClass}>
                        Device URI
                      </label>
                      <input
                        id="add-printer-custom-uri"
                        {...noAutofill}
                        aria-describedby="add-printer-connection-hint"
                        type="text"
                        value={customURI}
                        onChange={(e) => setCustomURI(e.target.value)}
                        className={`${inputClass} font-mono`}
                        required
                      />
                    </div>
                  )}
                  <div>
                    <label htmlFor="add-printer-protocol" className={labelClass}>
                      Protocol
                    </label>
                    <Select
                      id="add-printer-protocol"
                      value={protocol}
                      onChange={(e) => selectProtocol(e.target.value as ProtocolType)}
                      wrapperClassName="w-full"
                    >
                      {PROTOCOLS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </Select>
                  </div>
                  {usesPort && (
                    <div>
                      <label htmlFor="add-printer-port" className={labelClass}>
                        Port
                      </label>
                      <input
                        id="add-printer-port"
                        {...noAutofill}
                        type="text"
                        inputMode="numeric"
                        value={port}
                        onChange={(e) => setPort(e.target.value)}
                        className={`${inputClass} font-mono`}
                      />
                    </div>
                  )}
                </div>
                <p id="add-printer-connection-hint" className={hintClass}>
                  {protocol === 'custom' ? (
                    <>
                      {protocolHint} For a queue that discards every job, enter <code className="font-mono text-xs">file:/dev/null</code>.
                    </>
                  ) : (
                    <>IP address or hostname, such as 192.168.1.150 or printer.example.com. {protocolHint}</>
                  )}
                </p>
                {protocol !== 'custom' && uri && (
                  <p className={hintClass}>
                    Device URI <span className="font-mono text-xs text-slate-700 dark:text-slate-200 break-all">{uri}</span>
                  </p>
                )}

                {driverless ? (
                  <div className="pt-1.5">
                    <span className={labelClass}>Driver</span>
                    <div className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700">
                      <Check className="w-4 h-4 text-brand-600 dark:text-brand-400 shrink-0" aria-hidden="true" />
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900 dark:text-white">Driverless (from the printer)</div>
                        <div className="font-mono text-xs text-slate-500 dark:text-slate-400">{DRIVERLESS}</div>
                      </div>
                    </div>
                    <p className={`${hintClass} mt-1.5`}>
                      Some finishing options, such as stapling, may be missing. To pick a driver, choose AppSocket or IPP instead.
                    </p>
                  </div>
                ) : (
                  <div className="pt-1.5 space-y-2">
                    <div className="flex items-baseline justify-between">
                      {driverMode === 'catalog' ? (
                        <label htmlFor="add-printer-driver-search" className={`${labelClass} mb-0`}>
                          Driver
                        </label>
                      ) : (
                        <span className={`${labelClass} mb-0`}>Driver</span>
                      )}
                      <button
                        type="button"
                        onClick={() => setDriverMode(driverMode === 'catalog' ? 'upload' : 'catalog')}
                        className={linkButtonClass}
                      >
                        {driverMode === 'catalog' ? 'Upload a PPD instead' : 'Choose an installed driver instead'}
                      </button>
                    </div>

                    {driverMode === 'catalog' ? (
                      <>
                        <div className="relative">
                          <Search className="w-4 h-4 text-slate-500 dark:text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                          <input
                            id="add-printer-driver-search"
                            {...noAutofill}
                            type="text"
                            value={driverSearch}
                            onChange={(e) => {
                              setDriverSearch(e.target.value);
                              loadDrivers(e.target.value);
                            }}
                            placeholder="Search by make, model or file name"
                            className={`${inputClass} pl-8`}
                          />
                        </div>

                        <div className="max-h-60 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-800">
                          {loadingDrivers ? (
                            <div className="p-4 text-[13px] text-slate-500 dark:text-slate-400 flex items-center justify-center gap-2">
                              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                              <span>Searching drivers…</span>
                            </div>
                          ) : listedDrivers.length === 0 ? (
                            <div className="p-4 text-center text-[13px] text-slate-500 dark:text-slate-400">No drivers match.</div>
                          ) : (
                            listedDrivers.map((d) => {
                              const isSelected = selectedDriver?.name === d.name;
                              return (
                                <button
                                  key={d.name}
                                  type="button"
                                  aria-pressed={isSelected}
                                  onClick={() => setSelectedDriver(d)}
                                  className={`w-full text-left px-3 py-2 flex items-center justify-between gap-3 text-[13px] transition cursor-pointer ${
                                    isSelected ? 'bg-slate-50 dark:bg-slate-800/60' : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <div className={`truncate text-slate-900 dark:text-white ${isSelected ? 'font-semibold' : ''}`}>
                                      {d.model}
                                    </div>
                                    <div className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">{d.name}</div>
                                  </div>
                                  <div className="shrink-0 flex items-center gap-3">
                                    {d.arch_readiness.status === 'rosetta_dependent' && (
                                      <span className="inline-flex items-center gap-1 text-amber-800 dark:text-amber-300">
                                        <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                                        Intel only
                                      </span>
                                    )}
                                    {isSelected && <Check className="w-4 h-4 text-brand-600 dark:text-brand-400" aria-label="Selected" />}
                                  </div>
                                </button>
                              );
                            })
                          )}
                        </div>
                        {!loadingDrivers && (
                          <p className={hintClass}>
                            {selectedDriver ? (
                              <>
                                Using <span className="font-semibold text-slate-900 dark:text-white">{selectedDriver.model}</span>
                              </>
                            ) : (
                              `No driver chosen yet. Search for this printer's model, then pick it.${
                                listedDrivers.length > 0
                                  ? ` ${listedDrivers.length} ${listedDrivers.length === 1 ? 'driver' : 'drivers'}${driverSearch ? ' match' : ' installed'}.`
                                  : ''
                              }`
                            )}
                          </p>
                        )}
                      </>
                    ) : (
                      <div className="space-y-3">
                        <label
                          htmlFor={fileInputId}
                          className="border border-dashed border-slate-300 dark:border-slate-700 hover:border-brand-600 rounded-lg p-5 text-center flex flex-col items-center justify-center cursor-pointer transition"
                        >
                          <input
                            id={fileInputId}
                            type="file"
                            accept=".ppd,.ppd.gz,.gz"
                            onChange={handleFileChange}
                            className="sr-only"
                          />
                          <Upload className="w-5 h-5 text-slate-500 dark:text-slate-400 mb-1.5" aria-hidden="true" />
                          <p className="text-[13px] font-semibold text-slate-800 dark:text-slate-200">
                            {uploadedFile ? uploadedFile.name : 'Choose a PPD file (.ppd or .ppd.gz)'}
                          </p>
                          <p className={`${hintClass} mt-0.5`}>Checked that it's a readable PPD with no unsafe commands</p>
                        </label>
                        {validatingPPD && (
                          <div className="p-3 text-center text-[13px] text-slate-500 dark:text-slate-400 flex items-center justify-center space-x-2">
                            <Loader2 className="w-4 h-4 animate-spin text-brand-600" aria-hidden="true" />
                            <span>Checking the PPD…</span>
                          </div>
                        )}

                        {ppdValidation && (
                          <div
                            role={ppdValidation.valid ? 'status' : 'alert'}
                            className={`p-3 rounded-lg border text-[13px] space-y-1.5 ${
                              ppdValidation.valid
                                ? 'bg-brand-50 dark:bg-brand-950/40 border-brand-200 dark:border-brand-800 text-brand-900 dark:text-brand-200'
                                : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
                            }`}
                          >
                            <div className="flex items-center space-x-2 font-semibold">
                              {ppdValidation.valid ? (
                                <>
                                  <CheckCircle2 className="w-4 h-4 text-brand-600 dark:text-brand-400" aria-hidden="true" />
                                  <span>Valid PPD: {ppdValidation.model}</span>
                                </>
                              ) : (
                                <>
                                  <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400" aria-hidden="true" />
                                  <span>PPD Validation Failed</span>
                                </>
                              )}
                            </div>

                            {ppdValidation.errors && ppdValidation.errors.length > 0 && (
                              <div className="text-xs text-rose-700 dark:text-rose-300 font-mono space-y-1">
                                {ppdValidation.errors.map((e, idx) => (
                                  <p key={idx}>• {e}</p>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </section>

              <label className="flex items-start gap-2 pt-5 border-t border-slate-100 dark:border-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={shared}
                  onChange={(e) => setShared(e.target.checked)}
                  aria-describedby="add-printer-shared-hint"
                  className="rounded border-slate-300 text-brand-600 focus:ring-brand-600 w-4 h-4 mt-0.5 cursor-pointer"
                />
                <span>
                  <span className="block text-[13px] text-slate-700 dark:text-slate-300">Share on the network</span>
                  <span id="add-printer-shared-hint" className={`block ${hintClass} mt-0.5`}>
                    Other computers can find and print to this queue. Usually off when print management software shares the printer instead.
                  </span>
                </span>
              </label>
            </div>

            <div className={drawerFooterClass}>
              <button type="button" onClick={closeUnlessBusy} disabled={submitting} className={secondaryButtonClass}>
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || !name || !uri || !hasDriver}
                className={primaryButtonClass}
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
                <span>{submitting ? 'Creating…' : 'Create queue'}</span>
              </button>
            </div>
          </form>
        )}
    </DialogShell>
  );
};
