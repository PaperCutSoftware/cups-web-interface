# cups-webui

A web interface for CUPS on macOS. Add, copy and delete print queues, set the defaults everyone prints with, swap drivers and read the CUPS error log, from a browser on the Mac. It's a single binary under the MIT License.

![The cups-webui dashboard with six office print queues, one paused with a paper jam](./docs/screenshot.png)

## Install

```bash
curl -fsSL https://github.com/PaperCutSoftware/cups-web-interface/raw/main/install.sh | sh
```

This installs the latest release for your user account, starts it now and at every login, and opens `http://127.0.0.1:6310`. No sudo. The download is checked against the release's SHA-256 checksum. It runs on Apple silicon and Intel Macs. Run it again to upgrade; it keeps your port.

```bash
# Try it once without installing (Ctrl-C to stop)
curl -fsSL https://github.com/PaperCutSoftware/cups-web-interface/raw/main/install.sh | sh -s run

# Remove it (changes you made to queues stay in CUPS)
curl -fsSL https://github.com/PaperCutSoftware/cups-web-interface/raw/main/install.sh | sh -s uninstall

# Or run the binary in this repo, with fake printers to look around
./bin/cups-webui -mock -open
```

It starts at login, not at boot, and only for your account. Its files are in `~/Library/Application Support/cups-webui/`, `~/Library/LaunchAgents/com.papercut.cups-webui.plist`, `~/Library/Logs/com.papercut.cups-webui.*.log` and `~/.cups-webui/`.

For what changed in macOS and how to move over from `localhost:631`, see [PaperCut's guide](https://www.papercut.com/kb/Main/macos-cups-web-interface-tool-alternative/).

## What you can do with it

| Task | In the app | Same as |
| --- | --- | --- |
| Add a print queue | Add print queue | `lpadmin -p <queue> -v <uri> -m <driver>` |
| Copy a queue, or give it a new name | Duplicate queue | – |
| Set paper size, colour, sides and every other driver default | Default options | `lpadmin -p <queue> -o <Option>=<Choice>` |
| Change a queue's driver without losing its settings | Swap driver | `lpadmin -p <queue> -m <driver>` |
| Mark trays, finishers and duplexers as installed | Hardware accessories | `lpadmin -p <queue> -o <Option>=<Choice>` |
| Change defaults or the driver on many queues, or delete them | Tick the queues | – |
| Find and cancel stuck jobs | Queue and job lists | `cancel` |
| Find drivers that still need Rosetta 2 | Rosetta audit | – |
| Search the CUPS error log by printer, job or period | Logs & Diagnostics | – |

It runs the CUPS command-line tools, so it can't do anything `lpadmin` can't. It warns you, but only refuses what CUPS refuses.

## Good to know

**Default options** are saved in the queue's driver file (PPD), so everyone printing to it on this Mac gets them, and so does every copy of the queue. Versions before 0.5.0 also saved them to your own `~/.cups/lpoptions`. If a queue prints differently for you, clear yours with `lpoptions -x <queue>`.

**Swap driver:** CUPS keeps a setting through a driver change only if both drivers use the same name for it. The app matches paper size, colour and sides by meaning instead.

**Hardware accessories** is for queues that point at a server, such as PaperCut Mobility Print, rather than at the printer. The Mac can't ask the printer what's fitted, so stapling and extra trays stay off until you set them.

**Logs** can cover up to 30 days, but CUPS keeps only the current and previous error log, about 1 MB each, so the chart may start later than the period you pick.

## Security

cups-webui listens on `127.0.0.1` only, and signs in only the macOS user who runs it. Other machines can't reach it, and other accounts on the same Mac aren't signed in. See [SECURITY.md](./SECURITY.md) for the details, and report vulnerabilities at <https://www.papercut.com/contact/security/>, not as public issues.

## Command-line options

| Flag | Default | What it does |
| --- | --- | --- |
| `-port` | `6310` | Port to listen on |
| `-host` | `127.0.0.1` | Interface to bind to. Only loopback is supported |
| `-mock` | `false` | Use fake printers and queues |
| `-open` | `false` | Open the browser on start |

```bash
./bin/cups-webui open                               # open the running app in the browser
./bin/cups-webui launchagent install [-port 8631]   # start now and at every login
./bin/cups-webui launchagent status
./bin/cups-webui launchagent uninstall
./bin/cups-webui version
```

Once installed, the binary is in `~/Library/Application Support/cups-webui/`.

## Building from source

You need Go 1.26+ and Node.js 20+. The Go code uses only the standard library.

```bash
make build        # web UI + universal macOS binary in bin/cups-webui
make build-go     # Go binary for this Mac only
make test         # leaves this Mac's CUPS alone
make test-live    # adds a test queue and changes your default printer
```

The backend is Go (`cmd/`, `internal/`) calling the CUPS command-line tools. The frontend is React and Tailwind (`web/`), embedded in the binary. Read [DESIGN.md](DESIGN.md) before changing the interface. Releases are built by CI from a tag: see [docs/releasing.md](./docs/releasing.md).

## License

MIT. See [LICENSE](./LICENSE). For the bundled fonts, see [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).

## About This Project

CUPS WebUI (`cups-webui`) is an open-source project actively maintained by [PaperCut Software](https://www.papercut.com/), makers of print management software. It was built after Apple decided to remove the built-in CUPS Web Interface (`localhost:631`) in macOS 27 Golden Gate. Although admins can still use commands like `lpadmin` and `lpstat` to manage print queues and default settings, `cups-webui` offers a much easier way to manage them.
