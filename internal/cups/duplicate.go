package cups

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net/url"
	"os/exec"
	"sort"
	"strings"
	"time"
)

// DuplicatePrinterParams is the request to duplicate a queue.
type DuplicatePrinterParams struct {
	// NewName is the name of the copy.
	NewName string `json:"new_name"`
	// URI points the copy at a different printer. Empty keeps the source's address.
	URI string `json:"uri"`
	// Description is the name people see in print dialogs. Unlike the queue
	// name it may contain spaces. Nil keeps the source's description.
	Description *string `json:"description"`
}

// maxDescriptionBytes is the longest printer-info text CUPS stores.
const maxDescriptionBytes = 127

// checkDuplicateDescription validates a description chosen for the copy.
func checkDuplicateDescription(desc *string) error {
	if desc == nil {
		return nil
	}
	if len(*desc) > maxDescriptionBytes {
		return &DuplicateError{DuplicateInvalid, fmt.Sprintf("the description is %d bytes long; CUPS allows %d", len(*desc), maxDescriptionBytes)}
	}
	for _, r := range *desc {
		if r < 0x20 || r == 0x7f {
			return &DuplicateError{DuplicateInvalid, "the description can't contain line breaks or control characters"}
		}
	}
	return nil
}

// DuplicateErrorKind says why a duplicate request was refused.
type DuplicateErrorKind int

const (
	DuplicateInvalid   DuplicateErrorKind = iota // bad name, address, or source is a class
	DuplicateNotFound                            // no such source queue
	DuplicateExists                              // the new name is taken
	DuplicateForbidden                           // not a CUPS administrator
)

// DuplicateError is a refused duplicate request. Nothing was changed.
type DuplicateError struct {
	Kind DuplicateErrorKind
	Msg  string
}

func (e *DuplicateError) Error() string { return e.Msg }

// FindPrinterFold returns the printer whose name matches the way CUPS matches
// queue names: case-insensitively. "Office" and "office" are the same queue.
func FindPrinterFold(printers []Printer, name string) *Printer {
	for i := range printers {
		if strings.EqualFold(printers[i].Name, name) {
			return &printers[i]
		}
	}
	return nil
}

// checkDuplicateRequest validates a duplicate request against the current
// queues and returns the source queue.
func checkDuplicateRequest(printers []Printer, source, newName, uri string) (*Printer, error) {
	if !IsValidPrinterName(source) {
		return nil, &DuplicateError{DuplicateInvalid, "invalid printer name"}
	}
	if !IsValidPrinterName(newName) {
		return nil, &DuplicateError{DuplicateInvalid, "invalid name for the copy: max 127 bytes, must not start with '-', and no spaces, control characters or / \\ ' \" ? #"}
	}
	var src *Printer
	for i := range printers {
		if printers[i].Name == source {
			src = &printers[i]
			break
		}
	}
	if src == nil {
		return nil, &DuplicateError{DuplicateNotFound, fmt.Sprintf("printer %q not found", source)}
	}
	if src.IsClass {
		return nil, &DuplicateError{DuplicateInvalid, fmt.Sprintf("%q is a class; only printer queues can be duplicated", source)}
	}
	if existing := FindPrinterFold(printers, newName); existing != nil {
		return nil, &DuplicateError{DuplicateExists, fmt.Sprintf("a printer queue named %q already exists (CUPS ignores upper and lower case in queue names); choose a different name", existing.Name)}
	}
	if uri != "" && !IsValidPrinterURI(uri) {
		return nil, &DuplicateError{DuplicateInvalid, "invalid printer connection URI: use an ipp, ipps, http, https, socket, lpd, usb, smb, dnssd or mdns address (or file:/dev/null for a null queue) without control characters or malformed %-escapes"}
	}
	return src, nil
}

// duplicateSpec is everything needed to create the copy.
type duplicateSpec struct {
	Name        string
	URI         string
	PPDPath     string // "" for a queue without a PPD (raw)
	Description string
	Location    string
	Shared      bool
	// Attrs are the source queue's IPP attributes (see parseQueueAttributes).
	Attrs map[string]string
}

// copiedPolicyAttrs are queue settings kept in printers.conf, not in the PPD,
// that lpadmin can set with -o. They are passed when the copy is created.
// port-monitor is left out: lpadmin refuses the usual value "none", and a
// refused value here would fail the whole copy. It is set afterwards, only
// when the copy's value differs (see repairableSettings).
var copiedPolicyAttrs = []string{
	"printer-error-policy",
	"printer-op-policy",
	"job-sheets-default",
	"job-quota-period",
	"job-k-limit",
	"job-page-limit",
}

// isCopyableAttrValue reports whether an attribute value read from the source
// can be passed to lpadmin.
func isCopyableAttrValue(v string) bool {
	return v != "" && v != "no-value" && v != "unknown" && IsValidOptionValue(v)
}

// duplicatePrinterArgs builds the lpadmin arguments that create the copy.
func duplicatePrinterArgs(spec duplicateSpec) []string {
	args := []string{"-p", spec.Name, "-v", spec.URI, "-E"}
	if spec.Description != "" {
		args = append(args, "-D", spec.Description)
	}
	if spec.Location != "" {
		args = append(args, "-L", spec.Location)
	}
	args = append(args, "-o", fmt.Sprintf("printer-is-shared=%t", spec.Shared))
	if spec.PPDPath != "" {
		args = append(args, "-P", spec.PPDPath)
	}
	for _, k := range copiedPolicyAttrs {
		if v := spec.Attrs[k]; isCopyableAttrValue(v) {
			args = append(args, "-o", k+"="+v)
		}
	}
	// Allowed and denied users are two views of one list; a queue has at most one.
	if v := spec.Attrs["requesting-user-name-allowed"]; isCopyableAttrValue(v) {
		args = append(args, "-u", "allow:"+v)
	} else if v := spec.Attrs["requesting-user-name-denied"]; isCopyableAttrValue(v) {
		args = append(args, "-u", "deny:"+v)
	}
	return args
}

// parseQueueAttributes reads the response part of `ipptool -tv` output into
// attribute name -> raw value text. The request echo above the status line is
// skipped. Values are kept exactly as printed so two queues can be compared.
func parseQueueAttributes(out string) map[string]string {
	attrs := map[string]string{}
	inResponse := false
	for _, line := range strings.Split(out, "\n") {
		line = strings.TrimSpace(line)
		if !inResponse {
			if strings.HasPrefix(line, "status-code = ") {
				inResponse = true
			}
			continue
		}
		paren := strings.Index(line, " (")
		eq := strings.Index(line, ") =")
		if paren <= 0 || eq < paren {
			continue
		}
		name := line[:paren]
		if strings.ContainsAny(name, " :") {
			continue
		}
		attrs[name] = strings.TrimSpace(line[eq+3:])
	}
	return attrs
}

// attrsThatAlwaysDiffer are identity and live-state attributes: they are
// expected to differ between a queue and its copy.
var attrsThatAlwaysDiffer = map[string]bool{
	"attributes-charset":          true,
	"attributes-natural-language": true,
	"printer-name":                true,
	"printer-uuid":                true,
	"printer-id":                  true,
	"printer-uri-supported":       true,
	"printer-icons":               true,
	"printer-more-info":           true,
	"printer-strings-uri":         true,
	"printer-dns-sd-name":         true,
	// printer-type is a bit field that includes "is the default" and live state.
	"printer-type":              true,
	"printer-state":             true,
	"printer-state-message":     true,
	"printer-state-reasons":     true,
	"queued-job-count":          true,
	"printer-alert":             true,
	"printer-alert-description": true,
	"member-names":              true,
	"member-uris":               true,
}

// attrDifference is a setting that differs between the source and the copy.
type attrDifference struct {
	Name   string
	Source string // "" when the source doesn't have it
	Copy   string // "" when the copy doesn't have it
}

// diffQueueAttributes returns the settings that differ between a source queue
// and its copy, sorted by name. Identity and live-state attributes are
// skipped, and so is any value that differs only by the queue's own name
// (such as a URL to the queue). ignore lists further names to skip.
func diffQueueAttributes(source, copyAttrs map[string]string, sourceName, copyName string, ignore map[string]bool) []attrDifference {
	names := map[string]bool{}
	for k := range source {
		names[k] = true
	}
	for k := range copyAttrs {
		names[k] = true
	}
	var diffs []attrDifference
	for name := range names {
		if attrsThatAlwaysDiffer[name] || ignore[name] ||
			strings.HasSuffix(name, "-time") || strings.HasPrefix(name, "marker-") {
			continue
		}
		s, c := source[name], copyAttrs[name]
		if s == c {
			continue
		}
		if s != "" && (strings.ReplaceAll(s, sourceName, copyName) == c ||
			strings.ReplaceAll(s, url.PathEscape(sourceName), url.PathEscape(copyName)) == c) {
			continue
		}
		diffs = append(diffs, attrDifference{Name: name, Source: s, Copy: c})
	}
	sort.Slice(diffs, func(i, j int) bool { return diffs[i].Name < diffs[j].Name })
	return diffs
}

// repairableSettings picks the differences that can be fixed on the copy with
// lpadmin -o: server-side defaults (name-default=value), and a port monitor
// the original was given by hand. A port monitor of "none" can't be set
// explicitly, so that difference is left to be reported.
func repairableSettings(diffs []attrDifference) map[string]string {
	fix := map[string]string{}
	for _, d := range diffs {
		if !isCopyableAttrValue(d.Source) {
			continue
		}
		switch {
		case strings.HasSuffix(d.Name, "-default") && IsValidOptionKey(d.Name):
			fix[d.Name] = d.Source
		case d.Name == "port-monitor" && d.Source != "none":
			fix[d.Name] = d.Source
		}
	}
	return fix
}

func describeDifference(d attrDifference) string {
	show := func(v string) string {
		if v == "" {
			return "not set"
		}
		return fmt.Sprintf("%q", v)
	}
	return fmt.Sprintf("%s differs: the original has %s, the copy has %s", d.Name, show(d.Source), show(d.Copy))
}

// queueAttributes asks cupsd for all of a queue's attributes.
func (a *CLIAdapter) queueAttributes(name string) (map[string]string, error) {
	if !IsValidPrinterName(name) {
		return nil, fmt.Errorf("invalid printer name: %q", name)
	}
	uri := "ipp://localhost/printers/" + url.PathEscape(name)
	req := "{\n" +
		"    OPERATION Get-Printer-Attributes\n" +
		"    GROUP operation-attributes-tag\n" +
		"    ATTR charset attributes-charset utf-8\n" +
		"    ATTR naturalLanguage attributes-natural-language en\n" +
		"    ATTR uri printer-uri $uri\n" +
		"}\n"
	ctx, cancel := context.WithTimeout(context.Background(), a.timeout)
	defer cancel()
	cmd := withCUPSLocale(exec.CommandContext(ctx, "ipptool", "-tv", uri, "/dev/stdin"))
	cmd.Stdin = strings.NewReader(req)
	out, _ := cmd.Output()
	if !strings.Contains(string(out), "status-code = successful-ok") {
		return nil, fmt.Errorf("could not read the settings of %s from CUPS", name)
	}
	return parseQueueAttributes(string(out)), nil
}

// duplicateStepsTime bounds the commands that create and adjust the copy.
const duplicateStepsTime = 30 * time.Second

// DuplicateTimeBudget is the longest a duplicate can take, including reading
// the source, the steps above and removing a failed copy. The HTTP handler
// allows its response this long.
const DuplicateTimeBudget = 90 * time.Second

// DuplicatePrinter creates a new queue with the source queue's settings. The
// source is only read. If the copy can't be made faithfully it is removed
// again; differences that remain in secondary settings are returned as
// warnings.
func (a *CLIAdapter) DuplicatePrinter(source string, params DuplicatePrinterParams) ([]string, error) {
	newName := strings.TrimSpace(params.NewName)
	newURI := strings.TrimSpace(params.URI)

	a.queueMu.Lock()
	defer a.queueMu.Unlock()

	printers, err := a.GetPrinters()
	if err != nil {
		return nil, err
	}
	src, err := checkDuplicateRequest(printers, source, newName, newURI)
	if err != nil {
		return nil, err
	}
	if err := checkDuplicateDescription(params.Description); err != nil {
		return nil, err
	}
	if !currentUserIsCUPSAdmin() {
		return nil, &DuplicateError{DuplicateForbidden, "only CUPS administrators can duplicate a print queue"}
	}

	srcAttrs, err := a.queueAttributes(source)
	if err != nil {
		return nil, err
	}

	spec := duplicateSpec{
		Name:        newName,
		URI:         newURI,
		Description: src.Info,
		Location:    src.Location,
		Shared:      srcAttrs["printer-is-shared"] == "true",
		Attrs:       srcAttrs,
	}
	if params.Description != nil {
		spec.Description = strings.TrimSpace(*params.Description)
	}
	if spec.URI == "" {
		// The source's own address is already in CUPS, so it may use a scheme
		// (a vendor backend) that this app wouldn't accept for a new address.
		spec.URI = src.URI
		if spec.URI == "" || strings.HasPrefix(spec.URI, "-") || strings.ContainsAny(spec.URI, "\r\n\x00") {
			return nil, fmt.Errorf("could not read the connection address of %s", source)
		}
	}
	var srcPPD []byte
	if path := FindPPDFile(source); path != "" {
		if !IsValidDriverOrPPD(path) {
			return nil, fmt.Errorf("the driver file of %s has a name this app can't pass to CUPS safely", source)
		}
		if srcPPD, err = readLimited(path); err != nil {
			return nil, fmt.Errorf("could not read the driver file of %s: %w", source, err)
		}
		spec.PPDPath = path
	}

	ctx, cancel := context.WithTimeout(context.Background(), duplicateStepsTime)
	defer cancel()

	if _, err := a.runCommand(ctx, "lpadmin", duplicatePrinterArgs(spec)...); err != nil {
		// lpadmin can fail after cupsd created the queue (for example on a
		// later option), so make sure nothing half-made is left behind.
		if !a.removeHalfMadeQueue(newName) {
			return nil, fmt.Errorf("failed to create the copy, and a half-made queue named %s could not be removed; delete it: %w", newName, err)
		}
		return nil, fmt.Errorf("failed to create the copy: %w", err)
	}
	// fail removes the copy and says so; if it can't be removed, it says that.
	fail := func(reason string) ([]string, error) {
		if !a.removeHalfMadeQueue(newName) {
			return nil, fmt.Errorf("%s. The copy %s could not be removed; delete it", reason, newName)
		}
		return nil, fmt.Errorf("%s. The copy was removed", reason)
	}

	var warnings []string

	// Match the source's state. The copy starts enabled and accepting (-E).
	if !src.AcceptingJobs {
		if _, err := a.runCommand(ctx, "cupsreject", newName); err != nil {
			return fail(fmt.Sprintf("Failed to set the copy to reject jobs like the original (%v)", err))
		}
	}
	if src.State == "stopped" {
		args := []string{}
		// ipptool prints text with some characters backslash-escaped.
		reason := unescapeIPPToolValue(srcAttrs["printer-state-message"])
		switch {
		case reason == "":
		case isSafeArgument(reason):
			args = append(args, "-r", reason)
		default:
			warnings = append(warnings, "The copy is paused like the original, but the original's pause reason could not be copied.")
		}
		if _, err := a.runCommand(ctx, "cupsdisable", append(args, newName)...); err != nil {
			return fail(fmt.Sprintf("Failed to pause the copy like the original (%v)", err))
		}
	}

	// The driver file must be the same, byte for byte.
	checkDriverFile := func() string {
		if spec.PPDPath == "" {
			return ""
		}
		copyPath := FindPPDFile(newName)
		copyPPD, err := readLimited(copyPath)
		if copyPath == "" || err != nil {
			return "The copy's driver file could not be checked against the original"
		}
		if !bytes.Equal(srcPPD, copyPPD) {
			return "CUPS did not give the copy the same driver file as the original"
		}
		return ""
	}
	if problem := checkDriverFile(); problem != "" {
		return fail(problem)
	}

	// Compare every other setting, fix the ones lpadmin can set, and report
	// what is left.
	ignore := map[string]bool{}
	if newURI != "" {
		ignore["device-uri"] = true
	}
	if params.Description != nil {
		ignore["printer-info"] = true
	}
	if copyAttrs, err := a.queueAttributes(newName); err != nil {
		warnings = append(warnings, "The copy's settings could not be read back to compare them with the original.")
	} else {
		diffs := diffQueueAttributes(srcAttrs, copyAttrs, source, newName, ignore)
		if fix := repairableSettings(diffs); len(fix) > 0 {
			args := []string{"-p", newName}
			for _, k := range sortedKeys(fix) {
				args = append(args, "-o", k+"="+fix[k])
			}
			if _, err := a.runCommand(ctx, "lpadmin", args...); err == nil {
				// Setting these must not have touched the driver file.
				if problem := checkDriverFile(); problem != "" {
					return fail(problem)
				}
				if again, err := a.queueAttributes(newName); err == nil {
					diffs = diffQueueAttributes(srcAttrs, again, source, newName, ignore)
				} else {
					warnings = append(warnings, "Some of the differences listed below were corrected, but the copy's settings could not be read again to confirm which.")
				}
			}
		}
		for _, d := range diffs {
			warnings = append(warnings, describeDifference(d))
		}
	}

	if err := a.accessories().CopyNotes(source, newName); err != nil {
		warnings = append(warnings, "The accessory values were copied, but the notes about which ones were set manually could not be: "+err.Error())
	}

	return warnings, nil
}

// halfMadeQueueCleanupTime is how long removeHalfMadeQueue keeps trying.
const halfMadeQueueCleanupTime = 12 * time.Second

// removeHalfMadeQueue deletes a queue that could not be completed (a copy, or
// a queue being added) and reports whether it is gone. It is only called for
// a name that did not exist before the operation started.
//
// It keeps checking for a short while. cupsd can be restarted while a queue
// is being added (print management software that watches for new queues does
// this), and a request that was waiting for cupsd is then carried out late:
// the queue can appear after the first attempt to delete it. It counts
// as gone once cupsd has answered twice in a row without listing it.
func (a *CLIAdapter) removeHalfMadeQueue(name string) bool {
	src := &cliAccessorySource{a: a}
	deadline := time.Now().Add(halfMadeQueueCleanupTime)
	absent := 0
	for absent < 2 && time.Now().Before(deadline) {
		names, err := src.QueueNames()
		switch {
		case err != nil:
			// cupsd isn't answering yet.
		case containsQueue(names, name):
			absent = 0
			ctx, cancel := context.WithTimeout(context.Background(), a.timeout)
			_, _ = a.runCommand(ctx, "lpadmin", "-x", name) // checked on the next pass
			cancel()
		default:
			absent++
		}
		if absent < 2 {
			time.Sleep(time.Second)
		}
	}
	_ = a.accessories().ForgetQueue(name) // best effort; notes for a missing queue are pruned later anyway
	return absent >= 2
}

// isSafeArgument reports whether free text read from CUPS can be passed as
// the value of a command-line option: no control characters, and nothing
// that could be read as a flag. No shell is involved, so other punctuation
// is harmless.
func isSafeArgument(v string) bool {
	if v == "" || strings.HasPrefix(v, "-") || len(v) > 255 {
		return false
	}
	for _, r := range v {
		if r < 0x20 || r == 0x7f {
			return false
		}
	}
	return true
}

func containsQueue(names []string, name string) bool {
	for _, n := range names {
		if sameQueue(n, name) {
			return true
		}
	}
	return false
}

// DuplicatePrinter copies a queue in the mock store.
func (m *MockAdapter) DuplicatePrinter(source string, params DuplicatePrinterParams) ([]string, error) {
	newName := strings.TrimSpace(params.NewName)
	newURI := strings.TrimSpace(params.URI)

	m.mu.Lock()
	printers := make([]Printer, 0, len(m.printers))
	for _, p := range m.printers {
		printers = append(printers, *p)
	}
	_, err := checkDuplicateRequest(printers, source, newName, newURI)
	if err == nil {
		err = checkDuplicateDescription(params.Description)
	}
	if err != nil {
		m.mu.Unlock()
		return nil, err
	}

	cp := *m.printers[source]
	cp.Name = newName
	if newURI != "" {
		cp.URI = newURI
	}
	if params.Description != nil {
		// Like CUPS, a queue without a description shows its name.
		if cp.Info = strings.TrimSpace(*params.Description); cp.Info == "" {
			cp.Info = newName
		}
	}
	cp.IsDefault = false
	cp.QueuedJobsCount = 0
	cp.Diagnostic = nil
	cp.Alerts = append([]string(nil), cp.Alerts...)
	if cp.State != "stopped" {
		cp.State = "idle"
		cp.StateMessage = "Ready to print"
	}
	if cp.ArchReadiness != nil {
		arch := *cp.ArchReadiness
		cp.ArchReadiness = &arch
	}
	m.printers[newName] = &cp

	if opts, ok := m.options[source]; ok {
		m.options[newName] = &PrinterOptionsResponse{
			PrinterName: newName,
			General:     cloneOptions(opts.General),
			Accessories: cloneOptions(opts.Accessories),
		}
	}
	m.mu.Unlock()

	if err := m.accessories().CopyNotes(source, newName); err != nil {
		return []string{"The notes about manually set accessories could not be copied: " + err.Error()}, nil
	}
	return nil, nil
}

func cloneOptions(in []PrinterOption) []PrinterOption {
	out := make([]PrinterOption, len(in))
	for i, o := range in {
		o.Choices = append([]OptionChoice(nil), o.Choices...)
		out[i] = o
	}
	return out
}

// IsDuplicateError reports the kind of a refused duplicate request.
func IsDuplicateError(err error) (DuplicateErrorKind, bool) {
	var de *DuplicateError
	if errors.As(err, &de) {
		return de.Kind, true
	}
	return 0, false
}
