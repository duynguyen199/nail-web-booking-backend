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
requireAtLeast('deepmerge-ts', '8.0.2');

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

function auditData(args) {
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
  return JSON.parse(raw.slice(raw.indexOf('{')));
}

function countsOf(data) {
  const counts = { critical: 0, high: 0, moderate: 0, low: 0 };
  for (const advisory of Object.values(data.advisories ?? {})) {
    counts[advisory.severity] = (counts[advisory.severity] ?? 0) + 1;
  }
  return counts;
}

const REQUIRED_EXCEPTION_FIELDS = [
  'advisoryId',
  'package',
  'installedVersion',
  'dependencyPath',
  'justification',
  'owner',
  'approvalStatus',
  'expiresOn',
];

function utcToday() {
  return new Date().toISOString().slice(0, 10);
}

function listedPaths(exception) {
  return exception.dependencyPath
    .split(' | ')
    .map((path) => path.trim())
    .filter((path) => path.length > 0);
}

function samePaths(left, right) {
  if (left.length !== right.length) return false;
  const expected = [...left].sort();
  const actual = [...right].sort();
  return expected.every((path, index) => path === actual[index]);
}

function loadExceptions() {
  const exceptionDoc = readFileSync(
    'docs/production-audit-exceptions.md',
    'utf8',
  );
  const exceptionMatch = exceptionDoc.match(/```json\n([\s\S]*?)\n```/);
  if (!exceptionMatch) {
    failures.push('Production audit exceptions are missing a JSON block');
    return [];
  }
  let parsed;
  try {
    parsed = JSON.parse(exceptionMatch[1]);
  } catch {
    failures.push('Production audit exceptions contain invalid JSON');
    return [];
  }
  if (!Array.isArray(parsed.exceptions)) {
    failures.push('Production audit exceptions must contain an exceptions array');
    return [];
  }
  const seen = new Set();
  return parsed.exceptions.map((exception, index) => {
    const label = `Exception ${index + 1}`;
    for (const field of REQUIRED_EXCEPTION_FIELDS) {
      if (typeof exception?.[field] !== 'string' || exception[field].trim() === '') {
        failures.push(`${label} is missing ${field}`);
      }
    }
    if (
      typeof exception?.advisoryId === 'string' &&
      !/^GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/.test(exception.advisoryId)
    ) {
      failures.push(`${label} has an invalid advisoryId`);
    }
    if (
      exception?.approvalStatus !== 'pending' &&
      exception?.approvalStatus !== 'approved'
    ) {
      failures.push(
        `${label} approvalStatus must be pending or approved, and is not granted by adding the record`,
      );
    }
    if (
      typeof exception?.expiresOn === 'string' &&
      !/^\d{4}-\d{2}-\d{2}$/.test(exception.expiresOn)
    ) {
      failures.push(`${label} expiresOn must be YYYY-MM-DD`);
    } else if (
      typeof exception?.expiresOn === 'string' &&
      utcToday() >= exception.expiresOn
    ) {
      failures.push(
        `${label} ${exception.advisoryId} expired on ${exception.expiresOn}`,
      );
    }
    const key = `${exception?.advisoryId}\0${exception?.package}\0${exception?.installedVersion}`;
    if (seen.has(key)) {
      failures.push(`${label} repeats ${exception.advisoryId} for the same version`);
    }
    seen.add(key);
    return exception;
  });
}

const exceptions = loadExceptions();
const productionData = auditData(['--prod']);
const allData = auditData([]);
const production = countsOf(productionData);
const all = countsOf(allData);
console.log(
  `Audit advisories: production critical ${production.critical}, high ${production.high}, moderate ${production.moderate}, low ${production.low}`,
);
console.log(
  `Audit advisories: all dependencies critical ${all.critical}, high ${all.high}, moderate ${all.moderate}, low ${all.low}`,
);

const matched = new Set();
for (const advisory of Object.values(productionData.advisories ?? {})) {
  if (advisory.severity !== 'critical' && advisory.severity !== 'high') continue;
  for (const finding of advisory.findings ?? []) {
    const paths = finding.paths ?? [];
    const exception = exceptions.find(
      (item) =>
        item.advisoryId === advisory.github_advisory_id &&
        item.package === advisory.module_name &&
        item.installedVersion === finding.version,
    );
    const identity = `${advisory.github_advisory_id} ${advisory.module_name}@${finding.version}`;
    if (!exception) {
      failures.push(
        `Production ${advisory.severity} advisory ${identity} has no exception. A different advisory for the same package is not covered.`,
      );
      continue;
    }
    matched.add(exception);
    if (!samePaths(listedPaths(exception), paths)) {
      failures.push(
        `Production advisory ${identity} is on a dependency path that its exception does not list`,
      );
    }
    if (exception.approvalStatus !== 'approved') {
      failures.push(
        `Production advisory ${identity} is ${exception.approvalStatus}, not approved. Repository-owner approval is required before it can be suppressed.`,
      );
    }
  }
}
for (const exception of exceptions) {
  if (!matched.has(exception)) {
    failures.push(
      `Exception ${exception.advisoryId} for ${exception.package}@${exception.installedVersion} does not match a current production high or critical finding`,
    );
  }
}

if (failures.length > 0) {
  for (const failure of failures) console.error(failure);
  process.exit(1);
}
