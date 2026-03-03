# Clara — Offline Transcript-to-Agent-Config Pipeline

> Zero-cost, fully offline automation that converts demo-call and onboarding transcripts into structured Account Memos and Retell Agent Specs — with a web dashboard, task tracker, and n8n workflow integration.

---

## Table of Contents

- [Architecture](#architecture)
- [Folder Structure](#folder-structure)
- [Quick Start](#quick-start)
- [Sample Accounts](#sample-accounts)
- [Dashboard](#dashboard)
- [Task Tracker](#task-tracker)
- [n8n Workflow Integration](#n8n-workflow-integration)
- [Retell AI Import](#retell-ai-import)
- [Data Flow](#data-flow)
- [How to Add New Transcripts](#how-to-add-new-transcripts)
- [Versioning](#versioning)
- [Design Decisions](#design-decisions)
- [Known Limitations](#known-limitations)

---

## Architecture

```
┌──────────────────┐      ┌───────────────┐      ┌─────────────────────┐
│  Demo Transcript │─────>│  Pipeline A   │─────>│  v1 Memo + Spec     │
│  (.txt)          │      │  (demo → v1)  │      │  /outputs/.../v1/   │
└──────────────────┘      └───────────────┘      └─────────────────────┘

┌──────────────────┐      ┌───────────────┐      ┌─────────────────────┐
│  Onboarding      │─────>│  Pipeline B   │─────>│  v2 Memo + Spec     │
│  Transcript      │      │  (v1 → v2)    │      │  /outputs/.../v2/   │
└──────────────────┘      └───────────────┘      │  + Changelog        │
                                                  └─────────────────────┘
                                                           │
                                                  ┌────────▼────────┐
                                                  │  Task Tracker   │
                                                  │  + Dashboard    │
                                                  └─────────────────┘
```

### Core Modules

| Module               | Purpose                                                    |
|----------------------|------------------------------------------------------------|
| `extractFields.js`   | Rule-based regex/keyword extraction → AccountMemo JSON     |
| `generatePrompt.js`  | Template-string builder → Retell Agent Spec JSON           |
| `applyPatch.js`      | Diff + selective merge of v1 memo with new fields          |
| `diffGenerator.js`   | Side-by-side changelog with reasons from transcript        |
| `runDemoPipeline.js` | Orchestrator for Pipeline A (demo → v1)                    |
| `runOnboardingPipeline.js` | Orchestrator for Pipeline B (onboarding → v2)        |
| `taskTracker.js`     | Account status tracking + run logging                      |
| `dashboard.js`       | Web UI on port 3000 — view memos, specs, changelogs, diffs |

---

## Folder Structure

```
Clara/
├── scripts/
│   ├── extractFields.js          # Regex + keyword extraction engine
│   ├── generatePrompt.js         # Agent spec / system prompt builder
│   ├── applyPatch.js             # Selective field-level merge
│   ├── diffGenerator.js          # v1↔v2 changelog generator
│   ├── runDemoPipeline.js        # Pipeline A orchestrator
│   ├── runOnboardingPipeline.js  # Pipeline B orchestrator
│   ├── taskTracker.js            # Account status tracker (CLI + API)
│   └── dashboard.js              # Web dashboard (localhost:3000)
├── workflows/
│   ├── demo_to_v1.json           # Pipeline A step definition
│   ├── onboarding_to_v2.json     # Pipeline B step definition
│   ├── n8n_demo_to_v1.json       # n8n importable workflow (Pipeline A)
│   └── n8n_onboarding_to_v2.json # n8n importable workflow (Pipeline B)
├── docs/
│   ├── retell_import_guide.md    # How to import agent specs into Retell AI
│   └── n8n_setup_guide.md        # How to set up n8n workflows
├── transcripts/                  # Place raw .txt transcripts here
│   ├── acme_plumbing_services_demo.txt
│   ├── acme_plumbing_services_onboarding.txt
│   ├── bright_spark_electrical_demo.txt
│   ├── bright_spark_electrical_onboarding.txt
│   ├── coastal_property_management_demo.txt
│   ├── coastal_property_management_onboarding.txt
│   ├── greenfield_lawn_care_demo.txt
│   ├── greenfield_lawn_care_onboarding.txt
│   ├── summit_hvac_solutions_demo.txt
│   └── summit_hvac_solutions_onboarding.txt
├── outputs/
│   ├── task_tracker.json         # Central tracker state
│   └── accounts/
│       └── <account_id>/
│           ├── v1/
│           │   ├── account_memo.json
│           │   └── agent_spec.json
│           └── v2/
│               ├── account_memo.json
│               └── agent_spec.json
├── changelog/
│   └── <account_id>.json
└── README.md
```

---

## Quick Start

### Prerequisites

- **Node.js** v14+ (no npm packages required — **zero external dependencies**)

### Full Pipeline Run (all 5 accounts)

```bash
# Step 1: Generate v1 configs from all demo transcripts
node scripts/runDemoPipeline.js transcripts

# Step 2: Generate v2 configs from all onboarding transcripts
node scripts/runOnboardingPipeline.js transcripts

# Step 3: View status of all accounts
node scripts/taskTracker.js scan

# Step 4: Launch the dashboard
node scripts/dashboard.js
# Open http://localhost:3000
```

### Single Account

```bash
# Pipeline A — demo → v1
node scripts/runDemoPipeline.js transcripts/acme_plumbing_services_demo.txt

# Pipeline B — onboarding → v2
node scripts/runOnboardingPipeline.js acme_plumbing_services transcripts/acme_plumbing_services_onboarding.txt

# Review outputs
cat outputs/accounts/acme_plumbing_services/v2/account_memo.json
cat changelog/acme_plumbing_services.json
```

---

## Sample Accounts

The project includes **5 demo + 5 onboarding** transcript pairs (10 files total):

| # | Account | Industry | Location | V2 Changes |
|---|---------|----------|----------|------------|
| 1 | Acme Plumbing Services | Plumbing | Austin, TX | 11 |
| 2 | Bright Spark Electrical | Electrical | Phoenix, AZ | 9 |
| 3 | Coastal Property Management Group | Property Management | Tampa, FL | 10 |
| 4 | Greenfield Lawn Care | Lawn & Landscape | Atlanta, GA | 8 |
| 5 | Summit HVAC Solutions | HVAC | Denver, CO | 10 |

Each account has:
- `transcripts/<name>_demo.txt` — initial demo call
- `transcripts/<name>_onboarding.txt` — follow-up onboarding call with updates
- `outputs/accounts/<id>/v1/` — initial account memo + agent spec
- `outputs/accounts/<id>/v2/` — updated memo + spec after onboarding
- `changelog/<id>.json` — detailed field-level diff with reasons

---

## Sample Outputs

Below are truncated examples from the **Acme Plumbing Services** account.

### Account Memo (v1 — from demo transcript)

```json
{
  "account_id": "acme_plumbing_services",
  "company_name": "Acme Plumbing Services",
  "business_hours": {
    "days": ["monday","tuesday","wednesday","thursday","friday"],
    "start": "8AM",
    "end": "5PM",
    "timezone": "CENTRAL"
  },
  "office_address": "4521 Commerce Street, Dallas, TX 75201",
  "services_supported": [
    "residential",
    "commercial plumbing - everything from drain cleaning",
    "water heater installation",
    "sewer line work",
    "leak detection",
    "24/7 emergency plumbing services"
  ],
  "emergency_definition": ["a burst pipe","major flooding","gas leak","sewer backup"],
  "call_transfer_rules": {
    "timeout_seconds": 30,
    "retry_attempts": 1,
    "failure_message": "I'll make sure someone calls you back within the hour.",
    "transfer_number": "214-555-0100",
    "on_call_number": "214-555-0199"
  }
}
```

### Retell Agent Spec (v2 — after onboarding)

```json
{
  "agent_name": "Acme Plumbing Services Virtual Assistant",
  "version": "v2",
  "voice_id": "eleven_professional_female_1",
  "voice_model": "eleven_turbo_v2",
  "language": "en-US",
  "llm_model": "gpt-4o-mini",
  "general_prompt": "You are the virtual answering assistant for Acme Plumbing Services...",
  "general_tools": [
    {
      "name": "transfer_to_office",
      "description": "Transfer the caller to the Acme Plumbing Services office line during business hours.",
      "parameters": { "type": "object", "properties": { "transfer_number": { "type": "string", "const": "214-555-0100" } } },
      "execution": { "type": "transfer_call", "transfer_number": "214-555-0100", "timeout_seconds": 45, "retry_attempts": 1 }
    },
    {
      "name": "transfer_to_on_call",
      "description": "Transfer the caller to the on-call / emergency dispatch line for after-hours emergencies.",
      "execution": { "type": "transfer_call", "transfer_number": "214-555-0250", "timeout_seconds": 45, "retry_attempts": 1 }
    },
    {
      "name": "end_call",
      "description": "End the call after the conversation is complete.",
      "execution": { "type": "end_call" }
    }
  ],
  "max_call_duration_ms": 600000,
  "begin_message": "Thank you for calling Acme Plumbing Services. How may I help you today?",
  "metadata": { "account_id": "acme_plumbing_services", "version": "v2" }
}
```

### Changelog (v1 → v2)

```json
{
  "account_id": "acme_plumbing_services",
  "from_version": "v1",
  "to_version": "v2",
  "total_changes": 12,
  "changes": [
    {
      "field": "business_hours.days",
      "old_value": ["monday","tuesday","wednesday","thursday","friday"],
      "new_value": ["monday","tuesday","wednesday","thursday","friday","saturday"],
      "reason": "Agent: First, let me confirm your business hours"
    },
    {
      "field": "call_transfer_rules.timeout_seconds",
      "old_value": 30,
      "new_value": 45,
      "reason": "Client: The timeout — can we change it to 45 seconds?"
    }
  ]
}
```

> Full outputs are in `outputs/accounts/acme_plumbing_services/` and `changelog/acme_plumbing_services.json`.

---

## Dashboard

A zero-dependency web dashboard for viewing and managing pipeline outputs.

```bash
node scripts/dashboard.js
# → http://localhost:3000
```

### Features

- **Account list** — all accounts with status indicators
- **Memo viewer** — v1 and v2 account memos side-by-side
- **Agent spec viewer** — generated Retell configs with system prompts
- **Changelog viewer** — field-level diffs with reasons from transcripts
- **Pipeline runner** — trigger Pipeline A or B from the UI
- **Transcript browser** — read raw transcripts

### API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/accounts` | List all accounts |
| GET | `/api/accounts/:id/memo/:version` | Get account memo (v1 or v2) |
| GET | `/api/accounts/:id/spec/:version` | Get agent spec |
| GET | `/api/accounts/:id/changelog` | Get changelog |
| GET | `/api/transcripts` | List all transcripts |
| POST | `/api/run/demo` | Run Pipeline A (body: `{ file }`) |
| POST | `/api/run/onboarding` | Run Pipeline B (body: `{ file }`) |

---

## Task Tracker

Track account statuses through the pipeline lifecycle.

```bash
# Scan outputs and auto-detect statuses
node scripts/taskTracker.js scan

# View one account
node scripts/taskTracker.js status acme_plumbing_services

# Manually set status (e.g., after review)
node scripts/taskTracker.js set-status acme_plumbing_services approved
```

### Status Lifecycle

```
new → demo_complete → onboarding_complete → ready_for_review → approved → imported
```

| Status | Meaning |
|--------|---------|
| `new` | Account folder exists but no pipeline output |
| `demo_complete` | v1 memo + spec generated |
| `onboarding_complete` | v2 memo + spec + changelog generated |
| `ready_for_review` | Manually flagged for QA |
| `approved` | Reviewed and approved |
| `imported` | Imported into Retell AI |

All tracking data persists in `outputs/task_tracker.json`.

---

## n8n Workflow Integration

Two n8n-compatible workflow JSONs are included for visual pipeline orchestration.

### Setup

```bash
# Install and run n8n (zero cost, self-hosted)
npx n8n
# → http://localhost:5678
```

### Import

1. Open n8n → **Workflows** → **Import from File**
2. Import `workflows/n8n_demo_to_v1.json` (Pipeline A)
3. Import `workflows/n8n_onboarding_to_v2.json` (Pipeline B)
4. Click **Execute Workflow** to run

See [docs/n8n_setup_guide.md](docs/n8n_setup_guide.md) for detailed instructions.

> **No n8n required**: The same pipelines run directly via CLI. n8n adds a visual DAG and scheduling.

---

## Retell AI Import

After generating v2 agent specs, import them into Retell AI:

1. Create a free Retell account at <https://app.retellai.com/signup>
2. Create a new agent and paste the `general_prompt` as the system prompt
3. Configure voice settings and call transfer functions
4. Test with Retell's built-in call widget

See [docs/retell_import_guide.md](docs/retell_import_guide.md) for step-by-step instructions with screenshots mapping.

---

## Data Flow

### Pipeline A — Demo → v1

```
transcript.txt
  │
  ├─ normalizeTranscript()     → clean text
  ├─ extractFields()           → AccountMemo JSON
  ├─ generateAgentSpec(memo)   → RetellAgentSpec JSON
  ├─ logRun(id, 'demo')       → task tracker
  │
  └─ write to:
       outputs/accounts/<account_id>/v1/account_memo.json
       outputs/accounts/<account_id>/v1/agent_spec.json
```

### Pipeline B — Onboarding → v2

```
onboarding_transcript.txt  +  existing v1 memo
  │
  ├─ extractFields()              → new partial fields
  ├─ applyPatch(v1, newFields)    → v2 AccountMemo
  ├─ generateAgentSpec(v2Memo)    → v2 RetellAgentSpec
  ├─ generateChangelog(v1, v2)    → Changelog JSON
  ├─ logRun(id, 'onboarding')    → task tracker
  │
  └─ write to:
       outputs/accounts/<account_id>/v2/account_memo.json
       outputs/accounts/<account_id>/v2/agent_spec.json
       changelog/<account_id>.json
```

---

## How to Add New Transcripts

1. Save the demo call transcript as `transcripts/<company_snake_case>_demo.txt`
2. Run Pipeline A:
   ```bash
   node scripts/runDemoPipeline.js transcripts/<company>_demo.txt
   ```
3. Note the generated `account_id` from console output
4. Save the onboarding transcript as `transcripts/<account_id>_onboarding.txt`
5. Run Pipeline B:
   ```bash
   node scripts/runOnboardingPipeline.js <account_id> transcripts/<account_id>_onboarding.txt
   ```
6. Check status:
   ```bash
   node scripts/taskTracker.js scan
   ```

---

## Versioning

| Version | Source                    | When created             |
|---------|---------------------------|--------------------------|
| **v1**  | Demo call transcript      | Pipeline A               |
| **v2**  | Onboarding transcript     | Pipeline B (patches v1)  |

- **v1** is never modified by Pipeline B — it stays as a historical baseline.
- **v2** is a superset of v1 plus all updates from onboarding.
- The **changelog** records every field-level diff between v1 and v2:
  - `field` — which field changed
  - `old_value` — value in v1
  - `new_value` — value in v2
  - `reason` — best-matching sentence from the onboarding transcript

Running either pipeline again **overwrites** previous output (idempotent).

---

## Design Decisions

| Decision                     | Rationale                                                    |
|------------------------------|--------------------------------------------------------------|
| Pure regex extraction        | Zero cost, no API dependency, fully offline                  |
| Template-string prompts      | Deterministic, auditable, no LLM hallucination risk          |
| Selective patching           | Only changed fields update; null/empty values don't clobber  |
| Array merging (not replace)  | Services, emergencies, constraints accumulate across calls   |
| JSON flat-file storage       | No database needed; version history via v1/v2 folders        |
| Idempotent writes            | Safe to re-run; no duplicate files or data corruption        |
| Zero npm dependencies        | No `node_modules`, no supply-chain risk, instant setup       |
| Last-match extraction        | Onboarding transcripts confirm old values before stating new |
| n8n for orchestration        | Free, self-hosted, visual DAG — wraps existing CLI scripts   |

---

## Known Limitations

1. **Regex extraction is not perfect.** Unusual transcript formats, heavy slang, or very long free-form answers may cause missed or incorrect extractions. The `questions_or_unknowns` field captures detected gaps.

2. **Only two versions (v1, v2).** The current design supports exactly one demo and one onboarding pass. Extending to v3+ would require minor changes to pipeline scripts.

3. **No real-time integrations.** ServiceTitan, Google Calendar, etc. are logged as constraints but not connected.

4. **English only.** All regex patterns and keywords assume English transcripts.

5. **No NLP / fuzzy matching.** The system relies on literal keyword matching. Synonyms or indirect phrasing may be missed.

6. **Account ID derivation.** If the company name isn't explicitly stated in a recognisable format, the account ID may default to `unknown_account`.

---

## License

Internal use only. No external dependencies. No paid services.
