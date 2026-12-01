// Gemini chat client for the in-platform AI study assistant.
//
// The tutor's system prompt and course knowledge base live in
// public/gemini-material/ so the content team can edit them without touching code.
//
// Where requests go (direct with a dev key, or through the production proxy) is decided in
// geminiConfig.js.

import { GEMINI_API_BASE, geminiHeaders, isGeminiConfigured } from './geminiConfig';

export { isGeminiConfigured };

// Primary model first, then fallbacks. Fast "lite" models come first: on this account the
// gemini-2.5 models return 404, and the bigger flash models think for a long time before the first
// token (gemini-3.8-flash can exceed the server's 60 s proxy timeout).
const MODELS = [
  ...new Set(
    [
      import.meta.env.VITE_GEMINI_MODEL,
      'gemini-3.5-flash-lite',
      'gemini-flash-lite-latest',
      'gemini-flash-latest',
      'gemini-3.8-flash',
    ]
      .map((m) => (m || '').trim())
      .filter(Boolean),
  ),
];
// Give up on a model if it hasn't started answering within this time, and try the next one.
const FIRST_CHUNK_TIMEOUT_MS = 25000;
const RETRY_DELAY_MS = 700;
// A model that answered "high demand" or quota-exceeded is tried last for this long.
const BUSY_COOLDOWN_MS = 60000;

// Remembered for the browser session: models that don't exist for this key (404), and models
// that were recently busy, so later questions don't waste time on them.
const unavailableModels = new Set();
const busyUntil = new Map();

const modelOrder = () => {
  const now = Date.now();
  const usable = MODELS.filter((m) => !unavailableModels.has(m));
  const ready = usable.filter((m) => (busyUntil.get(m) || 0) <= now);
  const busy = usable.filter((m) => (busyUntil.get(m) || 0) > now);
  return [...ready, ...busy];
};

const MATERIAL_BASE = `${import.meta.env.BASE_URL}gemini-material/`;
const INSTRUCTIONS_FILE = 'GEMINI_GEM_SYSTEM_INSTRUCTIONS.md';
const KNOWLEDGE_FILE = 'DSP_Course_Gemini_Knowledge_Base.md';

// Only the most recent turns are sent, to keep requests small.
const MAX_HISTORY_MESSAGES = 20;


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
            'Ids starting with "sec" are sections (سكشن) and ids starting with "lec" are lectures (محاضرة). When the student asks for sections, cite only sec pages; when they ask for lectures, cite only lec pages; if no page of that kind was provided, say so plainly instead of citing the other kind.',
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
    if (/not configured/i.test(this.message)) return false;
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

const MAX_IMAGES = 2;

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
  const headers = geminiHeaders();

  // Own controller so a model that is slow to start can be abandoned without stopping the chat.
  const controller = new AbortController();
  const onUserAbort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  signal?.addEventListener('abort', onUserAbort, { once: true });
  let timedOut = false;
  let timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, FIRST_CHUNK_TIMEOUT_MS);
  const clearTimer = () => {
    clearTimeout(timer);
    timer = null;
  };
  const rethrow = (err) => {
    if (err.name === 'AbortError' && timedOut && !signal?.aborted) {
      throw new GeminiError(`${model} took too long to respond`, 504);
    }
    if (err.name === 'AbortError' || err instanceof GeminiError) throw err;
    throw new GeminiError(err.message || 'Network error', 0);
  };

  try {
    return await readStream();
  } catch (err) {
    return rethrow(err);
  } finally {
    clearTimer();
    signal?.removeEventListener('abort', onUserAbort);
  }

  async function readStream() {
  const res = await fetch(
    `${GEMINI_API_BASE}/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
    { method: 'POST', headers, signal: controller.signal, body },
  );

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
      if (timer) clearTimer(); // answering: no time limit for the rest of the stream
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
}

/**
 * Streams a reply from Gemini. A model that is busy (429/503), missing (404) or slow to start
 * (no text within FIRST_CHUNK_TIMEOUT_MS) is skipped in favour of the next one in MODELS.
 * `onStatus('busy' | 'retry')` reports when the chat is switching models or retrying.
 * @param {{role: 'user'|'model', text: string}[]} messages full conversation, last item is the new user message
 * @param {{onChunk: (text: string) => void, signal?: AbortSignal, sources?: object[], loadImage?: (id: string, signal?: AbortSignal) => Promise<string>}} options
 *   `sources` are retrieved slide pages to ground the answer; `loadImage` returns a page image as base64.
 * @returns {Promise<string>} the full reply text
 */
export async function streamGeminiReply(messages, { onChunk, onStatus, signal, sources = [], loadImage }) {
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
  const models = modelOrder();
  if (!models.length) models.push(...MODELS); // everything 404'd earlier: try again

  for (let mi = 0; mi < models.length; mi += 1) {
    const model = models[mi];
    const hasNext = mi < models.length - 1;
    // One quick retry for network errors / gateway timeouts; busy or missing models move on at once.
    for (let attempt = 1; attempt <= 2; attempt += 1) {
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
        if (err.isModelUnavailable) {
          unavailableModels.add(model);
          break;
        }
        if (!err.isTransient) throw err; // bad key, bad request, etc.
        const busy = err.status === 429 || err.status === 503 || err.status === 504;
        if (busy) busyUntil.set(model, Date.now() + BUSY_COOLDOWN_MS);
        if (busy || attempt === 2) {
          if (hasNext) onStatus?.('busy');
          break;
        }
        onStatus?.('retry');
        await sleep(RETRY_DELAY_MS, signal);
      }
    }
  }

  throw lastError || new GeminiError('Gemini is unavailable', 503);
}
