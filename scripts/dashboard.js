/**
 * dashboard.js
 *
 * Local web dashboard for Clara pipeline monitoring.
 * Serves a single-page app that displays:
 *   - All accounts and their version status
 *   - v1 / v2 memo side-by-side comparison
 *   - Agent spec viewer
 *   - Changelog with diffs
 *   - Pipeline runner (trigger from UI)
 *
 * Usage:
 *   node scripts/dashboard.js [port]
 *
 * Zero dependencies — uses only Node.js built-in http/fs/path modules.
 */

'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const OUTPUTS_DIR = path.join(ROOT, 'outputs', 'accounts');
const CHANGELOG_DIR = path.join(ROOT, 'changelog');
const TRANSCRIPTS_DIR = path.join(ROOT, 'transcripts');
const TRACKER_PATH = path.join(ROOT, 'outputs', 'task_tracker.json');
const PORT = parseInt(process.argv[2], 10) || 3000;

// ─── helpers ────────────────────────────────────────────────────────────────

function jsonResponse(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

function readJsonSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch {
    return null;
  }
}

function dirExists(p) {
  return fs.existsSync(p) && fs.statSync(p).isDirectory();
}

// ─── API handlers ───────────────────────────────────────────────────────────

/** GET /api/accounts — list all accounts with version status */
function getAccounts() {
  const accounts = [];
  if (!dirExists(OUTPUTS_DIR)) return accounts;

  // Load tracker for status info
  const tracker = readJsonSafe(TRACKER_PATH) || { accounts: {} };

  for (const accountId of fs.readdirSync(OUTPUTS_DIR)) {
    const accountDir = path.join(OUTPUTS_DIR, accountId);
    if (!fs.statSync(accountDir).isDirectory()) continue;

    const hasV1 = fs.existsSync(path.join(accountDir, 'v1', 'account_memo.json'));
    const hasV2 = fs.existsSync(path.join(accountDir, 'v2', 'account_memo.json'));
    const hasChangelog = fs.existsSync(path.join(CHANGELOG_DIR, `${accountId}.json`));

    let companyName = accountId;
    const v1Memo = hasV1 ? readJsonSafe(path.join(accountDir, 'v1', 'account_memo.json')) : null;
    if (v1Memo && v1Memo.company_name) companyName = v1Memo.company_name;

    const v1Stat = hasV1 ? fs.statSync(path.join(accountDir, 'v1', 'account_memo.json')) : null;
    const v2Stat = hasV2 ? fs.statSync(path.join(accountDir, 'v2', 'account_memo.json')) : null;

    const changelogData = hasChangelog ? readJsonSafe(path.join(CHANGELOG_DIR, `${accountId}.json`)) : null;
    const trackerInfo = tracker.accounts[accountId] || {};

    accounts.push({
      account_id: accountId,
      company_name: companyName,
      has_v1: hasV1,
      has_v2: hasV2,
      has_changelog: hasChangelog,
      v1_created: v1Stat ? v1Stat.mtime.toISOString() : null,
      v2_created: v2Stat ? v2Stat.mtime.toISOString() : null,
      total_changes: changelogData ? changelogData.total_changes : 0,
      tracker_status: trackerInfo.status || 'unknown',
    });
  }
  return accounts;
}

/** GET /api/accounts/:id/memo/:version */
function getMemo(accountId, version) {
  const filePath = path.join(OUTPUTS_DIR, accountId, version, 'account_memo.json');
  return readJsonSafe(filePath);
}

/** GET /api/accounts/:id/spec/:version */
function getSpec(accountId, version) {
  const filePath = path.join(OUTPUTS_DIR, accountId, version, 'agent_spec.json');
  return readJsonSafe(filePath);
}

/** GET /api/accounts/:id/changelog */
function getChangelog(accountId) {
  const filePath = path.join(CHANGELOG_DIR, `${accountId}.json`);
  return readJsonSafe(filePath);
}

/** GET /api/transcripts — list available transcripts */
function getTranscripts() {
  if (!dirExists(TRANSCRIPTS_DIR)) return [];
  return fs.readdirSync(TRANSCRIPTS_DIR)
    .filter((f) => f.endsWith('.txt'))
    .map((f) => {
      const stat = fs.statSync(path.join(TRANSCRIPTS_DIR, f));
      return { name: f, size: stat.size, modified: stat.mtime.toISOString() };
    });
}

/** POST /api/run/demo — run pipeline A */
function runDemo(transcript) {
  const scriptPath = path.join(__dirname, 'runDemoPipeline.js');
  const transcriptPath = path.join(TRANSCRIPTS_DIR, transcript);
  if (!fs.existsSync(transcriptPath)) return { success: false, error: 'Transcript not found' };
  try {
    const output = execSync(`node "${scriptPath}" "${transcriptPath}"`, { cwd: ROOT, encoding: 'utf-8', timeout: 30000 });
    return { success: true, output };
  } catch (err) {
    return { success: false, error: err.stderr || err.message, output: err.stdout || '' };
  }
}

/** POST /api/run/onboarding — run pipeline B */
function runOnboarding(accountId, transcript) {
  const scriptPath = path.join(__dirname, 'runOnboardingPipeline.js');
  const transcriptPath = path.join(TRANSCRIPTS_DIR, transcript);
  if (!fs.existsSync(transcriptPath)) return { success: false, error: 'Transcript not found' };
  try {
    const output = execSync(`node "${scriptPath}" "${accountId}" "${transcriptPath}"`, { cwd: ROOT, encoding: 'utf-8', timeout: 30000 });
    return { success: true, output };
  } catch (err) {
    return { success: false, error: err.stderr || err.message, output: err.stdout || '' };
  }
}

// ─── router ─────────────────────────────────────────────────────────────────

function handleApi(req, res) {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]

  // GET /api/accounts
  if (req.method === 'GET' && parts.length === 2 && parts[1] === 'accounts') {
    return jsonResponse(res, getAccounts());
  }

  // GET /api/transcripts
  if (req.method === 'GET' && parts.length === 2 && parts[1] === 'transcripts') {
    return jsonResponse(res, getTranscripts());
  }

  // GET /api/tracker
  if (req.method === 'GET' && parts.length === 2 && parts[1] === 'tracker') {
    return jsonResponse(res, getTracker());
  }

  // GET /api/accounts/:id/memo/:version
  if (req.method === 'GET' && parts.length === 5 && parts[1] === 'accounts' && parts[3] === 'memo') {
    const data = getMemo(parts[2], parts[4]);
    return data ? jsonResponse(res, data) : jsonResponse(res, { error: 'Not found' }, 404);
  }

  // GET /api/accounts/:id/spec/:version
  if (req.method === 'GET' && parts.length === 5 && parts[1] === 'accounts' && parts[3] === 'spec') {
    const data = getSpec(parts[2], parts[4]);
    return data ? jsonResponse(res, data) : jsonResponse(res, { error: 'Not found' }, 404);
  }

  // GET /api/accounts/:id/changelog
  if (req.method === 'GET' && parts.length === 4 && parts[1] === 'accounts' && parts[3] === 'changelog') {
    const data = getChangelog(parts[2]);
    return data ? jsonResponse(res, data) : jsonResponse(res, { error: 'Not found' }, 404);
  }

  // POST /api/run/demo
  if (req.method === 'POST' && parts.length === 3 && parts[1] === 'run' && parts[2] === 'demo') {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      try {
        const { transcript } = JSON.parse(body);
        const result = runDemo(transcript);
        jsonResponse(res, result, result.success ? 200 : 500);
      } catch (err) {
        jsonResponse(res, { error: err.message }, 400);
      }
    });
    return;
  }

  // POST /api/run/onboarding
  if (req.method === 'POST' && parts.length === 3 && parts[1] === 'run' && parts[2] === 'onboarding') {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      try {
        const { account_id, transcript } = JSON.parse(body);
        const result = runOnboarding(account_id, transcript);
        jsonResponse(res, result, result.success ? 200 : 500);
      } catch (err) {
        jsonResponse(res, { error: err.message }, 400);
      }
    });
    return;
  }

  jsonResponse(res, { error: 'Not found' }, 404);
}

/** GET /api/tracker — return task tracker data */
function getTracker() {
  return readJsonSafe(TRACKER_PATH) || { accounts: {}, runs: [] };
}

// ─── HTML dashboard ─────────────────────────────────────────────────────────

function getDashboardHtml() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Clara — Pipeline Dashboard</title>
<style>
  :root {
    --bg: #0f1117;
    --surface: #161b22;
    --surface2: #1c2129;
    --border: #30363d;
    --text: #e6edf3;
    --text2: #8b949e;
    --accent: #58a6ff;
    --green: #3fb950;
    --orange: #d29922;
    --red: #f85149;
    --purple: #bc8cff;
    --radius: 8px;
  }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif;
    background: var(--bg);
    color: var(--text);
    line-height: 1.5;
  }

  /* ── layout ── */
  .header {
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    padding: 16px 24px;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .header h1 { font-size: 20px; font-weight: 600; }
  .header h1 span { color: var(--accent); }
  .header .subtitle { color: var(--text2); font-size: 13px; }
  .container { max-width: 1400px; margin: 0 auto; padding: 24px; }

  /* ── tabs ── */
  .tabs {
    display: flex;
    gap: 4px;
    border-bottom: 1px solid var(--border);
    margin-bottom: 24px;
  }
  .tab {
    padding: 10px 20px;
    cursor: pointer;
    color: var(--text2);
    font-size: 14px;
    font-weight: 500;
    border-bottom: 2px solid transparent;
    transition: all 0.15s;
    background: none;
    border-top: none;
    border-left: none;
    border-right: none;
  }
  .tab:hover { color: var(--text); }
  .tab.active { color: var(--accent); border-bottom-color: var(--accent); }
  .tab-content { display: none; }
  .tab-content.active { display: block; }

  /* ── cards ── */
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 20px;
    margin-bottom: 16px;
  }
  .card h3 { font-size: 16px; margin-bottom: 12px; }
  .card h4 { font-size: 14px; color: var(--text2); margin-bottom: 8px; }

  /* ── accounts grid ── */
  .accounts-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(360px, 1fr));
    gap: 16px;
  }
  .account-card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 20px;
    cursor: pointer;
    transition: border-color 0.15s, transform 0.1s;
  }
  .account-card:hover { border-color: var(--accent); transform: translateY(-1px); }
  .account-card .name { font-size: 18px; font-weight: 600; margin-bottom: 4px; }
  .account-card .id { color: var(--text2); font-size: 13px; font-family: monospace; }
  .account-card .badges { display: flex; gap: 8px; margin-top: 12px; flex-wrap: wrap; }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    padding: 3px 10px;
    border-radius: 12px;
    font-weight: 500;
  }
  .badge.v1 { background: rgba(63, 185, 80, 0.15); color: var(--green); }
  .badge.v2 { background: rgba(88, 166, 255, 0.15); color: var(--accent); }
  .badge.changelog { background: rgba(188, 140, 255, 0.15); color: var(--purple); }
  .badge.missing { background: rgba(139, 148, 158, 0.1); color: var(--text2); }
  .timestamp { color: var(--text2); font-size: 12px; margin-top: 8px; }

  /* ── detail view ── */
  .detail-header {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 20px;
  }
  .back-btn {
    background: var(--surface2);
    border: 1px solid var(--border);
    color: var(--text);
    padding: 6px 14px;
    border-radius: var(--radius);
    cursor: pointer;
    font-size: 13px;
  }
  .back-btn:hover { border-color: var(--accent); }
  .detail-tabs {
    display: flex;
    gap: 4px;
    margin-bottom: 16px;
  }
  .dtab {
    padding: 8px 16px;
    cursor: pointer;
    color: var(--text2);
    font-size: 13px;
    font-weight: 500;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface);
    transition: all 0.15s;
  }
  .dtab:hover { border-color: var(--accent); color: var(--text); }
  .dtab.active { background: var(--accent); color: #fff; border-color: var(--accent); }

  /* ── JSON viewer ── */
  .json-container {
    background: var(--surface2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 16px;
    overflow-x: auto;
    max-height: 600px;
    overflow-y: auto;
  }
  .json-container pre {
    font-family: 'Cascadia Code', 'Fira Code', 'Consolas', monospace;
    font-size: 13px;
    line-height: 1.6;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .json-key { color: var(--accent); }
  .json-string { color: var(--green); }
  .json-number { color: var(--orange); }
  .json-bool { color: var(--purple); }
  .json-null { color: var(--red); }

  /* ── changelog ── */
  .change-item {
    background: var(--surface2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 16px;
    margin-bottom: 12px;
  }
  .change-field {
    font-family: monospace;
    color: var(--accent);
    font-size: 14px;
    font-weight: 600;
    margin-bottom: 8px;
  }
  .change-values {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
    margin-bottom: 8px;
  }
  .change-old, .change-new {
    padding: 10px;
    border-radius: 6px;
    font-size: 13px;
    font-family: monospace;
    white-space: pre-wrap;
    word-break: break-word;
    max-height: 200px;
    overflow-y: auto;
  }
  .change-old { background: rgba(248, 81, 73, 0.08); border: 1px solid rgba(248,81,73,0.2); }
  .change-new { background: rgba(63, 185, 80, 0.08); border: 1px solid rgba(63,185,80,0.2); }
  .change-old .label { color: var(--red); font-size: 11px; font-weight: 600; text-transform: uppercase; margin-bottom: 4px; }
  .change-new .label { color: var(--green); font-size: 11px; font-weight: 600; text-transform: uppercase; margin-bottom: 4px; }
  .change-reason { color: var(--text2); font-size: 13px; font-style: italic; }

  /* ── system prompt ── */
  .prompt-viewer {
    background: var(--surface2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 20px;
    font-size: 14px;
    line-height: 1.7;
    white-space: pre-wrap;
    word-break: break-word;
    max-height: 700px;
    overflow-y: auto;
  }
  .prompt-viewer .section-header {
    color: var(--accent);
    font-weight: 700;
  }

  /* ── compare columns ── */
  .compare-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 16px;
  }
  .compare-grid .col-header {
    font-size: 14px;
    font-weight: 600;
    margin-bottom: 8px;
    display: flex;
    align-items: center;
    gap: 8px;
  }

  /* ── runner panel ── */
  .runner-card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 24px;
    margin-bottom: 16px;
  }
  .runner-card h3 { margin-bottom: 16px; }
  .form-group { margin-bottom: 14px; }
  .form-group label { display: block; font-size: 13px; color: var(--text2); margin-bottom: 4px; }
  .form-group select, .form-group input {
    width: 100%;
    padding: 8px 12px;
    background: var(--surface2);
    border: 1px solid var(--border);
    border-radius: 6px;
    color: var(--text);
    font-size: 14px;
  }
  .form-group select:focus, .form-group input:focus { outline: none; border-color: var(--accent); }
  .run-btn {
    padding: 10px 24px;
    background: var(--accent);
    color: #fff;
    border: none;
    border-radius: 6px;
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
    transition: opacity 0.15s;
  }
  .run-btn:hover { opacity: 0.85; }
  .run-btn:disabled { opacity: 0.4; cursor: not-allowed; }
  .run-output {
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 14px;
    margin-top: 14px;
    font-family: monospace;
    font-size: 13px;
    white-space: pre-wrap;
    max-height: 300px;
    overflow-y: auto;
    display: none;
  }
  .run-output.visible { display: block; }
  .run-output.success { border-color: var(--green); }
  .run-output.error { border-color: var(--red); }

  /* ── stats bar ── */
  .stats-bar {
    display: flex;
    gap: 24px;
    margin-bottom: 24px;
    flex-wrap: wrap;
  }
  .stat-box {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 16px 24px;
    min-width: 160px;
  }
  .stat-value { font-size: 28px; font-weight: 700; }
  .stat-label { font-size: 12px; color: var(--text2); text-transform: uppercase; letter-spacing: 0.5px; }
  .stat-value.green { color: var(--green); }
  .stat-value.blue { color: var(--accent); }
  .stat-value.purple { color: var(--purple); }

  /* ── responsive ── */
  @media (max-width: 768px) {
    .compare-grid { grid-template-columns: 1fr; }
    .change-values { grid-template-columns: 1fr; }
    .accounts-grid { grid-template-columns: 1fr; }
  }
  .empty-state {
    text-align: center;
    padding: 60px 20px;
    color: var(--text2);
  }
  .empty-state h3 { color: var(--text); margin-bottom: 8px; }
</style>
</head>
<body>
  <div class="header">
    <div>
      <h1><span>Clara</span> Pipeline Dashboard</h1>
      <div class="subtitle">Transcript → Agent Config Automation</div>
    </div>
    <div style="font-size:12px;color:var(--text2)">
      <span id="clock"></span>
    </div>
  </div>

  <div class="container">
    <div class="tabs">
      <button class="tab active" data-tab="overview">Overview</button>
      <button class="tab" data-tab="runner">Run Pipeline</button>
    </div>

    <!-- OVERVIEW TAB -->
    <div id="tab-overview" class="tab-content active">
      <div class="stats-bar" id="stats-bar"></div>
      <div id="account-list"></div>
      <div id="account-detail" style="display:none"></div>
    </div>

    <!-- RUNNER TAB -->
    <div id="tab-runner" class="tab-content">
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:20px">
        <div class="runner-card">
          <h3>Pipeline A — Demo → v1</h3>
          <div class="form-group">
            <label>Select Transcript</label>
            <select id="demo-transcript"></select>
          </div>
          <button class="run-btn" id="run-demo-btn" onclick="runDemoPipeline()">Run Demo Pipeline</button>
          <div class="run-output" id="demo-output"></div>
        </div>
        <div class="runner-card">
          <h3>Pipeline B — Onboarding → v2</h3>
          <div class="form-group">
            <label>Account ID</label>
            <select id="onb-account"></select>
          </div>
          <div class="form-group">
            <label>Select Transcript</label>
            <select id="onb-transcript"></select>
          </div>
          <button class="run-btn" id="run-onb-btn" onclick="runOnboardingPipeline()">Run Onboarding Pipeline</button>
          <div class="run-output" id="onb-output"></div>
        </div>
      </div>
    </div>
  </div>

<script>
// ─── state ──────────────────────────────────────────────────────────────────
let accounts = [];
let transcripts = [];

// ─── API calls ──────────────────────────────────────────────────────────────
async function api(path, opts) {
  const res = await fetch('/api/' + path, opts);
  return res.json();
}

// ─── init ───────────────────────────────────────────────────────────────────
async function init() {
  accounts = await api('accounts');
  transcripts = await api('transcripts');
  renderStats();
  renderAccountList();
  populateRunnerDropdowns();
  updateClock();
  setInterval(updateClock, 1000);
}

function updateClock() {
  document.getElementById('clock').textContent = new Date().toLocaleString();
}

// ─── tabs ───────────────────────────────────────────────────────────────────
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById('tab-' + tab.dataset.tab).classList.add('active');
  });
});

// ─── stats ──────────────────────────────────────────────────────────────────
function renderStats() {
  const total = accounts.length;
  const withV2 = accounts.filter(a => a.has_v2).length;
  const withChangelog = accounts.filter(a => a.has_changelog).length;
  document.getElementById('stats-bar').innerHTML =
    '<div class="stat-box"><div class="stat-value green">' + total + '</div><div class="stat-label">Accounts</div></div>' +
    '<div class="stat-box"><div class="stat-value green">' + total + '</div><div class="stat-label">V1 Configs</div></div>' +
    '<div class="stat-box"><div class="stat-value blue">' + withV2 + '</div><div class="stat-label">V2 Configs</div></div>' +
    '<div class="stat-box"><div class="stat-value purple">' + withChangelog + '</div><div class="stat-label">Changelogs</div></div>' +
    '<div class="stat-box"><div class="stat-value" style="color:var(--text)">' + transcripts.length + '</div><div class="stat-label">Transcripts</div></div>';
}

// ─── account list ───────────────────────────────────────────────────────────
function renderAccountList() {
  const el = document.getElementById('account-list');
  document.getElementById('account-detail').style.display = 'none';
  el.style.display = 'block';

  if (accounts.length === 0) {
    el.innerHTML = '<div class="empty-state"><h3>No accounts yet</h3><p>Run Pipeline A on a demo transcript to create your first account.</p></div>';
    return;
  }

  el.innerHTML = '<div class="accounts-grid">' + accounts.map(a => {
    const badges =
      (a.has_v1 ? '<span class="badge v1">v1</span>' : '<span class="badge missing">v1 missing</span>') +
      (a.has_v2 ? '<span class="badge v2">v2</span>' : '<span class="badge missing">v2 pending</span>') +
      (a.has_changelog ? '<span class="badge changelog">changelog</span>' : '');
    const statusColors = { new: 'var(--text2)', demo_complete: 'var(--orange)', onboarding_complete: 'var(--green)', ready_for_review: 'var(--purple)', approved: 'var(--accent)', imported: 'var(--green)' };
    const statusColor = statusColors[a.tracker_status] || 'var(--text2)';
    const statusLabel = (a.tracker_status || 'unknown').replace(/_/g, ' ');
    const changesInfo = a.total_changes ? '<span class="badge v2">' + a.total_changes + ' changes</span>' : '';
    const ts = a.v2_created
      ? 'Updated ' + new Date(a.v2_created).toLocaleString()
      : a.v1_created ? 'Created ' + new Date(a.v1_created).toLocaleString() : '';
    return '<div class="account-card" onclick="openAccount(\\'' + a.account_id + '\\')">' +
      '<div class="name">' + esc(a.company_name) + '</div>' +
      '<div class="id">' + esc(a.account_id) + '</div>' +
      '<div class="badges">' + badges + changesInfo + '</div>' +
      '<div style="margin-top:4px"><span style="color:' + statusColor + ';font-size:12px;font-weight:600;text-transform:uppercase">&#9679; ' + statusLabel + '</span></div>' +
      (ts ? '<div class="timestamp">' + esc(ts) + '</div>' : '') +
      '</div>';
  }).join('') + '</div>';
}

// ─── account detail ─────────────────────────────────────────────────────────
let currentAccount = null;
let detailTab = 'memo-v1';

async function openAccount(id) {
  currentAccount = id;
  const acct = accounts.find(a => a.account_id === id);
  document.getElementById('account-list').style.display = 'none';
  const el = document.getElementById('account-detail');
  el.style.display = 'block';

  const dtabs = [
    { id: 'memo-v1', label: 'v1 Memo' },
    { id: 'memo-v2', label: 'v2 Memo', disabled: !acct.has_v2 },
    { id: 'compare', label: 'Compare', disabled: !acct.has_v2 },
    { id: 'spec-v1', label: 'v1 Agent Spec' },
    { id: 'spec-v2', label: 'v2 Agent Spec', disabled: !acct.has_v2 },
    { id: 'prompt', label: 'System Prompt' },
    { id: 'changelog', label: 'Changelog', disabled: !acct.has_changelog },
  ];

  if (!acct.has_v2 && (detailTab.includes('v2') || detailTab === 'compare' || detailTab === 'changelog')) {
    detailTab = 'memo-v1';
  }

  el.innerHTML =
    '<div class="detail-header">' +
      '<button class="back-btn" onclick="renderAccountList()">← Back</button>' +
      '<h2>' + esc(acct.company_name) + '</h2>' +
    '</div>' +
    '<div class="detail-tabs">' +
      dtabs.map(t =>
        '<button class="dtab' + (t.id === detailTab ? ' active' : '') + '"' +
        (t.disabled ? ' disabled style="opacity:0.3;cursor:not-allowed"' : ' onclick="switchDetailTab(\\'' + t.id + '\\')"') +
        '>' + t.label + '</button>'
      ).join('') +
    '</div>' +
    '<div id="detail-content"></div>';

  await renderDetailContent();
}

async function switchDetailTab(tab) {
  detailTab = tab;
  document.querySelectorAll('.dtab').forEach(t => t.classList.remove('active'));
  event.target.classList.add('active');
  await renderDetailContent();
}

async function renderDetailContent() {
  const el = document.getElementById('detail-content');
  el.innerHTML = '<div style="padding:40px;text-align:center;color:var(--text2)">Loading...</div>';

  try {
    if (detailTab === 'memo-v1') {
      const data = await api('accounts/' + currentAccount + '/memo/v1');
      el.innerHTML = '<div class="json-container"><pre>' + syntaxHighlight(data) + '</pre></div>';
    }
    else if (detailTab === 'memo-v2') {
      const data = await api('accounts/' + currentAccount + '/memo/v2');
      el.innerHTML = '<div class="json-container"><pre>' + syntaxHighlight(data) + '</pre></div>';
    }
    else if (detailTab === 'compare') {
      const [v1, v2] = await Promise.all([
        api('accounts/' + currentAccount + '/memo/v1'),
        api('accounts/' + currentAccount + '/memo/v2'),
      ]);
      el.innerHTML =
        '<div class="compare-grid">' +
          '<div><div class="col-header"><span class="badge v1">v1</span> Account Memo</div>' +
          '<div class="json-container" style="max-height:700px"><pre>' + syntaxHighlight(v1) + '</pre></div></div>' +
          '<div><div class="col-header"><span class="badge v2">v2</span> Account Memo</div>' +
          '<div class="json-container" style="max-height:700px"><pre>' + syntaxHighlight(v2) + '</pre></div></div>' +
        '</div>';
    }
    else if (detailTab === 'spec-v1') {
      const data = await api('accounts/' + currentAccount + '/spec/v1');
      el.innerHTML = '<div class="json-container"><pre>' + syntaxHighlight(data) + '</pre></div>';
    }
    else if (detailTab === 'spec-v2') {
      const data = await api('accounts/' + currentAccount + '/spec/v2');
      el.innerHTML = '<div class="json-container"><pre>' + syntaxHighlight(data) + '</pre></div>';
    }
    else if (detailTab === 'prompt') {
      const v = accounts.find(a => a.account_id === currentAccount).has_v2 ? 'v2' : 'v1';
      const spec = await api('accounts/' + currentAccount + '/spec/' + v);
      const prompt = spec.general_prompt || spec.system_prompt || 'No system prompt found.';
      el.innerHTML = '<div class="prompt-viewer">' + formatPrompt(prompt) + '</div>';
    }
    else if (detailTab === 'changelog') {
      const data = await api('accounts/' + currentAccount + '/changelog');
      el.innerHTML = renderChangelog(data);
    }
  } catch (err) {
    el.innerHTML = '<div class="card" style="color:var(--red)">Error: ' + esc(err.message) + '</div>';
  }
}

// ─── changelog render ───────────────────────────────────────────────────────
function renderChangelog(data) {
  if (!data || !data.changes) return '<div class="empty-state">No changelog available.</div>';
  let html = '<div class="card" style="margin-bottom:16px">' +
    '<div style="display:flex;gap:24px;flex-wrap:wrap">' +
    '<div><span style="color:var(--text2)">From:</span> <strong>v1</strong></div>' +
    '<div><span style="color:var(--text2)">To:</span> <strong>v2</strong></div>' +
    '<div><span style="color:var(--text2)">Changes:</span> <strong>' + data.total_changes + '</strong></div>' +
    '<div><span style="color:var(--text2)">Generated:</span> ' + new Date(data.generated_at).toLocaleString() + '</div>' +
    '</div></div>';

  for (const c of data.changes) {
    html += '<div class="change-item">' +
      '<div class="change-field">' + esc(c.field) + '</div>' +
      '<div class="change-values">' +
        '<div class="change-old"><div class="label">Old value</div>' + esc(fmt(c.old_value)) + '</div>' +
        '<div class="change-new"><div class="label">New value</div>' + esc(fmt(c.new_value)) + '</div>' +
      '</div>' +
      '<div class="change-reason">Reason: ' + esc(c.reason) + '</div>' +
    '</div>';
  }
  return html;
}

// ─── runner ─────────────────────────────────────────────────────────────────
function populateRunnerDropdowns() {
  const demoSel = document.getElementById('demo-transcript');
  const onbSel = document.getElementById('onb-transcript');
  const accSel = document.getElementById('onb-account');

  demoSel.innerHTML = transcripts.map(t => '<option value="' + esc(t.name) + '">' + esc(t.name) + '</option>').join('');
  onbSel.innerHTML = transcripts.map(t => '<option value="' + esc(t.name) + '">' + esc(t.name) + '</option>').join('');
  accSel.innerHTML = accounts.map(a => '<option value="' + esc(a.account_id) + '">' + esc(a.company_name) + ' (' + esc(a.account_id) + ')</option>').join('');
}

async function runDemoPipeline() {
  const btn = document.getElementById('run-demo-btn');
  const out = document.getElementById('demo-output');
  const transcript = document.getElementById('demo-transcript').value;
  btn.disabled = true; btn.textContent = 'Running...';
  out.className = 'run-output visible'; out.textContent = 'Starting Pipeline A...\\n';

  try {
    const res = await api('run/demo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcript }),
    });
    out.textContent = res.output || res.error || 'Done';
    out.className = 'run-output visible ' + (res.success ? 'success' : 'error');
    // refresh data
    accounts = await api('accounts');
    renderStats();
    populateRunnerDropdowns();
  } catch (err) {
    out.textContent = 'Error: ' + err.message;
    out.className = 'run-output visible error';
  }
  btn.disabled = false; btn.textContent = 'Run Demo Pipeline';
}

async function runOnboardingPipeline() {
  const btn = document.getElementById('run-onb-btn');
  const out = document.getElementById('onb-output');
  const account_id = document.getElementById('onb-account').value;
  const transcript = document.getElementById('onb-transcript').value;
  btn.disabled = true; btn.textContent = 'Running...';
  out.className = 'run-output visible'; out.textContent = 'Starting Pipeline B...\\n';

  try {
    const res = await api('run/onboarding', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account_id, transcript }),
    });
    out.textContent = res.output || res.error || 'Done';
    out.className = 'run-output visible ' + (res.success ? 'success' : 'error');
    accounts = await api('accounts');
    renderStats();
    populateRunnerDropdowns();
  } catch (err) {
    out.textContent = 'Error: ' + err.message;
    out.className = 'run-output visible error';
  }
  btn.disabled = false; btn.textContent = 'Run Onboarding Pipeline';
}

// ─── utils ──────────────────────────────────────────────────────────────────
function esc(s) {
  if (typeof s !== 'string') s = String(s);
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function fmt(v) {
  if (v === null || v === undefined) return 'null';
  if (Array.isArray(v)) return JSON.stringify(v, null, 2);
  if (typeof v === 'object') return JSON.stringify(v, null, 2);
  return String(v);
}

function syntaxHighlight(obj) {
  const json = JSON.stringify(obj, null, 2);
  return json.replace(/("(\\\\u[a-fA-F0-9]{4}|\\\\[^u]|[^\\\\"])*")(\\s*:)?/g, function(match, str, _, colon) {
    if (colon) return '<span class="json-key">' + esc(str) + '</span>:';
    return '<span class="json-string">' + esc(str) + '</span>';
  })
  .replace(/\\b(true|false)\\b/g, '<span class="json-bool">$1</span>')
  .replace(/\\bnull\\b/g, '<span class="json-null">null</span>')
  .replace(/\\b(-?\\d+\\.?\\d*)\\b/g, '<span class="json-number">$1</span>');
}

function formatPrompt(text) {
  return esc(text).replace(/^(===.*===)$/gm, '<span class="section-header">$1</span>');
}

init();
</script>
</body>
</html>`;
}

// ─── server ─────────────────────────────────────────────────────────────────

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/api/')) {
    return handleApi(req, res);
  }

  // Serve dashboard HTML for everything else
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(getDashboardHtml());
});

server.listen(PORT, () => {
  console.log('');
  console.log('  ┌──────────────────────────────────────────┐');
  console.log('  │  Clara Dashboard running on port ' + PORT + '      │');
  console.log('  │  http://localhost:' + PORT + '                   │');
  console.log('  └──────────────────────────────────────────┘');
  console.log('');
});
