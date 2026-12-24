package cups

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"github.com/PaperCutSoftware/cups-web-interface/internal/macos"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"
)

// cleanCUPSError strips repetitive CUPS deprecation notices so the real underlying error is prominent.
func cleanCUPSError(errStr string) string {
	lines := strings.Split(errStr, "\n")
	var meaningful []string
	for _, l := range lines {
		trimmed := strings.TrimSpace(l)
		if trimmed == "" {
			continue
		}
		if strings.Contains(trimmed, "Printer drivers are deprecated and will stop working in a future version of CUPS") {
			continue
		}
		meaningful = append(meaningful, trimmed)
	}
	if len(meaningful) > 0 {
		return strings.Join(meaningful, " | ")
	}
	return errStr
}

// CLIAdapter communicates with CUPS using macOS/Linux standard CLI commands.
type CLIAdapter struct {
	timeout time.Duration

	// ListenPort is the port this server runs on. A LaunchAgent installed from
	// the web interface is registered on the same port. Zero means 6310.
	ListenPort int

	// Accessories handles manually set installable options. Created on first
	// use when nil; tests can set their own.
	Accessories *AccessoryManager
	accOnce     sync.Once

	queueMu sync.Mutex // one add or duplicate at a time, so two can't race for a name

	logCache logFileCache // parsed error_log files, reused while unchanged

	osMu      sync.Mutex
	osVersion string // the macOS version, read once it can be
}

// NewCLIAdapter creates a new CLI-based CUPS adapter.
func NewCLIAdapter() *CLIAdapter {
	return &CLIAdapter{
		timeout: 10 * time.Second,
	}
}

// runCommand executes a command with timeout and returns stdout.
func (a *CLIAdapter) runCommand(ctx context.Context, name string, args ...string) (string, error) {
	if ctx == nil {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(context.Background(), a.timeout)
		defer cancel()
	}

	cmd := withCUPSLocale(exec.CommandContext(ctx, name, args...))
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr

	err := cmd.Run()
	if err != nil {
		errStr := strings.TrimSpace(stderr.String())
		if errStr == "" {
			errStr = err.Error()
		} else {
			cleaned := cleanCUPSError(errStr)
			if cleaned != "" {
				errStr = cleaned
			}
		}
		return stdout.String(), &CommandError{Name: name, Args: args, Detail: errStr}
	}

	return stdout.String(), nil
}

// CommandError is a CUPS command that failed. Detail is what the command
// reported, or how it ended when it reported nothing.
type CommandError struct {
	Name   string
	Args   []string
	Detail string
}

func (e *CommandError) Error() string {
	return fmt.Sprintf("command %s %v failed: %s", e.Name, e.Args, e.Detail)
}

// noDestinations reports whether err is lpstat saying CUPS has no queues at all.
// lpstat exits with an error then, but for a list of queues it only means the
// list is empty: without this, deleting the last queue left the page showing
// the queues it had before. Matching CUPS's English text is safe because every
// CUPS tool runs under cupsLocale (locale.go).
func noDestinations(err error) bool {
	var cmdErr *CommandError
	return errors.As(err, &cmdErr) && strings.Contains(cmdErr.Detail, "No destinations added")
}

// GetPrinters retrieves all printers and classes with their statuses, URIs, and details.
func (a *CLIAdapter) GetPrinters() ([]Printer, error) {
	ctx, cancel := context.WithTimeout(context.Background(), a.timeout)
	defer cancel()

	// 1. Fetch status: -p (printers), -d (default), -v (devices), -a (accepting)
	statusOut, err := a.runCommand(ctx, "lpstat", "-p", "-d", "-v", "-a")
	if err != nil {
		if noDestinations(err) {
			return []Printer{}, nil
		}
		return nil, fmt.Errorf("failed to execute lpstat: %w", err)
	}

	// 2. Fetch classes: -c
	classOut, _ := a.runCommand(ctx, "lpstat", "-c")

	printersMap := ParseCombinedStatus(statusOut, classOut)

	// 3. Fetch detailed info: -l -p
	detailsOut, _ := a.runCommand(ctx, "lpstat", "-l", "-p")
	if detailsOut != "" {
		ParsePrinterDetails(printersMap, detailsOut)
	}

	// 4. Sharing isn't in lpstat's output; ask cupsd for it.
	for name, shared := range a.sharedQueues(ctx) {
		if p, ok := printersMap[name]; ok {
			p.IsShared = shared
		}
	}

	// 5. Fetch active jobs to compute QueuedJobsCount
	activeJobs, _ := a.GetJobs("active", "")
	for _, j := range activeJobs {
		if p, ok := printersMap[j.Printer]; ok {
			p.QueuedJobsCount++
		}
	}

	// Convert map to sorted slice
	result := make([]Printer, 0, len(printersMap))
	for _, p := range printersMap {
		if audit, err := InspectPrinterArch(p.Name); err == nil && audit != nil {
			p.ArchReadiness = &ArchReadiness{
				Status:          audit.Status,
				Label:           audit.Label,
				DriverModel:     audit.DriverModel,
				PPDPath:         audit.PPDPath,
				RosettaRequired: audit.RosettaRequired,
				BinaryCount:     len(audit.Binaries),
			}
		}
		if p.State == "stopped" || p.State == "error" || p.StateMessage != "" {
			p.Diagnostic = ClassifyError(p.StateMessage)
		}
		result = append(result, *p)
	}
	sort.Slice(result, func(i, j int) bool {
		// Always list printers alphabetically, case-insensitive
		return strings.ToLower(result[i].Name) < strings.ToLower(result[j].Name)
	})

	return result, nil
}

// sharedQueues returns each queue's printer-is-shared value, read with one
// CUPS-Get-Printers request. The map is empty if cupsd can't be asked.
func (a *CLIAdapter) sharedQueues(ctx context.Context) map[string]bool {
	req := "{\n" +
		"    OPERATION CUPS-Get-Printers\n" +
		"    GROUP operation-attributes-tag\n" +
		"    ATTR charset attributes-charset utf-8\n" +
		"    ATTR naturalLanguage attributes-natural-language en\n" +
		"    ATTR keyword requested-attributes printer-name,printer-is-shared\n" +
		"}\n"
	cmd := withCUPSLocale(exec.CommandContext(ctx, "ipptool", "-tv", "ipp://localhost/", "/dev/stdin"))
	cmd.Stdin = strings.NewReader(req)
	out, _ := cmd.Output()
	return ParseSharedQueues(string(out))
}

// GetPrinter retrieves a single printer by name.
func (a *CLIAdapter) GetPrinter(name string) (*Printer, error) {
	printers, err := a.GetPrinters()
	if err != nil {
		return nil, err
	}
	for _, p := range printers {
		if p.Name == name {
			return &p, nil
		}
	}
	return nil, fmt.Errorf("printer %q not found", name)
}

// GetJobs returns active or completed jobs.
// which can be "active", "completed", or "all".
func (a *CLIAdapter) GetJobs(which string, printerFilter string) ([]Job, error) {
	ctx, cancel := context.WithTimeout(context.Background(), a.timeout)
	defer cancel()

	var jobs []Job

	// Fetch active jobs
	if which == "active" || which == "all" || which == "" {
		activeArgs := []string{"-o"}
		if printerFilter != "" {
			activeArgs = []string{"-o", printerFilter}
		}
		activeOut, _ := a.runCommand(ctx, "lpstat", activeArgs...)
		activeJobs := ParseJobsOutput(activeOut, "pending")
		// The first active job for a printer is usually processing
		seenPrinters := make(map[string]bool)
		for i := range activeJobs {
			if !seenPrinters[activeJobs[i].Printer] {
				activeJobs[i].State = "processing"
				seenPrinters[activeJobs[i].Printer] = true
			}
		}
		jobs = append(jobs, activeJobs...)
	}

	// Fetch completed jobs
	if which == "completed" || which == "all" {
		completedArgs := []string{"-W", "completed", "-o"}
		if printerFilter != "" {
			completedArgs = []string{"-W", "completed", "-o", printerFilter}
		}
		completedOut, _ := a.runCommand(ctx, "lpstat", completedArgs...)
		completedJobs := ParseJobsOutput(completedOut, "completed")
		jobs = append(jobs, completedJobs...)
	}

	// Filter by printer if needed and not already filtered
	if printerFilter != "" {
		filtered := make([]Job, 0, len(jobs))
		for _, j := range jobs {
			if j.Printer == printerFilter {
				filtered = append(filtered, j)
			}
		}
		jobs = filtered
	}

	// Enrich job document titles using CUPS IPP if available
	if len(jobs) > 0 {
		titles := a.fetchIPPJobTitles(ctx)
		for i := range jobs {
			if t, ok := titles[jobs[i].ID]; ok && t != "" {
				jobs[i].Title = t
			} else if jobs[i].Title == fmt.Sprintf("%s-%s", jobs[i].Printer, jobs[i].ID) {
				jobs[i].Title = fmt.Sprintf("Print Job #%s", jobs[i].ID)
			}
		}
	}

	for i := range jobs {
		if jobs[i].StateReason != "" {
			jobs[i].Diagnostic = ClassifyError(jobs[i].StateReason)
		}
		if jobs[i].IsStuck && jobs[i].Diagnostic == nil {
			jobs[i].Diagnostic = &DiagnosticInfo{
				Code:        "job_stuck",
				Title:       "Stuck Print Job",
				Explanation: "This document has been spooling for an extended duration without progression or acknowledgment from the printer.",
				Remedies: []string{
					"Check if the physical printer display is requesting paper or showing an error code.",
					"Try restarting or cancelling the job from the Print Jobs table.",
					"Verify network connectivity to the target printer.",
				},
				Severity: "warning",
			}
		}
	}

	return jobs, nil
}

// fetchIPPJobTitles executes ipptool to fetch real document titles and job names.
func (a *CLIAdapter) fetchIPPJobTitles(ctx context.Context) map[string]string {
	ippReq := "{\n" +
		"    OPERATION Get-Jobs\n" +
		"    GROUP operation-attributes-tag\n" +
		"    ATTR charset attributes-charset utf-8\n" +
		"    ATTR naturalLanguage attributes-natural-language en\n" +
		"    ATTR uri printer-uri ipp://localhost:631/jobs\n" +
		"    ATTR keyword which-jobs all\n" +
		"    ATTR keyword requested-attributes job-id,job-name,document-name-supplied,com.apple.print.JobInfo.PMJobName\n" +
		"}\n"

	cmd := withCUPSLocale(exec.CommandContext(ctx, "ipptool", "-t", "-v", "ipp://localhost:631/jobs", "/dev/stdin"))
	cmd.Stdin = strings.NewReader(ippReq)
	out, err := cmd.Output()
	if err != nil {
		return nil
	}
	return ParseIPPJobTitlesOutput(string(out))
}

// CancelJob cancels a specific job by ID.
func (a *CLIAdapter) CancelJob(jobID string) error {
	if !IsValidJobID(jobID) {
		return fmt.Errorf("invalid job ID: %q", jobID)
	}

	ctx, cancel := context.WithTimeout(context.Background(), a.timeout)
	defer cancel()

	_, err := a.runCommand(ctx, "cancel", jobID)
	if err != nil {
		return fmt.Errorf("failed to cancel job %s: %w", jobID, err)
	}
	return nil
}

// HoldJob holds a pending job indefinitely.
func (a *CLIAdapter) HoldJob(jobID string) error {
	if !IsValidJobID(jobID) {
		return fmt.Errorf("invalid job ID: %q", jobID)
	}

	ctx, cancel := context.WithTimeout(context.Background(), a.timeout)
	defer cancel()

	_, err := a.runCommand(ctx, "lp", "-i", jobID, "-H", "hold")
	if err != nil {
		return fmt.Errorf("failed to hold job %s: %w", jobID, err)
	}
	return nil
}

// ReleaseJob releases a held job back to pending.
func (a *CLIAdapter) ReleaseJob(jobID string) error {
	if !IsValidJobID(jobID) {
		return fmt.Errorf("invalid job ID: %q", jobID)
	}

	ctx, cancel := context.WithTimeout(context.Background(), a.timeout)
	defer cancel()

	_, err := a.runCommand(ctx, "lp", "-i", jobID, "-H", "resume")
	if err != nil {
		return fmt.Errorf("failed to release job %s: %w", jobID, err)
	}
	return nil
}

// RestartJob restarts a completed or cancelled job.
func (a *CLIAdapter) RestartJob(jobID string) error {
	if !IsValidJobID(jobID) {
		return fmt.Errorf("invalid job ID: %q", jobID)
	}

	ctx, cancel := context.WithTimeout(context.Background(), a.timeout)
	defer cancel()

	_, err := a.runCommand(ctx, "lp", "-i", jobID, "-H", "restart")
	if err != nil {
		return fmt.Errorf("failed to restart job %s: %w", jobID, err)
	}
	return nil
}

// PurgeQueue cancels all pending and active jobs for a printer.
func (a *CLIAdapter) PurgeQueue(printerName string) error {
	if !IsValidPrinterName(printerName) {
		return fmt.Errorf("invalid printer name: %q", printerName)
	}

	ctx, cancel := context.WithTimeout(context.Background(), a.timeout)
	defer cancel()

	_, err := a.runCommand(ctx, "cancel", "-a", printerName)
	if err != nil {
		return fmt.Errorf("failed to purge queue for %s: %w", printerName, err)
	}
	return nil
}

// DeletePrinter deletes a printer queue using lpadmin -x <name>.
func (a *CLIAdapter) DeletePrinter(name string) error {
	if !IsValidPrinterName(name) {
		return fmt.Errorf("invalid printer name: %q", name)
	}

	ctx, cancel := context.WithTimeout(context.Background(), a.timeout)
	defer cancel()

	_, err := a.runCommand(ctx, "lpadmin", "-x", name)
	if err != nil {
		var cmdErr *CommandError
		if errors.As(err, &cmdErr) && strings.Contains(cmdErr.Detail, "does not exist") {
			// Deleted somewhere else: it's gone all the same, so its notes go too.
			_ = a.accessories().ForgetQueue(name)
			return fmt.Errorf("%w: %s", ErrPrinterNotFound, name)
		}
		return fmt.Errorf("failed to delete printer %s: %w", name, err)
	}
	// A new queue with the same name must not inherit manual accessory settings.
	_ = a.accessories().ForgetQueue(name)
	return nil
}

// PausePrinter pauses the printer queue.
func (a *CLIAdapter) PausePrinter(name string) error {
	if !IsValidPrinterName(name) {
		return fmt.Errorf("invalid printer name: %q", name)
	}

	ctx, cancel := context.WithTimeout(context.Background(), a.timeout)
	defer cancel()

	_, err := a.runCommand(ctx, "cupsdisable", name)
	if err != nil {
		return fmt.Errorf("failed to pause printer %s: %w", name, err)
	}
	return nil
}

// ResumePrinter resumes the printer queue.
func (a *CLIAdapter) ResumePrinter(name string) error {
	if !IsValidPrinterName(name) {
		return fmt.Errorf("invalid printer name: %q", name)
	}

	ctx, cancel := context.WithTimeout(context.Background(), a.timeout)
	defer cancel()

	_, err := a.runCommand(ctx, "cupsenable", name)
	if err != nil {
		return fmt.Errorf("failed to resume printer %s: %w", name, err)
	}
	return nil
}

// SetDefaultPrinter sets the user and system default destination.
func (a *CLIAdapter) SetDefaultPrinter(name string) error {
	if !IsValidPrinterName(name) {
		return fmt.Errorf("invalid printer name: %q", name)
	}

	ctx, cancel := context.WithTimeout(context.Background(), a.timeout)
	defer cancel()

	// 1. Set CUPS system default destination via lpadmin
	_, err := a.runCommand(ctx, "lpadmin", "-d", name)
	if err != nil {
		return fmt.Errorf("failed to set system default printer %s: %w", name, err)
	}

	// 2. Also set user-level default destination via lpoptions so local CLI commands agree
	_, _ = a.runCommand(ctx, "lpoptions", "-d", name)

	return nil
}

// macOSVersion returns the macOS version, such as "15.2", for the logs
// export's header, or "" elsewhere. The status is polled every few seconds and
// the version can't change while the server runs, so sw_vers runs until it
// first succeeds, not on every poll.
func (a *CLIAdapter) macOSVersion(ctx context.Context) string {
	if runtime.GOOS != "darwin" {
		return ""
	}
	a.osMu.Lock()
	defer a.osMu.Unlock()
	if a.osVersion == "" {
		if out, err := a.runCommand(ctx, "sw_vers", "-productVersion"); err == nil {
			a.osVersion = strings.TrimSpace(out)
		}
	}
	return a.osVersion
}

// GetSystemStatus retrieves current CUPS daemon status and version.
func (a *CLIAdapter) GetSystemStatus() (*SystemStatus, error) {
	ctx, cancel := context.WithTimeout(context.Background(), a.timeout)
	defer cancel()

	status := &SystemStatus{
		ServerTime: time.Now(),
	}

	// Check if scheduler is running: `lpstat -r`
	schedOut, err := a.runCommand(ctx, "lpstat", "-r")
	if err == nil && strings.Contains(schedOut, "scheduler is running") {
		status.DaemonRunning = true
	}

	// Get CUPS version
	verOut, err := a.runCommand(ctx, "cups-config", "--version")
	if err == nil {
		status.CUPSVersion = strings.TrimSpace(verOut)
	} else {
		status.CUPSVersion = "2.x (Standard CUPS)"
	}

	status.OSVersion = a.macOSVersion(ctx)

	// Check cupsctl
	ctlOut, err := a.runCommand(ctx, "cupsctl")
	if err == nil {
		ctlMap := ParseCupsctlOutput(ctlOut)
		if val, ok := ctlMap["WebInterface"]; ok {
			status.WebInterfaceEnabled = strings.EqualFold(val, "yes") || val == "1"
		}
	}

	// Get default printer
	defOut, err := a.runCommand(ctx, "lpstat", "-d")
	if err == nil {
		if strings.HasPrefix(defOut, "system default destination: ") {
			status.DefaultPrinter = strings.TrimSpace(strings.TrimPrefix(defOut, "system default destination: "))
		}
	}

	// Get counts
	printers, err := a.GetPrinters()
	if err == nil {
		status.PrintersCount = len(printers)
		for _, p := range printers {
			status.ActiveJobsCount += p.QueuedJobsCount
		}
	}

	return status, nil
}

// GetPrinterOptions queries the printer's configurable PPD options via `lpoptions -p <name> -l`.
func (a *CLIAdapter) GetPrinterOptions(name string) (*PrinterOptionsResponse, error) {
	if !IsValidPrinterName(name) {
		return nil, fmt.Errorf("invalid printer name: %q", name)
	}

	ctx, cancel := context.WithTimeout(context.Background(), a.timeout)
	defer cancel()

	out, err := a.runCommand(ctx, "lpoptions", "-p", name, "-l")
	if err != nil {
		return nil, fmt.Errorf("failed to retrieve options for printer %s: %w", name, err)
	}

	resp := ParseLpoptionsOutput(name, out)
	// Same source as the accessories tab: the PPD file, or cupsd if the file
	// can't be read by this user.
	if data, err := (&cliAccessorySource{a: a}).QueuePPD(name); err == nil && len(data) > 0 {
		ppd := ParsePPDSummary(data)
		// Group by the PPD's own InstallableOptions group; the keyword
		// guess in ParseLpoptionsOutput misses names such as OptTray2.
		if ppd.HasInstallableGroup {
			RegroupByInstallable(resp, ppd)
		}
		ApplyPPDChoiceLabels(resp, ppd)
		ApplyPPDDefaults(resp, ppd)
	}
	return resp, nil
}

// ApplyPPDDefaults sets each option's DriverDefault from the PPD's *Default lines.
func ApplyPPDDefaults(resp *PrinterOptionsResponse, ppd *PPDSummary) {
	apply := func(opts []PrinterOption) {
		for i := range opts {
			opts[i].DriverDefault = ppd.Defaults[opts[i].Key]
		}
	}
	apply(resp.General)
	apply(resp.Accessories)
}

// ApplyPPDChoiceLabels replaces choice names with the PPD's readable labels.
// `lpoptions -l` only prints choice names (e.g. "PrinterS"); the PPD has the
// label the print dialog shows ("Use Printer Setting").
func ApplyPPDChoiceLabels(resp *PrinterOptionsResponse, ppd *PPDSummary) {
	apply := func(opts []PrinterOption) {
		for i := range opts {
			for j := range opts[i].Choices {
				c := &opts[i].Choices[j]
				if l := ppd.ChoiceLabel(opts[i].Key, c.Name); l != "" && l != c.Name {
					c.Label = l
				}
			}
		}
	}
	apply(resp.General)
	apply(resp.Accessories)
}

// RegroupByInstallable puts exactly the options in the PPD's InstallableOptions
// group under Accessories and everything else under General.
func RegroupByInstallable(resp *PrinterOptionsResponse, ppd *PPDSummary) {
	all := append(append([]PrinterOption{}, resp.General...), resp.Accessories...)
	resp.General = []PrinterOption{}
	resp.Accessories = []PrinterOption{}
	for _, opt := range all {
		if ppd.Option(opt.Key) != nil {
			opt.Group = "accessories"
			resp.Accessories = append(resp.Accessories, opt)
		} else {
			opt.Group = "general"
			resp.General = append(resp.General, opt)
		}
	}
}

// SetPrinterOptions writes updated options via `lpoptions -p <name> -o <k>=<v> ...`.
// SetPrinterOptions configures default PPD and queue options.
// It uses `lpadmin -p <name> -o <key>=<value>` to modify the system PPD (*Default<Option>)
// and `printers.conf` directly, ensuring cloning tools like PaperCut Print Deploy capture them.
func (a *CLIAdapter) SetPrinterOptions(name string, options map[string]string) error {
	if !IsValidPrinterName(name) {
		return fmt.Errorf("invalid printer name: %q", name)
	}
	if len(options) == 0 {
		return nil
	}

	ctx, cancel := context.WithTimeout(context.Background(), a.timeout)
	defer cancel()

	args := []string{"-p", name}
	for k, v := range options {
		if !IsValidOptionKey(k) {
			return fmt.Errorf("invalid option key: %q", k)
		}
		if !IsValidOptionValue(v) {
			return fmt.Errorf("invalid option value for key %q", k)
		}
		args = append(args, "-o", fmt.Sprintf("%s=%s", k, v))
	}

	// 1. Commit options to the system PPD (/etc/cups/ppd/<name>.ppd) via lpadmin
	_, err := a.runCommand(ctx, "lpadmin", args...)
	if err != nil {
		return fmt.Errorf("failed to set options for printer %s: %w", name, err)
	}

	// 2. Also keep user-level lpoptions synchronized
	_, _ = a.runCommand(ctx, "lpoptions", args...)

	return nil
}

// GetPrinterAudit inspects Mach-O slices and Rosetta 2 dependencies for a specific printer.
func (a *CLIAdapter) GetPrinterAudit(name string) (*ArchAuditResult, error) {
	return InspectPrinterArch(name)
}

// GetFleetAudit calculates global Rosetta 2 readiness statistics across all printers.
func (a *CLIAdapter) GetFleetAudit() (*FleetAuditSummary, error) {
	printers, err := a.GetPrinters()
	if err != nil {
		return nil, err
	}

	summary := &FleetAuditSummary{
		TotalQueues: len(printers),
	}

	for _, p := range printers {
		audit, err := a.GetPrinterAudit(p.Name)
		if err != nil || audit == nil {
			summary.BrokenQueues++
			continue
		}
		switch audit.Status {
		case "universal", "native_arm64":
			summary.UniversalQueues++
		case "rosetta_dependent":
			summary.RosettaQueues++
		case "driverless":
			summary.DriverlessQueues++
		case "missing_binary":
			summary.BrokenQueues++
		default:
			summary.UniversalQueues++
		}
	}

	return summary, nil
}

// ParseLpoptionsOutput parses standard `lpoptions -p <name> -l` output into options.
func ParseLpoptionsOutput(printerName, output string) *PrinterOptionsResponse {
	resp := &PrinterOptionsResponse{
		PrinterName: printerName,
		General:     []PrinterOption{},
		Accessories: []PrinterOption{},
	}

	lines := strings.Split(output, "\n")
	for _, line := range lines {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}

		colonIdx := strings.Index(line, ":")
		if colonIdx == -1 {
			continue
		}

		header := line[:colonIdx]
		choicesStr := strings.TrimSpace(line[colonIdx+1:])

		var key, displayName string
		slashIdx := strings.Index(header, "/")
		if slashIdx != -1 {
			key = strings.TrimSpace(header[:slashIdx])
			displayName = strings.TrimSpace(header[slashIdx+1:])
		} else {
			key = strings.TrimSpace(header)
			displayName = key
		}

		rawChoices := strings.Fields(choicesStr)
		var choices []OptionChoice
		var defaultVal string

		for _, raw := range rawChoices {
			isDef := strings.HasPrefix(raw, "*")
			cName := strings.TrimPrefix(raw, "*")
			cLabel := formatChoiceLabel(key, cName)
			if isDef {
				defaultVal = cName
			}
			choices = append(choices, OptionChoice{
				Name:      cName,
				Label:     cLabel,
				IsDefault: isDef,
			})
		}

		// Categorize into General vs Accessories (Installable Options)
		group := "general"
		lowerKey := strings.ToLower(key)
		if strings.HasPrefix(lowerKey, "option") ||
			strings.HasPrefix(lowerKey, "installed") ||
			strings.Contains(lowerKey, "cassette") ||
			strings.Contains(lowerKey, "tray3") ||
			strings.Contains(lowerKey, "tray4") ||
			strings.Contains(lowerKey, "finisher") ||
			strings.Contains(lowerKey, "stapler") ||
			strings.Contains(lowerKey, "harddisk") {
			group = "accessories"
		}

		opt := PrinterOption{
			Key:          key,
			DisplayName:  displayName,
			DefaultValue: defaultVal,
			CurrentValue: defaultVal,
			Choices:      choices,
			Group:        group,
		}

		if group == "accessories" {
			resp.Accessories = append(resp.Accessories, opt)
		} else {
			resp.General = append(resp.General, opt)
		}
	}

	return resp
}

func formatChoiceLabel(key, choice string) string {
	switch strings.ToLower(choice) {
	case "duplexnotumble":
		return "2-Sided (Long-Edge)"
	case "duplextumble":
		return "2-Sided (Short-Edge)"
	case "none":
		if strings.EqualFold(key, "Duplex") {
			return "Off (1-Sided)"
		}
		return "None"
	case "rgb", "cmyk", "color":
		return "Color"
	case "gray", "devicegray", "monochrome", "grayscale":
		return "Grayscale / Mono"
	case "false":
		return "Not Installed / Off"
	case "true":
		return "Installed / On"
	default:
		return choice
	}
}

// AddPrinter creates a new print queue using lpadmin.
func (a *CLIAdapter) AddPrinter(params AddPrinterParams) error {
	if !IsValidPrinterName(params.Name) {
		return fmt.Errorf("invalid printer name %q: max 127 bytes, must not start with '-', and no spaces, control characters or / \\ ' \" ? #", params.Name)
	}
	if !IsValidPrinterURI(params.URI) {
		return fmt.Errorf("invalid printer connection URI %q: use an ipp, ipps, http, https, socket, lpd, usb, smb, dnssd or mdns address (or file:/dev/null for a null queue) without control characters or malformed %%-escapes", params.URI)
	}
	if params.PPDPath != "" && !IsValidDriverOrPPD(params.PPDPath) {
		return fmt.Errorf("invalid or untrusted PPD file path: %q", params.PPDPath)
	}
	if params.Model != "" && !IsValidDriverOrPPD(params.Model) {
		return fmt.Errorf("invalid or untrusted driver model identifier: %q", params.Model)
	}

	args := []string{"-p", params.Name, "-v", params.URI, "-E"}
	if params.Description != "" {
		args = append(args, "-D", params.Description)
	}
	if params.Location != "" {
		args = append(args, "-L", params.Location)
	}
	if params.Shared {
		args = append(args, "-o", "printer-is-shared=true")
	} else {
		args = append(args, "-o", "printer-is-shared=false")
	}

	switch {
	case len(params.PPDContent) > 0:
		// An uploaded driver goes to lpadmin through a private file of our
		// own; a path is never taken from the request.
		f, err := os.CreateTemp("", "cups-webui-upload-*.ppd")
		if err != nil {
			return fmt.Errorf("couldn't store the uploaded PPD: %w", err)
		}
		defer os.Remove(f.Name())
		_, werr := f.Write(params.PPDContent)
		if cerr := f.Close(); werr == nil {
			werr = cerr
		}
		if werr != nil {
			return fmt.Errorf("couldn't store the uploaded PPD: %w", werr)
		}
		args = append(args, "-P", f.Name())
	case params.PPDPath != "":
		args = append(args, "-P", params.PPDPath)
	case params.Model != "":
		if filepath.IsAbs(params.Model) {
			args = append(args, "-P", params.Model)
		} else {
			args = append(args, "-m", params.Model)
		}
	}

	// Check the name again under the lock, just before lpadmin: lpadmin -p
	// changes an existing queue, and the cleanup below must only ever remove
	// a queue this call created.
	a.queueMu.Lock()
	defer a.queueMu.Unlock()
	printers, err := a.GetPrinters()
	if err != nil {
		return fmt.Errorf("could not check for an existing queue with this name: %w", err)
	}
	if existing := FindPrinterFold(printers, params.Name); existing != nil {
		return fmt.Errorf("%w: a printer queue named %q already exists; choose a different name or edit the existing printer", ErrQueueExists, existing.Name)
	}

	ctx, cancel := context.WithTimeout(context.Background(), addPrinterStepsTime)
	defer cancel()
	if _, err := a.runCommand(ctx, "lpadmin", args...); err != nil {
		// lpadmin can fail or be stopped after cupsd has created the queue,
		// so make sure nothing half-made is left behind.
		reason := describeAddFailure(err, ctx.Err() != nil, params.Model)
		if !a.removeHalfMadeQueue(params.Name) {
			return fmt.Errorf("%s. A half-made queue named %s could not be removed; delete it", reason, params.Name)
		}
		return errors.New(reason)
	}

	// -E has already enabled the queue and set it accepting; these make sure.
	for _, cmd := range []string{"cupsenable", "cupsaccept"} {
		ctx, cancel := context.WithTimeout(context.Background(), a.timeout)
		_, _ = a.runCommand(ctx, cmd, params.Name)
		cancel()
	}

	return nil
}

// ErrQueueExists is returned when a queue with the requested name (compared
// as CUPS does, ignoring case) already exists.
var ErrQueueExists = errors.New("queue already exists")

// ErrPrinterNotFound is returned by DeletePrinter when CUPS has no queue by
// that name, for example because it was deleted somewhere else first.
var ErrPrinterNotFound = errors.New("no such print queue")

// addPrinterStepsTime bounds lpadmin when a queue is added. With the IPP
// Everywhere driver lpadmin asks the printer for its capabilities and waits
// up to 30 seconds for an answer, and cupsd can be restarted part way by
// print management software that watches for new queues.
const addPrinterStepsTime = 45 * time.Second

// AddPrinterTimeBudget is the longest adding a queue can take, including the
// name check before it and removing a half-made queue after a failure. The
// HTTP handler allows its response this long.
const AddPrinterTimeBudget = addPrinterStepsTime + halfMadeQueueCleanupTime + 15*time.Second

// describeAddFailure says why lpadmin couldn't add a queue, in words an
// admin can act on, without the command line.
func describeAddFailure(err error, timedOut bool, model string) string {
	var reason string
	var cmdErr *CommandError
	switch {
	case timedOut:
		reason = fmt.Sprintf("CUPS didn't finish creating the queue within %d seconds", int(addPrinterStepsTime/time.Second))
	case errors.As(err, &cmdErr):
		reason = strings.TrimPrefix(cmdErr.Detail, cmdErr.Name+": ")
	default:
		reason = err.Error()
	}
	msg := "failed to create printer: " + reason
	if model == "everywhere" {
		msg += ". IPP Everywhere asks the printer for its capabilities while the queue is created, so the printer must be on and reachable from this Mac; otherwise choose a driver for it"
	}
	return msg
}

// ModifyPrinter updates an existing queue's URI, description, location, and sharing state.
func (a *CLIAdapter) ModifyPrinter(name string, params ModifyPrinterParams) error {
	if !IsValidPrinterName(name) {
		return fmt.Errorf("invalid printer name: %q", name)
	}
	if params.URI != "" && !IsValidPrinterURI(params.URI) {
		return fmt.Errorf("invalid printer connection URI: %q", params.URI)
	}

	ctx, cancel := context.WithTimeout(context.Background(), a.timeout)
	defer cancel()

	if _, err := a.runCommand(ctx, "lpadmin", modifyPrinterArgs(name, params)...); err != nil {
		return fmt.Errorf("failed to update printer: %w", err)
	}

	return nil
}

// modifyPrinterArgs builds the lpadmin arguments for ModifyPrinter. A nil field is
// left out so CUPS keeps its current value; an empty description or location is
// passed through, which clears it.
func modifyPrinterArgs(name string, params ModifyPrinterParams) []string {
	args := []string{"-p", name}
	if params.URI != "" {
		args = append(args, "-v", params.URI)
	}
	if params.Description != nil {
		args = append(args, "-D", *params.Description)
	}
	if params.Location != nil {
		args = append(args, "-L", *params.Location)
	}
	if params.Shared != nil {
		args = append(args, "-o", fmt.Sprintf("printer-is-shared=%t", *params.Shared))
	}
	return args
}

// SetPrinterDriver swaps the driver/PPD on an existing queue.
func (a *CLIAdapter) SetPrinterDriver(name string, modelOrPPD string) error {
	if !IsValidPrinterName(name) {
		return fmt.Errorf("invalid printer name: %q", name)
	}
	if !IsValidDriverOrPPD(modelOrPPD) {
		return fmt.Errorf("invalid or untrusted driver model or PPD path: %q", modelOrPPD)
	}

	ctx, cancel := context.WithTimeout(context.Background(), a.timeout)
	defer cancel()

	args := []string{"-p", name}
	if filepath.IsAbs(modelOrPPD) {
		args = append(args, "-P", modelOrPPD)
	} else {
		args = append(args, "-m", modelOrPPD)
	}
	return a.swapDriver(ctx, name, args)
}

// SetPrinterDriverPPD swaps an existing queue to an uploaded driver. lpadmin
// keeps nothing from the old driver when it is given a file (-P), unlike a
// swap by name (-m), so the queue's defaults and accessories are carried over
// here first, where the new driver has the same option and choice.
func (a *CLIAdapter) SetPrinterDriverPPD(name string, ppd []byte) (string, error) {
	if !IsValidPrinterName(name) {
		return "", fmt.Errorf("invalid printer name: %q", name)
	}
	if len(ppd) == 0 {
		return "", errors.New("the uploaded PPD is empty")
	}

	// If the queue's driver can't be read, the swap still goes ahead (warn,
	// don't block): the queue then starts from the new driver's defaults.
	warning := ""
	if data, err := (&cliAccessorySource{a: a}).QueuePPD(name); err == nil && len(data) > 0 {
		ppd, _ = CarryOverPPDDefaults(ppd, ParsePPDSummary(data).Defaults)
	} else {
		warning = "The queue's current driver couldn't be read, so its default options and accessories now start from the new driver's defaults."
	}

	// The driver goes to lpadmin through a private file of our own; a path
	// is never taken from the request.
	f, err := os.CreateTemp("", "cups-webui-upload-*.ppd")
	if err != nil {
		return "", fmt.Errorf("couldn't store the uploaded PPD: %w", err)
	}
	defer os.Remove(f.Name())
	_, werr := f.Write(ppd)
	if cerr := f.Close(); werr == nil {
		werr = cerr
	}
	if werr != nil {
		return "", fmt.Errorf("couldn't store the uploaded PPD: %w", werr)
	}

	ctx, cancel := context.WithTimeout(context.Background(), a.timeout)
	defer cancel()
	if err := a.swapDriver(ctx, name, []string{"-p", name, "-P", f.Name()}); err != nil {
		return "", err
	}
	return warning, nil
}

// swapDriver runs lpadmin with the driver arguments, then puts back the
// admin's manual accessory settings.
func (a *CLIAdapter) swapDriver(ctx context.Context, name string, args []string) error {
	if _, err := a.runCommand(ctx, "lpadmin", args...); err != nil {
		return fmt.Errorf("failed to update printer driver: %w", err)
	}

	// A new PPD starts from the driver defaults. Keep the admin's manual
	// accessory settings (they are only dropped by "Undo manual settings").
	if err := a.accessories().ReapplyOverrides(name); err != nil {
		return fmt.Errorf("driver updated, but manual accessory settings could not be re-applied: %w", err)
	}

	return nil
}

// PrintTestPage sends a standard CUPS test page job.
func (a *CLIAdapter) PrintTestPage(name string) (string, error) {
	if !IsValidPrinterName(name) {
		return "", fmt.Errorf("invalid printer name: %q", name)
	}

	ctx, cancel := context.WithTimeout(context.Background(), a.timeout)
	defer cancel()

	// Locate testprint file
	candidates := []string{
		"/usr/share/cups/data/testprint",
		"/usr/local/share/cups/data/testprint",
		"/opt/homebrew/share/cups/data/testprint",
	}
	var testFile string
	for _, c := range candidates {
		if _, err := os.Stat(c); err == nil {
			testFile = c
			break
		}
	}

	var out string
	var err error
	if testFile != "" {
		out, err = a.runCommand(ctx, "lp", "-d", name, "-t", "CUPS Test Page", testFile)
	} else {
		// Fallback: send simple text stream
		cmd := withCUPSLocale(exec.CommandContext(ctx, "lp", "-d", name, "-t", "CUPS Test Page"))
		cmd.Stdin = strings.NewReader("CUPS webui Test Page\nPrinter: " + name + "\nDate: " + time.Now().Format(time.RFC1123) + "\n")
		var stdout, stderr bytes.Buffer
		cmd.Stdout = &stdout
		cmd.Stderr = &stderr
		err = cmd.Run()
		out = stdout.String()
		if err != nil {
			err = fmt.Errorf("%s: %s", err, stderr.String())
		}
	}

	if err != nil {
		return "", fmt.Errorf("failed to submit test print job: %w", err)
	}

	// Parse job ID from output: "request id is OfficeLaserJet-145 (1 file(s))"
	jobID := name + "-test"
	if idx := strings.Index(out, "request id is "); idx != -1 {
		remainder := out[idx+len("request id is "):]
		parts := strings.Fields(remainder)
		if len(parts) > 0 {
			jobID = parts[0]
		}
	}

	return jobID, nil
}

// parseLPInfoLongOutput parses the verbose output of `lpinfo -l -m` where paths with spaces are preserved.
func parseLPInfoLongOutput(out string) []DriverInfo {
	var drivers []DriverInfo
	var current DriverInfo
	var inModel bool

	lines := strings.Split(out, "\n")
	for _, line := range lines {
		lineTrimmed := strings.TrimSpace(line)
		if lineTrimmed == "" {
			continue
		}

		if strings.HasPrefix(lineTrimmed, "Model:") {
			if inModel && current.Name != "" {
				drivers = append(drivers, current)
			}
			current = DriverInfo{
				ArchReadiness: ArchReadiness{
					Status:          "universal",
					Label:           "Universal (Apple Silicon Ready)",
					RosettaRequired: false,
					BinaryCount:     1,
				},
			}
			inModel = true

			rem := strings.TrimSpace(strings.TrimPrefix(lineTrimmed, "Model:"))
			if strings.HasPrefix(rem, "name =") {
				current.Name = strings.TrimSpace(strings.TrimPrefix(rem, "name ="))
			}
			continue
		}

		if !inModel {
			continue
		}

		parts := strings.SplitN(lineTrimmed, "=", 2)
		if len(parts) == 2 {
			key := strings.TrimSpace(parts[0])
			val := strings.TrimSpace(parts[1])
			switch key {
			case "name":
				current.Name = val
			case "make-and-model":
				current.Model = val
				fields := strings.Fields(val)
				if len(fields) > 0 {
					current.Make = fields[0]
				}
			case "device-id":
				if current.Make == "" || current.Make == "Generic" {
					for _, item := range strings.Split(val, ";") {
						sub := strings.SplitN(item, ":", 2)
						if len(sub) == 2 && strings.TrimSpace(sub[0]) == "MFG" {
							current.Make = strings.TrimSpace(sub[1])
						}
					}
				}
			}
		}
	}

	if inModel && current.Name != "" {
		drivers = append(drivers, current)
	}

	for i := range drivers {
		if drivers[i].Make == "" {
			drivers[i].Make = "Generic"
		}
		if drivers[i].Model == "" {
			drivers[i].Model = drivers[i].Name
		}

		nameLower := strings.ToLower(drivers[i].Name)
		modelLower := strings.ToLower(drivers[i].Model)

		if strings.Contains(nameLower, "everywhere") || strings.Contains(modelLower, "everywhere") {
			drivers[i].ArchReadiness = ArchReadiness{
				Status:          "driverless",
				Label:           "Driverless (AirPrint / IPP)",
				RosettaRequired: false,
				BinaryCount:     0,
			}
		} else if strings.Contains(nameLower, "canon") || strings.Contains(modelLower, "canon") || strings.Contains(nameLower, "cncups") {
			drivers[i].ArchReadiness = ArchReadiness{
				Status:          "rosetta_dependent",
				Label:           "Intel Only (Rosetta 2)",
				RosettaRequired: true,
				BinaryCount:     1,
			}
		}
	}

	return drivers
}

// parseLPInfoShortOutput provides a fallback parser for `lpinfo -m` using extension boundaries.
func parseLPInfoShortOutput(out string) []DriverInfo {
	var drivers []DriverInfo
	lines := strings.Split(out, "\n")
	for _, line := range lines {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}

		var name, model string
		lower := strings.ToLower(line)
		var extIdx = -1
		var extLen = 0
		for _, ext := range []string{".ppd.gz", ".ppd", ".gz"} {
			if idx := strings.Index(lower, ext+" "); idx != -1 {
				extIdx = idx
				extLen = len(ext)
				break
			}
		}

		if extIdx != -1 {
			name = strings.TrimSpace(line[:extIdx+extLen])
			model = strings.TrimSpace(line[extIdx+extLen:])
		} else {
			parts := strings.SplitN(line, " ", 2)
			name = strings.TrimSpace(parts[0])
			if len(parts) > 1 {
				model = strings.TrimSpace(parts[1])
			}
		}

		if name == "" {
			continue
		}
		if model == "" {
			model = name
		}

		fields := strings.Fields(model)
		makeName := "Generic"
		if len(fields) > 0 {
			makeName = fields[0]
		}

		status := "universal"
		label := "Universal (Apple Silicon Ready)"
		rosetta := false
		binCount := 1

		nameLower := strings.ToLower(name)
		modelLower := strings.ToLower(model)
		if strings.Contains(nameLower, "everywhere") {
			status = "driverless"
			label = "Driverless (AirPrint / IPP)"
			rosetta = false
			binCount = 0
		} else if strings.Contains(nameLower, "canon") || strings.Contains(modelLower, "canon") || strings.Contains(nameLower, "cncups") {
			status = "rosetta_dependent"
			label = "Intel Only (Rosetta 2)"
			rosetta = true
		}

		drivers = append(drivers, DriverInfo{
			Name:  name,
			Make:  makeName,
			Model: model,
			ArchReadiness: ArchReadiness{
				Status:          status,
				Label:           label,
				RosettaRequired: rosetta,
				BinaryCount:     binCount,
			},
		})
	}
	return drivers
}

// GetDrivers lists available drivers/models from lpinfo -m or lpinfo -l -m.
func (a *CLIAdapter) GetDrivers(search string) ([]DriverInfo, error) {
	ctx, cancel := context.WithTimeout(context.Background(), a.timeout)
	defer cancel()

	var allDrivers []DriverInfo

	// Attempt verbose format first (lpinfo -l -m) to reliably extract names with spaces
	out, err := a.runCommand(ctx, "lpinfo", "-l", "-m")
	if err == nil && strings.Contains(out, "Model:") {
		allDrivers = parseLPInfoLongOutput(out)
	} else {
		// Fallback to standard lpinfo -m with extension-aware parsing
		shortOut, shortErr := a.runCommand(ctx, "lpinfo", "-m")
		if shortErr != nil {
			return nil, fmt.Errorf("failed to retrieve drivers from lpinfo: %w", shortErr)
		}
		allDrivers = parseLPInfoShortOutput(shortOut)
	}

	searchLower := strings.ToLower(strings.TrimSpace(search))
	if searchLower == "" {
		if len(allDrivers) > 300 {
			return allDrivers[:300], nil
		}
		return allDrivers, nil
	}

	var filtered []DriverInfo
	for _, d := range allDrivers {
		if strings.Contains(strings.ToLower(d.Name), searchLower) ||
			strings.Contains(strings.ToLower(d.Model), searchLower) ||
			strings.Contains(strings.ToLower(d.Make), searchLower) {
			filtered = append(filtered, d)
			if len(filtered) >= 300 {
				break
			}
		}
	}

	return filtered, nil
}

// ValidatePPD pre-flight checks a custom PPD file with cupstestppd.
func (a *CLIAdapter) ValidatePPD(content []byte) (*PPDValidationResult, error) {
	if len(content) == 0 {
		return &PPDValidationResult{
			Valid:  false,
			Errors: []string{"PPD content is empty"},
		}, nil
	}

	tmpFile, err := os.CreateTemp("", "cups-webui-ppd-*.ppd")
	if err != nil {
		return nil, fmt.Errorf("failed to create temp file: %w", err)
	}
	defer os.Remove(tmpFile.Name())

	if _, err := tmpFile.Write(content); err != nil {
		return nil, fmt.Errorf("failed to write PPD content: %w", err)
	}
	_ = tmpFile.Close()

	ctx, cancel := context.WithTimeout(context.Background(), a.timeout)
	defer cancel()

	cmd := withCUPSLocale(exec.CommandContext(ctx, "cupstestppd", "-v", tmpFile.Name()))
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	runErr := cmd.Run()

	failures := ppdReadFailures(runErr, ctx.Err() != nil, stdout.String()+"\n"+stderr.String())
	var warnings []string
	model := "Custom PostScript Printer"

	// Try extracting ModelName from raw content
	for _, line := range bytes.Split(content, []byte("\n")) {
		trimmed := strings.TrimSpace(string(line))
		if strings.HasPrefix(trimmed, "*ModelName:") {
			parts := strings.SplitN(trimmed, ":", 2)
			if len(parts) == 2 {
				model = strings.Trim(strings.TrimSpace(parts[1]), "\"")
			}
			break
		}
	}

	// Security inspection for prohibited or hazardous directives (CVE-2024-47176 mitigation)
	secWarnings, secErrors := InspectDangerousPPDDirectives(content)
	warnings = append(warnings, secWarnings...)
	failures = append(failures, secErrors...)

	valid := len(failures) == 0

	return &PPDValidationResult{
		Valid:    valid,
		Model:    model,
		Warnings: warnings,
		Errors:   failures,
	}, nil
}

// cupstestppdConformance is cupstestppd's exit status when the file is a
// readable PPD that only falls short of the PPD specification in details.
const cupstestppdConformance = 4

// ppdReadFailures says why an upload can't be used as a PPD, from how
// cupstestppd -v ended; nil means it can. Like CUPS itself, which only checks
// that the file starts "*PPD-Adobe", it doesn't object to conformance
// details: genuine vendor drivers, and the PPDs macOS makes for AirPrint
// printers, often fail them and work.
func ppdReadFailures(runErr error, timedOut bool, out string) []string {
	var exitErr *exec.ExitError
	switch {
	case runErr == nil:
		return nil
	case timedOut:
		return []string{"checking the file took too long"}
	case errors.As(runErr, &exitErr) && exitErr.ExitCode() == cupstestppdConformance:
		return nil
	}
	if _, failures := parseCupstestppd(out); len(failures) > 0 {
		return failures
	}
	return []string{"the file couldn't be read as a PPD"}
}

// parseCupstestppd collects the failures and warnings in cupstestppd -v
// output, which marks them "**FAIL**" and "WARN" ("FAIL:" and "WARN:" are
// accepted too).
func parseCupstestppd(out string) (warnings, failures []string) {
	for _, l := range strings.Split(out, "\n") {
		l = strings.TrimSpace(l)
		switch {
		case strings.HasPrefix(l, "**FAIL**"):
			failures = append(failures, strings.TrimSpace(strings.TrimPrefix(l, "**FAIL**")))
		case strings.HasPrefix(l, "FAIL:"):
			failures = append(failures, strings.TrimSpace(strings.TrimPrefix(l, "FAIL:")))
		case strings.HasPrefix(l, "WARN:"):
			warnings = append(warnings, strings.TrimSpace(strings.TrimPrefix(l, "WARN:")))
		case strings.HasPrefix(l, "WARN "):
			warnings = append(warnings, strings.TrimSpace(strings.TrimPrefix(l, "WARN")))
		}
	}
	return warnings, failures
}

// GetServerSettings fetches global cupsctl configurations.
func (a *CLIAdapter) GetServerSettings() (*ServerSettings, error) {
	ctx, cancel := context.WithTimeout(context.Background(), a.timeout)
	defer cancel()

	out, err := a.runCommand(ctx, "cupsctl")
	if err != nil {
		return nil, fmt.Errorf("failed to run cupsctl: %w", err)
	}

	settings := &ServerSettings{}
	lines := strings.Split(out, "\n")
	for _, line := range lines {
		line = strings.TrimSpace(line)
		parts := strings.SplitN(line, "=", 2)
		if len(parts) != 2 {
			continue
		}
		k := strings.TrimSpace(parts[0])
		v := strings.TrimSpace(parts[1])
		switch k {
		case "_share_printers":
			settings.SharePrinters = (v == "1")
		case "_remote_any", "_remote_printers":
			settings.RemotePrinters = (v == "1")
		case "_debug_logging":
			if v == "1" {
				settings.LogLevel = "debug"
			}
		}
	}

	// cupsctl only says whether debug logging is on; cupsd.conf has the level.
	if level := readCupsdLogLevel(); level != "" {
		settings.LogLevel = level
	}

	return settings, nil
}

// SetServerSettings modifies global cupsctl configurations.
func (a *CLIAdapter) SetServerSettings(settings ServerSettings) error {
	ctx, cancel := context.WithTimeout(context.Background(), a.timeout)
	defer cancel()

	var args []string
	if settings.SharePrinters {
		args = append(args, "--share-printers")
	} else {
		args = append(args, "--no-share-printers")
	}

	if settings.RemotePrinters {
		args = append(args, "--remote-any")
	} else {
		args = append(args, "--no-remote-any")
	}

	// Only when asked: --[no-]debug-logging would replace any other level
	// (such as "info") with "debug" or "warn".
	if settings.LogLevel != "" {
		args = append(args, "LogLevel="+settings.LogLevel)
	}

	if _, err := a.runCommand(ctx, "cupsctl", args...); err != nil {
		return fmt.Errorf("failed to apply cupsctl settings: %w", err)
	}

	return nil
}

// GetLaunchAgentStatus returns the current status of the LaunchAgent.
func (a *CLIAdapter) GetLaunchAgentStatus() (*LaunchAgentStatus, error) {
	binPath, err := os.Executable()
	if err != nil {
		binPath = os.Args[0]
	}
	s, err := macos.GetStatus(binPath)
	if err != nil {
		return nil, err
	}
	return &LaunchAgentStatus{
		Supported:    s.Supported,
		Installed:    s.Installed,
		Running:      s.Running,
		PlistPath:    s.PlistPath,
		Executable:   s.Executable,
		StatusDetail: s.StatusDetail,
	}, nil
}

// SetStartAtLogin writes or deletes the LaunchAgent that starts this web
// interface at login. Nothing is started or stopped now: the instance serving
// the request keeps running, and a new login entry takes effect at next login.
func (a *CLIAdapter) SetStartAtLogin(enabled bool) error {
	binPath, err := os.Executable()
	if err != nil {
		binPath = os.Args[0]
	}
	port := a.ListenPort
	if port == 0 {
		port = 6310
	}
	return macos.SetStartAtLogin(binPath, port, "127.0.0.1", enabled)
}
