package cups

import (
	"bufio"
	"compress/gzip"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
)

// ErrDriverNotReadable means a driver's options can't be known until a queue
// uses it: CUPS makes a driverless driver from what the printer reports when
// the queue is set up.
var ErrDriverNotReadable = errors.New("this driver is made from the printer when the queue is set up")

// accessoriesNotPutBack says what is left when putting back the accessories
// set in this app fails after a swap.
func accessoriesNotPutBack(err error) string {
	return "The driver was updated, but the Hardware Accessories set in this app couldn't be put back (" + err.Error() + "). Check them in the Hardware Accessories tab."
}

// DriverOptionsFromPPD lists a driver's options the way GetPrinterOptions
// lists a queue's, each starting from the driver's own default, so the two
// can be compared before a swap. libcups lists a choice called "Custom" as
// "_Custom", and so does this.
func DriverOptionsFromPPD(name string, ppd *PPDSummary) *PrinterOptionsResponse {
	resp := &PrinterOptionsResponse{PrinterName: name, General: []PrinterOption{}, Accessories: []PrinterOption{}}
	for _, o := range ppd.Options {
		def := ppd.Defaults[o.Key]
		value := def
		if value == "Custom" {
			value = "_Custom"
		}
		opt := PrinterOption{
			Key:           o.Key,
			DisplayName:   o.Label,
			DefaultValue:  value,
			CurrentValue:  value,
			DriverDefault: def,
			Choices:       make([]OptionChoice, 0, len(o.Choices)),
		}
		for _, c := range o.Choices {
			if c.Name == "Custom" {
				c.Name = "_Custom"
			}
			c.IsDefault = c.Name == value
			opt.Choices = append(opt.Choices, c)
		}
		if ppd.Option(o.Key) != nil {
			opt.Group = "accessories"
			resp.Accessories = append(resp.Accessories, opt)
		} else {
			opt.Group = "general"
			resp.General = append(resp.General, opt)
		}
	}
	return resp
}

// GetDriverOptions reads a driver from the list without using it, so the
// Swap Driver tab can show what a queue keeps. A driver file is read
// directly; a driver CUPS assembles (drv:///) comes from cups-driverd, as
// lpadmin -m gets it. A raw queue has no options. It returns
// ErrDriverNotReadable for a driverless driver.
func (a *CLIAdapter) GetDriverOptions(driver string) (*PrinterOptionsResponse, error) {
	if !IsValidDriverOrPPD(driver) {
		return nil, fmt.Errorf("invalid driver: %q", driver)
	}
	switch {
	case driver == "raw":
		return &PrinterOptionsResponse{PrinterName: driver, General: []PrinterOption{}, Accessories: []PrinterOption{}}, nil
	case driver == "everywhere" || strings.HasPrefix(driver, "ippeve://"):
		return nil, ErrDriverNotReadable
	}
	var data []byte
	if path := DriverPPDPath(driver); path != "" {
		data, _ = readMaybeGzipped(path) // unreadable: ask cups-driverd below
	}
	if len(data) == 0 {
		ctx, cancel := context.WithTimeout(context.Background(), a.timeout)
		defer cancel()
		var err error
		if data, err = driverdCat(ctx, driver); err != nil {
			return nil, err
		}
	}
	return DriverOptionsFromPPD(driver, ParsePPDSummary(data)), nil
}

// driverdCat returns the PPD that cups-driverd makes for a listed driver:
// what lpadmin -m installs, drv:/// drivers included.
func driverdCat(ctx context.Context, driver string) ([]byte, error) {
	for _, bin := range cupsDriverdPaths {
		if _, err := os.Stat(bin); err != nil {
			continue
		}
		cmd := withCUPSLocale(exec.CommandContext(ctx, bin, "cat", driver))
		cmd.Stdin = nil
		data, err := cmd.Output()
		if err != nil {
			return nil, fmt.Errorf("failed to read driver PPD %s: %w", driver, err)
		}
		if len(data) > maxPPDSize {
			data = data[:maxPPDSize]
		}
		return data, nil
	}
	return nil, fmt.Errorf("cups-driverd not found")
}

// readMaybeGzipped reads a PPD file, which may be gzipped, up to maxPPDSize.
func readMaybeGzipped(path string) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	br := bufio.NewReader(f)
	var r io.Reader = br
	if magic, _ := br.Peek(2); len(magic) == 2 && magic[0] == 0x1f && magic[1] == 0x8b {
		zr, err := gzip.NewReader(br)
		if err != nil {
			return nil, fmt.Errorf("failed to read %s: %w", path, err)
		}
		defer zr.Close()
		r = zr
	}
	return io.ReadAll(io.LimitReader(r, maxPPDSize))
}
