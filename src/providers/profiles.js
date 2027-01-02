import { PROFILES_FILE, checkFormat, configStamp, readJson, writeJson, transaction } from '../safety/transaction.js';

export function checkProfileName(name) {
  const n = String(name || '').trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(n) || Object.hasOwn(Object.prototype, n)) {
    throw new Error('Invalid profile name: ' + (name || '(empty)'));
  }
  return n;
}

function loadProfiles() {
  const data = readJson(PROFILES_FILE) ?? { schemaVersion: 1, profiles: {} };
  checkFormat(data);
  const bad = () => { throw new Error('Invalid profiles state. Original file preserved.'); };
  if (!data || typeof data !== 'object' || Array.isArray(data)) bad();
  if (!data.profiles || typeof data.profiles !== 'object' || Array.isArray(data.profiles)) bad();
  for (const [name, entry] of Object.entries(data.profiles)) {
    if (Object.hasOwn(Object.prototype, name) || !entry || typeof entry !== 'object' || Array.isArray(entry)) bad();
    if (!entry.agents || typeof entry.agents !== 'object' || Array.isArray(entry.agents)) bad();
    for (const [aid, cfg] of Object.entries(entry.agents)) {
      if (Object.hasOwn(Object.prototype, aid) || !cfg || typeof cfg !== 'object' || Array.isArray(cfg)) bad();
      if (typeof cfg.provider !== 'string' || typeof cfg.model !== 'string') bad();
    }
  }
  return data;
}

export function listProfiles() {
  return loadProfiles().profiles;
}

export function getProfile(name) {
  const n = checkProfileName(name);
  const profiles = loadProfiles().profiles;
  return Object.hasOwn(profiles, n) ? profiles[n] : null;
}

export function saveProfileEntries(name, agentsMap, stamp) {
  const n = checkProfileName(name);
  const entries = {};
  for (const [aid, cfg] of Object.entries(agentsMap || {})) {
    if (Object.hasOwn(Object.prototype, aid)) continue;
    const provider = String(cfg?.provider || '').trim();
    const model = String(cfg?.model || '').trim();
    if (!provider || !model || !/^(?:custom:)?[\w-]+$/.test(provider) || Object.hasOwn(Object.prototype, provider) || /[\x00-\x1f]/.test(model)) {
      throw new Error('Invalid agent entry for ' + aid);
    }
    entries[aid] = { provider, model };
  }
  if (!Object.keys(entries).length) throw new Error('No configured agents to save in profile');
  return transaction('profile', () => {
    if (stamp !== undefined && stamp !== configStamp()) {
      throw Object.assign(new Error('Configuration changed. Refresh and review your edits.'), { statusCode: 409 });
    }
    const data = loadProfiles();
    data.schemaVersion = 1;
    data.profiles[n] = { updatedAt: Date.now(), agents: entries };
    writeJson(PROFILES_FILE, data);
    return data.profiles[n];
  }).result;
}

export function deleteProfile(name, stamp) {
  const n = checkProfileName(name);
  return transaction('profile', () => {
    if (stamp !== undefined && stamp !== configStamp()) {
      throw Object.assign(new Error('Configuration changed. Refresh and review your edits.'), { statusCode: 409 });
    }
    const data = loadProfiles();
    if (!Object.hasOwn(data.profiles, n)) return false;
    delete data.profiles[n];
    writeJson(PROFILES_FILE, data);
    return true;
  }).result;
}
