import React, { useEffect, useState } from 'react';
import { Check, Copy, MessageSquare, Send } from 'lucide-react';
import type { ChatMessage, ServerTask, ServerTaskType } from '../types';
import { getLocalChatMessages, saveLocalChatMessages } from '../lib/idb';
import { VoiceMicButton } from './VoiceInputTools';

interface ResultChatProps {
  contextType: 'refutation' | 'draft';
  currentResult: string;
  facts: string;
  caseId?: string;
  onApplyEditedResult: (updatedText: string, editSummary: string) => void;
  startTask: (params: {
    type: ServerTaskType;
    title: string;
    caseId?: string;
    payload: Record<string, unknown>;
  }) => Promise<ServerTask>;
}

export const ResultChat: React.FC<ResultChatProps> = ({
  contextType,
  currentResult,
  facts,
  caseId,
  onApplyEditedResult,
  startTask,
}) => {
  const storageKey = `amin_result_chat_${contextType}_${String(caseId || 'general').replace(/[^a-zA-Z0-9_-]/g, '_')}`;
  const [mode, setMode] = useState<'edit' | 'qa' | 'extract'>('edit');
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadedStorageKey, setLoadedStorageKey] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    setLoadedStorageKey(null);
    setMessages([]);
    void getLocalChatMessages(storageKey)
      .then((saved) => {
        if (!active) return;
        setMessages(saved);
        setLoadedStorageKey(storageKey);
      })
      .catch((storageError) => {
        console.warn('تعذر استعادة سجل الشات القانوني:', storageError);
        if (active) setLoadedStorageKey(storageKey);
      });
    return () => { active = false; };
  }, [storageKey]);

  useEffect(() => {
    if (loadedStorageKey !== storageKey) return;
    void saveLocalChatMessages(storageKey, messages).catch((storageError) => {
      console.warn('تعذر حفظ سجل الشات القانوني:', storageError);
    });
  }, [loadedStorageKey, messages, storageKey]);

  const [sending, setSending] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (loadedStorageKey === storageKey) return;
    let restored: ChatMessage[] = [];
    try {
      const saved = window.localStorage.getItem(storageKey);
      const parsed = saved ? JSON.parse(saved) : [];
      if (Array.isArray(parsed)) {
        restored = parsed.filter((message: any) =>
          message && (message.role === 'user' || message.role === 'assistant') &&
          typeof message.text === 'string' && typeof message.id === 'string'
        );
      }
    } catch {}
    setMessages(restored);
    setLoadedStorageKey(storageKey);
  }, [loadedStorageKey, storageKey]);

  useEffect(() => {
    if (loadedStorageKey !== storageKey) return;
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(messages));
    } catch (storageError) {
      console.warn('تعذر حفظ سجل الشات القانوني محلياً:', storageError);
    }
  }, [loadedStorageKey, messages, storageKey]);

  if (!currentResult.trim()) return null;

  const modeHints: Record<'edit' | 'qa' | 'extract', string> = {
    edit: 'مثال: عدّل الفقرة الثالثة لتكون أشد وضوحاً في الدفع بعدم القبول، وتُطبق مباشرة على النتيجة.',
    qa: 'مثال: ما هي الثغرة الإجرائية الأهم في هذه القضية؟ أو اشرح سند هذا الدفع.',
    extract: 'مثال: استخرج فقط جزء الطلبات الختامية، أو استخرج قائمة الدفوع.',
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const promptText = input.trim();
    if (!promptText || sending || loadedStorageKey !== storageKey) return;

    setError(null);
    const userMsg: ChatMessage = {
      id: `msg_${Date.now()}_u`,
      role: 'user',
      mode,
      text: promptText,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setSending(true);

    try {
      const task = await startTask({
        type: 'chat_action',
        title:
          mode === 'edit'
            ? 'تعديل النتيجة عبر الشات'
            : mode === 'extract'
              ? 'استخراج جزء من النتيجة'
              : 'إجابة استفسار قانوني',
        caseId,
        payload: {
          actionMode: mode,
          contextType,
          currentResult,
          userMessage: promptText,
          facts,
        },
      });

      if (task.status === 'failed') {
        throw new Error(task.error || 'تعذر تنفيذ طلب الشات');
      }

      const res = (task.result || {}) as {
        actionMode?: string;
        updatedText?: string;
        reply?: string;
      };

      if (mode === 'edit' && res.updatedText) {
        onApplyEditedResult(res.updatedText, res.reply || 'تم تطبيق التعديل');
      }

      const assistantMsg: ChatMessage = {
        id: `msg_${Date.now()}_a`,
        role: 'assistant',
        mode,
        text: res.reply || 'تم التنفيذ.',
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الاتصال بالخادم');
    } finally {
      setSending(false);
    }
  };

  const handleCopy = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
  };

  return (
    <section className="mt-6 bg-white border border-[#E2E8F0] rounded-xl p-4 sm:p-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-[#E2E8F0]">
        <div className="flex items-center gap-2">
          <MessageSquare className="w-5 h-5 text-[#0F2942]" />
          <div>
            <h3 className="text-sm font-bold text-[#0F172A]">
              الشات التفاعلي على النتيجة
            </h3>
            <p className="text-xs text-[#64748B]">
              تعديل مباشر على النتيجة · أسئلة حول القضية · استخراج جزء محدد
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg overflow-x-auto">
          <button
            type="button"
            onClick={() => setMode('edit')}
            className={`min-h-[36px] px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              mode === 'edit'
                ? 'bg-white text-[#0F2942] shadow-sm'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            تعديل مباشر على النتيجة
          </button>
          <button
            type="button"
            onClick={() => setMode('qa')}
            className={`min-h-[36px] px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              mode === 'qa'
                ? 'bg-white text-[#0F2942] shadow-sm'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            سؤال عن النتيجة
          </button>
          <button
            type="button"
            onClick={() => setMode('extract')}
            className={`min-h-[36px] px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              mode === 'extract'
                ? 'bg-white text-[#0F2942] shadow-sm'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            استخراج جزء معين
          </button>
        </div>
      </div>

      {messages.length > 0 && (
        <div className="mt-4 space-y-3 max-h-[360px] overflow-y-auto pl-1">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`rounded-lg p-3.5 text-sm leading-relaxed border ${
                msg.role === 'user'
                  ? 'bg-[#F8FAFC] border-[#E2E8F0] text-[#0F172A]'
                  : 'bg-[#FFFFFF] border-[#CBD5E1] text-[#0F172A]'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1.5 text-xs text-[#64748B]">
                <span>
                  {msg.role === 'user' ? 'المحامي' : 'المساعد القانوني'} ·{' '}
                  {msg.mode === 'edit'
                    ? 'تعديل مباشر'
                    : msg.mode === 'extract'
                      ? 'استخراج جزء'
                      : 'إجابة سؤال'}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopy(msg.id, msg.text)}
                  className="min-h-[32px] inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium text-[#0F2942] hover:bg-[#F1F5F9] cursor-pointer"
                >
                  {copiedId === msg.id ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                      <span>تم النسخ</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>نسخ</span>
                    </>
                  )}
                </button>
              </div>
              <div className="whitespace-pre-wrap">{msg.text}</div>
            </div>
          ))}
        </div>
      )}

      {error && (
        <div className="mt-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
          {error}
        </div>
      )}

      <form onSubmit={handleSend} className="mt-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-[#64748B]">{modeHints[mode]}</span>
          <VoiceMicButton
            onAppendText={(chunk) =>
              setInput((prev) => (prev ? `${prev} ${chunk}` : chunk))
            }
          />
        </div>
        <div className="flex flex-col sm:flex-row gap-2">
          <textarea
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              mode === 'edit'
                ? 'اكتب التعديل المطلوب تطبيقه مباشرة على النتيجة...'
                : mode === 'extract'
                  ? 'حدد الجزء الذي تريد استخراجه من النتيجة...'
                  : 'اكتب سؤالك حول النتيجة أو القضية...'
            }
            className="flex-1 rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2.5 text-sm text-[#0F172A] focus:outline-none focus:border-[#0F2942]"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="min-h-[44px] sm:w-32 rounded-lg bg-[#0F2942] text-white text-sm font-semibold hover:bg-[#173A5E] disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer"
          >
            <Send className="w-4 h-4" />
            <span>{sending ? 'جاري...' : 'إرسال'}</span>
          </button>
        </div>
      </form>
    </section>
  );
};
