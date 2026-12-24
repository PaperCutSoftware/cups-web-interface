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
