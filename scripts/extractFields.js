/**
 * extractFields.js
 *
 * Rule-based field extraction from plain-text transcripts.
 * Uses regex patterns and keyword matching — no external APIs.
 *
 * Exports:
 *   extractFields(transcriptText) -> AccountMemo
 */

'use strict';

// ─── helpers ────────────────────────────────────────────────────────────────

/**
 * Return the first regex capture group match, or fallback.
 * @param {string} text
 * @param {RegExp} pattern
 * @param {*} fallback
 * @returns {string|null}
 */
function firstMatch(text, pattern, fallback = null) {
  const m = text.match(pattern);
  return m ? m[1].trim() : fallback;
}

/**
 * Normalise whitespace / smart quotes in raw transcript text.
 * @param {string} raw
 * @returns {string}
 */
function normalizeTranscript(raw) {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u201C\u201D\u2033]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\t/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();
}

/**
 * Split text into sentences using period, !, ?, or double-newline boundaries.
 * @param {string} text
 * @returns {string[]}
 */
function splitSentences(text) {
  return text
    .split(/(?<=[.!?])\s+|\n{2,}/)
    .map((s) => s.trim())
    .filter((s) => s.length > 3);
}

/**
 * Find sentences that match a pattern.
 * @param {string} text
 * @param {RegExp} pattern
 * @returns {string[]}
 */
function findSentences(text, pattern) {
  return splitSentences(text).filter((s) => pattern.test(s));
}

/**
 * Clean leading/trailing noise from extracted strings.
 * @param {string} s
 * @returns {string}
 */
function clean(s) {
  return s
    .replace(/^[\s,;\-:•*]+/, '')
    .replace(/[\s,;\-:•*]+$/, '')
    .replace(/^(?:and |or |also |plus |then )/i, '')
    .trim();
}

// ─── extraction logic ───────────────────────────────────────────────────────

/**
 * Extract account_id from explicit mention or derive from company name.
 * @param {string} text
 * @param {string|null} companyName
 * @returns {string}
 */
function extractAccountId(text, companyName) {
  const explicit = firstMatch(text, /account\s*(?:id|number|#)\s*[:#]?\s*([A-Za-z0-9_-]+)/i);
  if (explicit) return explicit;

  if (companyName) {
    return companyName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '');
  }
  return 'unknown_account';
}

/**
 * Extract company / business name.
 * Uses proper-noun detection to avoid matching conversational text.
 * @param {string} text
 * @returns {string|null}
 */
function extractCompanyName(text) {
  const patterns = [
    /(?:company|business|organization|firm)\s*(?:name|called|is|:)\s*[:\-]?\s*"?([A-Z][A-Za-z0-9 &'.]{2,60})"?/,
    /(?:[Ww]e are|[Ww]e're)\s+"?([A-Z][a-z]+(?: [A-Z][A-Za-z]+){1,5})"?/,
    /(?:[Tt]his is)\s+"?([A-Z][a-z]+(?: [A-Z][A-Za-z]+){1,5})"?/,
    /(?:I'm with|[Rr]epresenting)\s+"?([A-Z][a-z]+(?: [A-Z][A-Za-z]+){1,5})"?/,
    /(?:[Ww]elcome to)\s+"?([A-Z][a-z]+(?: [A-Z][A-Za-z]+){1,5})"?/,
    /(?:[Nn]ame of the company is|[Tt]he company is)\s+"?([A-Z][a-z]+(?: [A-Z][A-Za-z]+){1,5})"?/,
    /(?:onboarding (?:session |call )?for)\s+"?([A-Z][a-z]+(?: [A-Z][A-Za-z]+){1,5})"?/,
    /(?:Sure|Yes|Yeah|Yep|Right)\s*[-—–]?\s*"?([A-Z][a-z]+(?: [A-Z][A-Za-z]+){1,5})"?(?:\.| -)/,
  ];
  for (const p of patterns) {
    const m = firstMatch(text, p);
    if (m && m.length >= 3) return m.replace(/[.]+$/, '').trim();
  }
  return null;
}

/**
 * Parse business hours: days, start/end time, timezone.
 * @param {string} text
 * @returns {object}
 */
function extractBusinessHours(text) {
  const hours = { days: null, start: null, end: null, timezone: null };

  // Day range: "Monday through Friday", "Monday to Saturday"
  // Use ALL matches and take the LAST one (onboarding transcripts confirm old values first)
  const dayRangePattern = /(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\s*(?:to|through|-)\s*(monday|tuesday|wednesday|thursday|friday|saturday|sunday)/gi;
  const dayMatches = [...text.matchAll(dayRangePattern)];
  if (dayMatches.length > 0) {
    const dayRange = dayMatches[dayMatches.length - 1]; // last mention = most current
    const allDays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
    const s = allDays.indexOf(dayRange[1].toLowerCase());
    const e = allDays.indexOf(dayRange[2].toLowerCase());
    if (s !== -1 && e !== -1) hours.days = allDays.slice(s, e + 1);
  }

  if (!hours.days) {
    const commaDays = text.match(
      /((?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?:\s*,\s*(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))+)/i
    );
    if (commaDays) {
      hours.days = commaDays[1].split(/\s*,\s*/).map((d) => d.toLowerCase().trim());
    }
  }

  // Time range: "8 AM to 5 PM", "8:00am - 5:00pm" — take the last mention
  const timePattern = /(\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.))\s*(?:to|through|-|until)\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.))/gi;
  const timeMatches = [...text.matchAll(timePattern)];
  if (timeMatches.length > 0) {
    const time = timeMatches[timeMatches.length - 1];
    hours.start = time[1].replace(/\./g, '').replace(/\s+/g, '').toUpperCase();
    hours.end = time[2].replace(/\./g, '').replace(/\s+/g, '').toUpperCase();
  }

  // Timezone
  const tzPatterns = [
    /(?:timezone|time zone|tz)\s*(?:is|are|:)?\s*[:\-]?\s*(eastern|central|mountain|pacific|E[SD]T|C[SD]T|M[SD]T|P[SD]T|UTC[+-]?\d*)/i,
    /\d\s*(?:am|pm),?\s*(eastern|central|mountain|pacific|E[SD]T|C[SD]T|M[SD]T|P[SD]T)\s*(?:time)?/i,
    /\b(eastern|central|mountain|pacific)\s+time\b/i,
  ];
  for (const p of tzPatterns) {
    const m = firstMatch(text, p);
    if (m) { hours.timezone = m.toUpperCase(); break; }
  }

  return hours;
}

/**
 * Extract office address.
 * @param {string} text
 * @returns {string|null}
 */
function extractOfficeAddress(text) {
  const patterns = [
    /(?:office|business|headquarters?|hq)\s+(?:is\s+)?(?:at|located at|address(?:\s+is)?)\s*[:\-]?\s*(\d+[^.?\n]{5,100})/i,
    /(?:address)\s*(?:is|:)\s*[:\-]?\s*(\d+[^.?\n]{5,100})/i,
    /(?:we(?:'re| are)\s+(?:at|located at|based at))\s+(\d+[^.?\n]{5,100})/i,
    /(?:main office\s+(?:is\s+)?(?:at))\s+(\d+[^.?\n]{5,100})/i,
  ];
  for (const p of patterns) {
    const m = firstMatch(text, p);
    if (m) return m.replace(/[,.\s]+$/, '').trim();
  }
  return null;
}

/**
 * Extract services supported.
 * Combines block-extraction with keyword scanning while respecting negation context.
 * @param {string} text
 * @returns {string[]}
 */
function extractServices(text) {
  const services = [];

  // Find client answers about services: "We handle X, Y, and Z"
  const servicePatterns = [
    /[Ww]e (?:handle|do|offer|provide|support)\s+([^?]*?)(?:\.\s|\n\n)/g,
    /services?\s*(?:include|are|offered)\s*[:\-]?\s*([^.?]+)/gi,
  ];

  for (const pattern of servicePatterns) {
    let m;
    while ((m = pattern.exec(text)) !== null) {
      const block = m[1];
      const items = block
        .split(/,\s*(?:and\s+)?|\s+and\s+|;\s*/)
        .map((s) => clean(s))
        .filter((s) => s.length >= 3 && s.length <= 80)
        .filter((s) => !/^(?:we|they|our|the|it|this|that|so|but|if|like|about|everything)\b/i.test(s))
        .filter((s) => !s.includes('?'));
      services.push(...items);
    }
  }

  // Keyword supplement — only add if not negated
  const keywords = [
    'plumbing', 'electrical', 'hvac', 'roofing', 'landscaping',
    'pest control', 'cleaning', 'painting', 'remodeling', 'renovation',
    'heating', 'cooling', 'air conditioning', 'water heater',
    'drain cleaning', 'sewer', 'septic', 'insulation', 'flooring',
    'locksmith', 'appliance repair', 'garage door', 'fencing',
    'property management', 'maintenance', 'restoration',
    'towing', 'roadside', 'medical', 'dental', 'legal',
    'leak detection', 'pipe repair',
  ];

  // Check for negated contexts
  const negatedSentences = findSentences(text, /(?:don't|do not|not)\s+(?:include|add|confirm|offer)/i);
  const negatedText = negatedSentences.join(' ').toLowerCase();

  for (const kw of keywords) {
    const kwLower = kw.toLowerCase();
    if (negatedText.includes(kwLower)) continue;
    if (new RegExp(`\\b${kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text)) {
      if (!services.some((s) => s.toLowerCase().includes(kwLower))) {
        services.push(kw.split(' ').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' '));
      }
    }
  }

  // Deduplicate
  const seen = new Set();
  return services.filter((s) => {
    const key = s.toLowerCase().replace(/\s+/g, ' ');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Extract emergency definitions.
 * @param {string} text
 * @returns {string[]}
 */
function extractEmergencyDefinitions(text) {
  const defs = [];

  // Block extraction from explicit definitions
  const patterns = [
    /emergenc(?:y|ies)\s+(?:for us\s+)?(?:would be|is|are|means?|include|defined as|like|such as)\s+(?:things like\s+)?([^]*?)(?:\.\s*(?:Basically|Anything|Those|That|So)|$)/i,
    /treated?\s+as\s+(?:an?\s+)?emergenc(?:y|ies)[:\-]?\s*([^.]+)/i,
  ];

  for (const p of patterns) {
    const m = firstMatch(text, p);
    if (m) {
      const items = m
        .split(/,\s*(?:and\s+)?|\s+and\s+|;\s*|or\s+a\s+/)
        .map((s) => clean(s))
        .filter((s) => s.length >= 3 && s.length <= 100)
        .filter((s) => !/^(?:things|stuff|anything|something)\b/i.test(s));
      defs.push(...items);
    }
  }

  // Keyword backup
  const keywords = [
    'burst pipe', 'flooding', 'gas leak', 'fire', 'no heat',
    'no hot water', 'sewer backup', 'power outage', 'water damage',
    'carbon monoxide', 'structural damage', 'standing water',
    'water heater leaking',
  ];
  for (const kw of keywords) {
    if (new RegExp(`\\b${kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text)) {
      if (!defs.some((d) => d.toLowerCase().includes(kw.toLowerCase()))) {
        defs.push(kw.split(' ').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' '));
      }
    }
  }

  return [...new Set(defs)];
}

/**
 * Extract routing rules for emergencies.
 * @param {string} text
 * @returns {string[]}
 */
function extractEmergencyRoutingRules(text) {
  const rules = [];

  // Sentences about emergency routing/transfer
  const emergSentences = findSentences(text, /emergenc/i);
  for (const s of emergSentences) {
    if (/(?:transfer|route|dispatch|connect|forward|send|patch|call)\s/i.test(s)) {
      rules.push(clean(s));
    }
  }

  // Sentences mentioning "on-call"
  const onCallSentences = findSentences(text, /on[\s-]?call/i);
  for (const s of onCallSentences) {
    if (!rules.some((r) => r === s)) rules.push(clean(s));
  }

  return [...new Set(rules)].slice(0, 10);
}

/**
 * Extract non-emergency routing rules.
 * @param {string} text
 * @returns {string[]}
 */
function extractNonEmergencyRoutingRules(text) {
  const rules = [];

  // Non-emergency explicit mentions
  const neSentences = findSentences(text, /non[\s-]?emergenc/i);
  for (const s of neSentences) rules.push(clean(s));

  // Message taking, follow-up, callback
  const msgSentences = findSentences(
    text,
    /(?:take a message|collect (?:their|the|caller)|next business day|follow[\s-]?up|call(?:ed)?\s+back)/i
  );
  for (const s of msgSentences) {
    if (!rules.some((r) => r === s)) rules.push(clean(s));
  }

  // Front desk / transfer routing
  const routeSentences = findSentences(
    text,
    /(?:transfer to (?:our|the)|front desk|receptionist|office manager)/i
  );
  for (const s of routeSentences) {
    if (!rules.some((r) => r === s)) rules.push(clean(s));
  }

  return [...new Set(rules)].slice(0, 10);
}

/**
 * Extract call transfer rules: timeout, retries, failure message.
 * @param {string} text
 * @returns {object}
 */
function extractCallTransferRules(text) {
  const rules = { timeout_seconds: null, retry_attempts: null, failure_message: null, transfer_number: null, on_call_number: null };

  // ── Phone numbers ──────────────────────────────────────────────────────
  // Patterns: "front desk at 555-123-4567", "call 555-123-4567", "number is 555-123-4567"
  const phonePattern = /(\d{3}[\s.-]?\d{3}[\s.-]?\d{4})/g;
  const allPhones = [...text.matchAll(phonePattern)].map((m) => ({
    number: m[1].replace(/[\s.-]/g, '-'),
    index: m.index,
    context: text.substring(Math.max(0, m.index - 80), m.index + 20).toLowerCase(),
  }));

  // Classify phones by context — track which numbers were explicitly on-call
  const onCallNumbers = new Set();
  const officeNumbers = new Set();

  for (const p of allPhones) {
    const ctx = p.context;
    const isOnCall = /\bon[\s-]?call\b|emergency|dispatch|after[\s-]?hours|24[\s/]?7|supervisor/i.test(ctx);
    const isOffice = /office|front desk|main|business|reception|during.*hours/i.test(ctx);
    // "transfer" alone is ambiguous — only count as office if NOT also on-call context
    const isTransferOnly = !isOnCall && /transfer/i.test(ctx);

    if (isOnCall) {
      rules.on_call_number = p.number; // last on-call number wins
      onCallNumbers.add(p.number);
    } else if (isOffice || isTransferOnly) {
      rules.transfer_number = p.number; // last office number wins
      officeNumbers.add(p.number);
    }
  }

  // If we found phones but couldn't classify, use first as office, second (if any) as on-call
  if (!rules.transfer_number && !rules.on_call_number && allPhones.length >= 1) {
    rules.transfer_number = allPhones[0].number;
    if (allPhones.length >= 2) rules.on_call_number = allPhones[1].number;
  } else if (!rules.on_call_number && allPhones.length >= 2) {
    // Assign a non-office number as on-call
    for (const p of allPhones) {
      if (p.number !== rules.transfer_number && !officeNumbers.has(p.number)) {
        rules.on_call_number = p.number; break;
      }
    }
  } else if (!rules.transfer_number && allPhones.length >= 2) {
    // Assign a non-on-call number as office
    for (const p of allPhones) {
      if (p.number !== rules.on_call_number && !onCallNumbers.has(p.number)) {
        rules.transfer_number = p.number; break;
      }
    }
  }

  // Timeout: "after 30 seconds", "30 second timeout" — take the LAST match (most current)
  const timeoutPatterns = [
    /(?:after|timeout(?:\s+of)?|wait(?:\s+for)?|ring(?:\s+for)?|hold(?:\s+for)?|up\s+to|pick\s*up\s+after|change\w*\s+(?:the\s+)?timeout\s+to)\s+(\d+)\s*(?:seconds?|sec|s\b)/gi,
    /(\d+)[\s-]*(?:second|sec)\s*(?:timeout|ring|wait)/gi,
  ];
  for (const p of timeoutPatterns) {
    const matches = [...text.matchAll(p)];
    if (matches.length > 0) {
      const last = matches[matches.length - 1];
      rules.timeout_seconds = parseInt(last[1], 10);
      break;
    }
  }

  // Retry: "try once more", "retry 1", "2 attempts"
  const retryPatterns = [
    /(?:try|attempt)\s+(?:once more|again|one more time)/i,
    /(?:retr(?:y|ies)|attempts?|tries?)\s*[:\-]?\s*(\d+)/i,
    /(\d+)\s*(?:retr(?:y|ies)|attempts?|tries?)/i,
  ];
  for (const p of retryPatterns) {
    const m = text.match(p);
    if (m) {
      rules.retry_attempts = /once more|again|one more/i.test(m[0]) ? 1 : parseInt(m[1], 10);
      break;
    }
  }

  // Failure message — take the LAST match (onboarding updates override earlier mentions)
  const failurePatterns = [
    // "update that to say: "I apologize..."" — capture content between quotes
    /(?:update.*?to\s+say|change.*?(?:message|to\s+say))[:\s]+"([^"]{10,250})"/gi,
    /(?:let (?:the caller|them) know)\s*(?:that\s+)?([^.]{10,250})/gi,
    /(?:if (?:they |the tech\w*\s+)?(?:still )?(?:don't|doesn't|do not)\s+(?:answer|pick up|respond))[,\s]+([^.]{10,250})/gi,
    /(?:if (?:the )?(?:transfer|call) fails|unable to (?:connect|transfer|reach))[,\s]+([^.]{10,250})/gi,
  ];
  for (const p of failurePatterns) {
    const matches = [...text.matchAll(p)];
    if (matches.length > 0) {
      rules.failure_message = matches[matches.length - 1][1].trim();
      break;
    }
  }

  return rules;
}

/**
 * Extract integration constraints as clean statements.
 * @param {string} text
 * @returns {string[]}
 */
function extractIntegrationConstraints(text) {
  const constraints = [];
  const tools = [
    'ServiceTitan', 'Housecall Pro', 'Jobber', 'FieldEdge',
    'Salesforce', 'HubSpot', 'Zendesk', 'Freshdesk',
    'Google Calendar', 'Calendly', 'Acuity',
    'Twilio', 'RingCentral', 'Vonage', 'Zapier',
  ];

  for (const name of tools) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const matching = findSentences(text, new RegExp(`\\b${escaped}\\b`, 'i'));
    for (const s of matching) {
      if (!s.includes('?')) constraints.push(clean(s));
    }
  }

  // Restriction sentences
  const restrictions = findSentences(
    text,
    /(?:must not|do not|don't|cannot|can't|should not|shouldn't|never)\s+(?:share|provide|give|disclose|reveal|mention)/i
  );
  for (const s of restrictions) {
    if (!constraints.includes(s)) constraints.push(clean(s));
  }

  return [...new Set(constraints)].slice(0, 15);
}

/**
 * Extract after-hours or office-hours flow summaries.
 * @param {string} text
 * @param {'after_hours'|'office_hours'} type
 * @returns {string|null}
 */
function extractFlowSummary(text, type) {
  const all = splitSentences(text);
  const keyword = type === 'after_hours'
    ? /after[\s-]?hours|outside\s+(?:business|office|normal)\s+hours|office\s+is\s+(?:currently\s+)?closed|evening|weekend|overnight/i
    : /during\s+(?:business|office|regular|normal)\s+hours|business\s+hours\s+(?:routing|flow|what)/i;

  const matching = all.filter((s) => keyword.test(s));
  if (matching.length === 0) return null;

  const result = [];
  for (const s of matching) {
    const idx = all.indexOf(s);
    for (let i = idx; i < Math.min(idx + 4, all.length); i++) {
      const sent = all[i].trim();
      if (sent.length > 5 && !result.includes(sent)) result.push(sent);
    }
  }

  return result.join(' ').slice(0, 500) || null;
}

/**
 * Collect questions / unknowns from transcript and detect missing fields.
 * @param {string} text
 * @param {object} memo
 * @returns {string[]}
 */
function extractQuestionsOrUnknowns(text, memo) {
  const questions = [];

  const qMatches = text.match(
    /(?:we (?:need|still need|have) to (?:confirm|determine|decide|figure out|finalize)|not sure (?:yet|if|about|whether)|unclear|TBD|to be determined|need to confirm|pending|haven't (?:finalized|decided|confirmed))[^.?]*[.?]/gi
  );
  if (qMatches) questions.push(...qMatches.map((q) => q.trim()));

  if (!memo.business_hours.start) questions.push('Business hours start time not specified.');
  if (!memo.business_hours.end) questions.push('Business hours end time not specified.');
  if (!memo.business_hours.timezone) questions.push('Timezone not specified.');
  if (memo.services_supported.length === 0) questions.push('No services explicitly listed.');
  if (memo.emergency_definition.length === 0) questions.push('Emergency definition not provided.');
  if (memo.emergency_routing_rules.length === 0) questions.push('Emergency routing/dispatch rules not specified.');
  if (!memo.office_address) questions.push('Office address not provided.');
  if (!memo.call_transfer_rules.timeout_seconds) questions.push('Call transfer timeout not specified.');
  if (!memo.call_transfer_rules.failure_message) questions.push('Failure / no-answer message not specified.');

  return [...new Set(questions)];
}

/**
 * Extract general notes.
 * @param {string} text
 * @returns {string|null}
 */
function extractNotes(text) {
  const notes = [];

  const noteMatches = text.match(/(?:note|important|remember|fyi|heads up)[:\-]\s*([^.\n]{5,300})/gi);
  if (noteMatches) notes.push(...noteMatches.map((n) => n.trim()));

  const addendums = text.match(/(?:one more thing|oh,?\s+and|also,?\s+(?:we|I)\s+(?:should|want))[^.]*\./gi);
  if (addendums) notes.push(...addendums.map((n) => n.trim()));

  return notes.length ? notes.join(' | ') : null;
}

// ─── main extraction function ───────────────────────────────────────────────

/**
 * Extract structured Account Memo fields from a raw transcript.
 * @param {string} rawTranscript
 * @returns {object} AccountMemo JSON
 */
function extractFields(rawTranscript) {
  const text = normalizeTranscript(rawTranscript);

  const companyName = extractCompanyName(text);
  const businessHours = extractBusinessHours(text);
  const officeAddress = extractOfficeAddress(text);
  const services = extractServices(text);
  const emergencyDef = extractEmergencyDefinitions(text);
  const emergencyRouting = extractEmergencyRoutingRules(text);
  const nonEmergencyRouting = extractNonEmergencyRoutingRules(text);
  const callTransfer = extractCallTransferRules(text);
  const integrationConstraints = extractIntegrationConstraints(text);
  const afterHoursFlow = extractFlowSummary(text, 'after_hours');
  const officeHoursFlow = extractFlowSummary(text, 'office_hours');
  const notes = extractNotes(text);

  const memo = {
    account_id: extractAccountId(text, companyName),
    company_name: companyName,
    business_hours: businessHours,
    office_address: officeAddress,
    services_supported: services,
    emergency_definition: emergencyDef,
    emergency_routing_rules: emergencyRouting,
    non_emergency_routing_rules: nonEmergencyRouting,
    call_transfer_rules: callTransfer,
    integration_constraints: integrationConstraints,
    after_hours_flow_summary: afterHoursFlow,
    office_hours_flow_summary: officeHoursFlow,
    questions_or_unknowns: [],
    notes,
  };

  memo.questions_or_unknowns = extractQuestionsOrUnknowns(text, memo);

  return memo;
}

module.exports = { extractFields, normalizeTranscript };
