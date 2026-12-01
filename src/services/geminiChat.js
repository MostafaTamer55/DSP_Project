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
// Primary model first, then fallbacks used when a model is overloaded or unavailable.
const MODELS = [
  ...new Set(
    [import.meta.env.VITE_GEMINI_MODEL, 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-flash-latest']
      .map((m) => (m || '').trim())
      .filter(Boolean),
  ),
];
const ATTEMPTS_PER_MODEL = 2;
const BASE_BACKOFF_MS = 1000;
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
          '## Course Slide Pages & Citations',
          [
            'Each student message may include <course_pages> with pages retrieved from the official lecture and section PDFs, each tagged with an id such as [lec03-p12] (lecture 3, page 12) or [sec05-p04] (section 5, page 4). Images of the top pages may also be attached in the same order; read them, especially handwritten section pages.',
            'Prefer these pages over general knowledge when they are relevant. Whenever you use a page, cite it inline by writing its id in double square brackets, exactly like [[lec03-p12]]. Only cite ids that were provided. Never invent page numbers.',
            'In the mandatory source section at the end, list the cited pages with the same [[id]] format next to the lecture/section name and page number. If no provided page is relevant, say the information is not on the provided slides and cite the knowledge base or the textbook instead.',
          ].join(' '),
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

/** Error carrying the HTTP status so callers can decide whether to retry. */
export class GeminiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = 'GeminiError';
    this.status = status;
  }

  /** Overloaded / rate limited / transient server errors: worth retrying or switching model. */
  get isTransient() {
    return this.status === 429 || this.status >= 500 || this.status === 0;
  }

  /** The model id is wrong or not available for this key: try the next model. */
  get isModelUnavailable() {
    return this.status === 404;
  }
}

const readError = async (res) => {
  let message = `HTTP ${res.status}`;
  try {
    const data = await res.json();
    message = data?.error?.message || message;
  } catch {
    // keep the HTTP status message
  }
  return new GeminiError(message, res.status);
};

const MAX_IMAGES = 3;

// The retrieved pages are attached to the newest user message only, so history stays small.
const buildPagesContext = (sources) =>
  [
    '<course_pages>',
    ...sources.map(
      (src) =>
        `[${src.id}] ${src.kind === 'lecture' ? 'Lecture' : 'Section'} ${String(src.num).padStart(2, '0')} - ${src.title} - page ${src.page}\n${src.text || '(image-only page, see attached image)'}`,
    ),
    '</course_pages>',
  ].join('\n\n');

const chunkText = (payload) => {
  const parts = payload?.candidates?.[0]?.content?.parts || [];
  return parts
    .filter((p) => typeof p.text === 'string' && !p.thought)
    .map((p) => p.text)
    .join('');
};

const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });
  });

// One streaming request to one model. Throws GeminiError on failure.
async function streamOnce(model, body, { onChunk, signal }) {
  const headers = { 'Content-Type': 'application/json' };
  if (API_KEY && !PROXY_URL) headers['x-goog-api-key'] = API_KEY;

  let res;
  try {
    res = await fetch(
      `${API_BASE}/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
      { method: 'POST', headers, signal, body },
    );
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new GeminiError(err.message || 'Network error', 0);
  }

  if (!res.ok || !res.body) throw await readError(res);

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
    if (payload.error) {
      throw new GeminiError(payload.error.message || 'Gemini error', payload.error.code || 500);
    }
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

/**
 * Streams a reply from Gemini, retrying transient errors (429/5xx) with exponential
 * backoff and falling back to the next model in MODELS when one stays unavailable.
 * @param {{role: 'user'|'model', text: string}[]} messages full conversation, last item is the new user message
 * @param {{onChunk: (text: string) => void, signal?: AbortSignal, sources?: object[], loadImage?: (id: string, signal?: AbortSignal) => Promise<string>}} options
 *   `sources` are retrieved slide pages to ground the answer; `loadImage` returns a page image as base64.
 * @returns {Promise<string>} the full reply text
 */
export async function streamGeminiReply(messages, { onChunk, signal, sources = [], loadImage }) {
  if (!isGeminiConfigured()) {
    throw new GeminiError('Gemini is not configured (set VITE_GEMINI_API_KEY or VITE_GEMINI_PROXY_URL).', 401);
  }

  const systemPrompt = await loadSystemPrompt();
  const contents = messages
    .filter((m) => m.text)
    .slice(-MAX_HISTORY_MESSAGES)
    .map((m) => ({ role: m.role, parts: [{ text: m.text }] }));

  const last = contents[contents.length - 1];
  if (sources.length && last?.role === 'user') {
    last.parts = [{ text: `${last.parts[0].text}\n\n${buildPagesContext(sources)}` }];
    if (loadImage) {
      const images = await Promise.all(
        sources.slice(0, MAX_IMAGES).map((src) => loadImage(src.id, signal).catch(() => null)),
      );
      images.forEach((data) => {
        if (data) last.parts.push({ inline_data: { mime_type: 'image/webp', data } });
      });
    }
  }

  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: systemPrompt }] },
    contents,
    generationConfig: { temperature: 0.4 },
  });

  let lastError = null;
  let delay = BASE_BACKOFF_MS;

  for (const model of MODELS) {
    for (let attempt = 1; attempt <= ATTEMPTS_PER_MODEL; attempt += 1) {
      let received = false;
      try {
        return await streamOnce(model, body, {
          signal,
          onChunk: (text) => {
            received = true;
            onChunk(text);
          },
        });
      } catch (err) {
        if (err.name === 'AbortError' || !(err instanceof GeminiError)) throw err;
        // A failure after text arrived can't be retried without duplicating the reply.
        if (received) throw err;
        lastError = err;
        if (err.isModelUnavailable) break; // next model
        if (!err.isTransient) throw err; // bad key, bad request, etc.
        if (attempt < ATTEMPTS_PER_MODEL) {
          await sleep(delay, signal);
          delay *= 2;
        }
      }
    }
  }

  throw lastError || new GeminiError('Gemini is unavailable', 503);
}
