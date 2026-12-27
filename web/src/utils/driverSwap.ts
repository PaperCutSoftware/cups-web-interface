import type { AccessoryReport, OptionChoice, PrinterOption, PrinterOptionsResponse } from '../types/cups';
import {
  colourChoiceFor,
  colourChoiceLabel,
  colourOf,
  findEverydayOptions,
  sidesChoiceFor,
  sidesOf,
  isStandardSize,
  sizeChoiceFor,
  sizeLabel,
  startingValue,
  twinValues,
  type BulkColour,
  type BulkSides,
} from './everydayDefaults';

/*
 * What a queue keeps when its driver changes. CUPS (lpadmin -m) keeps a
 * default only where the new driver has the same option and choice name, so
 * A4 can become Letter just because one driver calls it "A4JIS". Paper size,
 * colour and sides are instead matched by meaning, with phase 1's rules, and
 * set again on the new driver straight after the swap.
 */

export interface SwapRow {
  setting: 'Paper size' | 'Colour' | 'Sides';
  now: string;
  after: string;
  /** True when the setting keeps its meaning. */
  kept: boolean;
  /** The new driver's own name for the value, when it reads differently. */
  itsName?: string;
  /** Why it isn't kept. */
  note?: string;
}

export interface SwapReport {
  rows: SwapRow[];
  /** Values to set after the swap so paper size, colour and sides keep their meaning. */
  set: Record<string, string>;
  /** Hardware accessories set on this queue that the new driver can't keep, as "Finisher: FS-533". */
  lostAccessories: string[];
  /** Other options the new driver doesn't have. */
  gone: string[];
  /** Other options whose value the new driver doesn't have: they take its default. */
  reset: string[];
  /** The new driver has no options at all (raw). */
  noOptions: boolean;
}

const COLOUR_WORDS: Record<BulkColour, string> = { grey: 'Black and white', colour: 'Colour' };
const SIDES_WORDS: Record<BulkSides, string> = {
  one: '1-sided',
  long: '2-sided, long edge',
  short: '2-sided, short edge',
};

/** An accessory value that means nothing is fitted. */
const NOT_INSTALLED = /^(none|false|off|no|not ?installed|uninstalled|notavailable|not available)$/i;

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const choiceOf = (o: PrinterOption, name: string) => o.choices.find((c) => c.name === name);

/**
 * Compares a queue's options with a driver's.
 *
 * - predict: `after` is the new driver read before the swap, each option at
 *   its own default. A value survives where CUPS would keep it.
 * - result: `after` is the queue read back after the swap.
 *
 * `setAccessories` names the accessories set on this queue (not the vendor
 * driver's default), from the Hardware Accessories report. Without it, any
 * accessory that isn't "not installed" counts.
 */
export function compareDrivers(
  before: PrinterOptionsResponse,
  after: PrinterOptionsResponse,
  mode: 'predict' | 'result',
  setAccessories?: Set<string>,
): SwapReport {
  const oldAll = [...before.general, ...before.accessories];
  const oldValue = new Map(oldAll.map((o) => [o.key, startingValue(o)]));
  // What an option of the new driver holds after the swap, before anything is set again.
  const valueAfter = (o: PrinterOption) => {
    if (mode === 'result') return startingValue(o);
    const v = oldValue.get(o.key);
    return v !== undefined && choiceOf(o, v) ? v : startingValue(o);
  };

  const was = findEverydayOptions(before.general);
  const now = findEverydayOptions(after.general);
  const rows: SwapRow[] = [];
  const set: Record<string, string> = {};

  /**
   * One everyday setting. `target` is the new driver's choice that means the
   * same; `plain` says a choice in plain words, `own` in the driver's words.
   * Without the option, the row says `missing.after`.
   */
  const compare = (
    setting: SwapRow['setting'],
    nowLabel: string,
    newOption: PrinterOption | null,
    target: OptionChoice | null,
    plain: (o: PrinterOption, c: OptionChoice) => string,
    own: (o: PrinterOption, c: OptionChoice) => string,
    note: string,
    missing: { after: string; note: string },
  ) => {
    if (!newOption) {
      const kept = sameText(missing.after, nowLabel);
      rows.push({ setting, now: nowLabel, after: missing.after, kept, note: kept ? undefined : missing.note });
      return;
    }
    const current = valueAfter(newOption);
    if (target && target.name !== current) set[newOption.key] = target.name;
    if (target && mode === 'result' && target.name !== current) {
      // Read back after the swap without the matching value: it wasn't set again.
      const held = choiceOf(newOption, current);
      rows.push({ setting, now: nowLabel, after: held ? plain(newOption, held) : current, kept: false, note: 'it couldn’t be set again' });
      return;
    }
    if (target) {
      const ownName = own(newOption, target);
      const itsName = sameText(ownName, nowLabel) ? undefined : ownName;
      rows.push({ setting, now: nowLabel, after: nowLabel, kept: true, itsName });
      return;
    }
    // No match: the queue gets the new driver's default, which says why.
    const fallback = choiceOf(newOption, current);
    const shown = fallback ? plain(newOption, fallback) : `“${current}”`;
    rows.push({ setting, now: nowLabel, after: `${shown}, the new driver’s default`, kept: false, note });
  };

  if (was.size) {
    const v = oldValue.get(was.size.key) ?? '';
    const c = choiceOf(was.size, v);
    const label = c ? sizeLabel(c) : v;
    const target = now.size ? (choiceOf(now.size, v) ?? sizeChoiceFor(now.size, label)) : null;
    compare('Paper size', label, now.size, target, (_, ch) => (isStandardSize(ch) ? sizeLabel(ch) : `“${sizeLabel(ch)}”`), (_, ch) => ch.label.replace(/\s*\([^)]*\)\s*$/, ''),
      `it has no ${label}`,
      { after: 'No paper size setting', note: 'the new driver has no paper size setting' });
  }

  if (was.colour) {
    const v = oldValue.get(was.colour.key) ?? '';
    const want = colourOf(was.colour, v);
    const oldLabel = choiceOf(was.colour, v)?.label;
    // The same label first, so "Auto Color" stays automatic; then by meaning.
    const target = now.colour
      ? (now.colour.choices.find((c) => oldLabel !== undefined && sameText(c.label, oldLabel)) ??
        colourChoiceFor(now.colour, want))
      : null;
    compare('Colour', COLOUR_WORDS[want], now.colour, target,
      (o, ch) => COLOUR_WORDS[colourOf(o, ch.name)], colourChoiceLabel,
      want === 'colour' ? 'it prints only in black and white' : 'it has no black and white choice',
      { after: 'No colour setting', note: 'the new driver has no colour setting' });
    // A twin (Konica Minolta's second "Select Color") is set when it means
    // something else: an "Auto Color" twin of a "Full Color" choice is left alone.
    if (target && now.colour) {
      const matched = twinValues(now.colour, target.name, now.colourTwins);
      for (const twin of now.colourTwins) {
        const held = valueAfter(twin);
        if (colourOf(twin, held) === want) continue;
        const name = matched[twin.key] ?? colourChoiceFor(twin, want)?.name;
        if (name && name !== held) set[twin.key] = name;
      }
    }
  }

  // A driver without a sides option prints 1-sided, so a new driver that
  // defaults to 2-sided is set back to 1-sided.
  if (was.sides || now.sides) {
    const want = was.sides ? sidesOf(was.sides, oldValue.get(was.sides.key) ?? '') : 'one';
    if (want) {
      const words = SIDES_WORDS[want];
      const target = now.sides ? sidesChoiceFor(now.sides, want) : null;
      compare('Sides', words, now.sides, target,
        (o, ch) => {
          const meaning = sidesOf(o, ch.name);
          return meaning ? SIDES_WORDS[meaning] : `“${ch.label}”`;
        },
        // The plain words already say "Long Edge"; the driver's name adds nothing.
        () => words,
        `it has no ${words} choice`,
        { after: SIDES_WORDS.one, note: 'the new driver has no 2-sided printing' });
    }
  }

  // Everything else follows CUPS's rule.
  const everyday = new Set(
    [was.size, was.colour, was.sides, ...was.colourTwins, now.size, now.colour, now.sides, ...now.colourTwins]
      .filter((o): o is PrinterOption => !!o)
      .map((o) => o.key),
  );
  everyday.add('PageRegion'); // follows PageSize
  const newByKey = new Map([...after.general, ...after.accessories].map((o) => [o.key, o]));
  const gone: string[] = [];
  const reset: string[] = [];
  const lostAccessories: string[] = [];
  for (const o of oldAll) {
    if (everyday.has(o.key)) continue;
    const v = oldValue.get(o.key) ?? '';
    const n = newByKey.get(o.key);
    const keeps = !!n && !!choiceOf(n, v) && valueAfter(n) === v;
    if (keeps) continue;
    (n ? reset : gone).push(o.display_name || o.key);
    // An accessory set on this queue needs setting again on the new driver.
    const label = choiceOf(o, v)?.label ?? v;
    const wasSet = setAccessories
      ? setAccessories.has(o.key)
      : !NOT_INSTALLED.test(v) && !NOT_INSTALLED.test(label);
    if (o.group === 'accessories' && wasSet) {
      lostAccessories.push(`${o.display_name || o.key}: ${label}`);
    }
  }

  return {
    rows,
    set,
    lostAccessories,
    gone,
    reset,
    noOptions: after.general.length === 0 && after.accessories.length === 0,
  };
}

/** True when the swap keeps everything: nothing to warn about or list. */
export function keepsEverything(r: SwapReport): boolean {
  return !r.noOptions && r.rows.every((x) => x.kept) && r.gone.length === 0 && r.reset.length === 0;
}

/**
 * The accessories set on a queue, from its Hardware Accessories report: those
 * that aren't the vendor driver's default. Undefined when the defaults are unknown.
 */
export function accessoriesSetOn(report: AccessoryReport | null): Set<string> | undefined {
  if (!report?.available || !report.driver_defaults_known) return undefined;
  return new Set(report.options.filter((o) => o.source === 'manual' || o.source === 'detected').map((o) => o.key));
}
