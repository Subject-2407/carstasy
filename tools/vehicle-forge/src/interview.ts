/**
 * Asking a person questions on the command line.
 *
 * Deliberately tiny and dependency-free: `node:readline/promises` is enough, and a
 * prompting library would be a runtime dependency on the critical path of a tool whose
 * whole job is to make adding content cheap.
 *
 * Two rules run through all of it. **Every question has a default**, shown in brackets,
 * and Enter takes it — so somebody who only wants to change the engine does not have to
 * retype a size class. And **every question can be answered non-interactively** with
 * `--yes`, which is what makes the tool testable: the test runs the whole thing twice
 * and compares bytes, which is only meaningful if it can run without a human.
 */

import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';

export interface Interview {
  /** Free text, with a default. */
  text(question: string, fallback: string): Promise<string>;
  /** A number, with a default. Re-asks rather than accepting nonsense. */
  number(question: string, fallback: number): Promise<number>;
  /** One of a fixed set. Re-asks rather than accepting nonsense. */
  choice<T extends string>(question: string, options: readonly T[], fallback: T): Promise<T>;
  /** Yes or no. */
  confirm(question: string, fallback: boolean): Promise<boolean>;
  /** Any number of a fixed set, comma-separated. */
  multi<T extends string>(question: string, options: readonly T[], fallback: readonly T[]): Promise<readonly T[]>;
  close(): void;
}

/**
 * An interview that answers every question with its default.
 *
 * Not a test double bolted on afterwards — it is how `--yes` works, so the path the test
 * exercises is the path a scripted run takes.
 */
export function defaultingInterview(): Interview {
  return {
    text: async (_question, fallback) => fallback,
    number: async (_question, fallback) => fallback,
    choice: async (_question, _options, fallback) => fallback,
    confirm: async (_question, fallback) => fallback,
    multi: async (_question, _options, fallback) => fallback,
    close: () => {},
  };
}

/** An interview that actually asks. */
export function terminalInterview(): Interview {
  const rl = createInterface({ input: stdin, output: stdout });

  const ask = async (question: string, fallback: string): Promise<string> => {
    const answer = (await rl.question(`${question} [${fallback}]: `)).trim();
    return answer === '' ? fallback : answer;
  };

  return {
    text: ask,

    number: async (question, fallback) => {
      for (;;) {
        const raw = await ask(question, String(fallback));
        const value = Number(raw);
        if (Number.isFinite(value)) return value;
        stdout.write(`  "${raw}" is not a number.\n`);
      }
    },

    choice: async (question, options, fallback) => {
      for (;;) {
        const raw = await ask(`${question} (${options.join(' | ')})`, fallback);
        const match = options.find((option) => option === raw);
        if (match !== undefined) return match;
        stdout.write(`  "${raw}" is not one of them.\n`);
      }
    },

    confirm: async (question, fallback) => {
      const raw = (await ask(`${question} (y/n)`, fallback ? 'y' : 'n')).toLowerCase();
      return raw.startsWith('y');
    },

    multi: async (question, options, fallback) => {
      for (;;) {
        const raw = await ask(`${question} (comma-separated, or "none")`, fallback.join(','));
        if (raw.toLowerCase() === 'none') return [];
        const picked = raw
          .split(',')
          .map((token) => token.trim())
          .filter((token) => token !== '');
        const unknown = picked.filter((token) => !options.includes(token as never));
        if (unknown.length === 0) return picked as never;
        stdout.write(`  not recognised: ${unknown.join(', ')}\n`);
      }
    },

    close: () => rl.close(),
  };
}

/** Lowercase, underscore-separated, safe as a filename and as an asset-id token. */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}
