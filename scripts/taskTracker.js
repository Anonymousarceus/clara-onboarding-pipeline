/**
 * taskTracker.js
 *
 * Lightweight task / account status tracker.
 * Persists all tracking data to  outputs/task_tracker.json.
 *
 * Usage:
 *   const tracker = require('./taskTracker');
 *   tracker.logRun('acme_plumbing_services', 'demo', 'success', { changes: 0 });
 *   tracker.logRun('acme_plumbing_services', 'onboarding', 'success', { changes: 11 });
 *   tracker.setStatus('acme_plumbing_services', 'ready_for_review');
 *   tracker.getSummary();            // returns full tracker state
 *   tracker.getAccountStatus(id);    // returns one account's status
 *
 * CLI:
 *   node scripts/taskTracker.js summary
 *   node scripts/taskTracker.js scan            # auto-detect all account statuses
 *   node scripts/taskTracker.js status <id>
 *   node scripts/taskTracker.js set-status <id> <status>
 */

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const TRACKER_PATH = path.join(ROOT, 'outputs', 'task_tracker.json');
const ACCOUNTS_DIR = path.join(ROOT, 'outputs', 'accounts');
const CHANGELOG_DIR = path.join(ROOT, 'changelog');

// ─── persistence ────────────────────────────────────────────────────────────

function loadTracker() {
  if (fs.existsSync(TRACKER_PATH)) {
    return JSON.parse(fs.readFileSync(TRACKER_PATH, 'utf-8'));
  }
  return { accounts: {}, runs: [], updated_at: null };
}

function saveTracker(data) {
  data.updated_at = new Date().toISOString();
  const dir = path.dirname(TRACKER_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(TRACKER_PATH, JSON.stringify(data, null, 2), 'utf-8');
}

// ─── status constants ───────────────────────────────────────────────────────

const STATUSES = {
  NEW: 'new',                         // account folder exists but no outputs
  DEMO_COMPLETE: 'demo_complete',     // v1 memo + spec generated
  ONBOARDING_COMPLETE: 'onboarding_complete', // v2 memo + spec + changelog
  READY_FOR_REVIEW: 'ready_for_review',       // manual flag
  APPROVED: 'approved',               // reviewed and approved
  IMPORTED: 'imported',               // imported into Retell
};

// ─── core functions ─────────────────────────────────────────────────────────

/**
 * Log a pipeline run.
 */
function logRun(accountId, pipeline, status, meta = {}) {
  const data = loadTracker();
  const entry = {
    account_id: accountId,
    pipeline,          // 'demo' | 'onboarding'
    status,            // 'success' | 'error' | 'skipped'
    timestamp: new Date().toISOString(),
    ...meta,
  };
  data.runs.push(entry);

  // auto-update account status on success
  if (status === 'success') {
    if (!data.accounts[accountId]) {
      data.accounts[accountId] = { status: STATUSES.NEW, created_at: new Date().toISOString() };
    }
    if (pipeline === 'demo') {
      data.accounts[accountId].status = STATUSES.DEMO_COMPLETE;
      data.accounts[accountId].demo_ran_at = entry.timestamp;
    } else if (pipeline === 'onboarding') {
      data.accounts[accountId].status = STATUSES.ONBOARDING_COMPLETE;
      data.accounts[accountId].onboarding_ran_at = entry.timestamp;
      if (meta.changes !== undefined) data.accounts[accountId].total_changes = meta.changes;
    }
  }
  saveTracker(data);
  return entry;
}

/**
 * Manually set an account's status.
 */
function setStatus(accountId, status) {
  const data = loadTracker();
  if (!data.accounts[accountId]) {
    data.accounts[accountId] = { created_at: new Date().toISOString() };
  }
  data.accounts[accountId].status = status;
  saveTracker(data);
}

/**
 * Get full tracker summary.
 */
function getSummary() {
  return loadTracker();
}

/**
 * Get one account's status.
 */
function getAccountStatus(accountId) {
  const data = loadTracker();
  return data.accounts[accountId] || null;
}

/**
 * Scan outputs/ directory and auto-detect status for each account.
 * This rebuilds the tracker from on-disk artifacts.
 */
function scan() {
  const data = loadTracker();

  if (!fs.existsSync(ACCOUNTS_DIR)) return data;

  const accountDirs = fs.readdirSync(ACCOUNTS_DIR).filter((d) => {
    return fs.statSync(path.join(ACCOUNTS_DIR, d)).isDirectory();
  });

  for (const accountId of accountDirs) {
    const hasV1 = fs.existsSync(path.join(ACCOUNTS_DIR, accountId, 'v1', 'account_memo.json'));
    const hasV2 = fs.existsSync(path.join(ACCOUNTS_DIR, accountId, 'v2', 'account_memo.json'));
    const hasChangelog = fs.existsSync(path.join(CHANGELOG_DIR, `${accountId}.json`));

    if (!data.accounts[accountId]) {
      data.accounts[accountId] = { created_at: new Date().toISOString() };
    }

    const existing = data.accounts[accountId].status;
    // Don't downgrade manually-set statuses (ready_for_review, approved, imported)
    if ([STATUSES.READY_FOR_REVIEW, STATUSES.APPROVED, STATUSES.IMPORTED].includes(existing)) {
      continue;
    }

    if (hasV2 && hasChangelog) {
      data.accounts[accountId].status = STATUSES.ONBOARDING_COMPLETE;
      // read changelog to get change count
      try {
        const cl = JSON.parse(fs.readFileSync(path.join(CHANGELOG_DIR, `${accountId}.json`), 'utf-8'));
        data.accounts[accountId].total_changes = cl.total_changes || 0;
      } catch (_) { /* ignore */ }
    } else if (hasV1) {
      data.accounts[accountId].status = STATUSES.DEMO_COMPLETE;
    } else {
      data.accounts[accountId].status = STATUSES.NEW;
    }
  }

  saveTracker(data);
  return data;
}

// ─── pretty print ───────────────────────────────────────────────────────────

function printSummary(data) {
  console.log('\n========================================');
  console.log('  Clara — Task Tracker Summary');
  console.log('========================================\n');

  const accounts = Object.entries(data.accounts);
  if (accounts.length === 0) {
    console.log('  No accounts tracked yet.');
    return;
  }

  const statusIcons = {
    [STATUSES.NEW]: '[ ]',
    [STATUSES.DEMO_COMPLETE]: '[~]',
    [STATUSES.ONBOARDING_COMPLETE]: '[+]',
    [STATUSES.READY_FOR_REVIEW]: '[?]',
    [STATUSES.APPROVED]: '[✓]',
    [STATUSES.IMPORTED]: '[★]',
  };

  for (const [id, info] of accounts) {
    const icon = statusIcons[info.status] || '[?]';
    const changes = info.total_changes !== undefined ? ` (${info.total_changes} changes)` : '';
    console.log(`  ${icon} ${id.padEnd(40)} ${info.status}${changes}`);
  }

  console.log(`\n  Total accounts: ${accounts.length}`);
  console.log(`  Last updated:   ${data.updated_at || 'never'}\n`);

  // Legend
  console.log('  Legend: [ ] new  [~] demo done  [+] onboarding done  [?] review  [✓] approved  [★] imported\n');
}

// ─── CLI ────────────────────────────────────────────────────────────────────

function main() {
  const args = process.argv.slice(2);
  const cmd = (args[0] || '').toLowerCase();

  switch (cmd) {
    case 'summary': {
      const data = loadTracker();
      printSummary(data);
      break;
    }
    case 'scan': {
      const data = scan();
      printSummary(data);
      break;
    }
    case 'status': {
      const id = args[1];
      if (!id) { console.error('Usage: node taskTracker.js status <account_id>'); process.exit(1); }
      const info = getAccountStatus(id);
      if (info) {
        console.log(JSON.stringify(info, null, 2));
      } else {
        console.log(`Account "${id}" not tracked.`);
      }
      break;
    }
    case 'set-status': {
      const id = args[1];
      const status = args[2];
      if (!id || !status) { console.error('Usage: node taskTracker.js set-status <account_id> <status>'); process.exit(1); }
      setStatus(id, status);
      console.log(`Set ${id} → ${status}`);
      break;
    }
    default:
      console.log('Usage:');
      console.log('  node scripts/taskTracker.js summary');
      console.log('  node scripts/taskTracker.js scan');
      console.log('  node scripts/taskTracker.js status <account_id>');
      console.log('  node scripts/taskTracker.js set-status <account_id> <status>');
      console.log('');
      console.log('Statuses:', Object.values(STATUSES).join(', '));
  }
}

if (require.main === module) {
  main();
}

module.exports = { logRun, setStatus, getSummary, getAccountStatus, scan, STATUSES };
