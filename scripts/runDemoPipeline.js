/**
 * runDemoPipeline.js
 *
 * Pipeline A — converts a demo-call transcript into:
 *   • Account Memo (v1)
 *   • Retell Agent Draft Spec (v1)
 *
 * Usage:
 *   node scripts/runDemoPipeline.js <transcript_file_or_directory>
 *
 * If a directory is given, every .txt file inside it is processed (batch mode).
 * Outputs are written to  outputs/accounts/<account_id>/v1/
 *
 * Running the script twice with the same input overwrites old files (idempotent).
 */

'use strict';

const fs = require('fs');
const path = require('path');

const { extractFields } = require('./extractFields');
const { generateAgentSpec } = require('./generatePrompt');
const { logRun } = require('./taskTracker');

// ─── paths ──────────────────────────────────────────────────────────────────

const ROOT = path.resolve(__dirname, '..');
const OUTPUTS_DIR = path.join(ROOT, 'outputs', 'accounts');

// ─── helpers ────────────────────────────────────────────────────────────────

/**
 * Ensure a directory exists (recursive).
 * @param {string} dir
 */
function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

/**
 * Write a JSON file with pretty formatting.
 * @param {string} filePath
 * @param {object} data
 */
function writeJson(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
}

/**
 * Collect all .txt files from a path (file or directory).
 * @param {string} inputPath
 * @returns {string[]}
 */
function resolveInputFiles(inputPath) {
  const resolved = path.resolve(inputPath);

  if (!fs.existsSync(resolved)) {
    console.error(`[ERROR] Path does not exist: ${resolved}`);
    process.exit(1);
  }

  const stat = fs.statSync(resolved);
  if (stat.isFile()) return [resolved];

  if (stat.isDirectory()) {
    return fs
      .readdirSync(resolved)
      .filter((f) => f.endsWith('.txt') && /_demo\.txt$/i.test(f))
      .map((f) => path.join(resolved, f));
  }

  return [];
}

// ─── pipeline ───────────────────────────────────────────────────────────────

/**
 * Process a single demo-call transcript.
 *
 * @param {string} transcriptPath - absolute path to .txt file
 */
function processDemoTranscript(transcriptPath) {
  const fileName = path.basename(transcriptPath);
  console.log(`\n─── Processing: ${fileName} ───`);

  // 1. Read & normalise transcript
  const raw = fs.readFileSync(transcriptPath, 'utf-8');
  console.log(`  [1/4] Read transcript (${raw.length} chars)`);

  // 2. Extract structured fields
  const memo = extractFields(raw);
  console.log(`  [2/4] Extracted fields → account_id: ${memo.account_id}`);

  // 3. Generate agent spec
  const agentSpec = generateAgentSpec(memo, 'v1');
  console.log(`  [3/4] Generated agent spec: ${agentSpec.agent_name}`);

  // 4. Persist
  const accountDir = path.join(OUTPUTS_DIR, memo.account_id, 'v1');
  ensureDir(accountDir);

  const memoPath = path.join(accountDir, 'account_memo.json');
  const specPath = path.join(accountDir, 'agent_spec.json');

  writeJson(memoPath, memo);
  writeJson(specPath, agentSpec);

  console.log(`  [4/4] Saved to ${path.relative(ROOT, accountDir)}/`);
  console.log(`        → account_memo.json`);
  console.log(`        → agent_spec.json`);

  return memo;
}

// ─── main ───────────────────────────────────────────────────────────────────

function main() {
  const input = process.argv[2];

  if (!input) {
    console.log('Usage: node scripts/runDemoPipeline.js <transcript_file_or_directory>');
    console.log('');
    console.log('Examples:');
    console.log('  node scripts/runDemoPipeline.js transcripts/demo_call.txt');
    console.log('  node scripts/runDemoPipeline.js transcripts/');
    process.exit(0);
  }

  const files = resolveInputFiles(input);

  if (files.length === 0) {
    console.error('[ERROR] No .txt files found at the given path.');
    process.exit(1);
  }

  console.log(`\n========================================`);
  console.log(`  Clara — Demo Pipeline (v1)`);
  console.log(`  Found ${files.length} transcript(s)`);
  console.log(`========================================`);

  const results = [];
  for (const file of files) {
    try {
      const memo = processDemoTranscript(file);
      logRun(memo.account_id, 'demo', 'success', { transcript: path.basename(file) });
      results.push({ file: path.basename(file), account_id: memo.account_id, status: 'ok' });
    } catch (err) {
      console.error(`  [ERROR] Failed to process ${path.basename(file)}: ${err.message}`);
      logRun('unknown', 'demo', 'error', { transcript: path.basename(file), error: err.message });
      results.push({ file: path.basename(file), account_id: null, status: 'error', error: err.message });
    }
  }

  // summary
  console.log(`\n========================================`);
  console.log(`  Summary`);
  console.log(`========================================`);
  for (const r of results) {
    const icon = r.status === 'ok' ? '+' : 'x';
    console.log(`  [${icon}] ${r.file} → ${r.account_id || r.error}`);
  }
  console.log('');
}

main();
