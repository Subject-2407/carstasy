#!/usr/bin/env node
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getCarstasyVersion } from './index.js';

const here = dirname(fileURLToPath(import.meta.url));
// tools/version-info/src -> repo root.
const repoRoot = resolve(here, '..', '..', '..');

process.stdout.write(`${getCarstasyVersion(repoRoot)}\n`);
