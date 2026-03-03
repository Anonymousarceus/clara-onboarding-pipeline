/**
 * runOnboardingPipeline.js
 *
 * Pipeline B — takes an onboarding transcript, loads the existing v1 memo,
 * applies a patch, and produces:
 *   • Updated Account Memo (v2)
 *   • Updated Retell Agent Spec (v2)
 *   • Changelog JSON
 *
 * Usage:
 *   node scripts/runOnboardingPipeline.js <account_id> <onboarding_transcript>
 *   node scripts/runOnboardingPipeline.js <directory_of_transcripts>
 *
 * When a directory is given, each .txt file name must start with the account_id
 * (e.g. "acme_plumbing_onboarding.txt" for account "acme_plumbing").
 *
 * Outputs:
 *   outputs/accounts/<account_id>/v2/account_memo.json
 *   outputs/accounts/<account_id>/v2/agent_spec.json
 *   changelog/<account_id>.json
 *
 * Running the script twice overwrites previous v2 output (idempotent).
 */

'use strict';

const fs = require('fs');
const path = require('path');

const { extractFields } = require('./extractFields');
const { generateAgentSpec } = require('./generatePrompt');
const { applyPatch } = require('./applyPatch');
const { generateChangelog } = require('./diffGenerator');
const { logRun } = require('./taskTracker');

// ─── paths ──────────────────────────────────────────────────────────────────

const ROOT = path.resolve(__dirname, '..');
const OUTPUTS_DIR = path.join(ROOT, 'outputs', 'accounts');
const CHANGELOG_DIR = path.join(ROOT, 'changelog');

// ─── helpers ────────────────────────────────────────────────────────────────

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function writeJson(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
}

/**
 * Load the v1 account memo for a given account_id.
 * @param {string} accountId
 * @returns {object|null}
 */
function loadV1Memo(accountId) {
  const memoPath = path.join(OUTPUTS_DIR, accountId, 'v1', 'account_memo.json');
  if (!fs.existsSync(memoPath)) return null;
  return JSON.parse(fs.readFileSync(memoPath, 'utf-8'));
}

/**
 * Try to infer the account_id from a transcript filename.
 * Convention: filename starts with the account_id, e.g.
 *   acme_plumbing_onboarding.txt  →  acme_plumbing
 *
 * Falls back to scanning existing account folders for a prefix match.
 * @param {string} filename
 * @returns {string|null}
 */
function inferAccountId(filename) {
  const base = path.basename(filename, '.txt').toLowerCase();

  // strip common suffixes
  const cleaned = base
    .replace(/_?onboarding$/i, '')
    .replace(/_?transcript$/i, '')
    .replace(/_?v\d+$/i, '')
    .trim();

  if (cleaned) {
    // check if a matching account folder exists
    if (fs.existsSync(path.join(OUTPUTS_DIR, cleaned, 'v1', 'account_memo.json'))) {
      return cleaned;
    }
  }

  // scan existing accounts for a prefix match (either direction)
  if (fs.existsSync(OUTPUTS_DIR)) {
    const accounts = fs.readdirSync(OUTPUTS_DIR);
    for (const acc of accounts) {
      // filename starts with account id, OR account id starts with cleaned name
      if (base.startsWith(acc) || (cleaned && acc.startsWith(cleaned))) return acc;
    }
  }

  return cleaned || null;
}

// ─── pipeline ───────────────────────────────────────────────────────────────

/**
 * Process a single onboarding transcript for a known account.
 *
 * @param {string} accountId       - existing account id
 * @param {string} transcriptPath  - path to .txt onboarding transcript
 */
function processOnboarding(accountId, transcriptPath) {
  const fileName = path.basename(transcriptPath);
  console.log(`\n─── Processing onboarding: ${fileName} (account: ${accountId}) ───`);

  // 1. Load existing v1 memo
  const v1Memo = loadV1Memo(accountId);
  if (!v1Memo) {
    throw new Error(
      `No v1 memo found for account "${accountId}". ` +
      `Run the demo pipeline first: node scripts/runDemoPipeline.js <demo_transcript>`
    );
  }
  console.log(`  [1/6] Loaded v1 memo for "${v1Memo.company_name || accountId}"`);

  // 2. Read & extract updates from onboarding transcript
  const rawOnboarding = fs.readFileSync(transcriptPath, 'utf-8');
  const newFields = extractFields(rawOnboarding);
  console.log(`  [2/6] Extracted updates from onboarding (${rawOnboarding.length} chars)`);

  // 3. Apply patch
  const v2Memo = applyPatch(v1Memo, newFields);
  console.log(`  [3/6] Patched memo → v2`);

  // 4. Generate updated agent spec
  const agentSpec = generateAgentSpec(v2Memo, 'v2');
  console.log(`  [4/6] Generated v2 agent spec`);

  // 5. Generate changelog
  const changelog = generateChangelog(v1Memo, v2Memo, rawOnboarding);
  console.log(`  [5/6] Changelog: ${changelog.total_changes} field(s) changed`);

  // 6. Persist
  const v2Dir = path.join(OUTPUTS_DIR, accountId, 'v2');
  ensureDir(v2Dir);
  ensureDir(CHANGELOG_DIR);

  writeJson(path.join(v2Dir, 'account_memo.json'), v2Memo);
  writeJson(path.join(v2Dir, 'agent_spec.json'), agentSpec);
  writeJson(path.join(CHANGELOG_DIR, `${accountId}.json`), changelog);

  console.log(`  [6/6] Saved:`);
  console.log(`        → ${path.relative(ROOT, v2Dir)}/account_memo.json`);
  console.log(`        → ${path.relative(ROOT, v2Dir)}/agent_spec.json`);
  console.log(`        → changelog/${accountId}.json`);

  return { accountId, changes: changelog.total_changes };
}

// ─── main ───────────────────────────────────────────────────────────────────

function main() {
  const args = process.argv.slice(2);

  if (args.length === 0) {
    console.log('Usage:');
    console.log('  node scripts/runOnboardingPipeline.js <account_id> <onboarding_transcript.txt>');
    console.log('  node scripts/runOnboardingPipeline.js <directory_of_transcripts>');
    console.log('');
    console.log('In directory mode, file names must start with the account_id.');
    console.log('Example: acme_plumbing_onboarding.txt');
    process.exit(0);
  }

  // ── single-account mode ────────────────────────────────────────────────
  if (args.length === 2) {
    const accountId = args[0];
    const transcriptPath = path.resolve(args[1]);

    if (!fs.existsSync(transcriptPath)) {
      console.error(`[ERROR] Transcript not found: ${transcriptPath}`);
      process.exit(1);
    }

    console.log(`\n========================================`);
    console.log(`  Clara — Onboarding Pipeline (v2)`);
    console.log(`========================================`);

    try {
      const result = processOnboarding(accountId, transcriptPath);
      console.log(`\n  Done. ${result.changes} field(s) updated.`);
    } catch (err) {
      console.error(`\n  [ERROR] ${err.message}`);
      process.exit(1);
    }
    return;
  }

  // ── batch (directory) mode ─────────────────────────────────────────────
  const inputDir = path.resolve(args[0]);
  if (!fs.existsSync(inputDir) || !fs.statSync(inputDir).isDirectory()) {
    console.error(`[ERROR] Not a valid directory: ${inputDir}`);
    process.exit(1);
  }

  const files = fs
    .readdirSync(inputDir)
    .filter((f) => f.endsWith('.txt') && /_onboarding\.txt$/i.test(f))
    .map((f) => path.join(inputDir, f));

  if (files.length === 0) {
    console.error('[ERROR] No .txt files found in directory.');
    process.exit(1);
  }

  console.log(`\n========================================`);
  console.log(`  Clara — Onboarding Pipeline (v2)`);
  console.log(`  Found ${files.length} transcript(s)`);
  console.log(`========================================`);

  const results = [];
  for (const file of files) {
    const accountId = inferAccountId(file);
    if (!accountId) {
      console.error(`  [SKIP] Cannot infer account_id from: ${path.basename(file)}`);
      results.push({ file: path.basename(file), status: 'skipped', reason: 'unknown account_id' });
      continue;
    }
    try {
      const result = processOnboarding(accountId, file);
      logRun(accountId, 'onboarding', 'success', { transcript: path.basename(file), changes: result.changes });
      results.push({ file: path.basename(file), status: 'ok', ...result });
    } catch (err) {
      console.error(`  [ERROR] ${path.basename(file)}: ${err.message}`);
      logRun(accountId || 'unknown', 'onboarding', 'error', { transcript: path.basename(file), error: err.message });
      results.push({ file: path.basename(file), status: 'error', error: err.message });
    }
  }

  // summary
  console.log(`\n========================================`);
  console.log(`  Summary`);
  console.log(`========================================`);
  for (const r of results) {
    const icon = r.status === 'ok' ? '+' : r.status === 'skipped' ? '~' : 'x';
    const detail = r.status === 'ok' ? `${r.accountId} (${r.changes} changes)` : r.reason || r.error;
    console.log(`  [${icon}] ${r.file} → ${detail}`);
  }
  console.log('');
}

main();
