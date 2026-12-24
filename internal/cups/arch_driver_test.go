package cups

import (
	"bytes"
	"compress/gzip"
	"os"
	"path/filepath"
	"testing"
)

func TestParseAndInspectPPDGzipped(t *testing.T) {
	ppd := []byte("*PPD-Adobe: \"4.3\"\n*NickName: \"Test Model PS\"\n" +
		"*cupsFilter: \"application/vnd.cups-postscript 0 /nonexistent/cups-webui-test-filter\"\n")
	var gz bytes.Buffer
	zw := gzip.NewWriter(&gz)
	_, _ = zw.Write(ppd)
	_ = zw.Close()

	for name, data := range map[string][]byte{"plain.ppd": ppd, "zipped.gz": gz.Bytes()} {
		path := filepath.Join(t.TempDir(), name)
		if err := os.WriteFile(path, data, 0o600); err != nil {
			t.Fatal(err)
		}
		res, err := ParseAndInspectPPD("", path)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if res.DriverModel != "Test Model PS" || res.Status != "missing_binary" || len(res.Binaries) != 1 {
			t.Errorf("%s: got model %q, status %q, %d programs; want the NickName, missing_binary, 1",
				name, res.DriverModel, res.Status, len(res.Binaries))
		}
	}
}

func TestDriverPPDPath(t *testing.T) {
	for _, driver := range []string{"everywhere", "raw", "drv:///sample.drv/generic.ppd", "-x", "../etc/passwd", "tmp/x.ppd"} {
		if got := DriverPPDPath(driver); got != "" {
			t.Errorf("DriverPPDPath(%q) = %q, want none", driver, got)
		}
	}
}
