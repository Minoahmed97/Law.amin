import React, { useState } from 'react';
import { Lock, Scale, ShieldCheck } from 'lucide-react';
import { apiFetch, setMemoryAuthToken } from '../lib/api';
import type { AuthStatus } from '../types';

interface LoginScreenProps {
  authStatus: AuthStatus;
  onAuthenticated: (username: string) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  authStatus,
  onAuthenticated,
}) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isClaimMode = authStatus.needsFirstRunClaim;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const endpoint = isClaimMode ? '/api/auth/claim' : '/api/auth/login';
      const data = await apiFetch<{
        authenticated: boolean;
        username: string;
        token?: string;
      }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      if (data.token) {
        setMemoryAuthToken(data.token);
      }
      onAuthenticated(data.username);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تسجيل الدخول');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8F9FA] flex flex-col items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-xl p-6 sm:p-8 shadow-sm">
        <div className="flex items-center gap-3 pb-5 border-b border-[#E2E8F0]">
          <div className="w-12 h-12 rounded-xl bg-[#0F2942] text-[#C5A059] flex items-center justify-center shrink-0">
            <Scale className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-[#0F2942]">أمين</h1>
            <p className="text-xs text-[#64748B]">
              المساعد القانوني المحلي للمحامي المصري
            </p>
          </div>
        </div>

        <div className="mt-5">
          <h2 className="text-base font-bold text-[#0F172A]">
            {isClaimMode ? 'إعداد الدخول الأولي للمكتب' : 'تسجيل الدخول إلى المكتب'}
          </h2>
          <p className="mt-1 text-xs text-[#475569] leading-relaxed">
            {isClaimMode
              ? 'لم يتم ضبط متغيرات البيئة APP_USERNAME و APP_PASSWORD بعد. أنشئ بيانات دخول محلية الآن، وعند ضبطها في إعدادات Vercel ستعمل تلقائياً.'
              : 'أدخل اسم المستخدم وكلمة المرور المعتمدين في إعدادات البيئة.'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label
              htmlFor="login-username"
              className="block text-xs font-semibold text-[#334155] mb-1.5"
            >
              اسم المستخدم
            </label>
            <input
              id="login-username"
              type="text"
              autoComplete="username"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="أدخل اسم المستخدم"
              className="w-full min-h-[44px] rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-sm text-[#0F172A] focus:outline-none focus:border-[#0F2942]"
            />
          </div>

          <div>
            <label
              htmlFor="login-password"
              className="block text-xs font-semibold text-[#334155] mb-1.5"
            >
              كلمة المرور
            </label>
            <input
              id="login-password"
              type="password"
              autoComplete={isClaimMode ? 'new-password' : 'current-password'}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="أدخل كلمة المرور"
              className="w-full min-h-[44px] rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-sm text-[#0F172A] focus:outline-none focus:border-[#0F2942]"
            />
          </div>

          {error && (
            <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#B91C1C]">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full min-h-[46px] rounded-lg bg-[#0F2942] text-white text-sm font-semibold hover:bg-[#173A5E] disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            {isClaimMode ? (
              <ShieldCheck className="w-4 h-4" />
            ) : (
              <Lock className="w-4 h-4" />
            )}
            <span>
              {loading
                ? 'جاري التحقق...'
                : isClaimMode
                  ? 'حفظ بيانات الدخول والدخول'
                  : 'دخول'}
            </span>
          </button>
        </form>
      </div>
    </div>
  );
};
