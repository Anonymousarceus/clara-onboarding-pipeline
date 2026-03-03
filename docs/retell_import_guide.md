# Retell AI — Agent Import Guide

This document explains how to take the generated `agent_spec.json` (v1 or v2) and import it into
[Retell AI](https://www.retellai.com/) so you have a live phone agent.

---

## Prerequisites

| Item | Details |
|------|---------|
| Retell account | Free tier at <https://app.retellai.com/signup> (no credit card needed for testing) |
| Agent spec file | `outputs/accounts/<account_id>/v2/agent_spec.json` (or `v1` if no onboarding yet) |
| Phone number | Retell provides a test number on the free tier |

---

## Step-by-step Import

### 1. Create a Retell Account

1. Go to <https://app.retellai.com/signup>
2. Sign up with email or Google SSO
3. Verify your email and log in to the dashboard

### 2. Create a New Agent

1. From the dashboard, click **Agents** in the left sidebar
2. Click **+ Create Agent**
3. Choose **Custom Agent** (not a template)
4. Give it a name matching `agent_name` from your spec file
   (e.g. "Acme Plumbing Services Virtual Assistant")

### 3. Configure the Agent Prompt

1. Open the agent you just created
2. Go to the **Prompt** tab
3. Copy the entire `general_prompt` value from your `agent_spec.json` and paste it into
   the **System Prompt** field
4. Set **Model** to the value in `llm_model` (default: `gpt-4o-mini`)

### 4. Configure Voice Settings

| Setting | Value from spec |
|---------|----------------|
| Voice | Choose a voice from Retell's library that fits the brand (the spec uses `professional-female-1` as a placeholder) |
| Language | `en-US` |
| Max Call Duration | `max_call_duration_ms` ÷ 1000 = seconds (default 600s = 10 min) |

### 5. Configure Call Transfer (Function Calling)

The agent spec includes `functions` with transfer actions. To set these up:

1. Go to the **Functions** tab of your agent
2. Click **+ Add Function**
3. For the `transfer_to_office` function:
   - **Name**: `transfer_to_office`
   - **Description**: copy from `description` in the spec
   - **Action**: Select **Transfer Call**
   - **Transfer Number**: Use the `transfer_number` from the function parameters
   - **Timeout**: Set to the value from `timeout_seconds`
4. Repeat for `transfer_to_on_call` (emergency dispatch) function
5. For `end_call` function:
   - **Action**: Select **End Call**

### 6. Test the Agent

1. Click **Test** in the top-right corner of the agent page
2. Retell will provide a test phone number or web-based call widget
3. Make a test call and verify:
   - Greeting matches the company
   - Business-hours logic routes correctly
   - Emergency detection triggers on-call transfer
   - Non-emergency takes a message as expected

### 7. Deploy

1. Go to **Phone Numbers** in the sidebar
2. Purchase or assign a number to this agent
3. Set the **Inbound Agent** to your newly created agent
4. Share the number with the client for live testing

---

## Mapping: agent_spec.json → Retell UI

| Spec Field | Retell UI Location |
|------------|-------------------|
| `agent_name` | Agent → Name |
| `general_prompt` | Agent → Prompt → System Prompt |
| `llm_model` | Agent → Prompt → Model |
| `voice_id` | Agent → Voice → Voice Selection |
| `language` | Agent → Voice → Language |
| `max_call_duration_ms` | Agent → Settings → Max Duration |
| `functions[].name` | Agent → Functions → Function Name |
| `functions[].description` | Agent → Functions → Description |
| `functions[].parameters` | Agent → Functions → Parameters |

---

## API Import (Advanced)

If you prefer programmatic import, use the Retell REST API:

```bash
# Create agent via API
curl -X POST https://api.retellai.com/v2/create-agent \
  -H "Authorization: Bearer YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d @outputs/accounts/acme_plumbing_services/v2/agent_spec.json
```

The `agent_spec.json` structure closely matches Retell's API schema.
See: <https://docs.retellai.com/api-references/create-agent>

---

## Notes

- The `voice_id` in the generated spec is a placeholder. Replace it with a real Retell voice ID
  from the voice library or API.
- Function call `transfer_number` values come directly from transcripts and should be verified
  with the client before going live.
- The free tier is sufficient for development and testing. Production usage requires a paid plan.
