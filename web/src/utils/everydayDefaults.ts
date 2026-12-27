import type { OptionChoice, PrinterOption } from '../types/cups';

/**
 * Finds the driver options behind the three everyday defaults: paper size,
 * colour and sides. Rules come from measuring about 7,600 manufacturers' PPDs:
 *
 * - Paper size is PageSize in every one.
 * - Sides is one of the duplex options CUPS recognises in 93%. Others (such as
 *   Konica Minolta's KMDuplex and older Sharp drivers' ARDuplex) are tried by
 *   name, then by a choice that starts "2-Sided". That rule runs last: run
 *   first, it picks Sharp's cover-page options. A driver with neither has no 2-sided printing.
 * - Colour is ColorModel for Ricoh, Kyocera, Canon and Samsung. Other brands
 *   use their own option, so the names below are tried in order.
 */

/** The duplex options cupsd recognises (cups/ppd-cache.c). */
const STANDARD_DUPLEX = ['Duplex', 'EFDuplex', 'EFDuplexing', 'KD03Duplex', 'JCLDuplex'];
/** Duplex options cupsd doesn't recognise: Konica Minolta's, and older Sharp drivers'. */
const OTHER_DUPLEX = ['KMDuplex', 'ARDuplex'];
const TWO_SIDED = /^(2|two|double)[- ]?sided/i;

/** Colour options, most common first; each must also offer a grey choice. */
const COLOUR_OPTIONS = [
  'ColorModel', // standard: Ricoh, Kyocera, Canon, Samsung, Konica Minolta
  'XROutputColor', // Xerox: "Xerox Black and White"
  'ARCMode', // Sharp: "Color Mode"
  'SelectColor', // older Konica Minolta
  'KMSelectColor',
  'ColorMode', // Lexmark
  'BLW', // Lexmark: "Black & White"
  'BRPrintQuality', // Brother: "Color/Mono"
  'EPRendering', // Epson: "Coloration"
  'OKControl', // Oki: "Color Control"
  'HPColorAsGray', // HP: "Print Color as Gray"
  'FFColorMode',
];

const GREY = /gr[ae]y|mono|black|b\s*&\s*w/i;

const offersGrey = (o: PrinterOption) =>
  GREY.test(o.display_name) || o.choices.some((c) => GREY.test(`${c.name} ${c.label}`));

/** An on/off option whose name says what On does, such as "Xerox Black and White". */
const isSwitch = (o: PrinterOption) => o.choices.some((c) => /^(on|off|yes|no)$/i.test(c.label));

export interface EverydayOptions {
  size: PrinterOption | null;
  colour: PrinterOption | null;
  /** Options with the colour option's label that are kept in step with it. */
  colourTwins: PrinterOption[];
  sides: PrinterOption | null;
  /** False when sides isn't one of the duplex options CUPS recognises. */
  sidesStandard: boolean;
}

export function findEverydayOptions(options: PrinterOption[], sidesKey?: string): EverydayOptions {
  const byKey = new Map(options.map((o) => [o.key, o]));
  const size = byKey.get('PageSize') ?? null;

  const colour = COLOUR_OPTIONS.map((k) => byKey.get(k)).find((o) => o && offersGrey(o)) ?? null;
  // Konica Minolta has two options called "Select Color"; a choice is matched by its label.
  const colourTwins = colour
    ? options.filter(
        (o) =>
          o.key !== colour.key &&
          o.display_name === colour.display_name &&
          o.choices.some((c) => colour.choices.some((cc) => cc.label === c.label)),
      )
    : [];

  const standard = STANDARD_DUPLEX.map((k) => byKey.get(k)).find(Boolean) ?? null;
  const chosen = sidesKey ? byKey.get(sidesKey) : undefined;
  const sides =
    chosen ??
    standard ??
    OTHER_DUPLEX.map((k) => byKey.get(k)).find(Boolean) ??
    options.find((o) => o.choices.some((c) => TWO_SIDED.test(c.label))) ??
    null;

  return { size, colour, colourTwins, sides, sidesStandard: !!sides && STANDARD_DUPLEX.includes(sides.key) };
}

/** What the colour row shows for a choice: a switch's "On" needs the option's own name. */
export function colourChoiceLabel(option: PrinterOption, choice: OptionChoice): string {
  return isSwitch(option) ? `${option.display_name}: ${choice.label}` : choice.label;
}

/** Twin options' values that match a colour choice, by exact label. */
export function twinValues(colour: PrinterOption, value: string, twins: PrinterOption[]): Record<string, string> {
  const label = colour.choices.find((c) => c.name === value)?.label;
  const out: Record<string, string> = {};
  for (const twin of twins) {
    const match = twin.choices.find((c) => c.label === label);
    if (match) out[twin.key] = match.name;
  }
  return out;
}

/**
 * The value an option starts from: the driver file's default when it names one
 * of the option's choices, otherwise what lpoptions reports. libcups lists a
 * PPD choice called "Custom" as "_Custom".
 */
export function startingValue(option: PrinterOption): string {
  const d = option.driver_default;
  if (d) {
    const name = d === 'Custom' ? '_Custom' : d;
    if (option.choices.some((c) => c.name === name)) return name;
  }
  return option.current_value || option.default_value;
}

/*
 * Setting the everyday defaults on many queues at once: the admin picks a plain
 * choice ("Black and white", "2-sided, long edge", a paper size by its label),
 * and each queue's driver gets the choice of its own that means the same.
 */

export type BulkColour = 'grey' | 'colour';
export type BulkSides = 'one' | 'long' | 'short';

const AUTO = /auto/i;
const COLOUR = /colou?r|cmyk|rgb/i;

/** The colour option's choice for grey or colour, or null when the driver has none. */
export function colourChoiceFor(option: PrinterOption, want: BulkColour): OptionChoice | null {
  if (isSwitch(option) && GREY.test(option.display_name)) {
    // "Xerox Black and White: On" prints grey; Off prints the document's colour.
    const on = option.choices.find((c) => /^(on|yes)$/i.test(c.label));
    const off = option.choices.find((c) => /^(off|no)\b/i.test(c.label));
    return (want === 'grey' ? on : off) ?? null;
  }
  const grey = option.choices.filter((c) => GREY.test(`${c.name} ${c.label}`));
  if (want === 'grey') return grey[0] ?? null;
  const others = option.choices.filter((c) => !grey.includes(c));
  // Prefer a fixed colour choice over an automatic one: "Full Color" over "Auto Color".
  return (
    others.find((c) => !AUTO.test(c.label) && COLOUR.test(`${c.name} ${c.label}`)) ??
    others.find((c) => !AUTO.test(c.label)) ??
    null
  );
}

/** Whether a colour option's choice prints in black and white or in colour. */
export function colourOf(option: PrinterOption, value: string): BulkColour {
  const choice = option.choices.find((c) => c.name === value);
  if (isSwitch(option) && GREY.test(option.display_name)) {
    return choice && /^(on|yes)$/i.test(choice.label) ? 'grey' : 'colour';
  }
  return choice && GREY.test(`${choice.name} ${choice.label}`) ? 'grey' : 'colour';
}

const ONE_SIDED = /^(none|off|false|single|simplex|1[- ]?sided|one[- ]?sided)\b/i;
const DOUBLE = /^(double|true|on|duplex)$/i;

/** The sides option's choice for 1-sided, or 2-sided on the long or short edge. */
export function sidesChoiceFor(option: PrinterOption, want: BulkSides): OptionChoice | null {
  const has = (name: string) => option.choices.find((c) => c.name === name);
  if (want === 'one') return has('None') ?? option.choices.find((c) => ONE_SIDED.test(c.name) || ONE_SIDED.test(c.label)) ?? null;
  const long = has('DuplexNoTumble') ?? option.choices.find((c) => /long/i.test(c.label));
  const short = has('DuplexTumble') ?? option.choices.find((c) => /short/i.test(c.label));
  if (want === 'short') return short ?? null;
  if (long) return long;
  // A driver with one 2-sided choice (Konica Minolta's "2-Sided") binds on the long edge.
  const two = option.choices.filter(
    (c) => c !== short && (TWO_SIDED.test(c.label) || DOUBLE.test(c.name)) && !ONE_SIDED.test(c.label),
  );
  return two.length === 1 ? two[0] : null;
}

/** What a sides option's choice prints, or null when it is none of the three. */
export function sidesOf(option: PrinterOption, value: string): BulkSides | null {
  const wants: BulkSides[] = ['one', 'long', 'short'];
  return wants.find((w) => sidesChoiceFor(option, w)?.name === value) ?? null;
}

/*
 * Paper sizes are matched across drivers by what the size is, not by its label,
 * because labels differ: a driverless queue has no labels at all ("Env10"),
 * CUPS's own drivers say "US Letter", and Konica Minolta says "8 1/2x11".
 *
 * A choice's name (its PPD keyword) is the most reliable: standard keywords mean
 * the same paper in every driver, and driverless queues use them too. The label
 * is the fallback, for drivers with names of their own.
 */

/** Standard size keywords, and vendors' names for the same paper, with the label the dialog shows. */
const SIZE_BY_NAME: Record<string, string> = {
  Letter: 'Letter',
  Legal: 'Legal',
  Executive: 'Executive',
  Statement: 'Statement',
  Tabloid: 'Tabloid',
  A3: 'A3',
  A4: 'A4',
  A5: 'A5',
  A6: 'A6',
  B4: 'B4', // JIS B4 in every driver checked
  B5: 'B5', // JIS B5 in every driver checked
  ISOB5: 'ISO B5',
  Env10: 'Envelope #10',
  Env9: 'Envelope #9',
  EnvDL: 'Envelope DL',
  EnvC4: 'Envelope C4',
  EnvC5: 'Envelope C5',
  EnvC6: 'Envelope C6',
  EnvMonarch: 'Envelope Monarch',
  EnvISOB5: 'Envelope B5',
  // Same label, different paper: kept apart so neither is set in place of the other.
  Folio: 'Folio', // 210 x 330 mm
  FanFoldGermanLegal: '8.5 x 13 in', // some drivers label it Folio too
  P16K: '16K (197 x 273 mm)', // Kyocera; Konica Minolta's and Sharp's 16K is 195 x 270 mm
  P8K: '8K (273 x 394 mm)', // Kyocera; Konica Minolta's 8K is 270 x 390 mm
  // Konica Minolta
  '8.5x11': 'Letter',
  '8.5x14': 'Legal',
  '7.25x10.5': 'Executive',
  '5.5x8.5': 'Statement',
  '11x17': 'Tabloid',
  EnvelopeCom10: 'Envelope #10',
  EnvelopeDL: 'Envelope DL',
  EnvelopeC4: 'Envelope C4',
  EnvelopeC5: 'Envelope C5',
  EnvelopeC6: 'Envelope C6',
  EnvelopeMonarch: 'Envelope Monarch',
  EnvelopeB5: 'Envelope B5',
};

/** Labels for the same paper, for drivers whose names aren't in SIZE_BY_NAME. */
const SIZE_BY_LABEL: Record<string, string> = {
  'us letter': 'Letter',
  'us legal': 'Legal',
  '8 1/2x11': 'Letter',
  '8 1/2x14': 'Legal',
  '11x17': 'Tabloid',
  'jis b4': 'B4',
  'jis b5': 'B5',
};

/**
 * A paper size as the dialog shows it, the same for the same paper in every
 * driver: "US Letter", Konica Minolta's "8 1/2x11" and a driverless "Letter"
 * are all Letter, and "A4 (210 x 297 mm)" is A4.
 *
 * A variant of a size, such as CUPS's "Letter.Borderless", keeps its own label,
 * so it is never taken for the plain size.
 */
export function sizeLabel(choice: OptionChoice): string {
  if (/\.[A-Za-z]/.test(choice.name)) return choice.label.trim();
  const byName = SIZE_BY_NAME[choice.name];
  if (byName) return byName;
  const label = choice.label.replace(/\s*\([^)]*\)\s*$/, '').trim();
  return SIZE_BY_LABEL[label.toLowerCase()] ?? label;
}

/**
 * True for a size of standard paper (A4, Letter, an envelope) rather than a
 * name of the driver's own, such as a Dymo label called "Address".
 */
export function isStandardSize(choice: OptionChoice): boolean {
  if (/\.[A-Za-z]/.test(choice.name)) return false;
  if (SIZE_BY_NAME[choice.name]) return true;
  const label = choice.label.replace(/\s*\([^)]*\)\s*$/, '').trim();
  return !!SIZE_BY_LABEL[label.toLowerCase()] || Object.values(SIZE_BY_NAME).includes(label);
}

const sizeChoices = (o: PrinterOption) => o.choices.filter((c) => !c.name.startsWith('Custom.'));

/** The paper size choice shown as this label ("A4" finds A4JIS too). */
export function sizeChoiceFor(option: PrinterOption, label: string): OptionChoice | null {
  const want = label.toLowerCase();
  return sizeChoices(option).find((c) => sizeLabel(c).toLowerCase() === want) ?? null;
}

/** Paper sizes every one of these queues offers, in the first queue's order. */
export function commonSizeLabels(sizeOptions: PrinterOption[]): string[] {
  if (sizeOptions.length === 0) return [];
  const labels = (o: PrinterOption) => sizeChoices(o).map(sizeLabel);
  const rest = sizeOptions.slice(1).map((o) => new Set(labels(o).map((l) => l.toLowerCase())));
  const seen = new Set<string>();
  return labels(sizeOptions[0]).filter((l) => {
    const key = l.toLowerCase();
    if (seen.has(key) || !rest.every((set) => set.has(key))) return false;
    seen.add(key);
    return true;
  });
}
