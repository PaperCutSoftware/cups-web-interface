import type { PrinterOption } from '../types/cups';
import {
  colourChoiceFor,
  colourChoiceLabel,
  findEverydayOptions,
  sidesChoiceFor,
  sizeChoiceFor,
  twinValues,
  type BulkColour,
  type BulkSides,
} from './everydayDefaults';

/** What the admin picked; an empty value means No change. */
export interface BulkPicks {
  size: string;
  colour: BulkColour | '';
  sides: BulkSides | '';
}

export type BulkRow = 'size' | 'colour' | 'sides';

/** Why a queue can't take a row's choice, worded for one queue and for several. */
export interface LeftOutReason {
  one: string;
  many: string;
}

const reason = (one: string, many: string): LeftOutReason => ({ one, many });
const MONO = reason('prints only in black and white', 'print only in black and white');

/** What one queue gets from the picks. */
export interface QueuePlan {
  /** Option key to choice name, for lpadmin. */
  options: Record<string, string>;
  /** Per row, the label the queue's driver shows for its choice. */
  labels: Partial<Record<BulkRow, string>>;
  /** Per row, why the queue is left out of it. */
  leftOut: Partial<Record<BulkRow, LeftOutReason>>;
  /** The driver's own sides option, when it isn't one CUPS recognises. */
  ownSidesOption?: string;
}

export function planQueue(general: PrinterOption[], picks: BulkPicks): QueuePlan {
  const { size, colour, colourTwins, sides, sidesStandard } = findEverydayOptions(general);
  const plan: QueuePlan = { options: {}, labels: {}, leftOut: {} };

  if (picks.size) {
    const c = size && sizeChoiceFor(size, picks.size);
    if (size && c) {
      plan.options[size.key] = c.name;
      plan.labels.size = c.label;
    } else {
      plan.leftOut.size = size
        ? reason(`has no ${picks.size} paper`, `have no ${picks.size} paper`)
        : reason('has no paper size option', 'have no paper size option');
    }
  }

  if (picks.colour) {
    const c = colour && colourChoiceFor(colour, picks.colour);
    if (colour && c) {
      Object.assign(plan.options, { [colour.key]: c.name }, twinValues(colour, c.name, colourTwins));
      plan.labels.colour = colourChoiceLabel(colour, c);
    } else if (!colour) {
      plan.leftOut.colour = MONO;
    } else {
      plan.leftOut.colour =
        picks.colour === 'grey'
          ? reason('has no black and white choice', 'have no black and white choice')
          : MONO;
    }
  }

  if (picks.sides) {
    const c = sides && sidesChoiceFor(sides, picks.sides);
    if (sides && c) {
      plan.options[sides.key] = c.name;
      plan.labels.sides = c.label;
      if (!sidesStandard) plan.ownSidesOption = sides.display_name;
    } else if (!sides) {
      plan.leftOut.sides = reason('has no 2-sided option', 'have no 2-sided option');
    } else {
      plan.leftOut.sides = reason(
        `has no short-edge choice in its “${sides.display_name}” option`,
        `have no short-edge choice in their “${sides.display_name}” option`,
      );
    }
  }

  return plan;
}

/** "black and white, 2-sided, long edge, A4": the picks in words, for the result. */
export function picksInWords(picks: BulkPicks): string {
  const parts: string[] = [];
  if (picks.size) parts.push(picks.size);
  if (picks.colour) parts.push(picks.colour === 'grey' ? 'black and white' : 'colour');
  if (picks.sides) parts.push({ one: '1-sided', long: '2-sided, long edge', short: '2-sided, short edge' }[picks.sides]);
  return parts.join(', ');
}
