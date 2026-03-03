/**
 * applyPatch.js
 *
 * Compares an existing v1 AccountMemo with newly extracted fields and
 * produces an updated v2 memo containing only the changed / enriched fields.
 *
 * Exports:
 *   applyPatch(existingMemo, newFields) -> updatedMemo
 */

'use strict';

// ─── helpers ────────────────────────────────────────────────────────────────

/**
 * Deep-equal check for primitives, arrays, and plain objects.
 * @param {*} a
 * @param {*} b
 * @returns {boolean}
 */
function deepEqual(a, b) {
  if (a === b) return true;
  if (a == null || b == null) return a === b;
  if (typeof a !== typeof b) return false;

  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((val, i) => deepEqual(val, b[i]));
  }

  if (typeof a === 'object') {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    return keysA.every((key) => deepEqual(a[key], b[key]));
  }

  return false;
}

/**
 * Deep clone a value (JSON-safe).
 * @param {*} value
 * @returns {*}
 */
function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}

/**
 * Merge two arrays, keeping unique entries (string comparison).
 * @param {string[]} existing
 * @param {string[]} incoming
 * @returns {string[]}
 */
function mergeArrays(existing, incoming) {
  const merged = [...(existing || [])];
  for (const item of incoming || []) {
    if (!merged.some((e) => e.toLowerCase() === item.toLowerCase())) {
      merged.push(item);
    }
  }
  return merged;
}

// ─── patch logic ────────────────────────────────────────────────────────────

/**
 * List of top-level fields that are simple arrays and should be merged
 * rather than replaced.
 */
const MERGEABLE_ARRAYS = [
  'services_supported',
  'emergency_definition',
  'emergency_routing_rules',
  'non_emergency_routing_rules',
  'integration_constraints',
  'questions_or_unknowns',
];

/**
 * Apply a patch: update existingMemo with any non-null, non-empty values
 * from newFields.  Only changed fields are touched.
 *
 * Rules:
 *  - null / undefined / empty-string in newFields → keep existing value
 *  - Empty array in newFields                     → keep existing value
 *  - Mergeable arrays                             → union-merge
 *  - Nested objects (business_hours, call_transfer_rules)
 *      → patch field-by-field inside the object
 *  - Everything else                              → overwrite if different
 *
 * @param {object} existingMemo - current v1 AccountMemo
 * @param {object} newFields    - freshly extracted fields from onboarding
 * @returns {object}            - updated AccountMemo (deep copy, originals untouched)
 */
function applyPatch(existingMemo, newFields) {
  const updated = deepClone(existingMemo);

  for (const key of Object.keys(newFields)) {
    const incoming = newFields[key];
    const existing = updated[key];

    // Skip null / undefined / empty-string incoming values
    if (incoming === null || incoming === undefined || incoming === '') continue;

    // ── arrays ────────────────────────────────────────────────────────
    if (Array.isArray(incoming)) {
      if (incoming.length === 0) continue; // nothing new

      if (MERGEABLE_ARRAYS.includes(key)) {
        updated[key] = mergeArrays(existing, incoming);
      } else {
        // non-mergeable array → replace if different
        if (!deepEqual(existing, incoming)) {
          updated[key] = deepClone(incoming);
        }
      }
      continue;
    }

    // ── nested objects ────────────────────────────────────────────────
    if (typeof incoming === 'object' && !Array.isArray(incoming)) {
      if (typeof existing !== 'object' || existing === null) {
        updated[key] = deepClone(incoming);
        continue;
      }
      // patch sub-fields
      for (const subKey of Object.keys(incoming)) {
        const subVal = incoming[subKey];
        if (subVal === null || subVal === undefined || subVal === '') continue;
        if (!deepEqual(existing[subKey], subVal)) {
          updated[key][subKey] = typeof subVal === 'object' ? deepClone(subVal) : subVal;
        }
      }
      continue;
    }

    // ── primitives ────────────────────────────────────────────────────
    if (!deepEqual(existing, incoming)) {
      updated[key] = incoming;
    }
  }

  // preserve account_id
  updated.account_id = existingMemo.account_id;

  return updated;
}

module.exports = { applyPatch, deepEqual, deepClone };
