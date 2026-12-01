// Finds the lecture/section slide pages most relevant to a student's question.
//
// The index (public/course-index/index.json) is built by scripts/build_course_index.py and holds
// the text of every slide page, plus (optionally) an AI transcription of image-only pages and a
// multilingual embedding per page. Retrieval is hybrid:
//   * BM25 keyword search, with a small Arabic -> English glossary because the slides are English;
//   * cosine similarity against the query's Gemini embedding, when the index has embeddings.
// If the embedding call fails, keyword search alone is used.

import { GEMINI_API_BASE, geminiHeaders, isGeminiConfigured } from './geminiConfig';

const INDEX_URL = `${import.meta.env.BASE_URL}course-index/index.json`;
const PAGE_IMAGE_BASE = `${import.meta.env.BASE_URL}course-index/pages/`;


// Arabic course terms -> English words that appear on the slides.
const GLOSSARY = [
  [['التفاف', 'الالتفاف', 'كونفولوشن', 'كونفلوشن'], 'convolution'],
  [['تحويل زد', 'زد', 'z تحويل'], 'z-transform z transform'],
  [['نطاق التقارب', 'منطقة التقارب'], 'roc region convergence'],
  [['فورييه', 'فوريير', 'فورير'], 'fourier dtft dft'],
  [['تحويل فورييه السريع', 'السريع'], 'fft fast fourier'],
  [['استجابة النبضة', 'استجابة نبضية', 'النبضة'], 'impulse response h[n]'],
  [['استجابة ترددية', 'الاستجابة الترددية', 'التردد'], 'frequency response'],
  [['معادلة الفروق', 'معادلات الفروق', 'الفروق'], 'difference equation'],
  [['دالة التحويل', 'دالة النقل'], 'transfer function h(z)'],
  [['الاستقرار', 'استقرار', 'مستقر'], 'stability stable bibo'],
  [['السببية', 'سببي', 'سببية'], 'causal causality'],
  [['الخطية', 'خطي', 'خطية'], 'linear linearity'],
  [['ثبات الزمن', 'ثابت زمنيا', 'عدم التغير مع الزمن'], 'time invariant'],
  [['أخذ العينات', 'اخذ العينات', 'التعيين', 'معدل العينات'], 'sampling nyquist'],
  [['التكميم', 'تكميم'], 'quantization'],
  [['الإشارة', 'إشارة', 'اشارة', 'الاشارة', 'إشارات'], 'signal'],
  [['النظام', 'نظام', 'أنظمة'], 'system'],
  [['دوري', 'دورية', 'الدورية'], 'periodic period'],
  [['الطاقة', 'طاقة', 'القدرة'], 'energy power'],
  [['زوجي', 'فردي', 'زوجية', 'فردية'], 'even odd'],
  [['الأقطاب', 'أقطاب', 'الأصفار', 'أصفار'], 'poles zeros'],
  [['الكسور الجزئية', 'كسور جزئية'], 'partial fraction inverse'],
  [['العكسي', 'معكوس'], 'inverse'],
  [['المرشح', 'مرشح', 'فلتر', 'الفلتر'], 'filter'],
  [['هياكل', 'الهياكل', 'تركيب'], 'structure direct form cascade parallel'],
  [['الفراشة', 'فراشة'], 'butterfly'],
  [['الإزاحة', 'ازاحة', 'إزاحة'], 'shift shifting'],
  [['لابلاس'], 'laplace'],
  [['نايكويست', 'نيكويست'], 'nyquist sampling'],
  [['الدائري', 'دائري', 'دائرية'], 'circular'],
  [['خطوة', 'الدرجة', 'استجابة الخطوة'], 'step response u[n]'],
];

const STOPWORDS = new Set(
  [
    'the a an of and or to in is are for on with by be as at it this that what how why which from',
    'show me give images image pictures page pages',
    'ما هو هي في من على عن الي و او هل ازاي ليه ايه اشرح شرح عايز عاوز يعني مع ده دي طب',
    'هات هاتلي صور صوره الصور الصوره ممكن ابعت ابعتلي وريني اعرض اديني منين فين اذاكر',
  ]
    .join(' ')
    .split(' '), // already in normalizeArabic form (ا for أ/إ, ي for ى, ه for ة)
);

const normalizeArabic = (s) =>
  s
    .replace(/[ً-ْـ]/g, '') // diacritics, tatweel
    .replace(/[إأآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه');

const tokenize = (text) =>
  normalizeArabic(text.toLowerCase())
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));

const expandQuery = (query) => {
  const norm = normalizeArabic(query.toLowerCase());
  const extra = GLOSSARY.filter(([ar]) => ar.some((w) => norm.includes(normalizeArabic(w)))).map(([, en]) => en);
  return [query, ...extra].join(' ');
};

// Words that say which kind of file the student wants (already passed through normalizeArabic).
const SECTION_WORDS = new Set(
  'سكشن سكاشن السكشن السكاشن سيكشن سيكشنات السيكشن سكشنات section sections sec recitation recitations تمارين التمارين مسائل المسائل الشيت شيت'.split(' '),
);
const LECTURE_WORDS = new Set(
  'محاضره محاضرات المحاضره المحاضرات lecture lectures lec slides سلايدز السلايدز'.split(' '),
);

/** 'section' | 'lecture' | null: which kind of file the question asks for. */
export const requestedKind = (query) => {
  const words = normalizeArabic(query.toLowerCase()).split(/[^\p{L}\p{N}]+/u);
  const sec = words.some((w) => SECTION_WORDS.has(w) || /^(ال)?سكا?شن/.test(w));
  const lec = words.some((w) => LECTURE_WORDS.has(w) || /^(ال)?محاضر/.test(w));
  if (sec && !lec) return 'section';
  if (lec && !sec) return 'lecture';
  return null;
};

const isIntentWord = (t) => SECTION_WORDS.has(t) || LECTURE_WORDS.has(t) || /^(ال)?(سكا?شن|محاضر)/.test(t);

// Reads "lecture 3", "lec 3", "محاضرة 3", "سكشن 5" so explicit references boost that file.
const explicitRefs = (query) => {
  const norm = normalizeArabic(query.toLowerCase());
  const refs = [];
  const re = /(lecture|lec|محاضره|المحاضره|section|sec|سكشن|السكشن|سيكشن)\s*0?(\d{1,2})/gu;
  for (const m of norm.matchAll(re)) {
    const kind = /lec|محاضر/.test(m[1]) ? 'lecture' : 'section';
    refs.push({ kind, num: Number(m[2]) });
  }
  return refs;
};

let indexPromise = null;

const decodeEmbedding = (b64) => {
  const bin = atob(b64);
  const v = new Float32Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    const byte = bin.charCodeAt(i);
    v[i] = (byte > 127 ? byte - 256 : byte) / 127;
  }
  return v;
};

const buildIndex = (data) => {
  const pages = data.pages.map((p) => {
    const tokens = tokenize(`${p.title} ${p.text || ''} ${p.caption || ''}`);
    const tf = new Map();
    tokens.forEach((t) => tf.set(t, (tf.get(t) || 0) + 1));
    return { ...p, tf, len: tokens.length, vec: p.emb ? decodeEmbedding(p.emb) : null };
  });
  const df = new Map();
  pages.forEach((p) => p.tf.forEach((_, t) => df.set(t, (df.get(t) || 0) + 1)));
  const avgLen = pages.reduce((s, p) => s + p.len, 0) / Math.max(pages.length, 1);
  return { pages, df, avgLen, embedding: data.embedding };
};

export const loadCourseIndex = () => {
  if (!indexPromise) {
    indexPromise = fetch(INDEX_URL)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then(buildIndex)
      .catch((err) => {
        indexPromise = null;
        throw err;
      });
  }
  return indexPromise;
};

const bm25 = (index, queryTokens) => {
  const k1 = 1.2;
  const b = 0.75;
  const n = index.pages.length;
  const terms = [...new Set(queryTokens)];
  return index.pages.map((p) => {
    let score = 0;
    terms.forEach((t) => {
      const f = p.tf.get(t);
      if (!f) return;
      const df = index.df.get(t) || 0;
      const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * p.len) / index.avgLen)));
    });
    return score;
  });
};

const embedQuery = async (text, { model, dims }, signal) => {
  const headers = geminiHeaders();
  const res = await fetch(`${GEMINI_API_BASE}/v1beta/models/${model}:embedContent`, {
    method: 'POST',
    headers,
    signal,
    body: JSON.stringify({
      content: { parts: [{ text }] },
      taskType: 'RETRIEVAL_QUERY',
      outputDimensionality: dims,
    }),
  });
  if (!res.ok) throw new Error(`embed HTTP ${res.status}`);
  const values = (await res.json())?.embedding?.values;
  if (!values) throw new Error('embed: no values');
  const norm = Math.hypot(...values) || 1;
  return values.map((v) => v / norm);
};

const scaleToUnit = (arr) => {
  const max = Math.max(...arr);
  return max > 0 ? arr.map((x) => x / max) : arr.map(() => 0);
};

/**
 * Returns up to `limit` relevant pages for the question (most relevant first).
 * Never throws: on any failure it returns [] so the chat still works without sources.
 */
export async function findRelevantPages(query, { limit = 6, signal, context = '' } = {}) {
  try {
    const index = await loadCourseIndex();
    const kind = requestedKind(query);
    // A follow-up like "هات صور من السكاشن" has no topic of its own: borrow the previous question's.
    let topicTokens = tokenize(expandQuery(query)).filter((t) => !isIntentWord(t));
    let searchText = query;
    if (topicTokens.length < 2 && context) {
      searchText = `${context}\n${query}`;
      topicTokens = tokenize(expandQuery(searchText)).filter((t) => !isIntentWord(t));
    }
    const keyword = bm25(index, topicTokens);

    let semantic = null;
    if (index.embedding && isGeminiConfigured()) {
      try {
        const q = await embedQuery(searchText, index.embedding, signal);
        semantic = index.pages.map((p) => {
          if (!p.vec) return 0;
          let dot = 0;
          for (let i = 0; i < q.length; i += 1) dot += q[i] * p.vec[i];
          return dot;
        });
      } catch (err) {
        if (err.name === 'AbortError') throw err;
        semantic = null; // fall back to keyword search
      }
    }

    const kw = scaleToUnit(keyword);
    const refs = explicitRefs(query);
    const scored = index.pages.map((p, i) => {
      let score = semantic ? 0.65 * Math.max(semantic[i], 0) + 0.35 * kw[i] : kw[i];
      if (refs.some((r) => r.kind === p.kind && r.num === p.num)) score += 0.3;
      return { page: p, score, keyword: keyword[i], semantic: semantic ? semantic[i] : null };
    });

    // When the student asks for sections (or lectures), search only that kind of file.
    const ofKind = kind ? scored.filter((s) => s.page.kind === kind) : scored;
    const relevant = ofKind.filter((s) =>
      semantic ? s.semantic > 0.45 || s.keyword > 0 : s.keyword > 0,
    );
    relevant.sort((a, b) => b.score - a.score);

    // Without a requested kind, make sure section pages aren't crowded out by lecture slides
    // (most section pages are handwritten scans with little text, so they score lower).
    if (!kind) {
      const topSections = relevant.filter((s) => s.page.kind === 'section').slice(0, 2);
      const head = relevant.slice(0, limit);
      topSections.forEach((s) => {
        if (!head.includes(s)) relevant.splice(Math.max(limit - 2, 0), 0, s);
      });
    }

    // Prefer variety: at most 3 pages from the same file.
    const perFile = new Map();
    const picked = [];
    const seen = new Set();
    for (const s of relevant) {
      if (seen.has(s.page.id)) continue;
      seen.add(s.page.id);
      const fileKey = `${s.page.kind}${s.page.num}`;
      const count = perFile.get(fileKey) || 0;
      if (count >= 3) continue;
      perFile.set(fileKey, count + 1);
      picked.push(toSource(s.page));
      if (picked.length >= limit) break;
    }
    return picked;
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return [];
  }
}

/** Plain, serialisable description of a page (stored with chat messages). */
export const toSource = (p) => ({
  id: p.id,
  kind: p.kind,
  num: p.num,
  page: p.page,
  title: p.title,
  text: [p.text, p.caption].filter(Boolean).join('\n'),
});

export const pageImageUrl = (id) => `${PAGE_IMAGE_BASE}${id}.webp`;

export const sourceLabel = (s, lang = 'ar') => {
  const n = String(s.num).padStart(2, '0');
  if (lang === 'en') return `${s.kind === 'lecture' ? 'Lecture' : 'Section'} ${n}, p. ${s.page}`;
  return `${s.kind === 'lecture' ? 'محاضرة' : 'سكشن'} ${n} · صفحة ${s.page}`;
};

/** Platform route of the lecture/section PDF viewer for a page. */
export const sourceRoute = (s) => `/${s.kind === 'lecture' ? 'lectures' : 'sections'}/${s.num}/pdf`;

/** Fetches a page image as base64 so Gemini can read handwritten/visual slides. */
export async function pageImageAsBase64(id, signal) {
  const res = await fetch(pageImageUrl(id), { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) {
    bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}
