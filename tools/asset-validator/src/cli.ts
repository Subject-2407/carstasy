#!/usr/bin/env tsx
/**
 * `pnpm assets:validate`
 *
 * Exit code 0 when there are no errors, 1 when there are, 2 when the run itself
 * failed. Warnings never fail a build — the moment a warning blocks CI, people start
 * suppressing warnings instead of reading them.
 */

import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { validateAssets } from './validate.js';
import type { ValidationIssue, ValidationReport } from './types.js';

const here = dirname(fileURLToPath(import.meta.url));
/** `tools/asset-validator/src` -> repository root. */
const DEFAULT_ASSETS_ROOT = resolve(here, '..', '..', '..', 'assets');

interface CliOptions {
  assetsRoot: string;
  json: boolean;
  quiet: boolean;
}

function parseArgs(argv: readonly string[]): CliOptions {
  const options: CliOptions = { assetsRoot: DEFAULT_ASSETS_ROOT, json: false, quiet: false };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    switch (arg) {
      case '--assets':
      case '-a': {
        const value = argv[++i];
        if (value === undefined) throw new Error('--assets requires a path');
        options.assetsRoot = resolve(value);
        break;
      }
      case '--json':
        options.json = true;
        break;
      case '--quiet':
      case '-q':
        options.quiet = true;
        break;
      case '--help':
      case '-h':
        printUsage();
        process.exit(0);
        break;
      default:
        throw new Error(`Unknown argument "${arg}". Try --help.`);
    }
  }

  return options;
}

function printUsage(): void {
  process.stdout.write(
    [
      'carstasy-asset-validator — enforce the asset contracts in the architecture contract',
      '',
      'Usage: pnpm assets:validate [-- <options>]',
      '',
      'Options:',
      '  -a, --assets <dir>  Assets root to validate (default: <repo>/assets)',
      '      --json          Emit the report as JSON',
      '  -q, --quiet         Only print the summary line and any errors',
      '  -h, --help          Show this message',
      '',
      'Exit codes: 0 clean, 1 validation errors, 2 the run itself failed.',
      '',
    ].join('\n'),
  );
}

const RESET = '\u001b[0m';
const RED = '\u001b[31m';
const YELLOW = '\u001b[33m';
const GREEN = '\u001b[32m';
const DIM = '\u001b[2m';

const useColour = process.stdout.isTTY === true && process.env['NO_COLOR'] === undefined;
const paint = (colour: string, text: string): string => (useColour ? `${colour}${text}${RESET}` : text);

function formatIssue(issue: ValidationIssue): string {
  const label =
    issue.level === 'error' ? paint(RED, 'error') : paint(YELLOW, 'warning');
  const lines = [`  ${label} ${paint(DIM, issue.file)}`, `    ${issue.message} ${paint(DIM, `[${issue.code}]`)}`];
  if (issue.hint !== undefined) lines.push(`    ${paint(DIM, issue.hint)}`);
  return lines.join('\n');
}

function printReport(report: ValidationReport, quiet: boolean): void {
  const shown = quiet ? report.issues.filter((issue) => issue.level === 'error') : report.issues;

  for (const issue of shown) {
    process.stdout.write(`${formatIssue(issue)}\n`);
  }

  const summary =
    report.checked === 0
      ? 'no assets found — nothing to validate'
      : `${report.checked} asset(s) checked, ${report.errorCount} error(s), ${report.warningCount} warning(s)`;

  process.stdout.write(
    `${report.ok ? paint(GREEN, 'PASS') : paint(RED, 'FAIL')}  ${summary}\n`,
  );
}

async function main(): Promise<number> {
  let options: CliOptions;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (cause) {
    process.stderr.write(`${String(cause instanceof Error ? cause.message : cause)}\n`);
    return 2;
  }

  let report: ValidationReport;
  try {
    report = await validateAssets({ assetsRoot: options.assetsRoot });
  } catch (cause) {
    process.stderr.write(`asset validation could not run: ${String(cause)}\n`);
    return 2;
  }

  if (options.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    printReport(report, options.quiet);
  }

  return report.ok ? 0 : 1;
}

process.exitCode = await main();
