// Gemini chat client for the in-platform AI study assistant.
//
// The tutor's system prompt and course knowledge base live in
// public/gemini-material/ so the content team can edit them without touching code.
//
// SECURITY NOTE: any VITE_* variable is embedded in the client bundle, so a key set in
// VITE_GEMINI_API_KEY is visible to anyone who opens the site. For production, set
// VITE_GEMINI_PROXY_URL to a small server-side proxy that adds the key itself, and leave
// VITE_GEMINI_API_KEY empty.

const API_KEY = import.meta.env.VITE_GEMINI_API_KEY || '';
const PROXY_URL = (import.meta.env.VITE_GEMINI_PROXY_URL || '').replace(/\/+$/, '');
const MODEL = import.meta.env.VITE_GEMINI_MODEL || 'gemini-flash-latest';
const API_BASE = PROXY_URL || 'https://generativelanguage.googleapis.com';

const MATERIAL_BASE = `${import.meta.env.BASE_URL}gemini-material/`;
const INSTRUCTIONS_FILE = 'GEMINI_GEM_SYSTEM_INSTRUCTIONS.md';
const KNOWLEDGE_FILE = 'DSP_Course_Gemini_Knowledge_Base.md';

// Only the most recent turns are sent, to keep requests small.
const MAX_HISTORY_MESSAGES = 20;

export const isGeminiConfigured = () => Boolean(API_KEY || PROXY_URL);

let systemPromptPromise = null;

const fetchText = async (file) => {
  const res = await fetch(`${MATERIAL_BASE}${file}`);
  if (!res.ok) throw new Error(`Could not load ${file} (HTTP ${res.status})`);
  return res.text();
};

// The instructions file wraps the actual prompt in a ```text fenced block meant for
// copy-pasting into the Gem editor; use only that block when it is present.
const extractInstructions = (markdown) => {
  const match = markdown.match(/```text\s*\n([\s\S]*?)\n```/);
  return (match ? match[1] : markdown).trim();
};

const loadSystemPrompt = () => {
  if (!systemPromptPromise) {
    systemPromptPromise = Promise.all([fetchText(INSTRUCTIONS_FILE), fetchText(KNOWLEDGE_FILE)])
      .then(([instructions, knowledge]) =>
        [
          extractInstructions(instructions),
          '## Course Knowledge Base',
          'Base your answers on the following course material first. When it does not cover a question, say so and answer from the standard references.',
          '<knowledge_base>',
          knowledge.trim(),
          '</knowledge_base>',
          '## Formatting',
          'Reply in Markdown. Write math with LaTeX: $...$ inline and $$...$$ for display equations. Reply in the language the student writes in (Arabic or English).',
        ].join('\n\n'),
      )
      .catch((err) => {
        systemPromptPromise = null; // allow a retry on the next message
        throw err;
      });
  }
  return systemPromptPromise;
};

const readErrorMessage = async (res) => {
  try {
    const data = await res.json();
    return data?.error?.message || `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
};

const chunkText = (payload) => {
  const parts = payload?.candidates?.[0]?.content?.parts || [];
  return parts
    .filter((p) => typeof p.text === 'string' && !p.thought)
    .map((p) => p.text)
    .join('');
};

/**
 * Streams a reply from Gemini.
 * @param {{role: 'user'|'model', text: string}[]} messages full conversation, last item is the new user message
 * @param {{onChunk: (text: string) => void, signal?: AbortSignal}} options
 * @returns {Promise<string>} the full reply text
 */
export async function streamGeminiReply(messages, { onChunk, signal }) {
  if (!isGeminiConfigured()) {
    throw new Error('Gemini is not configured (set VITE_GEMINI_API_KEY or VITE_GEMINI_PROXY_URL).');
  }

  const systemPrompt = await loadSystemPrompt();
  const contents = messages
    .filter((m) => m.text)
    .slice(-MAX_HISTORY_MESSAGES)
    .map((m) => ({ role: m.role, parts: [{ text: m.text }] }));

  const headers = { 'Content-Type': 'application/json' };
  if (API_KEY && !PROXY_URL) headers['x-goog-api-key'] = API_KEY;

  const res = await fetch(
    `${API_BASE}/v1beta/models/${encodeURIComponent(MODEL)}:streamGenerateContent?alt=sse`,
    {
      method: 'POST',
      headers,
      signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: { temperature: 0.4 },
      }),
    },
  );

  if (!res.ok || !res.body) {
    throw new Error(await readErrorMessage(res));
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let full = '';

  const handleLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const data = trimmed.slice(5).trim();
    if (!data || data === '[DONE]') return;
    let payload;
    try {
      payload = JSON.parse(data);
    } catch {
      return;
    }
    if (payload.error) throw new Error(payload.error.message || 'Gemini error');
    const text = chunkText(payload);
    if (text) {
      full += text;
      onChunk(full);
    }
  };

  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    lines.forEach(handleLine);
  }
  buffer += decoder.decode();
  if (buffer) handleLine(buffer);

  return full;
}
