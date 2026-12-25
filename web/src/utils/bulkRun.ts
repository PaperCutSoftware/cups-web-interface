import { useState } from 'react';
import type { Printer } from '../types/cups';

/* Counting and running for bulk actions on queues; the pieces they show are in components/BulkRun.tsx. */

/** How many queues a confirmation names before it gives a count instead. */
export const NAMED_QUEUES = 3;

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "A", "A and B", "A, B and C", or "A, B, C and 2 others". */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length <= NAMED_QUEUES) {
    return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  }
  const rest = names.length - NAMED_QUEUES;
  return `${names.slice(0, NAMED_QUEUES).join(', ')} and ${plural(rest, 'other', 'others')}`;
}

export interface BulkOutcome {
  /** Queues the step finished for. */
  done: string[];
  /** Queues it failed for, with the reason. */
  failed: Map<string, string>;
}

/**
 * Runs a step for each queue, one after another, keeping the count, the queue
 * being worked on, and each failure with its reason.
 */
export function useBulkRun(step: (printer: Printer) => Promise<void>, fallbackError: string) {
  const [running, setRunning] = useState(false);
  const [targets, setTargets] = useState<Printer[]>([]);
  const [done, setDone] = useState(0);
  const [current, setCurrent] = useState<Printer | null>(null);
  const [errors, setErrors] = useState<Map<string, string>>(new Map());

  const run = async (queue: Printer[]): Promise<BulkOutcome> => {
    setTargets(queue);
    setRunning(true);
    setDone(0);
    setErrors(new Map());
    const finished: string[] = [];
    const failed = new Map<string, string>();
    // One at a time: lpadmin changes one queue per call, and the count stays honest.
    for (const printer of queue) {
      setCurrent(printer);
      try {
        await step(printer);
        finished.push(printer.name);
      } catch (err) {
        failed.set(printer.name, err instanceof Error ? err.message : fallbackError);
        setErrors(new Map(failed));
      }
      setDone((n) => n + 1);
    }
    setCurrent(null);
    setRunning(false);
    return { done: finished, failed };
  };

  return { run, running, targets, done, current, errors };
}
