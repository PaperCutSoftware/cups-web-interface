package cups

import (
	"strings"
	"testing"
)

const carryOverPPD = "*PPD-Adobe: \"4.3\"\r\n" +
	"*OpenUI *ColorModel/Color Mode: PickOne\r\n" +
	"*DefaultColorModel: CMYK\r\n" +
	"*ColorModel CMYK/Color: \"\"\r\n" +
	"*ColorModel Gray/Grayscale: \"\"\r\n" +
	"*CloseUI: *ColorModel\r\n" +
	"*OpenUI *PageSize/Page Size: PickOne\r\n" +
	"*DefaultPageSize: Letter\r\n" +
	"*PageSize Letter/Letter: \"\"\r\n" +
	"*PageSize A4JIS/A4: \"\"\r\n" +
	"*CloseUI: *PageSize\r\n" +
	"*OpenUI *Finisher/Finisher: PickOne\r\n" +
	"*DefaultFinisher: None\r\n" +
	"*Finisher None/None: \"\"\r\n" +
	"*Finisher FS533/FS-533: \"\"\r\n" +
	"*CloseUI: *Finisher\r\n" +
	"*JobPatchFile 1: \"\r\n" +
	"*DefaultFinisher: FS533\r\n" +
	"\"\r\n"

func TestCarryOverPPDDefaults(t *testing.T) {
	old := map[string]string{
		"ColorModel": "Gray",   // same option and choice: carried over
		"PageSize":   "A4",     // the new PPD names it A4JIS: not carried over
		"Finisher":   "FS533",  // carried over, but not inside the quoted value
		"KMDuplex":   "Single", // the new PPD has no such option
	}
	out, changed := CarryOverPPDDefaults([]byte(carryOverPPD), old)
	if changed != 2 {
		t.Errorf("changed = %d, want 2", changed)
	}
	got := ParsePPDSummary(out).Defaults
	for key, want := range map[string]string{"ColorModel": "Gray", "PageSize": "Letter", "Finisher": "FS533"} {
		if got[key] != want {
			t.Errorf("Default%s = %q, want %q", key, got[key], want)
		}
	}
	text := string(out)
	if !strings.Contains(text, "*DefaultColorModel: Gray\r\n") {
		t.Errorf("rewritten line lost its CRLF ending:\n%s", text)
	}
	if !strings.Contains(text, "*JobPatchFile 1: \"\r\n*DefaultFinisher: FS533\r\n\"") {
		t.Errorf("text inside a quoted value was changed:\n%s", text)
	}
	if strings.Count(text, "*DefaultFinisher: FS533") != 2 {
		t.Errorf("want the real default and the quoted copy both FS533:\n%s", text)
	}

	if out, changed := CarryOverPPDDefaults([]byte(carryOverPPD), nil); changed != 0 || string(out) != carryOverPPD {
		t.Errorf("no old defaults should leave the PPD unchanged, changed = %d", changed)
	}
}
