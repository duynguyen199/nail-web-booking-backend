import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const lockfile = readFileSync('pnpm-lock.yaml', 'utf8');

function resolvedVersions(name) {
  const versions = new Set();
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`^  ${escaped}@([^(:\\s]+)`, 'gm');
  for (const match of lockfile.matchAll(pattern)) {
    if (/^\d+\.\d+\.\d+/.test(match[1])) versions.add(match[1]);
  }
  return [...versions].sort();
}

function compare(left, right) {
  const a = left.split('.').map((part) => Number(part));
  const b = right.split('.').map((part) => Number(part));
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const delta = (a[index] ?? 0) - (b[index] ?? 0);
    if (delta !== 0) return delta;
  }
  return 0;
}

function below(version, minimum) {
  return compare(version, minimum) < 0;
}

const failures = [];

function requireAtLeast(name, minimum) {
  const versions = resolvedVersions(name);
  if (versions.length === 0) {
    failures.push(`${name} is not in the lockfile`);
    return;
  }
  for (const version of versions) {
    if (below(version, minimum)) {
      failures.push(`${name}@${version} is below ${minimum}`);
    }
  }
  console.log(`${name}: ${versions.join(', ')}`);
}

requireAtLeast('cross-spawn', '7.1.1');
requireAtLeast('handlebars', '4.7.10');
requireAtLeast('proxy-addr', '2.0.8');

const parserVersions = resolvedVersions('fast-xml-parser');
console.log(`fast-xml-parser: ${parserVersions.join(', ') || '(none)'}`);
for (const version of parserVersions) {
  if (version.startsWith('5.') && below(version, '5.12.1')) {
    failures.push(`fast-xml-parser@${version} is below 5.12.1`);
  }
}
const parserV3 = parserVersions.filter((version) => version.startsWith('3.'));
if (parserV3.length > 0) {
  console.log(
    `Remaining development advisory: fast-xml-parser@${parserV3.join(', ')} is required by s3rver 3.7.1. The published fixes need the 4.x or 5.x API, which that package does not use.`,
  );
}

if (failures.length > 0) {
  for (const failure of failures) console.error(failure);
  process.exit(1);
}

function auditSummary(args) {
  let raw = '';
  try {
    raw = execFileSync('pnpm', ['audit', '--json', ...args], {
      encoding: 'utf8',
      maxBuffer: 20 * 1024 * 1024,
    });
  } catch (error) {
    raw = error.stdout?.toString() ?? '';
    if (!raw.includes('{')) throw error;
  }
  const data = JSON.parse(raw.slice(raw.indexOf('{')));
  const counts = { critical: 0, high: 0, moderate: 0, low: 0 };
  for (const advisory of Object.values(data.advisories ?? {})) {
    counts[advisory.severity] = (counts[advisory.severity] ?? 0) + 1;
  }
  return counts;
}

const all = auditSummary([]);
const production = auditSummary(['--prod']);
console.log(
  `Audit advisories: production critical ${production.critical}, high ${production.high}, moderate ${production.moderate}, low ${production.low}`,
);
console.log(
  `Audit advisories: all dependencies critical ${all.critical}, high ${all.high}, moderate ${all.moderate}, low ${all.low}`,
);
