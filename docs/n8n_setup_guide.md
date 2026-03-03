# n8n Workflow Setup Guide

This project includes two n8n-compatible workflow JSON files that automate the Clara pipelines.

---

## Prerequisites

| Item | Details |
|------|---------|
| Node.js | v14+ (already required for the Clara scripts) |
| n8n | Free, self-hosted. Install via `npx n8n` or `npm install -g n8n` |

> **Zero cost**: n8n is open source and runs locally — no cloud account or Docker needed.

---

## Quick Start

```bash
# Start n8n (runs on http://localhost:5678)
npx n8n

# First run will prompt you to create an account (local only)
```

---

## Importing the Workflows

### Pipeline A: Demo → V1

1. Open n8n at `http://localhost:5678`
2. Go to **Workflows** → **Import from File**
3. Select `workflows/n8n_demo_to_v1.json`
4. The workflow contains 4 nodes:
   - **Start** — Manual trigger
   - **List Demo Transcripts** — Scans `transcripts/` for `*_demo.txt` files
   - **Run Demo Pipeline** — Executes `node scripts/runDemoPipeline.js` per file
   - **Update Task Tracker** — Runs `node scripts/taskTracker.js scan`

### Pipeline B: Onboarding → V2

1. Import `workflows/n8n_onboarding_to_v2.json`
2. This workflow contains 5 nodes:
   - **Start** — Manual trigger
   - **List Onboarding Transcripts** — Scans for `*_onboarding.txt`
   - **Run Onboarding Pipeline** — Loads v1, patches, generates v2
   - **Update Task Tracker** — Updates `task_tracker.json`
   - **Changelog Summary** — Reads all changelogs and produces a report

---

## Running Without n8n

If you prefer not to install n8n, the same pipelines run directly from the command line:

```bash
# Pipeline A — all demo transcripts
node scripts/runDemoPipeline.js transcripts

# Pipeline B — all onboarding transcripts
node scripts/runOnboardingPipeline.js transcripts

# Check statuses
node scripts/taskTracker.js scan
```

The n8n workflows simply wrap these same CLI commands and add a visual DAG for monitoring.

---

## Workflow Architecture

```
┌─────────┐    ┌───────────────────┐    ┌──────────────────┐    ┌───────────────┐
│  Start   │───▶│ List Transcripts  │───▶│  Run Pipeline    │───▶│ Update Tracker │
│ (manual) │    │  (scan dir)       │    │  (executeCommand)│    │  (scan)       │
└─────────┘    └───────────────────┘    └──────────────────┘    └───────────────┘
```

Both workflows follow the same linear topology. The n8n Execute Command node runs
the Node.js scripts in the project's working directory.

---

## Customization

- **Scheduled trigger**: Replace the Manual Trigger with a Cron node to run pipelines
  automatically (e.g., every hour to process new transcripts).
- **Webhook trigger**: Add a Webhook node so external systems can POST a transcript
  and trigger the pipeline.
- **Slack/Email notifications**: Add notification nodes after the Tracker Update step
  to alert the team when processing completes.
