package api

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/PaperCutSoftware/cups-web-interface/internal/cups"
	"github.com/PaperCutSoftware/cups-web-interface/internal/version"
	"io"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

func (s *Server) handleSystemStatus(w http.ResponseWriter, r *http.Request) {
	status, err := s.adapter.GetSystemStatus()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	status.AppVersion = version.Version
	writeJSON(w, http.StatusOK, status)
}

func (s *Server) handleGetPrinters(w http.ResponseWriter, r *http.Request) {
	printers, err := s.adapter.GetPrinters()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if printers == nil {
		printers = []cups.Printer{}
	}
	writeJSON(w, http.StatusOK, printers)
}

func (s *Server) handleGetPrinter(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if !cups.IsValidPrinterName(name) {
		writeError(w, http.StatusBadRequest, "invalid printer name")
		return
	}

	printer, err := s.adapter.GetPrinter(name)
	if err != nil {
		writeError(w, http.StatusNotFound, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, printer)
}

func (s *Server) handlePausePrinter(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if !cups.IsValidPrinterName(name) {
		writeError(w, http.StatusBadRequest, "invalid printer name")
		return
	}

	if err := s.adapter.PausePrinter(name); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.events.Broadcast(SSEEvent{Type: "printer_update", Action: "pause", Target: name})
	writeJSON(w, http.StatusOK, map[string]string{
		"status":  "ok",
		"message": "printer paused successfully",
	})
}

func (s *Server) handleResumePrinter(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if !cups.IsValidPrinterName(name) {
		writeError(w, http.StatusBadRequest, "invalid printer name")
		return
	}

	if err := s.adapter.ResumePrinter(name); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.events.Broadcast(SSEEvent{Type: "printer_update", Action: "resume", Target: name})
	writeJSON(w, http.StatusOK, map[string]string{
		"status":  "ok",
		"message": "printer resumed successfully",
	})
}

func (s *Server) handleSetDefaultPrinter(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if !cups.IsValidPrinterName(name) {
		writeError(w, http.StatusBadRequest, "invalid printer name")
		return
	}

	if err := s.adapter.SetDefaultPrinter(name); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.events.Broadcast(SSEEvent{Type: "printer_update", Action: "default", Target: name})
	writeJSON(w, http.StatusOK, map[string]string{
		"status":  "ok",
		"message": "default printer updated successfully",
	})
}

func (s *Server) handlePurgePrinter(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if !cups.IsValidPrinterName(name) {
		writeError(w, http.StatusBadRequest, "invalid printer name")
		return
	}

	if err := s.adapter.PurgeQueue(name); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.events.Broadcast(SSEEvent{Type: "printer_update", Action: "purge", Target: name})
	writeJSON(w, http.StatusOK, map[string]string{
		"status":  "ok",
		"message": "printer queue purged successfully",
	})
}

// cupsReason is what a CUPS tool said when it refused, without the command
// line around it ("lpadmin: Forbidden."), or err's text when it wasn't a tool.
func cupsReason(err error) string {
	var cmdErr *cups.CommandError
	if errors.As(err, &cmdErr) && cmdErr.Detail != "" {
		return cmdErr.Detail
	}
	return err.Error()
}

func (s *Server) handleDeletePrinter(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if !cups.IsValidPrinterName(name) {
		writeError(w, http.StatusBadRequest, "invalid printer name")
		return
	}

	if err := s.adapter.DeletePrinter(name); err != nil {
		if errors.Is(err, cups.ErrPrinterNotFound) {
			writeError(w, http.StatusNotFound, err.Error())
			return
		}
		writeError(w, http.StatusInternalServerError, cupsReason(err))
		return
	}
	s.events.Broadcast(SSEEvent{Type: "printer_update", Action: "delete", Target: name})
	writeJSON(w, http.StatusOK, map[string]string{
		"status":  "ok",
		"message": "printer queue deleted successfully",
	})
}

func (s *Server) handleGetJobs(w http.ResponseWriter, r *http.Request) {
	which := r.URL.Query().Get("which")
	if which == "" {
		which = "active"
	}
	printer := r.URL.Query().Get("printer")

	jobs, err := s.adapter.GetJobs(which, printer)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if jobs == nil {
		jobs = []cups.Job{}
	}
	writeJSON(w, http.StatusOK, jobs)
}

func (s *Server) handleCancelJob(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !cups.IsValidJobID(id) {
		writeError(w, http.StatusBadRequest, "invalid job ID format")
		return
	}

	if err := s.adapter.CancelJob(id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.events.Broadcast(SSEEvent{Type: "job_update", Action: "cancel", Target: id})
	writeJSON(w, http.StatusOK, map[string]string{
		"status":  "ok",
		"message": "job cancelled successfully",
	})
}

func (s *Server) handleHoldJob(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !cups.IsValidJobID(id) {
		writeError(w, http.StatusBadRequest, "invalid job ID format")
		return
	}

	if err := s.adapter.HoldJob(id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.events.Broadcast(SSEEvent{Type: "job_update", Action: "hold", Target: id})
	writeJSON(w, http.StatusOK, map[string]string{
		"status":  "ok",
		"message": "job held successfully",
	})
}

func (s *Server) handleReleaseJob(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !cups.IsValidJobID(id) {
		writeError(w, http.StatusBadRequest, "invalid job ID format")
		return
	}

	if err := s.adapter.ReleaseJob(id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.events.Broadcast(SSEEvent{Type: "job_update", Action: "release", Target: id})
	writeJSON(w, http.StatusOK, map[string]string{
		"status":  "ok",
		"message": "job released successfully",
	})
}

func (s *Server) handleRestartJob(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !cups.IsValidJobID(id) {
		writeError(w, http.StatusBadRequest, "invalid job ID format")
		return
	}

	if err := s.adapter.RestartJob(id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.events.Broadcast(SSEEvent{Type: "job_update", Action: "restart", Target: id})
	writeJSON(w, http.StatusOK, map[string]string{
		"status":  "ok",
		"message": "job restarted successfully",
	})
}

// handleGetPrinterOptions returns configurable options for a printer.
func (s *Server) handleGetPrinterOptions(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if name == "" {
		writeError(w, http.StatusBadRequest, "printer name is required")
		return
	}

	opts, err := s.adapter.GetPrinterOptions(name)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, opts)
}

// handleSetPrinterOptions updates options for a printer.
func (s *Server) handleSetPrinterOptions(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if !cups.IsValidPrinterName(name) {
		writeError(w, http.StatusBadRequest, "invalid printer name")
		return
	}

	var req struct {
		Options map[string]string `json:"options"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}

	for k, v := range req.Options {
		if !cups.IsValidOptionKey(k) {
			writeError(w, http.StatusBadRequest, fmt.Sprintf("invalid option key %q", k))
			return
		}
		if !cups.IsValidOptionValue(v) {
			writeError(w, http.StatusBadRequest, fmt.Sprintf("invalid option value for key %q", k))
			return
		}
	}

	if err := s.adapter.SetPrinterOptions(name, req.Options); err != nil {
		if errors.Is(err, cups.ErrPrinterNotFound) {
			writeError(w, http.StatusNotFound, fmt.Sprintf("no print queue named %q", name))
			return
		}
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	s.events.Broadcast(SSEEvent{Type: "printer_update", Action: "options_change", Target: name})
	writeJSON(w, http.StatusOK, map[string]string{
		"status":  "ok",
		"message": "printer options updated successfully",
	})
}

// handleGetPrinterAudit returns detailed binary slices and Rosetta 2 audit for a printer.
func (s *Server) handleGetPrinterAudit(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if !cups.IsValidPrinterName(name) {
		writeError(w, http.StatusBadRequest, "invalid printer name")
		return
	}

	audit, err := s.adapter.GetPrinterAudit(name)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, audit)
}

// handleGetDriverAudit checks one driver from the list (?driver=<name>) for
// Rosetta 2, before a queue uses it. It answers null for a driver with no
// PPD file to check, so the page shows nothing rather than a guess.
func (s *Server) handleGetDriverAudit(w http.ResponseWriter, r *http.Request) {
	driver := strings.TrimSpace(r.URL.Query().Get("driver"))
	if driver == "" || !cups.IsValidDriverOrPPD(driver) {
		writeError(w, http.StatusBadRequest, "invalid driver")
		return
	}
	audit, err := s.adapter.GetDriverAudit(driver)
	if errors.Is(err, cups.ErrDriverNotChecked) {
		writeJSON(w, http.StatusOK, nil)
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, audit)
}

// DriverOptionsResponse is a driver's options read before a swap. Readable is
// false for a driverless driver, whose options come from the printer.
type DriverOptionsResponse struct {
	Readable bool                         `json:"readable"`
	Options  *cups.PrinterOptionsResponse `json:"options,omitempty"`
}

// handleGetDriverOptions reads one driver from the list (?driver=<name>)
// without using it, so the Swap Driver tab can show what the queue keeps.
func (s *Server) handleGetDriverOptions(w http.ResponseWriter, r *http.Request) {
	driver := strings.TrimSpace(r.URL.Query().Get("driver"))
	if driver == "" || !cups.IsValidDriverOrPPD(driver) {
		writeError(w, http.StatusBadRequest, "invalid driver")
		return
	}
	opts, err := s.adapter.GetDriverOptions(driver)
	if errors.Is(err, cups.ErrDriverNotReadable) {
		writeJSON(w, http.StatusOK, DriverOptionsResponse{Readable: false})
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, DriverOptionsResponse{Readable: true, Options: opts})
}

// handleGetFleetAudit returns global Rosetta 2 readiness summary across all queues.
func (s *Server) handleGetFleetAudit(w http.ResponseWriter, r *http.Request) {
	summary, err := s.adapter.GetFleetAudit()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, summary)
}

func (s *Server) handleAddPrinter(w http.ResponseWriter, r *http.Request) {
	// lpadmin can take a while (see cups.AddPrinterTimeBudget). Give the
	// response longer than the server's default write timeout so the outcome
	// always reaches the admin.
	_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(cups.AddPrinterTimeBudget))

	var params cups.AddPrinterParams
	var ppd []byte
	if strings.HasPrefix(r.Header.Get("Content-Type"), "multipart/form-data") {
		// A queue with an uploaded driver: the settings as JSON in "params",
		// the PPD (or .ppd.gz) in "ppd".
		r.Body = http.MaxBytesReader(w, r.Body, maxPPDUpload+64<<10)
		if err := r.ParseMultipartForm(maxPPDUpload); err != nil {
			writeError(w, http.StatusBadRequest, "failed to parse multipart form")
			return
		}
		// Best effort: this only removes the form's temporary files, which are
		// rarely written for uploads under the 10 MB memory limit.
		defer r.MultipartForm.RemoveAll()
		if err := json.Unmarshal([]byte(r.FormValue("params")), &params); err != nil {
			writeError(w, http.StatusBadRequest, "invalid request body")
			return
		}
		file, _, err := r.FormFile("ppd")
		if err != nil {
			writeError(w, http.StatusBadRequest, "missing 'ppd' file in form data")
			return
		}
		defer file.Close()
		if ppd, err = readPPDUpload(file); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
	} else if err := json.NewDecoder(r.Body).Decode(&params); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}

	name := strings.TrimSpace(params.Name)
	if !cups.IsValidPrinterName(name) {
		writeError(w, http.StatusBadRequest, "invalid printer name: max 127 bytes, must not start with '-', and no spaces, control characters or / \\ ' \" ? #")
		return
	}

	// Prevent silent queue overwriting. CUPS ignores case in queue names, so
	// "office" would overwrite an existing "Office".
	printers, err := s.adapter.GetPrinters()
	if err != nil {
		// Without the list a clash can't be ruled out, and lpadmin would
		// overwrite an existing queue.
		writeError(w, http.StatusInternalServerError, "could not check for an existing queue with this name: "+err.Error())
		return
	}
	if existing := cups.FindPrinterFold(printers, name); existing != nil {
		writeError(w, http.StatusConflict, fmt.Sprintf("a printer queue named %q already exists; choose a different name or edit the existing printer", existing.Name))
		return
	}

	if !cups.IsValidPrinterURI(params.URI) {
		writeError(w, http.StatusBadRequest, "invalid printer connection URI: use an ipp, ipps, http, https, socket, lpd, usb, smb, dnssd or mdns address (or file:/dev/null for a null queue) without control characters or malformed %-escapes")
		return
	}

	if params.PPDPath != "" && !cups.IsValidDriverOrPPD(params.PPDPath) {
		writeError(w, http.StatusBadRequest, "invalid or untrusted PPD file path")
		return
	}
	if params.Model != "" && !cups.IsValidDriverOrPPD(params.Model) {
		writeError(w, http.StatusBadRequest, "invalid or untrusted driver model identifier")
		return
	}

	if ppd != nil {
		if params.PPDPath != "" || params.Model != "" {
			writeError(w, http.StatusBadRequest, "send either an uploaded PPD or a driver, not both")
			return
		}
		// The same checks as the validate endpoint: the upload is checked
		// again here because it is the copy that will be installed.
		res, err := s.adapter.ValidatePPD(ppd)
		if err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
		if !res.Valid {
			writeError(w, http.StatusBadRequest, "the uploaded PPD didn't pass the checks: "+strings.Join(res.Errors, "; "))
			return
		}
		params.PPDContent = ppd
	}

	if err := s.adapter.AddPrinter(params); err != nil {
		status := http.StatusInternalServerError
		if errors.Is(err, cups.ErrQueueExists) {
			status = http.StatusConflict
		}
		writeError(w, status, err.Error())
		return
	}

	s.events.Broadcast(SSEEvent{Type: "printer_update", Action: "create", Target: name})
	writeJSON(w, http.StatusCreated, map[string]interface{}{
		"status":  "ok",
		"message": "printer queue created successfully",
		"name":    name,
	})
}

// handleDuplicatePrinter creates a copy of a queue under a new name. The
// source queue is not changed.
func (s *Server) handleDuplicatePrinter(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if !cups.IsValidPrinterName(name) {
		writeError(w, http.StatusBadRequest, "invalid printer name")
		return
	}

	// Duplicating runs several CUPS commands and, if one fails, waits for the
	// half-made copy to be removed. Give the response longer than the
	// server's default write timeout so the outcome always reaches the admin.
	_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(cups.DuplicateTimeBudget))

	var params cups.DuplicatePrinterParams
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&params); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	params.NewName = strings.TrimSpace(params.NewName)
	params.URI = strings.TrimSpace(params.URI)

	warnings, err := s.adapter.DuplicatePrinter(name, params)
	if err != nil {
		status := http.StatusInternalServerError
		if kind, ok := cups.IsDuplicateError(err); ok {
			switch kind {
			case cups.DuplicateInvalid:
				status = http.StatusBadRequest
			case cups.DuplicateNotFound:
				status = http.StatusNotFound
			case cups.DuplicateExists:
				status = http.StatusConflict
			case cups.DuplicateForbidden:
				status = http.StatusForbidden
			}
		}
		writeError(w, status, err.Error())
		return
	}
	if warnings == nil {
		warnings = []string{}
	}

	s.events.Broadcast(SSEEvent{Type: "printer_update", Action: "create", Target: params.NewName})
	writeJSON(w, http.StatusCreated, map[string]interface{}{
		"status":   "ok",
		"message":  "printer queue duplicated successfully",
		"name":     params.NewName,
		"warnings": warnings,
	})
}

func (s *Server) handleModifyPrinter(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if !cups.IsValidPrinterName(name) {
		writeError(w, http.StatusBadRequest, "invalid printer name")
		return
	}

	var params cups.ModifyPrinterParams
	if err := json.NewDecoder(r.Body).Decode(&params); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}

	if params.URI != "" && !cups.IsValidPrinterURI(params.URI) {
		writeError(w, http.StatusBadRequest, "invalid printer connection URI: use an ipp, ipps, http, https, socket, lpd, usb, smb, dnssd or mdns address (or file:/dev/null for a null queue) without control characters or malformed %-escapes")
		return
	}

	if err := s.adapter.ModifyPrinter(name, params); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	s.events.Broadcast(SSEEvent{Type: "printer_update", Action: "modify", Target: name})
	writeJSON(w, http.StatusOK, map[string]string{
		"status":  "ok",
		"message": "printer updated successfully",
	})
}

func (s *Server) handleSetPrinterDriver(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if !cups.IsValidPrinterName(name) {
		writeError(w, http.StatusBadRequest, "invalid printer name")
		return
	}

	// lpadmin -p creates a queue that doesn't exist, so a swap on a queue
	// deleted elsewhere would quietly make a new one with no address.
	printers, err := s.adapter.GetPrinters()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not check the print queue: "+err.Error())
		return
	}
	if cups.FindPrinterFold(printers, name) == nil {
		writeError(w, http.StatusNotFound, fmt.Sprintf("no print queue named %q", name))
		return
	}

	if strings.HasPrefix(r.Header.Get("Content-Type"), "multipart/form-data") {
		s.setPrinterDriverFromUpload(w, r, name)
		return
	}

	var req struct {
		Driver string `json:"driver"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || strings.TrimSpace(req.Driver) == "" {
		writeError(w, http.StatusBadRequest, "driver/ppd identifier is required")
		return
	}

	if !cups.IsValidDriverOrPPD(req.Driver) {
		writeError(w, http.StatusBadRequest, "invalid or untrusted driver model or PPD path: must be a system model or reside in /Library/Printers or /usr/share/cups/model")
		return
	}

	// A warning means the driver was changed and a later step failed: the
	// swap succeeded, so it isn't answered as an error.
	warning, err := s.adapter.SetPrinterDriver(name, req.Driver)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	resp := map[string]string{
		"status":  "ok",
		"message": "printer driver swapped successfully",
	}
	if warning != "" {
		resp["warning"] = warning
	}

	s.events.Broadcast(SSEEvent{Type: "printer_update", Action: "driver_swap", Target: name})
	writeJSON(w, http.StatusOK, resp)
}

// setPrinterDriverFromUpload swaps a queue to a driver uploaded as "ppd"
// (a .ppd or .ppd.gz), after the same checks as the validate endpoint.
func (s *Server) setPrinterDriverFromUpload(w http.ResponseWriter, r *http.Request, name string) {
	r.Body = http.MaxBytesReader(w, r.Body, maxPPDUpload+64<<10)
	if err := r.ParseMultipartForm(maxPPDUpload); err != nil {
		writeError(w, http.StatusBadRequest, "failed to parse multipart form")
		return
	}
	// Best effort: this only removes the form's temporary files.
	defer r.MultipartForm.RemoveAll()
	file, _, err := r.FormFile("ppd")
	if err != nil {
		writeError(w, http.StatusBadRequest, "missing 'ppd' file in form data")
		return
	}
	defer file.Close()
	ppd, err := readPPDUpload(file)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	res, err := s.adapter.ValidatePPD(ppd)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if !res.Valid {
		writeError(w, http.StatusBadRequest, "the uploaded PPD didn't pass the checks: "+strings.Join(res.Errors, "; "))
		return
	}

	warning, err := s.adapter.SetPrinterDriverPPD(name, ppd)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	s.events.Broadcast(SSEEvent{Type: "printer_update", Action: "driver_swap", Target: name})
	resp := map[string]string{
		"status":  "ok",
		"message": "printer driver swapped successfully",
	}
	if warning != "" {
		resp["warning"] = warning
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handlePrintTestPage(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if !cups.IsValidPrinterName(name) {
		writeError(w, http.StatusBadRequest, "invalid printer name")
		return
	}

	jobID, err := s.adapter.PrintTestPage(name)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	s.events.Broadcast(SSEEvent{Type: "job_update", Action: "create", Target: name})
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"status":  "ok",
		"message": "test page submitted successfully",
		"job_id":  jobID,
	})
}

func (s *Server) handleGetDrivers(w http.ResponseWriter, r *http.Request) {
	search := r.URL.Query().Get("search")
	if search == "" {
		search = r.URL.Query().Get("make")
	}

	drivers, err := s.adapter.GetDrivers(search)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if drivers == nil {
		drivers = []cups.DriverInfo{}
	}
	writeJSON(w, http.StatusOK, drivers)
}

func (s *Server) handleValidatePPD(w http.ResponseWriter, r *http.Request) {
	// Limit request body to 10MB to prevent memory exhaustion DoS
	r.Body = http.MaxBytesReader(w, r.Body, maxPPDUpload)

	var content []byte
	var err error

	if strings.HasPrefix(r.Header.Get("Content-Type"), "multipart/form-data") {
		if err := r.ParseMultipartForm(maxPPDUpload); err != nil {
			writeError(w, http.StatusBadRequest, "failed to parse multipart form")
			return
		}
		file, _, fileErr := r.FormFile("ppd")
		if fileErr != nil {
			writeError(w, http.StatusBadRequest, "missing 'ppd' file in form data")
			return
		}
		defer file.Close()
		content, err = readPPDUpload(file)
	} else {
		content, err = readPPDUpload(r.Body)
	}
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	res, err := s.adapter.ValidatePPD(content)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

// maxPPDUpload is the largest PPD upload accepted, as sent.
const maxPPDUpload = 10 << 20

// maxPPDSize is the largest PPD accepted once a .ppd.gz upload is unpacked.
const maxPPDSize = 50 << 20

// readPPDUpload reads an uploaded PPD and unpacks it if it is gzipped, so
// the checks see the text that will be installed.
func readPPDUpload(file io.Reader) ([]byte, error) {
	content, err := io.ReadAll(file)
	if err != nil {
		return nil, errors.New("failed to read uploaded file")
	}
	if len(content) < 2 || content[0] != 0x1f || content[1] != 0x8b {
		return content, nil
	}
	zr, err := gzip.NewReader(bytes.NewReader(content))
	if err != nil {
		return nil, errors.New("the uploaded .gz file couldn't be unpacked")
	}
	out, err := io.ReadAll(io.LimitReader(zr, maxPPDSize+1))
	if err != nil {
		return nil, errors.New("the uploaded .gz file couldn't be unpacked")
	}
	if len(out) > maxPPDSize {
		return nil, fmt.Errorf("the unpacked PPD is larger than %d MB", maxPPDSize>>20)
	}
	return out, nil
}

func (s *Server) handleGetServerSettings(w http.ResponseWriter, r *http.Request) {
	settings, err := s.adapter.GetServerSettings()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, settings)
}

func (s *Server) handleSetServerSettings(w http.ResponseWriter, r *http.Request) {
	var settings cups.ServerSettings
	if err := json.NewDecoder(r.Body).Decode(&settings); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if settings.LogLevel != "" && !slices.Contains(cups.SettableLogLevels, settings.LogLevel) {
		writeError(w, http.StatusBadRequest, "log_level must be one of: "+strings.Join(cups.SettableLogLevels, ", "))
		return
	}

	if err := s.adapter.SetServerSettings(settings); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	s.events.Broadcast(SSEEvent{Type: "server_settings", Action: "update"})
	writeJSON(w, http.StatusOK, map[string]string{
		"status":  "ok",
		"message": "server settings updated successfully",
	})
}

func (s *Server) handleGetSystemLogs(w http.ResponseWriter, r *http.Request) {
	lines := 100
	if lStr := r.URL.Query().Get("lines"); lStr != "" {
		if parsed, err := strconv.Atoi(lStr); err == nil && parsed > 0 {
			lines = parsed
			if lines > cups.MaxLogLines {
				lines = cups.MaxLogLines
			}
		}
	}
	level := r.URL.Query().Get("level")
	if level == "" {
		level = "all"
	}
	// hours is the period the logs page shows and counts over, chosen on the
	// page. CUPS keeps only two log files, so more than 30 days rarely helps.
	hours := defaultLogHours
	if hStr := r.URL.Query().Get("hours"); hStr != "" {
		parsed, err := strconv.Atoi(hStr)
		if err != nil || parsed < 1 || parsed > maxLogHours {
			writeError(w, http.StatusBadRequest, fmt.Sprintf("hours must be a whole number from 1 to %d", maxLogHours))
			return
		}
		hours = parsed
	}

	// q searches every entry in the period, not only the ones listed, and
	// cause keeps one diagnosed root cause (the page's cause chips).
	search := r.URL.Query().Get("q")
	// Characters, not bytes, as the page's search box counts them.
	if utf8.RuneCountInString(search) > maxLogSearchLen {
		writeError(w, http.StatusBadRequest, fmt.Sprintf("search text must be at most %d characters", maxLogSearchLen))
		return
	}
	cause := r.URL.Query().Get("cause")
	if cause != "" && !logCauseCode.MatchString(cause) {
		writeError(w, http.StatusBadRequest, "invalid cause")
		return
	}

	// printer and job scope the page to one queue or job, as its "View logs"
	// links do.
	printer := r.URL.Query().Get("printer")
	if printer != "" && !cups.IsValidPrinterName(printer) {
		writeError(w, http.StatusBadRequest, "invalid printer name")
		return
	}
	job := r.URL.Query().Get("job")
	if job != "" && !logJobID.MatchString(job) {
		writeError(w, http.StatusBadRequest, "invalid job ID")
		return
	}

	// group=1 lists runs of repeats, group=kind every entry of one kind in
	// one row; row asks for the details of one row of either.
	groupBy := r.URL.Query().Get("group")
	group := groupBy == "1" || groupBy == "kind"
	row := r.URL.Query().Get("row")
	if row != "" && (!group || !logRowID.MatchString(row)) {
		writeError(w, http.StatusBadRequest, "invalid row")
		return
	}

	// from and to (Unix seconds) zoom into part of the period; hide lists
	// kinds to leave out.
	var from, to time.Time
	if fStr, tStr := r.URL.Query().Get("from"), r.URL.Query().Get("to"); fStr != "" || tStr != "" {
		f, errF := strconv.ParseInt(fStr, 10, 64)
		t, errT := strconv.ParseInt(tStr, 10, 64)
		if errF != nil || errT != nil || f <= 0 || t <= f {
			writeError(w, http.StatusBadRequest, "from and to must be Unix times, from before to")
			return
		}
		from, to = time.Unix(f, 0), time.Unix(t, 0)
	}
	var hide []string
	if h := r.URL.Query().Get("hide"); h != "" {
		hide = strings.Split(h, ",")
		if len(hide) > maxLogHide {
			writeError(w, http.StatusBadRequest, fmt.Sprintf("at most %d kinds can be hidden", maxLogHide))
			return
		}
		for _, k := range hide {
			if !logKindID.MatchString(k) {
				writeError(w, http.StatusBadRequest, "invalid kind to hide")
				return
			}
		}
	}

	logs, err := s.adapter.GetLogs(cups.LogQuery{
		Lines:   lines,
		Level:   level,
		Hours:   hours,
		Printer: printer,
		Job:     job,
		Search:  search,
		Cause:   cause,
		From:    from,
		To:      to,
		Hide:    hide,
		Group:   group,
		ByKind:  groupBy == "kind",
		Row:     row,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if row != "" && logs.Detail == nil {
		writeError(w, http.StatusNotFound, "that row is no longer in the log")
		return
	}
	writeJSON(w, http.StatusOK, logs)
}

const (
	defaultLogHours = 24
	maxLogHours     = 30 * 24
	maxLogSearchLen = 200
	maxLogHide      = 50
)

// logKindID is the form of a kind of log entry (LogRow.Kind).
var logKindID = regexp.MustCompile(`^p[0-9a-f]{16}$`)

// logCauseCode is the form of a diagnostic code, such as "filter_failed".
var logCauseCode = regexp.MustCompile(`^[a-z0-9_]{1,64}$`)

// logRowID is the form of a row ID of the grouped logs list: r for a run,
// p for a kind.
var logRowID = regexp.MustCompile(`^[rp][0-9a-f]{16}$`)

// logJobID is the form of a CUPS job ID.
var logJobID = regexp.MustCompile(`^[0-9]{1,10}$`)

func (s *Server) handleGetLaunchAgent(w http.ResponseWriter, r *http.Request) {
	status, err := s.adapter.GetLaunchAgentStatus()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, status)
}

// handleSetStartAtLogin turns starting this web interface at login on or
// off. It doesn't start or stop anything now, so the page making the request
// keeps working.
func (s *Server) handleSetStartAtLogin(w http.ResponseWriter, r *http.Request) {
	var body struct {
		StartAtLogin *bool `json:"start_at_login"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.StartAtLogin == nil {
		writeError(w, http.StatusBadRequest, `request body must be {"start_at_login": true} or {"start_at_login": false}`)
		return
	}

	status, err := s.adapter.GetLaunchAgentStatus()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if !status.Supported {
		writeError(w, http.StatusBadRequest, "starting at login is only supported on macOS")
		return
	}

	if err := s.adapter.SetStartAtLogin(*body.StartAtLogin); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	action := "disable"
	if *body.StartAtLogin {
		action = "enable"
	}
	s.events.Broadcast(SSEEvent{Type: "launchagent", Action: action})
	writeJSON(w, http.StatusOK, map[string]any{"status": "ok", "start_at_login": *body.StartAtLogin})
}
