import { QUOTA_DEFAULTS } from './constants';

// Lightweight English + Hinglish moderation wordlist for venue TV dedications
const BLOCKED_TERMS = [
  'fuck',
  'fucking',
  'fucker',
  'shit',
  'shitty',
  'bitch',
  'bastard',
  'asshole',
  'dickhead',
  'cunt',
  'slut',
  'whore',
  'motherfucker',
  'madarchod',
  'bhenchod',
  'behenchod',
  'chutiya',
  'chutiye',
  'bhosdike',
  'bhosdi',
  'gaandu',
  'gandu',
  'harami',
  'kamina',
  'kamine',
  'kutta',
  'randi',
  'mc',
  'bc',
];

const LEET_MAP: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  '@': 'a',
  '$': 's',
  '!': 'i',
};

function normalizeForModeration(input: string): string {
  const lowered = input.toLowerCase();
  let mapped = '';
  for (const ch of lowered) {
    mapped += LEET_MAP[ch] ?? ch;
  }
  return mapped
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function containsProfanity(message: string): boolean {
  const normalized = normalizeForModeration(message);
  if (!normalized) return false;
  const words = normalized.split(' ');
  const compact = words.join('');

  for (const term of BLOCKED_TERMS) {
    if (term.length <= 2) {
      if (words.includes(term)) return true;
      continue;
    }
    if (words.some((w) => w === term || w.includes(term))) {
      return true;
    }
    if (term.length >= 5 && compact.includes(term)) {
      return true;
    }
  }
  return false;
}

export interface DedicationValidationResult {
  valid: boolean;
  cleaned: string;
  reason?: 'EMPTY' | 'TOO_LONG' | 'PROFANITY';
  message?: string;
}

export function validateDedicationMessage(raw: string): DedicationValidationResult {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    return {
      valid: false,
      cleaned,
      reason: 'EMPTY',
      message: 'Write a short shoutout message for the venue screen.',
    };
  }
  if (cleaned.length > QUOTA_DEFAULTS.DEDICATION_MAX_CHARS) {
    return {
      valid: false,
      cleaned,
      reason: 'TOO_LONG',
      message: `Keep dedications under ${QUOTA_DEFAULTS.DEDICATION_MAX_CHARS} characters.`,
    };
  }
  if (containsProfanity(cleaned)) {
    return {
      valid: false,
      cleaned,
      reason: 'PROFANITY',
      message: 'Please keep your venue TV dedication friendly and clean.',
    };
  }
  return { valid: true, cleaned };
}
