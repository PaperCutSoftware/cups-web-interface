package cups

import (
	"bytes"
	"strings"
)

// CarryOverPPDDefaults sets the defaults of a new PPD from a queue's old ones,
// as lpadmin does when it swaps to a driver by name (-m). An old default is
// carried over only where the new PPD has the same option with the same
// choice; everything else keeps the new PPD's own default. It returns the new
// PPD with those *Default lines rewritten, and how many it changed.
//
// lpadmin keeps nothing when it is given a PPD file (-P), so an uploaded
// driver would otherwise reset every default and accessory on the queue.
func CarryOverPPDDefaults(newPPD []byte, old map[string]string) ([]byte, int) {
	if len(old) == 0 {
		return newPPD, 0
	}
	next := ParsePPDSummary(newPPD)
	want := map[string]string{}
	for key, value := range old {
		if _, ok := next.ChoiceLabels[key][value]; ok && next.Defaults[key] != value {
			want[key] = value
		}
	}
	if len(want) == 0 {
		return newPPD, 0
	}

	lines := bytes.Split(newPPD, []byte("\n"))
	changed := 0
	inQuoted := false
	for i, raw := range lines {
		if inQuoted {
			// The same rule as ParsePPDSummary: a quoted value can run over
			// several lines, and a *Default inside it is not a default.
			if bytes.Count(raw, []byte(`"`))%2 == 1 {
				inQuoted = false
			}
			continue
		}
		line := strings.TrimSpace(string(raw))
		if !strings.HasPrefix(line, "*") || strings.HasPrefix(line, "*%") {
			continue
		}
		keyword, value, hasValue := splitPPDLine(line)
		if hasValue && strings.HasPrefix(value, `"`) && strings.Count(value, `"`)%2 == 1 {
			inQuoted = true
			continue
		}
		key, isDefault := strings.CutPrefix(keyword, "*Default")
		if !isDefault || !hasValue {
			continue
		}
		v, ok := want[key]
		if !ok {
			continue
		}
		end := ""
		if bytes.HasSuffix(raw, []byte("\r")) {
			end = "\r"
		}
		lines[i] = []byte("*Default" + key + ": " + v + end)
		delete(want, key)
		changed++
	}
	return bytes.Join(lines, []byte("\n")), changed
}
