/**
 * Process-level handlers for long-lived Render instances.
 * Log and exit so the platform restarts a clean process.
 */
function install() {
  if (global.__hamaProcessGuards) return;
  global.__hamaProcessGuards = true;

  process.on('uncaughtException', (err) => {
    console.error('[fatal] uncaughtException', err && err.stack ? err.stack : err);
    setTimeout(() => process.exit(1), 250);
  });

  process.on('unhandledRejection', (reason) => {
    console.error(
      '[fatal] unhandledRejection',
      reason instanceof Error ? reason.stack : reason
    );
  });

  process.on('SIGTERM', () => {
    console.log('[shutdown] SIGTERM — closing');
    setTimeout(() => process.exit(0), 5000);
  });
}

module.exports = { install };
