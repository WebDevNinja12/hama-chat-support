/**
 * Frontend → backend API URL
 *
 * Set on Vercel (Project → Settings → Environment Variables):
 *   SUPPORT_API_URL=https://hama-chat-support.onrender.com
 *
 * Also accepted (same meaning):
 *   NEXT_PUBLIC_SUPPORT_API_URL
 *   NEXT_PUBLIC_HAMA_API_URL
 *   HAMA_API_URL
 *
 * Runtime overrides (no rebuild needed):
 *   <meta name="support-api-url" content="https://...">
 *   <meta name="hama-api-url" content="https://...">
 *   window.SUPPORT_API_URL = 'https://...'
 *   window.HAMA_API_URL = 'https://...'
 *
 * Widget embed:
 *   <script src="https://YOUR-VERCEL/widget.js" data-api="https://hama-chat-support.onrender.com"></script>
 */
(function () {
  function clean(u) {
    if (!u) return '';
    return String(u).trim().replace(/\/$/, '');
  }

  var fromEnv = '';
  if (typeof process !== 'undefined' && process.env) {
    fromEnv = clean(
      process.env.SUPPORT_API_URL ||
      process.env.NEXT_PUBLIC_SUPPORT_API_URL ||
      process.env.NEXT_PUBLIC_HAMA_API_URL ||
      process.env.HAMA_API_URL
    );
  }

  var metaSupport = document.querySelector('meta[name="support-api-url"]');
  var metaHama = document.querySelector('meta[name="hama-api-url"]');
  var fromMeta = clean(
    (metaSupport && metaSupport.getAttribute('content')) ||
    (metaHama && metaHama.getAttribute('content'))
  );

  var fromGlobal = clean(window.SUPPORT_API_URL || window.HAMA_API_URL);
  var fallback = 'https://hama-chat-support.onrender.com';

  var url = fromGlobal || fromMeta || fromEnv || fallback;

  window.SUPPORT_API_URL = url;
  window.HAMA_API_URL = url; // legacy alias used by dashboard/widget
})();
