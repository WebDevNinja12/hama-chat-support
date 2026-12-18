async function assertSupportNotLocked() {
  const portal = String(process.env.PORTAL_URL || process.env.CENTRAL_ADMIN_URL || '').replace(/\/$/, '');
  const key = process.env.ADMIN_SERVICE_KEY || '';
  if (!portal || !key) return { locked: false };
  try {
    const res = await fetch(`${portal}/api/locks/status?module=support`, {
      headers: {
        'x-admin-service-key': key,
        Authorization: `Bearer ${key}`
      }
    });
    if (!res.ok) return { locked: false };
    const data = await res.json();
    if (data.locked) {
      return {
        locked: true,
        message:
          data.message ||
          'Support is locked from the central admin portal. No one can access it, including site admins, until unlocked.'
      };
    }
    return { locked: false };
  } catch {
    return { locked: false };
  }
}

module.exports = { assertSupportNotLocked };
