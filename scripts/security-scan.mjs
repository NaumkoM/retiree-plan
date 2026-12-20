#!/usr/bin/env node
// Run the open-source security scanners locally or in CI.
//
// Usage:
//   node scripts/security-scan.mjs                  every scanner
//   node scripts/security-scan.mjs secrets deps     a subset
//   node scripts/security-scan.mjs --list
//
// Scanners (see docs/security-scanning.md):
//   secrets    gitleaks over the whole Git history
//   deps       OSV-Scanner over package-lock.json (every workspace)
//   code       Semgrep Community Edition rules for TypeScript, React, Node, Dockerfiles
//   workflows  zizmor over .github/workflows
//
// Each scanner uses an installed command when one is on PATH and otherwise runs the pinned
// container image below through Docker (zizmor through uvx). CI calls this same script, so the
// versions here are the only ones to bump. No code is uploaded: the only lookups are the OSV
// advisory database and the Semgrep rule registry. Exits 0 only when every selected scanner passed.

import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const GITLEAKS_IMAGE =
  'docker.io/zricethezav/gitleaks:v8.30.1' +
  '@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f';
const OSV_SCANNER_IMAGE =
  'ghcr.io/google/osv-scanner:v2.7.1' +
  '@sha256:a70ffffc2bfd33482953e5d6b64c6fcdb30239717a07b0f0d3ab2859ce3e4cde';
const SEMGREP_IMAGE =
  'docker.io/semgrep/semgrep:1.188.0' +
  '@sha256:6b9720fe4840fd9469f9189ce61a8cfa5ff6200c786e7ef5a822c3ec58f880c8';
const ZIZMOR_VERSION = '1.33.1';

const LOCKFILES = ['package-lock.json'];
const SEMGREP_RULESETS = ['p/typescript', 'p/javascript', 'p/react', 'p/nodejs', 'p/dockerfile'];
const SEMGREP_TARGETS = ['apps', 'packages', 'scripts', 'ops', 'prisma'];
const SEMGREP_EXCLUDES = ['node_modules', 'dist', 'build', 'release', '*.test.ts', '*.spec.ts'];
// Semgrep findings at these severities fail the check; lower ones are printed only.
const SEMGREP_BLOCKING = new Set(['ERROR']);

function onPath(command) {
  return spawnSync('sh', ['-c', `command -v ${command}`], { stdio: 'ignore' }).status === 0;
}

function docker(image, args, entrypoint) {
  if (!onPath('docker')) {
    console.error(`Neither the scanner nor Docker is installed. Install one, then retry (${image}).`);
    process.exit(2);
  }
  return [
    'docker', 'run', '--rm', '--volume', `${ROOT}:/repo`, '--workdir', '/repo',
    ...(entrypoint ? ['--entrypoint', entrypoint] : []),
    image, ...args,
  ];
}

function run(command, options = {}) {
  console.log('$ ' + command.join(' '));
  const result = spawnSync(command[0], command.slice(1), { cwd: ROOT, stdio: 'inherit', ...options });
  return result.status ?? 1;
}

function scanSecrets() {
  const args = ['git', '.', '--config', '.gitleaks.toml', '--redact', '--no-banner', '--verbose'];
  if (onPath('gitleaks')) return run(['gitleaks', ...args]);
  // The mounted checkout belongs to another user inside the container, so trust it first.
  return run(docker(GITLEAKS_IMAGE, [
    '-c', 'git config --global --add safe.directory /repo && gitleaks ' + args.join(' '),
  ], 'sh'));
}

function scanDeps() {
  const args = ['scan', 'source', '--config', 'osv-scanner.toml'];
  for (const lockfile of LOCKFILES) args.push('--lockfile', lockfile);
  if (onPath('osv-scanner')) return run(['osv-scanner', ...args]);
  return run(docker(OSV_SCANNER_IMAGE, args));
}

function scanCode() {
  const args = ['scan', '--metrics=off', '--json', '--quiet'];
  for (const ruleset of SEMGREP_RULESETS) args.push('--config', ruleset);
  for (const excluded of SEMGREP_EXCLUDES) args.push('--exclude', excluded);
  args.push(...SEMGREP_TARGETS);
  const command = onPath('semgrep') ? ['semgrep', ...args] : docker(SEMGREP_IMAGE, ['semgrep', ...args]);
  console.log('$ ' + command.join(' '));
  const completed = spawnSync(command[0], command.slice(1), {
    cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024,
  });
  let report;
  try {
    report = JSON.parse(completed.stdout);
  } catch {
    process.stderr.write((completed.stdout ?? '') + (completed.stderr ?? ''));
    return completed.status || 1;
  }
  const results = [...(report.results ?? [])].sort(
    (a, b) => a.path.localeCompare(b.path) || a.start.line - b.start.line,
  );
  let blocking = 0;
  for (const result of results) {
    const severity = result.extra?.severity ?? 'INFO';
    if (SEMGREP_BLOCKING.has(severity)) blocking += 1;
    const message = (result.extra?.message ?? '').split(/\s+/).join(' ');
    console.log(`${severity.padEnd(7)} ${result.path}:${result.start.line}  ${result.check_id}`);
    console.log(`        ${message.slice(0, 300)}`);
  }
  for (const error of report.errors ?? []) console.error(`semgrep error: ${error.message ?? JSON.stringify(error)}`);
  console.log(`Semgrep: ${results.length} findings, ${blocking} blocking (${[...SEMGREP_BLOCKING].join(', ')}).`);
  return blocking || ![0, 1].includes(completed.status) ? 1 : 0;
}

// Workflows this fork owns must pass zizmor. The ones inherited from upstream (releases, Pages)
// only run on tag pushes or pushes to docs/, so their findings are listed without failing the
// check, which keeps them identical to upstream for easy merging.
const BLOCKING_WORKFLOWS = ['.github/workflows/security.yml', '.github/workflows/codeql.yml'];
const REPORTED_WORKFLOWS = [
  '.github/workflows/build-desktop.yml',
  '.github/workflows/container-release.yml',
  '.github/workflows/desktop-release.yml',
  '.github/workflows/pages.yml',
];

function scanWorkflows() {
  let zizmor;
  if (onPath('zizmor')) zizmor = ['zizmor'];
  else if (onPath('uvx')) zizmor = ['uvx', `zizmor==${ZIZMOR_VERSION}`];
  else {
    console.error(`Install zizmor ${ZIZMOR_VERSION} or uv, then retry.`);
    return 2;
  }
  const status = run([...zizmor, ...BLOCKING_WORKFLOWS]);
  console.log('\nInherited upstream workflows (listed only, not blocking):');
  run([...zizmor, '--min-severity', 'medium', ...REPORTED_WORKFLOWS]);
  return status;
}

const SCANNERS = { secrets: scanSecrets, deps: scanDeps, code: scanCode, workflows: scanWorkflows };

function main(argv) {
  if (argv.includes('--list')) {
    console.log(Object.keys(SCANNERS).join('\n'));
    return 0;
  }
  if (argv.includes('--zizmor-version')) {
    console.log(ZIZMOR_VERSION);
    return 0;
  }
  const unknown = argv.filter((name) => !(name in SCANNERS));
  if (unknown.length) {
    console.error(`unknown scanner: ${unknown.join(', ')} (any of ${Object.keys(SCANNERS).join(', ')})`);
    return 2;
  }
  const selected = argv.length ? argv : Object.keys(SCANNERS);
  const failed = [];
  for (const name of selected) {
    console.log(`\n== ${name} ==`);
    if (SCANNERS[name]() !== 0) failed.push(name);
  }
  console.log();
  if (failed.length) {
    console.log(`Security scan failed: ${failed.join(', ')}`);
    return 1;
  }
  console.log(`Security scan passed: ${selected.join(', ')}`);
  return 0;
}

process.exit(main(process.argv.slice(2)));
