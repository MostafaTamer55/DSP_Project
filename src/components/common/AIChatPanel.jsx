import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import './AIChatPanel.css';
import { Bot, ExternalLink, FileText, Loader2, RotateCcw, Send, Sparkles, Square, X } from 'lucide-react';
import { isGeminiConfigured, streamGeminiReply } from '../../services/geminiChat';
import {
  findRelevantPages,
  pageImageAsBase64,
  pageImageUrl,
  sourceLabel,
  sourceRoute,
} from '../../services/courseRetrieval';
import { useSubject } from '../../context/SubjectContext';

const STORAGE_KEY = 'dsp_ai_chat_history';

const SUGGESTIONS = [
  'اشرح الـ Linear Convolution مع مثال محلول',
  'What is the ROC of x[n] = (0.5)^n u[n]?',
  'ما الفرق بين DIT-FFT و DIF-FFT؟',
];

const loadHistory = () => {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(saved) ? saved.filter((m) => m && m.text) : [];
  } catch {
    return [];
  }
};

// Turns a Gemini/network error into a short Arabic message for students.
const friendlyError = (err) => {
  const status = err?.status ?? 0;
  const detail = err?.message || '';
  if (/not configured/i.test(detail)) {
    return { title: 'المساعد لسه مش متفعّل على السيرفر. محتاج إضافة مفتاح Gemini (GEMINI_API_KEYS) في إعدادات النشر.', detail: '', canRetry: false };
  }
  if (status === 429) {
    return { title: 'تم تجاوز عدد الطلبات المسموح به حالياً. استنى دقيقة وجرّب تاني.', detail, canRetry: true };
  }
  if (status >= 500 || /high demand|overloaded|unavailable/i.test(detail)) {
    return { title: 'المساعد عليه ضغط كبير دلوقتي. جرّب تاني بعد لحظات.', detail, canRetry: true };
  }
  if (status === 400 && /api key/i.test(detail)) {
    return { title: 'مفتاح Gemini غير صالح. راجع VITE_GEMINI_API_KEY.', detail, canRetry: false };
  }
  if (status === 401 || status === 403) {
    return { title: 'المفتاح مش مسموح له يستخدم Gemini API. راجع إعدادات المفتاح.', detail, canRetry: false };
  }
  if (status === 0) {
    return { title: 'تعذّر الاتصال بالمساعد. اتأكد من الإنترنت وجرّب تاني.', detail, canRetry: true };
  }
  return { title: 'حصلت مشكلة أثناء الرد. جرّب تاني.', detail, canRetry: true };
};

let nextId = Date.now();
const newId = () => String(nextId++);

// Page citations written by the model, e.g. [[lec03-p12]] (single brackets tolerated).
const CITE_RE = /\[\[?((?:lec|sec)\d{2}-p\d{2,3})\]?\]/g;

const parsePageId = (id) => {
  const m = /^(lec|sec)(\d{2})-p(\d{2,3})$/.exec(id);
  return m ? { id, kind: m[1] === 'lec' ? 'lecture' : 'section', num: Number(m[2]), page: Number(m[3]) } : null;
};

const citedPages = (text) => {
  const seen = new Map();
  for (const m of text.matchAll(CITE_RE)) {
    const page = parsePageId(m[1]);
    if (page && !seen.has(page.id)) seen.set(page.id, page);
  }
  return [...seen.values()];
};

const withCitationLinks = (text) =>
  text.replace(CITE_RE, (_, id) => {
    const page = parsePageId(id);
    return page ? ` [${sourceLabel(page)}](#cite-${id}) ` : _;
  });

const Markdown = ({ text, onCite }) => (
  <ReactMarkdown
    remarkPlugins={[remarkGfm, remarkMath]}
    rehypePlugins={[rehypeKatex]}
    components={{
      a: ({ href = '', children }) => {
        if (href.startsWith('#cite-')) {
          const page = parsePageId(href.slice(6));
          return (
            <button
              type="button"
              onClick={() => page && onCite(page)}
              className="ai-chat-cite"
            >
              <FileText className="w-3 h-3 shrink-0" />
              {children}
            </button>
          );
        }
        return (
          <a href={href} target="_blank" rel="noopener noreferrer">
            {children}
          </a>
        );
      },
    }}
  >
    {withCitationLinks(text)}
  </ReactMarkdown>
);

// Thumbnails of the slide pages a reply cites.
const SourceStrip = ({ pages, titles, onOpen }) => {
  if (!pages.length) return null;
  return (
    <div className="mt-2 pt-2 border-t border-[#EAF0F2] dark:border-[#3A5560]">
      <p className="text-[11px] font-semibold text-[#6B8089] mb-1.5" dir="rtl">
        من ملفات المحاضرات والسكاشن
      </p>
      <div className="flex gap-2 overflow-x-auto pb-1" dir="ltr">
        {pages.slice(0, 6).map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => onOpen(p)}
            className="group shrink-0 w-28 text-start cursor-pointer"
            title={titles[p.id] || sourceLabel(p)}
          >
            <img
              src={pageImageUrl(p.id)}
              alt={sourceLabel(p)}
              loading="lazy"
              onError={(e) => {
                e.currentTarget.closest('button').style.display = 'none';
              }}
              className="w-28 h-[4.5rem] object-cover object-top rounded-lg border border-[#D7E0E3] dark:border-[#3A5560] group-hover:border-[#9DBA45] transition-colors bg-white"
            />
            <span className="block mt-1 text-[10px] text-[#3A5560] dark:text-[#B5C2C7] truncate" dir="rtl">
              {sourceLabel(p)}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
};

const AIChatPanel = ({ onClose }) => {
  const [messages, setMessages] = useState(loadHistory);
  const [input, setInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [error, setError] = useState(null);
  const [isSearching, setIsSearching] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [viewer, setViewer] = useState(null);
  const viewerRef = useRef(null);
  const navigate = useNavigate();
  const { setSubject } = useSubject();
  const abortRef = useRef(null);
  const scrollRef = useRef(null);
  const inputRef = useRef(null);
  const configured = isGeminiConfigured();

  useEffect(() => {
    if (!isStreaming) {
      // Page texts are only needed for the request; keep stored history small.
      const slim = messages
        .filter((m) => m.text)
        .map((m) => (m.sources ? { ...m, sources: m.sources.map(({ text: _text, ...rest }) => rest) } : m));
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(slim));
    }
  }, [messages, isStreaming]);

  useEffect(() => {
    viewerRef.current = viewer;
  }, [viewer]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, isStreaming]);

  useEffect(() => {
    inputRef.current?.focus();
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      if (viewerRef.current) setViewer(null);
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      abortRef.current?.abort();
    };
  }, [onClose]);

  // Streams a reply for `history` (whose last item is the user's question).
  const runReply = async (history) => {
    const replyId = newId();
    setMessages([...history, { id: replyId, role: 'model', text: '' }]);
    setError(null);
    setIsStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;
    const updateReply = (replyText) =>
      setMessages((prev) => prev.map((m) => (m.id === replyId ? { ...m, text: replyText } : m)));

    try {
      setStatusMsg('');
      setIsSearching(true);
      const question = history[history.length - 1].text;
      const previousQuestion = [...history.slice(0, -1)].reverse().find((m) => m.role === 'user')?.text || '';
      const sources = await findRelevantPages(question, {
        signal: controller.signal,
        context: previousQuestion,
      });
      setIsSearching(false);
      setMessages((prev) => prev.map((m) => (m.id === replyId ? { ...m, sources } : m)));
      await streamGeminiReply(history, {
        onChunk: updateReply,
        onStatus: (kind) =>
          setStatusMsg(kind === 'busy' ? 'الموديل مشغول، بجرّب موديل تاني...' : 'بعيد المحاولة...'),
        signal: controller.signal,
        sources,
        loadImage: pageImageAsBase64,
      });
    } catch (err) {
      if (err.name !== 'AbortError') {
        setError(friendlyError(err));
      }
    } finally {
      // Drop the reply bubble if nothing arrived (error or immediate stop).
      setMessages((prev) => prev.filter((m) => m.id !== replyId || m.text));
      setIsSearching(false);
      setStatusMsg('');
      setIsStreaming(false);
      abortRef.current = null;
    }
  };

  const send = (raw) => {
    const text = raw.trim();
    if (!text || isStreaming || !configured) return;
    setInput('');
    runReply([...messages, { id: newId(), role: 'user', text }]);
  };

  // Re-ask the last unanswered question without adding it to the chat again.
  const retry = () => {
    if (isStreaming) return;
    const last = messages[messages.length - 1];
    if (last?.role === 'user') runReply(messages);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send(input);
    }
  };

  const clearChat = () => {
    abortRef.current?.abort();
    setMessages([]);
    setError(null);
    sessionStorage.removeItem(STORAGE_KEY);
  };

  const lastIsEmptyReply =
    isStreaming && messages.length > 0 && !messages[messages.length - 1].text;

  return (
    <section
      role="dialog"
      aria-label="DSP AI Tutor"
      className="fixed z-50 inset-x-2 top-16 bottom-24 sm:inset-auto sm:bottom-28 sm:right-6 sm:w-[420px] sm:h-[min(640px,calc(100vh-9rem))] flex flex-col overflow-hidden rounded-2xl bg-white dark:bg-[#0f242c] border border-[#D7E0E3] dark:border-[#3A5560] shadow-[0_20px_50px_rgba(21,49,60,0.25)] animate-fade-in"
    >
      {/* Header */}
      <header className="flex items-center gap-3 px-4 py-3 bg-gradient-to-tr from-[#15313C] to-[#204958] text-white">
        <div className="w-9 h-9 rounded-xl bg-[#CCEB74]/15 flex items-center justify-center">
          <Bot className="w-5 h-5 text-[#CCEB74]" />
        </div>
        <div className="flex-1 min-w-0">
          <h2 className="text-sm font-bold leading-tight">DSP AI Tutor</h2>
          <p className="text-[11px] text-[#CCEB74]/90 leading-tight" dir="rtl">
            المساعد الأكاديمي لمادة معالجة الإشارات
          </p>
        </div>
        <button
          type="button"
          onClick={clearChat}
          disabled={messages.length === 0}
          className="p-1.5 rounded-lg hover:bg-white/10 disabled:opacity-40 cursor-pointer disabled:cursor-default"
          title="محادثة جديدة / New chat"
        >
          <RotateCcw className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer"
          title="إغلاق / Close"
        >
          <X className="w-4 h-4" />
        </button>
      </header>

      {/* Messages */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-3 py-4 space-y-3 bg-[#F5F8F9] dark:bg-[#0b1c22]">
        {!configured && (
          <div dir="rtl" className="rounded-xl border border-[#F2A93B]/40 bg-[#FEF6EB] p-3 text-xs text-[#3A5560] leading-relaxed">
            المساعد غير مُفعّل بعد. أضف <code dir="ltr">VITE_GEMINI_API_KEY</code> في ملف
            <code dir="ltr"> .env.local </code>ثم أعد تشغيل الخادم.
          </div>
        )}

        {configured && messages.length === 0 && (
          <div className="text-center pt-4">
            <Sparkles className="w-8 h-8 mx-auto text-[#9DBA45] mb-2" />
            <p className="text-sm font-semibold text-[#15313C] dark:text-white" dir="rtl">
              أهلاً! اسألني عن أي جزء في المنهج
            </p>
            <p className="text-xs text-[#6B8089] mb-4">Ask in Arabic or English</p>
            <div className="flex flex-col gap-2">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  dir="auto"
                  onClick={() => send(s)}
                  className="text-xs text-start px-3 py-2 rounded-xl bg-white dark:bg-[#15313C] border border-[#D7E0E3] dark:border-[#3A5560] text-[#3A5560] dark:text-[#D7E0E3] hover:border-[#CCEB74] hover:bg-[#F1FBD2] dark:hover:bg-[#204958] transition-colors cursor-pointer"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m) =>
          m.role === 'user' ? (
            <div key={m.id} className="flex justify-end">
              <div
                dir="auto"
                className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-ee-sm bg-[#15313C] text-white px-3.5 py-2 text-sm"
              >
                {m.text}
              </div>
            </div>
          ) : (
            m.text && (
              <div key={m.id} className="flex justify-start">
                <div
                  dir="auto"
                  className="ai-chat-md max-w-[92%] break-words rounded-2xl rounded-es-sm bg-white dark:bg-[#15313C] border border-[#EAF0F2] dark:border-[#3A5560] text-[#15313C] dark:text-[#EAF0F2] px-3.5 py-2.5 text-sm shadow-subtle"
                >
                  <Markdown text={m.text} onCite={setViewer} />
                  {!(isStreaming && m === messages[messages.length - 1]) && (
                    <SourceStrip
                      pages={citedPages(m.text)}
                      titles={Object.fromEntries((m.sources || []).map((src) => [src.id, src.title]))}
                      onOpen={setViewer}
                    />
                  )}
                </div>
              </div>
            )
          ),
        )}

        {lastIsEmptyReply && (
          <div className="flex items-center gap-2 text-xs text-[#6B8089] px-1" dir="rtl">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>{isSearching ? 'بدوّر في المحاضرات والسكاشن...' : statusMsg || 'جارٍ التفكير...'}</span>
          </div>
        )}

        {error && (
          <div dir="rtl" className="rounded-xl border border-[#E5484D]/30 bg-[#FCEDED] p-3 text-xs text-[#B4282D] space-y-2">
            <p className="font-semibold leading-relaxed">{error.title}</p>
            {error.detail && (
              <p dir="auto" className="text-[11px] text-[#B4282D]/75 break-words">
                {error.detail}
              </p>
            )}
            {error.canRetry && messages[messages.length - 1]?.role === 'user' && (
              <button
                type="button"
                onClick={retry}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#15313C] text-white text-xs font-semibold hover:bg-[#204958] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                إعادة المحاولة
              </button>
            )}
          </div>
        )}
      </div>

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
        className="flex items-end gap-2 p-3 border-t border-[#EAF0F2] dark:border-[#3A5560] bg-white dark:bg-[#0f242c]"
      >
        <textarea
          ref={inputRef}
          dir="auto"
          rows={1}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={!configured}
          placeholder="اكتب سؤالك... / Type your question"
          className="flex-1 resize-none max-h-32 min-h-[40px] rounded-xl border border-[#D7E0E3] dark:border-[#3A5560] bg-[#F5F8F9] dark:bg-[#15313C] text-[#15313C] dark:text-white px-3 py-2 text-sm placeholder:text-[#6B8089] focus:outline-none focus:ring-2 focus:ring-[#CCEB74] disabled:opacity-60"
        />
        {isStreaming ? (
          <button
            type="button"
            onClick={() => abortRef.current?.abort()}
            className="h-10 w-10 shrink-0 flex items-center justify-center rounded-xl bg-[#E5484D] text-white hover:opacity-90 cursor-pointer"
            title="إيقاف / Stop"
          >
            <Square className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="submit"
            disabled={!input.trim() || !configured}
            className="h-10 w-10 shrink-0 flex items-center justify-center rounded-xl bg-[#CCEB74] text-[#15313C] hover:brightness-95 disabled:opacity-40 cursor-pointer disabled:cursor-default"
            title="إرسال / Send"
          >
            <Send className="w-4 h-4 rtl:-scale-x-100" />
          </button>
        )}
      </form>

      {viewer && (
        <div
          className="absolute inset-0 z-10 flex flex-col bg-[#0b1c22]/95 text-white"
          onClick={() => setViewer(null)}
        >
          <div className="flex items-center gap-2 px-4 py-3" dir="rtl" onClick={(e) => e.stopPropagation()}>
            <FileText className="w-4 h-4 text-[#CCEB74] shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-bold">{sourceLabel(viewer)}</p>
              {(() => {
                const title = messages.flatMap((m) => m.sources || []).find((src) => src.id === viewer.id)?.title;
                return title ? (
                  <p className="text-[11px] text-[#B5C2C7] truncate" dir="ltr">
                    {title}
                  </p>
                ) : null;
              })()}
            </div>
            <button
              type="button"
              onClick={() => setViewer(null)}
              className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer"
              title="إغلاق / Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex-1 overflow-auto px-3" onClick={(e) => e.stopPropagation()}>
            <img
              src={pageImageUrl(viewer.id)}
              alt={sourceLabel(viewer)}
              className="w-full rounded-lg bg-white"
            />
          </div>
          <div className="flex gap-2 p-3" dir="rtl" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => {
                setSubject('DSP');
                navigate(sourceRoute(viewer));
                setViewer(null);
              }}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#CCEB74] text-[#15313C] text-xs font-bold hover:brightness-95 cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              افتح {viewer.kind === 'lecture' ? 'المحاضرة' : 'السكشن'} في المنصة
            </button>
            <a
              href={pageImageUrl(viewer.id)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-white/20 text-xs hover:bg-white/10"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              تكبير
            </a>
          </div>
        </div>
      )}
    </section>
  );
};

export default AIChatPanel;
