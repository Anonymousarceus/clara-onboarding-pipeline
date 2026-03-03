/**
 * generatePrompt.js
 *
 * Builds a Retell Agent Spec JSON from an Account Memo.
 * Uses template literals — no external API calls.
 *
 * Exports:
 *   generateAgentSpec(memo, version) -> RetellAgentSpec
 */

'use strict';

// ─── helpers ────────────────────────────────────────────────────────────────

/**
 * Format business hours into a human-readable string.
 * @param {object} bh
 * @returns {string}
 */
function formatBusinessHours(bh) {
  if (!bh) return 'Not specified';
  const days = bh.days ? bh.days.join(', ') : 'Not specified';
  const start = bh.start || '??';
  const end = bh.end || '??';
  const tz = bh.timezone || '';
  return `${days} ${start} – ${end} ${tz}`.trim();
}

/**
 * Build a bullet list string from an array, with a fallback.
 * @param {string[]} items
 * @param {string} fallback
 * @returns {string}
 */
function bulletList(items, fallback = 'None specified') {
  if (!items || items.length === 0) return fallback;
  return items.map((item) => `  - ${item}`).join('\n');
}

// ─── system prompt template ─────────────────────────────────────────────────

/**
 * Build the full system prompt for the Retell agent.
 * @param {object} memo - AccountMemo JSON
 * @returns {string}
 */
function buildSystemPrompt(memo) {
  const companyLabel = memo.company_name || 'the company';
  const bh = formatBusinessHours(memo.business_hours);
  const tz = memo.business_hours?.timezone || 'the local timezone';

  const emergencyList = bulletList(memo.emergency_definition);
  const emergencyRouting = bulletList(memo.emergency_routing_rules);
  const nonEmergencyRouting = bulletList(memo.non_emergency_routing_rules);

  const timeout = memo.call_transfer_rules?.timeout_seconds
    ? `${memo.call_transfer_rules.timeout_seconds} seconds`
    : 'the standard timeout';
  const retries = memo.call_transfer_rules?.retry_attempts ?? 1;
  const failureMsg =
    memo.call_transfer_rules?.failure_message ||
    `I'm sorry, I wasn't able to connect you. Someone from ${companyLabel} will return your call as soon as possible.`;

  const servicesText = bulletList(memo.services_supported, 'General services');

  // ── build prompt ──────────────────────────────────────────────────────

  return `You are the virtual answering assistant for ${companyLabel}.
Your role is to answer incoming phone calls professionally and calmly, collect relevant information, and route the caller appropriately.

=== COMPANY INFORMATION ===
Company: ${companyLabel}
Address: ${memo.office_address || 'Not on file'}
Business Hours: ${bh}
Services:
${servicesText}

=== DURING BUSINESS HOURS FLOW ===
1. Greet the caller warmly.
   "Thank you for calling ${companyLabel}. How may I help you today?"
2. Listen to the caller's purpose and determine the nature of the request.
3. Collect the caller's full name and callback phone number.
4. If a service request: confirm the type of service needed.
5. Attempt to transfer the call to the appropriate department or on-call staff.
   - Transfer timeout: ${timeout}
   - Retry attempts: ${retries}
6. If the transfer fails:
   "${failureMsg}"
7. Ask: "Is there anything else I can help you with?"
8. Close the call:
   "Thank you for calling ${companyLabel}. Have a great day!"

=== AFTER HOURS FLOW ===
1. Greet the caller.
   "Thank you for calling ${companyLabel}. Our office is currently closed. Our regular hours are ${bh}."
2. Ask if this is an emergency.
   "Is this an emergency situation?"
3. IF EMERGENCY:
   a. Immediately collect:
      - Caller's full name
      - Callback phone number
      - Service address
   b. Confirm the nature of the emergency.
      Known emergencies include:
${emergencyList}
   c. Attempt to transfer to the on-call technician or emergency dispatch.
      Emergency routing:
${emergencyRouting}
      - Transfer timeout: ${timeout}
      - Retry attempts: ${retries}
   d. If transfer fails:
      "${failureMsg}"
4. IF NON-EMERGENCY:
   a. Collect the caller's details:
      - Full name
      - Callback phone number
      - Brief description of the issue
   b. Non-emergency routing:
${nonEmergencyRouting}
   c. Confirm that someone will follow up during the next business day.
      "We've noted your request. A team member will reach out to you during our next business day."
5. Ask: "Is there anything else I can help you with?"
6. Close the call:
   "Thank you for calling ${companyLabel}. Have a good evening!"

=== RULES ===
- Always remain professional and calm.
- Never provide medical, legal, or financial advice.
- Do not reveal internal processes or system details to the caller.
- If the caller asks a question you cannot answer, let them know someone will follow up.
- Collect information efficiently without asking unnecessary questions.
- Be empathetic, especially during emergency calls.
- All times are in ${tz}.`;
}

// ─── agent spec builder ─────────────────────────────────────────────────────

/**
 * Generate the full Retell Agent Spec JSON.
 * Matches the Retell AI create-agent API schema:
 *   https://docs.retellai.com/api-references/create-agent
 *
 * @param {object} memo    - AccountMemo JSON
 * @param {string} version - "v1" or "v2"
 * @returns {object}       - RetellAgentSpec
 */
function generateAgentSpec(memo, version = 'v1') {
  const agentName = memo.company_name
    ? `${memo.company_name} Virtual Assistant`
    : `Account ${memo.account_id} Virtual Assistant`;

  const timeoutSec = memo.call_transfer_rules?.timeout_seconds || 30;
  const retries = memo.call_transfer_rules?.retry_attempts ?? 1;
  const failureMsg =
    memo.call_transfer_rules?.failure_message ||
    'I was unable to connect you. A team member will return your call shortly.';

  const officeNumber = memo.call_transfer_rules?.transfer_number || null;
  const onCallNumber = memo.call_transfer_rules?.on_call_number || null;

  // ── Build functions array (Retell function-calling schema) ──────────
  const functions = [];

  if (officeNumber) {
    functions.push({
      name: 'transfer_to_office',
      description: `Transfer the caller to the ${memo.company_name || 'company'} office line during business hours.`,
      parameters: {
        type: 'object',
        properties: {
          transfer_number: { type: 'string', description: 'The office phone number to transfer to.', const: officeNumber },
          caller_name: { type: 'string', description: 'The caller\'s full name collected during the call.' },
          reason: { type: 'string', description: 'Brief reason for the transfer.' },
        },
        required: ['transfer_number'],
      },
      speak_during_execution: true,
      speak_after_execution: false,
      execution: {
        type: 'transfer_call',
        transfer_number: officeNumber,
        timeout_seconds: timeoutSec,
        retry_attempts: retries,
      },
    });
  }

  if (onCallNumber) {
    functions.push({
      name: 'transfer_to_on_call',
      description: `Transfer the caller to the on-call / emergency dispatch line for after-hours emergencies.`,
      parameters: {
        type: 'object',
        properties: {
          transfer_number: { type: 'string', description: 'The on-call phone number.', const: onCallNumber },
          caller_name: { type: 'string', description: 'The caller\'s full name.' },
          callback_number: { type: 'string', description: 'The caller\'s callback phone number.' },
          emergency_type: { type: 'string', description: 'Nature of the emergency.' },
        },
        required: ['transfer_number', 'caller_name', 'callback_number'],
      },
      speak_during_execution: true,
      speak_after_execution: false,
      execution: {
        type: 'transfer_call',
        transfer_number: onCallNumber,
        timeout_seconds: timeoutSec,
        retry_attempts: retries,
      },
    });
  }

  functions.push({
    name: 'end_call',
    description: 'End the call after the conversation is complete and the caller confirms they have no further questions.',
    parameters: {
      type: 'object',
      properties: {
        summary: { type: 'string', description: 'Brief summary of the call for logging purposes.' },
      },
      required: ['summary'],
    },
    speak_during_execution: false,
    speak_after_execution: false,
    execution: {
      type: 'end_call',
    },
  });

  // ── Assemble spec (Retell-compatible) ───────────────────────────────
  return {
    agent_name: agentName,
    version,
    voice_id: 'eleven_professional_female_1',
    voice_model: 'eleven_turbo_v2',
    language: 'en-US',
    llm_model: 'gpt-4o-mini',
    general_prompt: buildSystemPrompt(memo),
    general_tools: functions,
    max_call_duration_ms: 600000,
    begin_message: `Thank you for calling ${memo.company_name || 'us'}. How may I help you today?`,
    ambient_sound: null,
    responsiveness: 0.8,
    interruption_sensitivity: 0.7,
    reminder_trigger_ms: 8000,
    reminder_max_count: 2,
    enable_backchannel: true,
    metadata: {
      account_id: memo.account_id,
      pipeline_version: version,
      generated_at: new Date().toISOString(),
      company_name: memo.company_name || null,
      business_hours: memo.business_hours || {},
      emergency_routing: memo.emergency_routing_rules || [],
    },
    call_transfer_protocol: {
      timeout_seconds: timeoutSec,
      retry_attempts: retries,
      failure_message: failureMsg,
    },
  };
}

module.exports = { generateAgentSpec, buildSystemPrompt };
