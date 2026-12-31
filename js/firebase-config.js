import { makeError } from './i18n.js';

// Paste your Firebase Console config here if you want Firebase RTDB instead of default P2P WSS relay.
export const DEFAULT_FIREBASE_CONFIG = {
  apiKey: '',
  authDomain: '',
  databaseURL: '',
  projectId: '',
  storageBucket: '',
  messagingSenderId: '',
  appId: ''
};

const STORAGE_KEY = 'poker_babi_firebase_config_v1';

export function hasValidConfig(cfg) {
  if (!cfg || typeof cfg !== 'object') return false;
  const apiKey = typeof cfg.apiKey === 'string' ? cfg.apiKey.trim() : '';
  const dbUrl = typeof cfg.databaseURL === 'string' ? cfg.databaseURL.trim() : '';
  if (apiKey.length <= 10 || !dbUrl.startsWith('https://')) return false;
  try {
    const parsed = new URL(dbUrl);
    return Boolean(parsed.hostname && parsed.hostname.includes('.'));
  } catch {
    return false;
  }
}

export function getActiveFirebaseConfig() {
  if (hasValidConfig(DEFAULT_FIREBASE_CONFIG)) {
    return DEFAULT_FIREBASE_CONFIG;
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return hasValidConfig(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function saveLocalFirebaseConfig(configObj) {
  if (!hasValidConfig(configObj)) {
    throw makeError('FB_CONFIG_INVALID', 'Нужны корректные apiKey и databaseURL (https://...)');
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(configObj));
  } catch {
    // ignore storage restrictions
  }
}

export function clearLocalFirebaseConfig() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore storage restrictions
  }
}

function extractConfigObjectBlock(text) {
  // Find the balanced {...} block that contains "apiKey" so `import { initializeApp } from ...` won't break parsing!
  const apiIdx = text.search(/["']?apiKey["']?\s*:/);
  if (apiIdx !== -1) {
    const openIdx = text.lastIndexOf('{', apiIdx);
    if (openIdx !== -1) {
      let depth = 0;
      for (let i = openIdx; i < text.length; i++) {
        const ch = text[i];
        if (ch === '{') depth++;
        else if (ch === '}') {
          depth--;
          if (depth === 0) {
            return text.slice(openIdx, i + 1);
          }
        }
      }
    }
  }
  const fallback = text.match(/\{[\s\S]*\}/);
  return fallback ? fallback[0] : null;
}

/**
 * Parse either pure JSON or a JS snippet copied straight from Firebase Console:
 *   import { initializeApp } from "firebase/app";
 *   const firebaseConfig = { apiKey: "...", databaseURL: "..." };
 */
export function parseFirebaseConfigInput(rawText) {
  const text = String(rawText || '').trim();
  if (!text) throw makeError('FB_CONFIG_EMPTY', 'Вставьте объект firebaseConfig из Firebase Console');

  try {
    const direct = JSON.parse(text);
    if (hasValidConfig(direct)) return direct;
  } catch {
    // Fall through to JS-object parser
  }

  const block = extractConfigObjectBlock(text);
  if (!block) {
    throw makeError('FB_CONFIG_NO_OBJ', 'Не найден объект {...} с настройками Firebase');
  }

  const body = block
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
    .replace(/([{,]\s*)([a-zA-Z0-9_]+)\s*:/g, '$1"$2":')
    .replace(/'([^']*)'/g, '"$1"')
    .replace(/,\s*([}\]])/g, '$1');

  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw makeError('FB_CONFIG_PARSE', 'Не удалось разобрать конфиг Firebase');
  }

  if (!hasValidConfig(parsed)) {
    throw makeError('FB_CONFIG_FIELDS', 'В конфиге не хватает apiKey или databaseURL');
  }
  return parsed;
}
