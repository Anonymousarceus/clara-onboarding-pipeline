/**
 * diffGenerator.js
 *
 * Compares two AccountMemo versions and produces a structured changelog
 * showing every field that changed, old value, new value, and a reason
 * derived from the onboarding transcript.
 *
 * Exports:
 *   generateChangelog(oldMemo, newMemo, onboardingText) -> ChangelogEntry[]
 */

'use strict';

const { deepEqual, deepClone } = require('./applyPatch');

// ─── helpers ────────────────────────────────────────────────────────────────

/**
 * Attempt to find a reason in the onboarding transcript for why a field changed.
 * Looks for sentences that mention the field-related keywords.
 *
 * @param {string} text         - onboarding transcript
 * @param {string} fieldName    - e.g. "business_hours.start"
 * @param {*}      newValue     - the new value (used for keyword matching)
 * @returns {string}
 */
function findReason(text, fieldName, newValue) {
  if (!text) return 'Updated during onboarding.';

  // build keyword list from field name + new value
  const keywords = fieldName
    .replace(/_/g, ' ')
    .split('.')
    .flatMap((part) => part.split(' '))
    .filter((w) => w.length > 2);

  if (typeof newValue === 'string') {
    keywords.push(
      ...newValue
        .split(/[\s,]+/)
        .filter((w) => w.length > 2)
        .slice(0, 5)
    );
  }

  // search transcript for the best matching sentence
  const sentences = text.split(/[.!?\n]+/).map((s) => s.trim()).filter(Boolean);
  let bestSentence = '';
  let bestScore = 0;

  for (const sentence of sentences) {
    const lower = sentence.toLowerCase();
    let score = 0;
    for (const kw of keywords) {
      if (lower.includes(kw.toLowerCase())) score++;
    }
    if (score > bestScore) {
      bestScore = score;
      bestSentence = sentence;
    }
  }

  if (bestScore >= 1 && bestSentence.length > 10) {
    // truncate to reasonable length
    return bestSentence.length > 300
      ? bestSentence.slice(0, 297) + '...'
      : bestSentence;
  }

  return 'Updated during onboarding.';
}

/**
 * Format a value for display in the changelog.
 * @param {*} value
 * @returns {*}
 */
function formatValue(value) {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return deepClone(value);
  if (typeof value === 'object') return deepClone(value);
  return value;
}

// ─── diff logic ─────────────────────────────────────────────────────────────

/**
 * Recursively compare two objects and collect diffs.
 *
 * @param {object}   oldObj
 * @param {object}   newObj
 * @param {string}   prefix          - dot-path prefix for nested keys
 * @param {string}   onboardingText  - raw transcript text
 * @returns {object[]}               - array of change entries
 */
function collectDiffs(oldObj, newObj, prefix, onboardingText) {
  const changes = [];
  const allKeys = new Set([...Object.keys(oldObj || {}), ...Object.keys(newObj || {})]);

  for (const key of allKeys) {
    const fieldPath = prefix ? `${prefix}.${key}` : key;
    const oldVal = oldObj ? oldObj[key] : undefined;
    const newVal = newObj ? newObj[key] : undefined;

    // skip if equal
    if (deepEqual(oldVal, newVal)) continue;

    // recurse into nested plain objects (but not arrays)
    if (
      typeof oldVal === 'object' &&
      typeof newVal === 'object' &&
      !Array.isArray(oldVal) &&
      !Array.isArray(newVal) &&
      oldVal !== null &&
      newVal !== null
    ) {
      changes.push(...collectDiffs(oldVal, newVal, fieldPath, onboardingText));
      continue;
    }

    changes.push({
      field: fieldPath,
      old_value: formatValue(oldVal),
      new_value: formatValue(newVal),
      reason: findReason(onboardingText, fieldPath, newVal),
    });
  }

  return changes;
}

// ─── public API ─────────────────────────────────────────────────────────────

/**
 * Generate a changelog comparing two AccountMemo versions.
 *
 * @param {object} oldMemo          - v1 AccountMemo
 * @param {object} newMemo          - v2 AccountMemo
 * @param {string} onboardingText   - raw onboarding transcript (used for reasons)
 * @returns {object}                - full changelog object
 */
function generateChangelog(oldMemo, newMemo, onboardingText = '') {
  const changes = collectDiffs(oldMemo, newMemo, '', onboardingText);

  return {
    account_id: newMemo.account_id || oldMemo.account_id,
    generated_at: new Date().toISOString(),
    from_version: 'v1',
    to_version: 'v2',
    total_changes: changes.length,
    changes,
  };
}

module.exports = { generateChangelog };
