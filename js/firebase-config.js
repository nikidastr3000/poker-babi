// Вставьте сюда настройки вашего проекта из Firebase Console:
// Project settings -> Your apps -> Web app -> firebaseConfig
// (Обязательно включите Anonymous Authentication и Realtime Database.)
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
  return Boolean(
    cfg &&
      typeof cfg === 'object' &&
      typeof cfg.apiKey === 'string' &&
      cfg.apiKey.trim().length > 10 &&
      typeof cfg.databaseURL === 'string' &&
      cfg.databaseURL.trim().startsWith('https://')
  );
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
    throw new Error('Нужны как минимум корректные apiKey и databaseURL (https://...)');
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(configObj));
}

export function clearLocalFirebaseConfig() {
  localStorage.removeItem(STORAGE_KEY);
}

/**
 * Parse either pure JSON or a JS snippet copied straight from Firebase Console:
 *   const firebaseConfig = { apiKey: "...", databaseURL: "..." };
 */
export function parseFirebaseConfigInput(rawText) {
  const text = String(rawText || '').trim();
  if (!text) throw new Error('Вставьте объект firebaseConfig из Firebase Console');

  // Try direct JSON first
  try {
    const direct = JSON.parse(text);
    if (hasValidConfig(direct)) return direct;
  } catch {
    // Fall through to JS-object parser
  }

  // Extract the first {...} block
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) {
    throw new Error('Не найден объект {...} с настройками Firebase');
  }

  let body = match[0]
    // Remove single-line JS comments
    .replace(/^\s*\/\/.*$/gm, '')
    // Quote unquoted keys: apiKey: -> "apiKey":
    .replace(/([{,]\s*)([a-zA-Z0-9_]+)\s*:/g, '$1"$2":')
    // Convert single-quoted values to double-quoted
    .replace(/'([^']*)'/g, '"$1"')
    // Remove trailing commas
    .replace(/,\s*([}\]])/g, '$1');

  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new Error('Не удалось разобрать конфиг. Скопируйте блок { apiKey: ..., databaseURL: ... } целиком.');
  }

  if (!hasValidConfig(parsed)) {
    throw new Error('В конфиге не хватает apiKey или databaseURL (проверьте, что Realtime Database уже создана).');
  }
  return parsed;
}
