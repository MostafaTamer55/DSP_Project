// Where the AI tutor sends Gemini requests.
//
// * Local development: put VITE_GEMINI_API_KEY in .env.local and the browser calls Gemini directly.
// * Production (Docker image): leave VITE_GEMINI_API_KEY empty. The browser calls the same-origin
//   proxy at /api/gemini/ (see nginx.conf and docker/40-gemini-proxy.sh). nginx adds a key from the
//   container's GEMINI_API_KEYS environment variable (rotating between several keys), so no key
//   ever ships in the JavaScript bundle.
// * VITE_GEMINI_PROXY_URL points at any other proxy and takes precedence over both.

const DIRECT_API = 'https://generativelanguage.googleapis.com';

export const GEMINI_API_KEY = import.meta.env.VITE_GEMINI_API_KEY || '';

const explicitProxy = (import.meta.env.VITE_GEMINI_PROXY_URL || '').replace(/\/+$/, '');
const defaultProxy = import.meta.env.PROD && !GEMINI_API_KEY ? `${import.meta.env.BASE_URL}api/gemini` : '';

export const GEMINI_PROXY_URL = explicitProxy || defaultProxy;
export const GEMINI_API_BASE = GEMINI_PROXY_URL || DIRECT_API;

export const isGeminiConfigured = () => Boolean(GEMINI_API_KEY || GEMINI_PROXY_URL);

/** Request headers for a Gemini call: the key is only sent when calling Google directly. */
export const geminiHeaders = () => {
  const headers = { 'Content-Type': 'application/json' };
  if (GEMINI_API_KEY && !GEMINI_PROXY_URL) headers['x-goog-api-key'] = GEMINI_API_KEY;
  return headers;
};
