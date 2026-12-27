package cups

import "time"

// Printer represents a configured CUPS printer or class.
type Printer struct {
	Name            string   `json:"name"`
	URI             string   `json:"uri"`
	Info            string   `json:"info"`
	Location        string   `json:"location"`
	State           string   `json:"state"` // "idle", "printing", "stopped", "error", "unknown"
	StateMessage    string   `json:"state_message"`
	IsDefault       bool     `json:"is_default"`
	IsShared        bool     `json:"is_shared"`
	IsClass         bool            `json:"is_class"`
	AcceptingJobs   bool            `json:"accepting_jobs"`
	QueuedJobsCount int             `json:"queued_jobs_count"`
	Alerts          []string        `json:"alerts,omitempty"`
	ArchReadiness   *ArchReadiness  `json:"arch_readiness,omitempty"`
	Diagnostic      *DiagnosticInfo `json:"diagnostic,omitempty"`
}

// DiagnosticInfo provides plain-English translation and actionable remedies for CUPS errors.
type DiagnosticInfo struct {
	Code        string   `json:"code"`
	Title       string   `json:"title"`
	Explanation string   `json:"explanation"`
	Remedies    []string `json:"remedies"`
	Severity    string   `json:"severity"` // "error", "warning", "info"
}

// LogEntry represents a structured, parsed line from CUPS error_log or access_log.
type LogEntry struct {
	Timestamp  time.Time       `json:"timestamp"`
	RawDate    string          `json:"raw_date"`
	Level      string          `json:"level"` // "error", "warn", "info", "debug"
	Message    string          `json:"message"`
	Printer    string          `json:"printer,omitempty"`
	JobID      string          `json:"job_id,omitempty"`
	Diagnostic *DiagnosticInfo `json:"diagnostic,omitempty"`

	// repeatKey is what repeats of this entry share; see logRepeatKey. It is
	// worked out once, when the log file is parsed.
	repeatKey string
	// patternKey is what all entries of its kind share; see logPatternKey.
	patternKey string
}

// LogRow is one row of the logs list: a run of entries that repeat the same
// message (see logRepeatKey), or with LogQuery.ByKind every entry of one kind
// (see logPatternKey).
type LogRow struct {
	// ID names the row from one request to the next, for asking for its
	// details (LogQuery.Row).
	ID string `json:"id"`
	// Kind names the kind of the row's entries (the ID of its Summary row),
	// for hiding it (LogQuery.Hide).
	Kind string `json:"kind"`
	// Entry is the newest entry of the run.
	Entry LogEntry `json:"entry"`
	// Count is how many entries the row holds; 1 for an entry that doesn't repeat.
	Count int `json:"count"`
	// FirstRawDate is the time of the oldest entry, as CUPS wrote it.
	FirstRawDate string `json:"first_raw_date"`
	// Printers are the queues the run names, each once, in the order it
	// reached them, at most maxRowPrinters of them; PrinterCount counts them all.
	Printers     []string `json:"printers,omitempty"`
	PrinterCount int      `json:"printer_count,omitempty"`
	// Pattern, when the row's entries differ in their connection, printer or
	// job, is the message with those parts as placeholders ("‹n›",
	// "‹printer›"); Entry.Message is then only the newest of them.
	Pattern string `json:"pattern,omitempty"`
	// JobCount is how many jobs the row's entries name.
	JobCount int `json:"job_count,omitempty"`
	// Bursts, with ByKind, is how many times the row's entries came back
	// after more than burstGap without one.
	Bursts int `json:"bursts,omitempty"`

	// members are the indexes of the row's entries in the list grouped.
	members []int
}

// LogVolume counts log entries per stretch of time: bar i covers
// StepSeconds from Start + i*StepSeconds.
type LogVolume struct {
	Start       time.Time `json:"start"`
	StepSeconds int       `json:"step_seconds"`
	Errors      []int     `json:"errors"`
	Warnings    []int     `json:"warnings"`
	// Other counts info and debug entries.
	Other []int `json:"other"`
}

// LogValueCount is how many of a row's entries name one printer or job.
type LogValueCount struct {
	Value string `json:"value"`
	Count int    `json:"count"`
}

// LogRowDetail is what is behind one row of the logs list.
type LogRowDetail struct {
	ID    string `json:"id"`
	Count int    `json:"count"`
	// Lines are the row's entries, oldest first: all of them, or the oldest
	// and newest maxDetailLines/2 with Omitted left out between them.
	Lines   []LogEntry `json:"lines"`
	Omitted int        `json:"omitted,omitempty"`
	// Printers and Jobs count the row's entries per queue and job, most
	// first, the top maxDetailValues; PrinterCount and JobCount count them all.
	Printers     []LogValueCount `json:"printers"`
	PrinterCount int             `json:"printer_count"`
	Jobs         []LogValueCount `json:"jobs"`
	JobCount     int             `json:"job_count"`
	// Before are the log lines just before the row's first one, at every
	// level and for every printer, whatever the page's filters, with repeats
	// folded into rows, oldest first.
	Before []LogRow `json:"before"`
}

// LogCategory counts the log entries with one kind of diagnosed root cause.
type LogCategory struct {
	Code     string `json:"code"`
	Title    string `json:"title"`
	Severity string `json:"severity"` // "error" or "warning": the cause's own rating
	Count    int    `json:"count"`
	// Level is the level CUPS logged most of this cause's lines at: "error",
	// "warn", "info" or "other", the same groups as the level counts, so the
	// page colours a cause like the lines it counts.
	Level string `json:"level"`
}

// LogSummary counts errors, warnings and info over the whole period,
// independent of the level filter and line limit of the listing. Categories,
// the root causes, count only the lines at the level filter's level.
type LogSummary struct {
	Total      int           `json:"total"` // every entry in the period
	Errors     int           `json:"errors"`
	Warnings   int           `json:"warnings"`
	Info       int           `json:"info"`
	Debug      int           `json:"debug"`
	Categories []LogCategory `json:"categories"`
	Hours      int           `json:"hours"`
	Since      time.Time     `json:"since"`
	// LogStartsAt is set when the oldest log entry is newer than Since: CUPS
	// has rotated away anything older, so the counts cover less time.
	LogStartsAt *time.Time `json:"log_starts_at,omitempty"`
	// Truncated means the read limit was reached before Since, so the counts
	// are a minimum.
	Truncated bool `json:"truncated"`
}

// MaxLogLines is the most entries, or rows when grouping, one LogQuery
// lists: enough for nearly all of the 2 MB of log CUPS keeps, so the logs
// page can copy or download it.
const MaxLogLines = 10000

// LogQuery selects which log entries the logs page lists. The period, printer
// and job set the scope that the summary counts; level, search and cause only
// filter the listing.
type LogQuery struct {
	Lines int    // newest entries to list, 1 to MaxLogLines
	Level string // "all", "error", "warn", "problems", "info" or "debug"
	Hours int    // the period: entries from the last Hours hours
	// Printer, if set, keeps entries of this queue (case ignored, as CUPS does),
	// including the lines of its jobs.
	Printer string
	// Job, if set, keeps entries of this job ID.
	Job string
	// Search, if set, keeps entries whose message, printer, job, or diagnosis
	// contains it, ignoring case.
	Search string
	// Cause, if set, keeps entries diagnosed with this root-cause code.
	Cause string
	// Group lists rows of repeated entries instead of entries, and Lines then
	// counts rows, so a burst of one message can't fill the list.
	Group bool
	// ByKind, when grouping, folds every entry of one kind into one row,
	// whatever its job or wherever it is in the period, not just runs.
	ByKind bool
	// From and To, when set, narrow the period to the entries at or after
	// From and before To, as a click on the volume chart does.
	From, To time.Time
	// Hide lists kinds (LogRow.Kind) to leave out of the list and the volume
	// chart; the counts still include them.
	Hide []string
	// Row, when grouping, asks for the details of the row with this ID
	// (LogsResponse.Detail) instead of the list.
	Row string
}

// LogsResponse is the logs page's data: the entries to list and the counts.
type LogsResponse struct {
	// Entries are the newest entries in the period that match the query,
	// up to the line limit, oldest first.
	Entries []LogEntry `json:"entries"`
	// Matched is how many entries in the period match the query, so the page
	// can say "newest 100 of 2,341".
	Matched int `json:"matched"`
	// Rows, when the query groups, are the newest rows of matching entries,
	// up to the line limit, oldest first; with ByKind, the most frequent
	// kinds, least frequent first. Entries is then empty. Left out of the
	// JSON when there are none, as is MatchedRows.
	Rows []LogRow `json:"rows,omitempty"`
	// MatchedRows is how many rows the matching entries make, when grouping.
	MatchedRows int `json:"matched_rows,omitempty"`
	// Hidden is how many entries matching the query LogQuery.Hide left out.
	Hidden int `json:"hidden,omitempty"`
	// Volume, when grouping, counts the matching entries (as listed, hidden
	// kinds left out) over time, by level, for the page's chart.
	Volume *LogVolume `json:"volume,omitempty"`
	// Detail is what is behind the row LogQuery.Row asked for; nil when that
	// row is no longer in the list, and then Rows is empty too.
	Detail  *LogRowDetail `json:"detail,omitempty"`
	Summary LogSummary    `json:"summary"`
	// LogLevel is cupsd's LogLevel ("warn", "info", "debug"...), which decides
	// what reaches the log at all. Empty when cupsd.conf can't be read.
	LogLevel string `json:"log_level,omitempty"`
}

// LaunchAgentStatus describes the state of the macOS LaunchAgent.
type LaunchAgentStatus struct {
	Supported    bool   `json:"supported"` // true on darwin
	Installed    bool   `json:"installed"`
	Running      bool   `json:"running"`
	PlistPath    string `json:"plist_path"`
	Executable   string `json:"executable"`
	StatusDetail string `json:"status_detail"`
}

// ArchReadiness models the binary architecture support for macOS queues.
type ArchReadiness struct {
	Status          string `json:"status"` // "universal", "native_arm64", "rosetta_dependent", "driverless", "missing_binary"
	Label           string `json:"label"`
	DriverModel     string `json:"driver_model,omitempty"`
	PPDPath         string `json:"ppd_path,omitempty"`
	RosettaRequired bool   `json:"rosetta_required"`
	BinaryCount     int    `json:"binary_count"`
}

// Job represents a print job in CUPS.
type Job struct {
	ID          string          `json:"id"`
	Printer     string          `json:"printer"`
	Title       string          `json:"title"`
	User        string          `json:"user"`
	State       string          `json:"state"` // "pending", "processing", "held", "completed", "cancelled", "unknown"
	StateReason string          `json:"state_reason,omitempty"`
	SizeBytes   int64           `json:"size_bytes"`
	SubmittedAt time.Time       `json:"submitted_at"`
	RawDate     string          `json:"raw_date"`
	IsStuck     bool            `json:"is_stuck"`
	Diagnostic  *DiagnosticInfo `json:"diagnostic,omitempty"`
}

// SystemStatus represents general CUPS daemon health and configuration.
type SystemStatus struct {
	DaemonRunning       bool      `json:"daemon_running"`
	CUPSVersion         string    `json:"cups_version"`
	WebInterfaceEnabled bool      `json:"web_interface_enabled"`
	DefaultPrinter      string    `json:"default_printer"`
	ServerTime          time.Time `json:"server_time"`
	PrintersCount       int       `json:"printers_count"`
	ActiveJobsCount     int       `json:"active_jobs_count"`
	ServerAddress       string    `json:"server_address"`
	// OSVersion is the macOS version, such as "15.2"; empty elsewhere.
	OSVersion string `json:"os_version,omitempty"`
	// AppVersion is this app's version (version.Version), which the API
	// sets: the adapters don't know it.
	AppVersion string `json:"app_version,omitempty"`
}

// OptionChoice represents a selectable choice for a printer option.
type OptionChoice struct {
	Name      string `json:"name"`      // e.g. "A4" or "DuplexNoTumble"
	Label     string `json:"label"`     // e.g. "A4" or "Long-Edge Binding"
	IsDefault bool   `json:"is_default"` // true if marked with * in lpoptions
}

// PrinterOption represents a configurable PPD option.
type PrinterOption struct {
	Key          string `json:"key"`          // e.g. "PageSize", "Duplex"
	DisplayName  string `json:"display_name"` // e.g. "Media Size", "2-Sided Printing"
	DefaultValue string `json:"default_value"`
	CurrentValue string `json:"current_value"`
	// DriverDefault is the option's *Default line in the queue's PPD file, read
	// from the file itself. It's what a copy of the queue starts from, whereas
	// CurrentValue can include the logged-in user's own lpoptions.
	DriverDefault string         `json:"driver_default,omitempty"`
	Choices       []OptionChoice `json:"choices"`
	Group         string         `json:"group"` // "general", "accessories"
}

// PrinterOptionsResponse wraps options grouped for UI presentation.
type PrinterOptionsResponse struct {
	PrinterName string          `json:"printer_name"`
	General     []PrinterOption `json:"general"`
	Accessories []PrinterOption `json:"accessories"` // InstallableOptions
}

// BinaryInfo represents an inspected filter, backend, or rasterizer executable.
type BinaryInfo struct {
	Path            string   `json:"path"`
	Name            string   `json:"name"`
	Type            string   `json:"type"` // "filter", "backend", "pde"
	Exists          bool     `json:"exists"`
	SizeBytes       int64    `json:"size_bytes"`
	Slices          []string `json:"slices"` // e.g. ["arm64", "x86_64"] or ["x86_64"]
	IsUniversal     bool     `json:"is_universal"`
	IsNativeApple   bool     `json:"is_native_apple"`
	RosettaRequired bool     `json:"rosetta_required"`
	Recommendation  string   `json:"recommendation"`
}

// ArchAuditResult represents the detailed architecture audit for a printer.
type ArchAuditResult struct {
	PrinterName     string       `json:"printer_name"`
	PPDPath         string       `json:"ppd_path"`
	DriverModel     string       `json:"driver_model"`
	Status          string       `json:"status"` // "universal", "native_arm64", "rosetta_dependent", "driverless", "missing_binary"
	Label           string       `json:"label"`
	RosettaRequired bool         `json:"rosetta_required"`
	Binaries        []BinaryInfo `json:"binaries"`
	MigrationAdvice string       `json:"migration_advice"`
}

// FleetAuditSummary provides an overall summary of Rosetta 2 migration readiness across all queues.
type FleetAuditSummary struct {
	TotalQueues      int `json:"total_queues"`
	UniversalQueues  int `json:"universal_queues"`
	RosettaQueues    int `json:"rosetta_queues"`
	DriverlessQueues int `json:"driverless_queues"`
	BrokenQueues     int `json:"broken_queues"`
}

// AddPrinterParams holds fields for creating a new print queue.
type AddPrinterParams struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	URI         string `json:"uri"`
	Location    string `json:"location"`
	Shared      bool   `json:"shared"`
	Make        string `json:"make"`
	Model       string `json:"model"`
	PPDPath     string `json:"ppd_path"`

	// PPDContent is an uploaded driver, already checked. It is never read
	// from JSON: the handler fills it from the upload.
	PPDContent []byte `json:"-"`
}

// ModifyPrinterParams holds fields for updating an existing print queue.
//
// Description, Location and Shared are pointers so that a field left out of the
// request (nil: leave unchanged) can be told apart from a field deliberately set
// to empty or false (clear it / stop sharing). An empty URI means "unchanged",
// because a queue cannot exist without a device URI.
type ModifyPrinterParams struct {
	Description *string `json:"description"`
	URI         string  `json:"uri"`
	Location    *string `json:"location"`
	Shared      *bool   `json:"shared"`
}

// DriverInfo describes an available printer driver/model.
type DriverInfo struct {
	Name  string `json:"name"`  // e.g. "drv:///sample.drv/laserjet.ppd" or "everywhere"
	Make  string `json:"make"`  // e.g. "HP" or "Generic"
	Model string `json:"model"` // Human-readable e.g. "HP Color LaserJet Pro M479fdw"
}

// PPDValidationResult holds syntax and directive check results from cupstestppd.
type PPDValidationResult struct {
	Valid    bool     `json:"valid"`
	Model    string   `json:"model"`
	Warnings []string `json:"warnings"`
	Errors   []string `json:"errors"`
}

// ServerSettings holds global CUPS configuration toggles managed via cupsctl.
type ServerSettings struct {
	SharePrinters  bool `json:"share_printers"`
	RemotePrinters bool `json:"remote_printers"`
	// LogLevel is cupsd's LogLevel, such as "warn", "info" or "debug". When
	// reading, empty means it couldn't be found out. When updating, empty
	// leaves it unchanged, so applying other settings never resets it.
	LogLevel string `json:"log_level,omitempty"`
}

// SettableLogLevels are the LogLevel values this app offers: "warn" (the
// CUPS default: errors and warnings), "info" (adds routine activity) and
// "debug" (everything).
var SettableLogLevels = []string{"warn", "info", "debug"}

// Adapter defines the interface for interacting with CUPS.
type Adapter interface {
	GetPrinters() ([]Printer, error)
	GetPrinter(name string) (*Printer, error)
	GetJobs(which string, printerFilter string) ([]Job, error)
	CancelJob(jobID string) error
	HoldJob(jobID string) error
	ReleaseJob(jobID string) error
	RestartJob(jobID string) error
	GetSystemStatus() (*SystemStatus, error)
	PausePrinter(name string) error
	ResumePrinter(name string) error
	SetDefaultPrinter(name string) error
	PurgeQueue(printerName string) error
	DeletePrinter(name string) error
	AddPrinter(params AddPrinterParams) error
	// DuplicatePrinter creates a copy of a queue under a new name and returns
	// warnings about settings that could not be copied exactly.
	DuplicatePrinter(source string, params DuplicatePrinterParams) ([]string, error)
	ModifyPrinter(name string, params ModifyPrinterParams) error
	// SetPrinterDriver swaps an existing queue to a driver from the list.
	// A warning means the driver was changed but a step after it failed,
	// such as putting back the accessories set in this app.
	SetPrinterDriver(name string, modelOrPPD string) (warning string, err error)
	// SetPrinterDriverPPD swaps an existing queue to an uploaded driver,
	// already checked, keeping the settings the new driver shares. The
	// warning says when they couldn't be kept.
	SetPrinterDriverPPD(name string, ppd []byte) (warning string, err error)
	PrintTestPage(name string) (string, error)
	GetDrivers(search string) ([]DriverInfo, error)
	ValidatePPD(content []byte) (*PPDValidationResult, error)
	GetServerSettings() (*ServerSettings, error)
	SetServerSettings(settings ServerSettings) error
	GetPrinterOptions(name string) (*PrinterOptionsResponse, error)
	SetPrinterOptions(name string, options map[string]string) error
	GetPrinterAudit(name string) (*ArchAuditResult, error)
	// GetDriverAudit checks one driver from the list before it is used.
	GetDriverAudit(driver string) (*ArchAuditResult, error)
	// GetDriverOptions lists a driver's options and defaults before a queue
	// uses it. ErrDriverNotReadable: a driverless driver.
	GetDriverOptions(driver string) (*PrinterOptionsResponse, error)
	GetFleetAudit() (*FleetAuditSummary, error)
	// GetLogs lists the newest entries matching q from the last q.Hours of
	// the CUPS error log, and counts problems over that whole period.
	GetLogs(q LogQuery) (*LogsResponse, error)
	GetLaunchAgentStatus() (*LaunchAgentStatus, error)
	// SetStartAtLogin turns starting this web interface at login on or off,
	// without starting or stopping the instance that is running now.
	SetStartAtLogin(enabled bool) error

	// Manually set installable options (accessories).
	GetAccessories(name string) (*AccessoryReport, error)
	SetAccessories(name string, values map[string]string, acknowledged bool) (*AccessoryReport, error)
	ResetAccessories(name string) (*AccessoryReport, error)
	SuggestAccessories(name string) (*AccessorySuggestions, error)
}
