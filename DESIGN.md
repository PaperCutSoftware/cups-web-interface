# Design language

How cups-webui looks, reads and behaves. Follow it when you add or change a page, so the app stays calm and consistent. The Add print queue and Duplicate drawers are the reference: when in doubt, do what they do.

## Principles

- **An interface into CUPS, not new rules.** Refuse only what CUPS itself refuses, such as a queue name that is taken. Anything CUPS allows but is likely a mistake gets a warning, and the admin can go ahead.
- **Don't guess for the admin.** Don't preselect a driver or fill in a value they must choose. A value they leave alone is sent back exactly as it was.
- **Nudge with defaults instead.** Start from something sensible that is easy to replace: a copy's name starts as "<original> copy", with its text selected; a derived queue name avoids names already in use.
- **Every page has a feature budget.** Improve or remove before adding a control. The Logs page is at its limit.

## Words

- **Talk about printers, not CUPS internals.** Labels say "Name users see", not "printer-info". Internal names (queue name, device URI, PPD file) appear as small grey monospace text for those who need them.
- **A long list of driver options shows one label per row.** The driver key appears on hover, and in small grey monospace only where two options share a label, so they can be told apart. Search matches keys too.
- **Name a printer the way users see it.** Lead with its description (printer-info), and sort by it. In the queue list the queue name always sits under it in small grey monospace, even when the two are the same, so every row reads the same way.
- **Sentence case** for titles, headings, labels and buttons: "Add print queue", not "Add Printer Queue".
- **Buttons name the action**: "Create queue", "Duplicate queue", "Check default options". Not "Submit" or "OK".
- **Hints say what follows from a choice**, not what the label already says: "Usually off when print management software shares the printer instead."
- **Examples go in the hint, not in the box.** A placeholder that looks like a value makes an empty field look filled in. The exception is a search box with a magnifier, whose placeholder is an instruction.
- **Don't name products the admin may not know.** Say what happens instead: "they go with the queue when it's copied to other Macs", not the name of the tool that copies it.
- **Errors say what to do**: "Enter the printer's address.", "Choose a driver."

## Layout

- **Order fields the way the admin thinks.** In a queue form: what people see (name, location), then how to reach the printer (address, protocol, port, driver), then sharing.
- **Group with plain headings and whitespace**, not boxes, cards or tinted panels.
- **Show a derived value as a line with an Edit link** ("Queue name `OfficeLevel3` · Edit"). Its field opens only when the admin asks, or when the value can't be derived.
- **One main action per dialog**, at the bottom right, with Cancel beside it. A disabled button is enough; don't add footer text explaining why.
- **Drawers for forms** that create or copy a queue; they slide in from the right and keep the list visible behind them.

### Type scale

| Use | Size |
|---|---|
| Dialog title | 16 px bold |
| Section heading | 14 px semibold |
| Labels, body text, hints | 13 px |
| Inputs | 36 px high, 14 px text |
| Buttons | 32 px high, 13 px semibold |

Fonts: Source Sans 3 for text, Source Code Pro for names, addresses and file paths. The shared classes are in `web/src/components/queueFormStyles.ts`.

## Colour and state

- **Never rely on colour alone.** Every state also has a shape or words: a triangle for warnings, a circle with a cross or exclamation mark for errors, a tick for the selected item, bold text for the chosen row. Some admins can't tell red, amber and green apart.
- **Few colours, each with one job:**
  - slate grey for almost everything;
  - brand green (`brand-600`, #157d26) for the main action, links and "done";
  - amber for warnings;
  - red for errors (the softer rose shade in dialogs).
- **No tinted pills or badges on every row.** Colour marks the exception, not the normal case.
- **Name colours in words** in docs, issues and designs ("the amber triangle"), not only by hex code.

## Behaviour

- **Show what a change will do before it's made, when it can't be undone**, then read the result back from CUPS. A driver swap lists what the queue loses before the button is pressed, and what it kept afterwards.
- **Carry settings over by meaning, not by name.** Paper size, colour and sides move to the new driver's choice that means the same ("A4JIS" is A4); a triangle appears only where the new driver has no match.
- **A dialog can't be dismissed while its request runs**, so the result or error is always seen.
- **A result screen ends with the next sensible step**, such as "Check default options" after a queue is created.
- **Shared names are warned about, not blocked.** CUPS lets several queues show the same name, and some sites do it on purpose.
- **Printer fields aren't personal details.** Inputs spread `noAutofill` from `queueFormStyles.ts`, so password managers don't offer to save "Name", "Location" and "Address" as an identity.
- **Dialogs use `useModalDialog`** (through `DialogShell`) for the focus trap and Escape, and every input has a label.

## Selection and bulk actions

The queue list is the reference: tick queues, then act on them all at once.

- **A checkbox starts each row.** The header box selects every row the search and filter show, never rows they hide. It shows a dash when only some are ticked.
- **The toolbar swaps while rows are ticked.** Its actions give way to "3 selected · Clear" and the bulk actions: buttons that say what they do ("Set defaults…", "Update driver…", "Delete 3 queues…"), not a vague "Change" menu. No extra line appears, so the rows don't move. The normal actions come back when nothing is ticked.
- **A search keeps the selection.** Ticked rows it hides stay ticked, and the toolbar says so: "3 selected (2 not shown)". Shift-click ticks a range.
- **A ticked row has a tick and a light green tint.** The tick carries the meaning; the tint only helps scanning. A row's own buttons keep working.
- **A destructive bulk button is white with red text**, never solid red, so it never looks like the green main action that usually sits there.
- **Never list a large selection in full.** A confirmation names the first three, then "and 47 more queues". Warnings still name the items that need attention, wherever they are in the selection. A table to check before saving is different: it shows every row, in a scrolling area, and groups rows that would repeat (one row per driver, naming its first three queues).
- **Work through the items one at a time, with a count and a bar** ("Deleting 12 of 50…"), not a list. The dialog can't be closed while it runs.
- **A queue that can't take a choice is left out, not failed.** Say under the choice how many queues it reaches and name those left out, then list them in the result with the reason.
- **Show only what failed.** If everything worked, close and show a toast. If some failed, list just those, each with the reason, keep them ticked, and offer Try again for them alone.

## Changing the design

For a larger change, compare before deciding: a faithful "Now", an "A" that keeps the layout but calms it down, and a "B" with fewer controls. Build the one that wins, try it against real printers, then open a pull request with before and after screenshots.
