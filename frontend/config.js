/**
 * Frontend → backend API URL
 *
 * On Vercel: set environment variable NEXT_PUBLIC_HAMA_API_URL or
 * edit the fallback below to your Render URL.
 *
 * Example: https://hama-chat-support.onrender.com
 */
(function () {
  var fromEnv = typeof process !== 'undefined' && process.env &&
    (process.env.NEXT_PUBLIC_HAMA_API_URL || process.env.HAMA_API_URL);
  // Build-time injection optional; runtime override:
  var meta = document.querySelector('meta[name="hama-api-url"]');
  var fromMeta = meta && meta.getAttribute('content');
  var fromGlobal = window.HAMA_API_URL;
  var fallback = 'https://hama-chat-support.onrender.com';

  window.HAMA_API_URL = String(
    fromGlobal || fromMeta || fromEnv || fallback
  ).replace(/\/$/, '');
})();
