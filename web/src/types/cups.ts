export interface Printer {
  name: string;
  uri: string;
  info: string;
  location: string;
  state: 'idle' | 'printing' | 'stopped' | 'error' | string;
  state_message: string;
  is_default: boolean;
  is_shared: boolean;
  is_class: boolean;
  accepting_jobs: boolean;
  queued_jobs_count: number;
  alerts?: string[];
  arch_readiness?: ArchReadiness;
  diagnostic?: DiagnosticInfo;
}

export interface DiagnosticInfo {
  code: string;
  title: string;
  explanation: string;
  remedies: string[];
  severity: 'error' | 'warning' | 'info';
}

export interface LogEntry {
  timestamp: string;
  raw_date: string;
  level: 'error' | 'warn' | 'info' | 'debug' | string;
  message: string;
  printer?: string;
  job_id?: string;
  diagnostic?: DiagnosticInfo;
}

export interface LogCategory {
  code: string;
  title: string;
  /** The cause's own rating, whatever level CUPS logged its lines at. */
  severity: 'error' | 'warning';
  count: number;
  /** The level CUPS logged most of its lines at, grouped as the level counts are. */
  level: 'error' | 'warn' | 'info' | 'other';
}

/**
 * Counts over the whole period, whatever the level filter or line limit; only
 * `categories` follows the level filter.
 */
export interface LogSummary {
  /** Every entry in the period, at any level. */
  total: number;
  errors: number;
  warnings: number;
  info: number;
  debug: number;
  categories: LogCategory[];
  hours: number;
  since: string;
  /** Set when the log starts after `since`: CUPS discarded anything older. */
  log_starts_at?: string;
  /** The read limit was reached before `since`, so the counts are a minimum. */
  truncated: boolean;
}

/** A run of entries that repeat the same message, shown as one row. */
export interface LogRow {
  /** Names the row from one request to the next, to ask for its details. */
  id: string;
  /** Names the kind of the row's lines, to hide them (LogsQuery.hide). */
  kind: string;
  /** The newest entry of the run. */
  entry: LogEntry;
  /** 1 for an entry that doesn't repeat. */
  count: number;
  /** When the oldest entry of the run was logged, as CUPS wrote it. */
  first_raw_date: string;
  /** The queues the run names, in its order, up to 20; printer_count counts them all. */
  printers?: string[];
  printer_count?: number;
  /**
   * When the row's entries differ in their connection, printer or job: the
   * message with those parts as placeholders, such as "‹printer›".
   */
  pattern?: string;
  /** How many jobs the row's entries name. */
  job_count?: number;
  /** When grouped by kind: how many runs the entries make, so how often it came back. */
  bursts?: number;
}

/** Entries logged per stretch of time: bar i covers step_seconds from start + i × step_seconds. */
export interface LogVolume {
  start: string;
  step_seconds: number;
  errors: number[];
  warnings: number[];
  /** Info and debug entries. */
  other: number[];
}

/** How many of a row's entries name one printer or job. */
export interface LogValueCount {
  value: string;
  count: number;
}

/** What is behind one row of the logs list. */
export interface LogRowDetail {
  id: string;
  count: number;
  /** The row's entries, oldest first: all, or the oldest and newest with `omitted` left out between. */
  lines: LogEntry[];
  omitted?: number;
  /** Entries per printer and job, most first, the top 20; the *_count fields count them all. */
  printers: LogValueCount[];
  printer_count: number;
  jobs: LogValueCount[];
  job_count: number;
  /** The log lines just before the row's first one, at every level and for every printer, repeats folded. */
  before: LogRow[];
}

export interface LogsResponse {
  /** Newest entries in the period matching the level, up to the line limit; empty when grouped. */
  entries: LogEntry[];
  /** How many entries in the period match the level. */
  matched: number;
  /** When grouped: the newest rows, up to the line limit, oldest first. */
  rows?: LogRow[];
  /** When grouped: how many rows the matching entries make. */
  matched_rows?: number;
  /** How many matching entries the hidden kinds left out. */
  hidden?: number;
  /** When grouped: the matching entries over time, by level, hidden kinds left out. */
  volume?: LogVolume;
  /** When a row's details were asked for (LogsQuery.row). */
  detail?: LogRowDetail;
  summary: LogSummary;
  /** cupsd's LogLevel, which decides what reaches the log. Missing if unknown. */
  log_level?: string;
}

export interface LaunchAgentStatus {
  supported: boolean;
  installed: boolean;
  running: boolean;
  plist_path: string;
  executable: string;
  status_detail: string;
}

export interface ArchReadiness {
  status: 'universal' | 'native_arm64' | 'rosetta_dependent' | 'driverless' | 'missing_binary' | string;
  label: string;
  driver_model?: string;
  ppd_path?: string;
  rosetta_required: boolean;
  binary_count: number;
}

export interface Job {
  id: string;
  printer: string;
  title: string;
  user: string;
  state: 'pending' | 'processing' | 'held' | 'completed' | 'cancelled' | string;
  state_reason?: string;
  size_bytes: number;
  submitted_at: string;
  raw_date: string;
  is_stuck: boolean;
  diagnostic?: DiagnosticInfo;
}

export interface SystemStatus {
  daemon_running: boolean;
  cups_version: string;
  web_interface_enabled: boolean;
  default_printer: string;
  server_time: string;
  printers_count: number;
  active_jobs_count: number;
  server_address: string;
  /** The macOS version, such as "15.2"; absent on other systems. */
  os_version?: string;
  /** This app's version, such as "0.2.0". */
  app_version?: string;
}

export interface OptionChoice {
  name: string;
  label: string;
  is_default: boolean;
}

export interface PrinterOption {
  key: string;
  display_name: string;
  default_value: string;
  current_value: string;
  /** The *Default line in the queue's driver file: what a copy of the queue starts from. */
  driver_default?: string;
  choices: OptionChoice[];
  group: 'general' | 'accessories' | string;
}

export interface PrinterOptionsResponse {
  printer_name: string;
  general: PrinterOption[];
  accessories: PrinterOption[];
}

/** A driver's options read before a swap; readable is false for a driverless driver. */
export interface DriverOptionsResponse {
  readable: boolean;
  options?: PrinterOptionsResponse;
}

export type AccessorySource = 'manual' | 'detected' | 'driver_default' | 'unknown';

export interface AccessoryOverride {
  queue: string;
  option: string;
  value: string;
  previous_value: string;
  set_by: string;
  set_at: string;
}

export interface AccessoryOption {
  key: string;
  label: string;
  choices: OptionChoice[];
  value: string;
  driver_default: string;
  source: AccessorySource;
  override?: AccessoryOverride;
  override_replaced: boolean;
}

export interface AccessoryReport {
  printer_name: string;
  available: boolean;
  unavailable_reason?: 'no_ppd' | 'driverless' | 'no_installable_options' | string;
  is_admin: boolean;
  driver_model: string;
  driver_ppd?: string;
  driver_defaults_known: boolean;
  device_uri: string;
  direct_connection: boolean;
  connection_note: string;
  has_overrides: boolean;
  options: AccessoryOption[];
  // The app's notes file can't be used; values still come from CUPS, changes are refused.
  history_error?: string;
  // Notes recorded for an earlier queue with the same name, now ignored.
  ignored_notes?: number;
  // CUPS was changed but the notes couldn't be saved.
  warning?: string;
}

export interface AccessorySuggestion {
  key: string;
  label: string;
  value: string;
  evidence: string;
}

export interface AccessorySuggestions {
  printer_name: string;
  queried: boolean;
  note?: string;
  suggestions: AccessorySuggestion[];
}

export interface BinaryInfo {
  path: string;
  name: string;
  type: string;
  exists: boolean;
  size_bytes: number;
  slices: string[];
  is_universal: boolean;
  is_native_apple: boolean;
  rosetta_required: boolean;
  recommendation: string;
}

export interface ArchAuditResult {
  printer_name: string;
  ppd_path: string;
  driver_model: string;
  status: 'universal' | 'native_arm64' | 'rosetta_dependent' | 'driverless' | 'missing_binary' | string;
  label: string;
  rosetta_required: boolean;
  binaries: BinaryInfo[];
  migration_advice: string;
}

export interface FleetAuditSummary {
  total_queues: number;
  universal_queues: number;
  rosetta_queues: number;
  driverless_queues: number;
  broken_queues: number;
}

export interface AddPrinterParams {
  name: string;
  description: string;
  uri: string;
  location?: string;
  shared?: boolean;
  make?: string;
  model?: string;
  ppd_path?: string;
}

export interface ModifyPrinterParams {
  description: string;
  uri: string;
  location?: string;
  shared?: boolean;
}

export interface DriverInfo {
  name: string;
  make: string;
  model: string;
}

export interface PPDValidationResult {
  valid: boolean;
  model: string;
  warnings: string[];
  errors: string[];
}

export interface ServerSettings {
  share_printers: boolean;
  remote_printers: boolean;
  /**
   * cupsd's LogLevel ("warn", "info", "debug"...). Missing when unknown.
   * Leave it out of an update to keep the current level.
   */
  log_level?: string;
}

