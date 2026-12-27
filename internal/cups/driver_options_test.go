package cups

import (
	"bytes"
	"compress/gzip"
	"os"
	"path/filepath"
	"testing"
)

const driverOptionsPPD = `*PPD-Adobe: "4.3"
*NickName: "Test Mono"
*OpenGroup: General/General
*OpenUI *PageSize/Media Size: PickOne
*DefaultPageSize: A4
*PageSize Letter/US Letter: "<</PageSize[612 792]>>setpagedevice"
*PageSize A4/A4: "<</PageSize[595 842]>>
setpagedevice"
*CloseUI: *PageSize
*OpenUI *ColorModel/Color Mode: PickOne
*DefaultColorModel: Gray
*ColorModel Gray/Black & White: ""
*CloseUI: *ColorModel
*OpenUI *Stapling/Staple: PickOne
*DefaultStapling: Custom
*Stapling None/Off: ""
*Stapling Custom/Custom: ""
*CloseUI: *Stapling
*CloseGroup: General
*OpenGroup: InstallableOptions/Options Installed
*OpenUI *Finisher/Finisher: PickOne
*DefaultFinisher: None
*Finisher None/None: ""
*Finisher FS533/FS-533: ""
*CloseUI: *Finisher
*CloseGroup: InstallableOptions
`

func TestDriverOptionsFromPPD(t *testing.T) {
	resp := DriverOptionsFromPPD("drv:///test.ppd", ParsePPDSummary([]byte(driverOptionsPPD)))

	keys := func(list []PrinterOption) []string {
		var out []string
		for _, o := range list {
			out = append(out, o.Key)
		}
		return out
	}
	if got := keys(resp.General); len(got) != 3 || got[0] != "PageSize" || got[1] != "ColorModel" || got[2] != "Stapling" {
		t.Fatalf("general options in PPD order = %v", got)
	}
	if got := keys(resp.Accessories); len(got) != 1 || got[0] != "Finisher" {
		t.Fatalf("accessories = %v", got)
	}

	size := resp.General[0]
	if size.DisplayName != "Media Size" || size.CurrentValue != "A4" || size.DriverDefault != "A4" || size.Group != "general" {
		t.Errorf("PageSize = %+v", size)
	}
	// A multi-line PostScript value doesn't end the option early.
	if len(size.Choices) != 2 || size.Choices[0].Label != "US Letter" || !size.Choices[1].IsDefault {
		t.Errorf("PageSize choices = %+v", size.Choices)
	}

	// libcups lists a choice called "Custom" as "_Custom"; the driver file keeps "Custom".
	staple := resp.General[2]
	if staple.CurrentValue != "_Custom" || staple.DriverDefault != "Custom" || staple.Choices[1].Name != "_Custom" {
		t.Errorf("Stapling = %+v", staple)
	}
	if fin := resp.Accessories[0]; fin.Group != "accessories" || fin.CurrentValue != "None" || len(fin.Choices) != 2 {
		t.Errorf("Finisher = %+v", fin)
	}
}

func TestReadMaybeGzipped(t *testing.T) {
	dir := t.TempDir()
	plain := filepath.Join(dir, "a.ppd")
	zipped := filepath.Join(dir, "a.ppd.gz")
	if err := os.WriteFile(plain, []byte(driverOptionsPPD), 0o600); err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	zw := gzip.NewWriter(&buf)
	_, _ = zw.Write([]byte(driverOptionsPPD))
	_ = zw.Close()
	if err := os.WriteFile(zipped, buf.Bytes(), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{plain, zipped} {
		data, err := readMaybeGzipped(path)
		if err != nil || string(data) != driverOptionsPPD {
			t.Errorf("%s: got %d bytes, err %v", filepath.Base(path), len(data), err)
		}
	}
}

func TestCLIGetDriverOptionsUnreadable(t *testing.T) {
	a := &CLIAdapter{}
	if _, err := a.GetDriverOptions("everywhere"); err != ErrDriverNotReadable {
		t.Errorf("everywhere: err = %v, want ErrDriverNotReadable", err)
	}
	resp, err := a.GetDriverOptions("raw")
	if err != nil || len(resp.General) != 0 || len(resp.Accessories) != 0 {
		t.Errorf("raw: %+v, %v; want no options", resp, err)
	}
	if _, err := a.GetDriverOptions("-x"); err == nil {
		t.Error("an invalid driver should be refused")
	}
}
