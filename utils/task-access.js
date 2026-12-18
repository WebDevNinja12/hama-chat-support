/**
 * Support agent task modules (not customers).
 * Stored on users.modules JSON string: {"CHATS":"MANAGE","KNOWLEDGE":"VIEW",...}
 */
const MODULES = ['CHATS', 'KNOWLEDGE', 'OFFLINE', 'DOCUMENTS', 'SETTINGS', 'AGENTS'];

function parseModules(user) {
  if (!user) return {};
  if (user.role === 'admin') {
    const all = {};
    for (const m of MODULES) all[m] = 'MANAGE';
    return all;
  }
  try {
    if (typeof user.modules === 'string') return JSON.parse(user.modules || '{}');
    if (user.modules && typeof user.modules === 'object') return user.modules;
  } catch (_) {}
  // Default agent: chats only
  return { CHATS: 'MANAGE' };
}

function can(user, module, level) {
  const mods = parseModules(user);
  const have = mods[module];
  if (!have) return false;
  if (level === 'MANAGE') return have === 'MANAGE';
  return have === 'VIEW' || have === 'MANAGE';
}

function requireModule(user, module, level, res) {
  if (can(user, module, level || 'VIEW')) return true;
  res.status(403).json({
    error: `No access to ${module}. Ask an admin to grant this task.`
  });
  return false;
}

module.exports = { MODULES, parseModules, can, requireModule };
