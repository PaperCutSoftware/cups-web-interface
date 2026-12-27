# CUPS webui

**Web interface for CUPS**: a modern, lightweight, single-binary replacement for the legacy CUPS web interface (`localhost:631`) on macOS.

![The CUPS webui dashboard in mock mode, showing the summary strip and the printers and queues table](./docs/screenshot.png)

Designed specifically to address UX barriers in macOS and UNIX environments:
- **Zero Configuration Access**: Bypasses the requirement to run `cupsctl WebInterface=yes` in Terminal.
- **Human-Centric UX**: Replaces technical abstractions (*PPDs*, *Classes*) with clear workflows (*Printers*, *Print Queues*, *Printer Pools*).
- **Modern Responsive Interface**: Clean dashboard that follows your Mac's light or dark appearance, built with Tailwind CSS and Lucide icons.
- **Queue Diagnostics & Stuck Job Remediation**: Identifies stuck print jobs and provides instant one-click cancellation.
- **Security-First**: Binds to loopback `127.0.0.1:6310` by default, and signs in only the macOS user who runs it. See [SECURITY.md](./SECURITY.md).

---

## Quick Start

A pre-compiled universal binary for macOS (supporting both Apple Silicon and Intel) is included directly in [`bin/cups-webui`](./bin/cups-webui), so you can run the app immediately without installing Go or Node.js.

### 1. Launch the Web Interface
Start the server and automatically open the interface in your browser:
```bash
./bin/cups-webui -open
```
The interface will be available at `http://127.0.0.1:6310`. Once the server is running, you can open (or bookmark) that address directly; no login step is needed for the user account that runs the server. Other accounts on the same Mac are not signed in.

This runs until you close the Terminal window. To keep it running and start it at every login, see step 2.

### 2. Start Automatically at Login (Recommended)
Running the install command is all you need. It sets up cups-webui as a background service (a macOS LaunchAgent) that starts every time you log in and restarts if it stops. You don't need to enable anything else in the web interface.
```bash
# Install the service: it starts now and at every login
./bin/cups-webui launchagent install

# Or install it on a different port
./bin/cups-webui launchagent install -port 8631

# Check service status
./bin/cups-webui launchagent status

# Remove the service (it stops and no longer starts at login)
./bin/cups-webui launchagent uninstall
```

The install command copies the binary to `~/Library/Application Support/cups-webui/` and starts the service straight away. Open `http://127.0.0.1:6310` in your browser and bookmark it (or the port you chose with `-port`).

**Start when you log in** under **CUPS settings** does the same from your next login, without starting or stopping anything now. Running `./bin/cups-webui -open` on its own (step 1) does not start it at login.

The service starts when you log in, not when the Mac boots, and only for your user account.

### 3. Run in Mock Mode (For Testing / Demo)
Runs with simulated printers, queues, and diagnostic alerts without requiring active printer hardware:
```bash
./bin/cups-webui -mock -open
```

---

## Default Options

The **Default options** tab sets what a queue prints with when nobody chooses otherwise: paper size, colour and sides first, then every other option the driver has. Saving does the same as `lpadmin -p <queue> -o <Option>=<Choice>`: the values go into the queue's own driver file, so everyone printing to it on this Mac gets them, and so does every copy of the queue. The app then reads the driver file back and says if CUPS didn't take a value.

Your own `lpoptions` (`~/.cups/lpoptions`) are left alone, because a value there applies only to your printing on this Mac and would hide what everyone else gets. Earlier versions also saved there. If a queue prints differently from this Mac than from a copy, clear your own values for it with `lpoptions -x <queue>`.

A shared queue passes on less. A Mac that adds it over the network (AirPrint or IPP) takes the paper size, but its colour and sides start from its own settings, and its print dialog usually sends those with each job. The queue's defaults fill in only what a job leaves out. To give other Macs every default, copy the queue to them instead.

## Swapping a Queue's Driver

CUPS keeps a queue's defaults through a driver change only where the new driver has the same option and choice name, so A4 can become Letter just because one driver calls it "A4JIS". The **Swap Driver** tab works around that:

- Pick a driver from the list and the tab shows what changes before anything is changed: paper size, colour and sides, the Hardware Accessories the new driver can't keep, and a count of the other options it doesn't have.
- Paper size, colour and sides keep their meaning: straight after the swap, each is set to the new driver's own choice that means the same, matched as in [Changing Several Queues at Once](#changing-several-queues-at-once). Where the new driver has no match, such as colour on a black-and-white driver, the tab says so before the swap.
- After the swap the queue is read back from its driver file and the tab shows what it kept.
- A driverless (IPP Everywhere) driver is made from what the printer reports when the queue is set up, so it can't be compared beforehand; the result after the swap still shows what it took. An uploaded driver also shows only the result.

## Setting Printer Accessories Manually

A driver usually detects a printer's accessories (trays, stapler, hole punch, duplexer) only when the queue is added, and some drivers ask the printer over SNMP. When the queue points at an IPP server such as PaperCut Mobility Print, the Mac can't reach the printer, so those accessories stay "not installed" and features like stapling are unavailable.

The **Hardware Accessories** tab lists the queue's installable options, installed ones first, and marks values that differ from the driver's default as *Set manually* or, when they weren't set in this app, *Not the driver default*: CUPS doesn't record who set them. CUPS administrators can click **Edit accessories** (Advanced) to change them. Saving does the same as `lpadmin -p <queue> -o <Option>=<Choice>`: it updates only that queue's PPD, never the shared driver PPD. The app then reads the PPD back from CUPS and shows what was stored.

- These settings can't be checked against the printer. Confirm the printer has the hardware first. The warning is stronger when the queue doesn't point straight at the printer.
- The value itself is stored by CUPS in the queue's PPD. Who set it, when, and the value it replaced are notes kept by this app in `~/.cups-webui/accessory-overrides.json`. **Undo manual settings** puts the old values back.
- The notes belong to the macOS account running the service and stay on this Mac: another admin account, or a copy of the queue on another Mac, doesn't see them. "Set by" is that account's name, and the file can be edited by it, so treat the notes as a reminder, not an audit log. For a record of who changed a queue, see CUPS's own log (`/var/log/cups/access_log`).
- Notes are tied to the queue's CUPS identity (`printer-uuid`), so a queue deleted and re-created with the same name doesn't inherit them. Notes for deleted queues are removed. If the notes file is damaged or was written by a newer version of the app, the tab still shows the values from CUPS, but changes are refused until the file is fixed.
- If the queue's driver is swapped from the app, manual values are applied again where the new driver has the same option and choice. [Swapping a Queue's Driver](#swapping-a-queues-driver) names the ones it can't keep.
- For drivers in a small built-in table (currently "Generic Universal Mono"), **Ask the device for suggestions** reads the device's IPP attributes and fills in the form. Nothing is saved until you confirm.
- The section isn't shown for driverless (AirPrint / IPP Everywhere) queues or for drivers without installable options.

---

## Duplicating a Print Queue

**Duplicate queue...** in a queue's menu creates a second queue with the same settings under a new name. The original queue is only read, never changed. Use it to set up another printer of the same model, or to try a change on a copy first.

CUPS can't rename a queue. To get the same result, duplicate the queue under the new name, check the copy, then delete the original.

The dialog fills in the original's address, split into address, protocol and port when it can be. Leave it to make a second queue for the same printer, or change it to point the copy at a different printer. An address left alone is copied exactly as CUPS has it. The driver and options still come from the original, so the other printer should be the same model. The copy's location and network sharing start as the original's and can be changed in the dialog.

| Copied | Not copied |
|---|---|
| Address, driver (PPD) with all default options and accessory values, description, location, sharing | Print jobs and job history |
| Paused state and its reason, accepting or rejecting jobs | Default-printer status (the original stays the default) |
| Error policy, operation policy, banner pages, quotas, allowed or denied users | Class membership |
| This app's notes about manually set accessories | A username or password saved in the address |

- CUPS doesn't reveal a username or password saved in a queue's address, so the app can't copy one or tell that it is there. If the original has one, type the full address in the dialog.
- The copy's driver file is compared with the original's, byte for byte. If they differ, the copy is removed and an error is shown. Every other setting CUPS reports is compared as well, and any that differ are listed so you can check them on the copy.
- A queue name can't contain spaces, but the description can, and the description is what people see when they print. The dialog starts the copy's description as the original's followed by "copy", and builds the queue name from it; change it so the two queues can be told apart. **Check default options** opens the copy's default options after it is created.
- CUPS lets several queues show the same description. Add print queue and Duplicate say so when the name you type is already shown by another queue, but don't stop you.
- CUPS ignores upper and lower case in queue names: `Office` and `office` are the same queue, so a name that differs only by case is refused.
- Classes can't be duplicated.

---

## Changing Several Queues at Once

Tick the box at the start of each queue, or the box in the header to tick every queue the list shows. Shift-click ticks a range. While queues are ticked, the toolbar shows how many and offers **Set defaults...**, **Update driver...** and **Delete N queues...**.

- The header box ticks only the queues shown. After a search, or after narrowing the list from the overview (such as "6 need Rosetta 2"), it ticks just those.
- Ticked queues stay ticked when a search hides them, and the toolbar says how many aren't shown. The delete dialog counts them too.
- The dialog names the first three queues and counts the rest. It warns when a queue has jobs waiting, which are cancelled, and when one is the default printer.
- Queues are deleted one at a time with `lpadmin -x`. If CUPS refuses some, the others are still deleted, the refused ones are listed with CUPS's reason and stay ticked, and **Try again** retries just those. A queue that was already deleted somewhere else counts as deleted.

**Set defaults...** sets paper size, colour and sides on every ticked queue at once.

- Each row starts at **No change**. The choices are plain words, such as *Black and white* or *2-sided, long edge*, and each queue gets its own driver's choice that means the same, found the same way as in the queue's Default options. Paper size lists the sizes every ticked queue offers, matched by the paper they are rather than their label, so "US Letter", "8 1/2x11" and a driverless queue's Letter all count as Letter.
- A queue whose driver can't take a choice, such as a black-and-white printer asked for colour, is left out of that row and keeps its earlier value. Under each row the dialog says how many queues it reaches and names those left out. **What each queue gets** shows the choice each driver will use before anything is saved.
- The defaults are saved in each queue's driver file, as in [Default Options](#default-options). Each queue is read back from its driver file before the next one starts, since CUPS accepts a choice it doesn't change without complaint.
- If every queue took every choice, the dialog closes and the queues stay ticked. Otherwise it lists the queues left out of a choice, and any CUPS refused, with **Try again** for those.

**Update driver...** gives every ticked queue the same driver, as [Swapping a Queue's Driver](#swapping-a-queues-driver) does for one.

- Nothing is preselected; the queues' current maker's drivers are listed first. If the ticked queues use different drivers, the dialog warns that a driver fits one printer model, and offers to keep only the largest group. It doesn't refuse.
- **What changes on each queue** compares each queue with the new driver before anything changes, grouped by current driver: paper size, colour and sides, Hardware Accessories it can't keep, and how many other options change.
- Queues are updated one at a time: the new driver, then paper size, colour and sides set to its choice that means the same, then a read-back.
- If every queue kept its paper size, colour, sides and accessories, the dialog closes and the queues stay ticked. Otherwise it lists only what didn't carry over, and any queue CUPS refused, with **Try again** for those.

---

## Logs and Diagnostics

The **Logs & Diagnostics** tab reads CUPS's error log (`/var/log/cups/error_log`).

- **Period:** choose from the last hour to the last 30 days (24 hours by default). The error, warning and root-cause counts cover the whole period, whichever level tab is open.
- **Search and root causes** look through the whole period. The newest matches are listed first; a line that repeats shows once, with a count. The three most frequent causes at the chosen level are listed beside the chart, coloured by the level CUPS logged them at; search finds the rest by name.
- **Click a row** to see which printers and jobs it covers and the lines just before it. **Summary** folds each kind of line into one row for the whole period. **Hide lines like this** clears noise out of the way; click a bar in the chart to zoom in.
- **View Logs** on a printer, or **Logs** on a job, opens the tab narrowed to it. **Download** saves the matching lines with the CUPS and macOS versions, ready to send to someone.
- **CUPS log level** decides what CUPS records: Errors and warnings (the CUPS default), Info or Debug. **Change** opens it in CUPS settings.

CUPS keeps only the current log and the previous one (`error_log.O`), about 1 MB each by default. If they don't reach back as far as the chosen period, the chart is empty before the log starts, and a download notes where it starts.

## CLI Options

| Flag | Default | Description |
| :--- | :--- | :--- |
| `-port` | `6310` | Port to listen on |
| `-host` | `127.0.0.1` | Host interface to bind to. Only loopback is supported |
| `-mock` | `false` | Run with simulated CUPS mock data |
| `-open` | `false` | Automatically open default browser on launch |

Subcommands:
- `cups-webui open` – Open the running server in your default browser using its session link
- `cups-webui launchagent [install|uninstall|status]` – Manage the macOS background LaunchAgent service
- `cups-webui version` – Show the version

---

## Building from Source

If you would like to build or modify the project yourself:

Before changing the interface, read [DESIGN.md](DESIGN.md): the wording, layout and colour rules the pages follow.

### Prerequisites
- [Go](https://go.dev/) (1.26+)
- [Node.js](https://nodejs.org/) (20+) and `npm`

The Go code uses only the standard library, so `go.mod` lists no dependencies and there is no `go.sum` file.

### Build Steps
```bash
# Build the frontend SPA and compile the universal macOS binary (bin/cups-webui):
make build

# Or compile only the native Go binary for your current machine architecture:
make build-go

# Or build the frontend independently:
cd web && npm install && npm run build
```

A local build reports its version as `dev`. Releases are built by CI from a tag: see [docs/releasing.md](./docs/releasing.md).

### Running Tests
Run the Go test suite:
```bash
make test
```

`make test` leaves this Mac's CUPS alone. `make test-live` also runs the tests that change it: they add and delete a test queue, and set the default printer and a printer option, then set them back. The default printer is also set as the account's own default (`lpoptions -d`).

---

## Architecture

- **Backend (`cmd/cups-webui/main.go`, `internal/api/`, `internal/cups/`)**: Pure Go, standard library only, using `net/http` and the native CUPS command-line tools (`lpstat`, `lpadmin`, `lpoptions`, `cancel`, `cupsctl`, `cupsdisable`, `cupsenable`, `cupsaccept`, `cupsreject`, `ipptool`), plus `sw_vers` for the macOS version. The tools are run with a fixed English locale, because the app reads the text they print and they would otherwise print it in the Mac's system language.
- **Frontend (`web/`)**: React 19 + TypeScript + Tailwind CSS v4 SPA, compiled directly into `internal/web/dist` and embedded into the Go binary with `go:embed`.
- **Packaging**: Single executable (`./bin/cups-webui`) with zero runtime dependencies.

---

## Security

The security model is described in [SECURITY.md](./SECURITY.md). Please report suspected vulnerabilities through <https://www.papercut.com/contact/security/> and not as public issues.

## License

MIT. See [LICENSE](./LICENSE). Bundled fonts are covered by their own licences; see [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).

## About This Project

CUPS WebUI (`cups-webui`) is an open-source project actively maintained by [PaperCut Software](https://www.papercut.com/), makers of print management software. It was built after Apple decided to remove the built-in CUPS Web Interface (`localhost:631`) in macOS 27 Golden Gate. Although admins can still use commands like `lpadmin` and `lpstat` to manage print queues and default settings, `cups-webui` offers a much easier way to manage them.

