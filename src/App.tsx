import React, { useCallback, useEffect, useState } from 'react';
import {
  DAY_NAMES,
  MEAL_NAMES,
  STATUS_LABELS,
  STATUS_NAMES,
  TaskStatus,
  type AppStateResponse,
  type BookingTask,
  type DaySchedule,
} from './types';

function formatWhen(ts: number | null): string {
  if (!ts || ts <= 0) return '—';
  const t = new Date(ts);
  const now = new Date();
  const hm = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;

  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();

  if (sameDay(t, now)) return `اليوم ${hm}`;
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (sameDay(t, tomorrow)) return `غداً ${hm}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(t, yesterday)) return `أمس ${hm}`;
  const y = t.getFullYear();
  const m = String(t.getMonth() + 1).padStart(2, '0');
  const d = String(t.getDate()).padStart(2, '0');
  return `${y}-${m}-${d} ${hm}`;
}

async function apiJson<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

export default function App() {
  const [state, setState] = useState<AppStateResponse | null>(null);
  const [screen, setScreen] = useState<'main' | 'debug'>('main');
  const [tasks, setTasks] = useState<BookingTask[]>([]);
  const [toast, setToast] = useState<string | null>(null);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [demoMode, setDemoMode] = useState(false);
  const [loginStatus, setLoginStatus] = useState('جاهز للاتصال');
  const [loginBusy, setLoginBusy] = useState(false);

  const [bookBusy, setBookBusy] = useState(false);
  const [refreshBusy, setRefreshBusy] = useState(false);
  const [editingTime, setEditingTime] = useState(false);
  const [timeInput, setTimeInput] = useState('10:00');
  const [confirmLogoutOpen, setConfirmLogoutOpen] = useState(false);
  const [confirmResetTask, setConfirmResetTask] = useState<BookingTask | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 4000);
  }, []);

  const loadState = useCallback(async () => {
    const data = await apiJson<AppStateResponse>('/api/state');
    setState(data);
    setTimeInput(
      `${String(data.bookingHour).padStart(2, '0')}:${String(data.bookingMinute).padStart(2, '0')}`
    );
  }, []);

  const loadTasks = useCallback(async () => {
    const data = await apiJson<{ tasks: BookingTask[] }>('/api/tasks');
    setTasks(data.tasks);
  }, []);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  useEffect(() => {
    if (!state?.loggedIn) return;
    const id = setInterval(() => {
      void loadState();
      if (screen === 'debug') void loadTasks();
    }, 5000);
    return () => clearInterval(id);
  }, [state?.loggedIn, screen, loadState, loadTasks]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      setLoginStatus('أدخل بيانات الدخول');
      return;
    }
    setLoginBusy(true);
    setLoginStatus('جارٍ الاتصال وتحميل المطاعم...');
    try {
      const next = await apiJson<AppStateResponse>('/api/login', {
        method: 'POST',
        body: JSON.stringify({ username, password, demoMode }),
      });
      setState(next);
      setPassword('');
      setScreen('main');
    } catch (err) {
      setLoginStatus(`فشل الاتصال: ${(err as Error).message}`);
    } finally {
      setLoginBusy(false);
    }
  };

  const handleBookNow = async () => {
    setBookBusy(true);
    try {
      const next = await apiJson<AppStateResponse>('/api/book-now', { method: 'POST' });
      setState(next);
      showToast(next.lastLog);
    } catch (err) {
      showToast((err as Error).message);
    } finally {
      setBookBusy(false);
    }
  };

  const handleSaveTime = async () => {
    const [hStr, mStr] = timeInput.split(':');
    const hour = Number.parseInt(hStr, 10);
    const minute = Number.parseInt(mStr, 10);
    try {
      const next = await apiJson<AppStateResponse>('/api/time', {
        method: 'POST',
        body: JSON.stringify({ hour, minute }),
      });
      setState(next);
      setEditingTime(false);
    } catch (err) {
      showToast((err as Error).message);
    }
  };

  const handleRefreshDepots = async () => {
    setRefreshBusy(true);
    try {
      const next = await apiJson<AppStateResponse>('/api/depots/refresh', { method: 'POST' });
      setState(next);
      showToast(`تم تحديث قائمة المطاعم (${next.depots.length})`);
    } catch (err) {
      showToast(`فشل التحديث: ${(err as Error).message}`);
    } finally {
      setRefreshBusy(false);
    }
  };

  const handleAutoToggle = async (on: boolean) => {
    try {
      const next = await apiJson<AppStateResponse>('/api/auto', {
        method: 'POST',
        body: JSON.stringify({ enabled: on }),
      });
      setState(next);
    } catch (err) {
      showToast((err as Error).message);
    }
  };

  const handlePolicyToggle = async (onouLastWriteWins: boolean) => {
    try {
      const next = await apiJson<AppStateResponse>('/api/policy', {
        method: 'POST',
        body: JSON.stringify({ onouLastWriteWins }),
      });
      setState(next);
    } catch (err) {
      showToast((err as Error).message);
    }
  };

  const pushSchedule = async (updated: DaySchedule[]) => {
    if (!state) return;
    setState({ ...state, schedule: updated });
    try {
      const next = await apiJson<AppStateResponse>('/api/schedule', {
        method: 'PUT',
        body: JSON.stringify({ schedule: updated }),
      });
      setState(next);
    } catch (err) {
      showToast((err as Error).message);
    }
  };

  const handleLogout = async () => {
    setConfirmLogoutOpen(false);
    const next = await apiJson<AppStateResponse>('/api/logout', { method: 'POST' });
    setState(next);
    setScreen('main');
    setLoginStatus('جاهز للاتصال');
  };

  const handleOpenDebug = async () => {
    setScreen('debug');
    await loadTasks();
  };

  const handleConfirmReset = async () => {
    if (!confirmResetTask) return;
    const data = await apiJson<{ tasks: BookingTask[] }>(
      `/api/tasks/${confirmResetTask.id}/reset`,
      { method: 'POST' }
    );
    setTasks(data.tasks);
    setConfirmResetTask(null);
    void loadState();
  };

  if (!state) {
    return (
      <div className="min-h-screen bg-[#F4F7FB] flex items-center justify-center text-[#64748B]">
        جارٍ التحميل…
      </div>
    );
  }

  const timeText = `${String(state.bookingHour).padStart(2, '0')}:${String(
    state.bookingMinute
  ).padStart(2, '0')}`;

  return (
    <div dir="rtl" className="min-h-screen bg-[#F4F7FB] text-[#0F172A] flex flex-col">
      {/* Modern Gradient Header matching Ui.java v1.19 */}
      <header className="bg-gradient-to-bl from-[#1565C0] to-[#0D47A1] text-white px-5 py-4 shadow-md flex items-center justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-[22px] font-bold tracking-tight">
              {screen === 'debug' ? 'المهام المحفوظة' : 'MealBot'}
            </h1>
            <span className="text-[11px] font-semibold bg-white/15 px-2.5 py-0.5 rounded-full">
              v1.19
            </span>
            {state.loggedIn && state.demoMode && (
              <span className="text-[11px] font-semibold bg-amber-300/25 text-amber-100 px-2.5 py-0.5 rounded-full">
                محاكاة
              </span>
            )}
          </div>
          <p className="text-[13px] text-white/80 mt-0.5">
            {screen === 'debug'
              ? 'سجل عمليات الحجز وإعادة الجدولة'
              : state.loggedIn && state.username
              ? `الحساب: ${state.username}`
              : 'نظام حجز الوجبات الجامعية تلقائياً'}
          </p>
        </div>
        {screen === 'debug' && (
          <button
            type="button"
            onClick={() => setScreen('main')}
            className="text-sm font-semibold bg-white/15 hover:bg-white/25 px-3.5 py-2 rounded-[10px] cursor-pointer transition"
          >
            عودة
          </button>
        )}
      </header>

      <main className="w-full max-w-xl mx-auto px-4 pt-4 pb-10 flex-1 space-y-3">
        {!state.loggedIn ? (
          <>
            {state.authFailed && (
              <div className="bg-[#FEE2E2] border border-[#FCA5A5] text-[#C62828] rounded-[16px] p-4 text-[14px]">
                توقف الحجز التلقائي لأن الجامعة رفضت بيانات الدخول. سجّل الدخول من جديد ثم فعّل الحجز التلقائي.
              </div>
            )}

            <form
              onSubmit={handleLogin}
              className="bg-white border border-[#E2E8F0] rounded-[16px] p-5 shadow-sm space-y-4"
            >
              <h2 className="text-[16px] font-bold text-[#0F172A]">
                تسجيل الدخول بحساب Progress / WebEtu
              </h2>

              <div className="space-y-3">
                <input
                  type="text"
                  placeholder="رقم التسجيل الجامعي"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full bg-[#F8FAFC] border border-[#CBD5E1] focus:border-[#1565C0] focus:bg-white outline-none rounded-[12px] px-3.5 py-3 text-[15px] transition"
                />
                <input
                  type={showPass ? 'text' : 'password'}
                  placeholder="كلمة المرور"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full bg-[#F8FAFC] border border-[#CBD5E1] focus:border-[#1565C0] focus:bg-white outline-none rounded-[12px] px-3.5 py-3 text-[15px] transition"
                />
              </div>

              <div className="space-y-2">
                <label className="flex items-center gap-2.5 text-[14px] text-[#64748B] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showPass}
                    onChange={(e) => setShowPass(e.target.checked)}
                    className="w-4 h-4 accent-[#1565C0]"
                  />
                  <span>إظهار كلمة المرور</span>
                </label>
                <label className="flex items-center gap-2.5 text-[14px] text-[#64748B] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={demoMode}
                    onChange={(e) => setDemoMode(e.target.checked)}
                    className="w-4 h-4 accent-[#1565C0]"
                  />
                  <span>تشغيل في وضع المحاكاة (ONOU Demo) للاختبار المحلي</span>
                </label>
              </div>

              <button
                type="submit"
                disabled={loginBusy}
                className="w-full min-h-[48px] bg-[#1565C0] hover:bg-[#0D47A1] disabled:opacity-55 text-white text-[15px] font-bold rounded-[12px] px-4 cursor-pointer transition"
              >
                {loginBusy ? 'جارٍ الاتصال…' : 'تسجيل الدخول'}
              </button>

              <p className="text-[13px] text-[#64748B]">{loginStatus}</p>
            </form>

            {/* Download card for the fixed Android v1.19 Gradle project */}
            <div className="bg-white border border-[#E2E8F0] rounded-[16px] p-4 shadow-sm space-y-2.5">
              <div className="text-[14px] font-bold text-[#0F172A]">
                مشروع Android المحدّث (MealBot v1.19.0)
              </div>
              <p className="text-[13px] text-[#64748B] leading-relaxed">
                يحتوي على الواجهة الحديثة وإصلاحات الجلسة والخدمة الأمامية + ملف GitHub Actions لبناء APK تلقائياً.
              </p>
              <a
                href="/api/download/android-v19"
                download="MealBot-v1_19.zip"
                className="flex items-center justify-center w-full min-h-[44px] bg-[#E8F1FB] hover:bg-[#DCEAFE] text-[#1565C0] border border-[#E2E8F0] text-[14px] font-bold rounded-[12px] px-4 transition"
              >
                تحميل مشروع Android v1.19 (.zip)
              </a>
            </div>
          </>
        ) : screen === 'debug' ? (
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => void loadTasks()}
              className="w-full min-h-[48px] bg-[#1565C0] hover:bg-[#0D47A1] text-white text-[15px] font-bold rounded-[12px] px-4 cursor-pointer transition"
            >
              تحديث
            </button>

            {tasks.length === 0 ? (
              <div className="bg-white border border-[#E2E8F0] rounded-[16px] p-5 text-[15px] text-[#64748B] shadow-sm">
                لا توجد مهام محفوظة
              </div>
            ) : (
              tasks.map((t) => {
                const isSuccess = t.status === TaskStatus.SUCCESS;
                const isBad =
                  t.status === TaskStatus.FAILED || t.status === TaskStatus.UNKNOWN_RESULT;
                const badgeClass = isSuccess
                  ? 'bg-[#DCFCE7] text-[#166534]'
                  : isBad
                  ? 'bg-[#FEE2E2] text-[#C62828]'
                  : 'bg-[#E8F1FB] text-[#1565C0]';
                const depotName = state.depots.find((d) => d.id === t.depotId)?.name || t.depotId;
                return (
                  <div
                    key={t.id}
                    className="bg-white border border-[#E2E8F0] rounded-[16px] p-4 shadow-sm space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-[16px] font-bold text-[#0F172A]">
                        {t.date} — {MEAL_NAMES[t.meal - 1] || 'وجبة'}
                      </div>
                      <span className={`text-[12px] font-bold px-2.5 py-1 rounded-full ${badgeClass}`}>
                        {STATUS_LABELS[t.status]} ({STATUS_NAMES[t.status]})
                      </span>
                    </div>
                    <div
                      className={`text-[14px] whitespace-pre-line leading-relaxed ${
                        isBad ? 'text-[#C62828]' : 'text-[#64748B]'
                      }`}
                    >
                      {`المطعم: ${depotName} • المحاولات: ${t.attempts}`}
                      {t.lastAttemptAt > 0 ? `\nآخر محاولة: ${formatWhen(t.lastAttemptAt)}` : ''}
                      {(t.status === TaskStatus.SCHEDULED || t.status === TaskStatus.RETRY_WAIT) &&
                        `\nالتنفيذ القادم: ${formatWhen(t.nextRunAt)}`}
                      {t.lastError ? `\nالتفاصيل: ${t.lastError}` : ''}
                    </div>
                    {isBad && (
                      <button
                        type="button"
                        onClick={() => setConfirmResetTask(t)}
                        className="w-full min-h-[44px] bg-[#E8F1FB] hover:bg-[#DCEAFE] text-[#1565C0] border border-[#E2E8F0] text-[14px] font-bold rounded-[12px] px-4 cursor-pointer transition"
                      >
                        إعادة المحاولة
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {state.authFailed && (
              <div className="bg-white border border-[#FCA5A5] rounded-[16px] p-4 shadow-sm space-y-3">
                <p className="text-[14px] text-[#C62828]">
                  توقف الحجز التلقائي: {state.lastLog || 'يلزم تسجيل الدخول من جديد'}
                </p>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="w-full min-h-[44px] bg-[#C62828] text-white text-[15px] font-bold rounded-[12px] px-4 cursor-pointer"
                >
                  تسجيل الدخول من جديد
                </button>
              </div>
            )}

            {/* Status & Stat Tiles Card */}
            <div className="bg-white border border-[#E2E8F0] rounded-[16px] p-4 shadow-sm space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`text-[12px] font-bold px-3 py-1 rounded-full ${
                    state.busy || bookBusy
                      ? 'bg-[#E8F1FB] text-[#1565C0]'
                      : state.auto
                      ? 'bg-[#DCFCE7] text-[#166534]'
                      : 'bg-[#F1F5F9] text-[#64748B]'
                  }`}
                >
                  {state.busy || bookBusy
                    ? 'جارٍ التنفيذ الآن…'
                    : state.auto
                    ? 'الحجز التلقائي مفعّل'
                    : 'الحجز التلقائي متوقف'}
                </span>
                {state.auto && (
                  <span className="text-[13px] text-[#64748B]">
                    • الجولة القادمة: {formatWhen(state.nextDailyAt)}
                  </span>
                )}
              </div>

              <div className="text-[14px] text-[#0F172A]">
                آخر نتيجة: {state.lastRunAt > 0 ? `${formatWhen(state.lastRunAt)} — ` : ''}
                {state.lastLog}
              </div>

              <div className="grid grid-cols-3 gap-2 pt-1">
                <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-[12px] py-2.5 px-2 text-center">
                  <div className="text-[18px] font-bold text-[#1565C0]">{state.counts.pending}</div>
                  <div className="text-[11px] text-[#64748B]">بانتظار التنفيذ</div>
                </div>
                <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-[12px] py-2.5 px-2 text-center">
                  <div className="text-[18px] font-bold text-[#166534]">{state.counts.booked}</div>
                  <div className="text-[11px] text-[#64748B]">محجوزة</div>
                </div>
                <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-[12px] py-2.5 px-2 text-center">
                  <div
                    className={`text-[18px] font-bold ${
                      state.counts.problems > 0 ? 'text-[#C62828]' : 'text-[#64748B]'
                    }`}
                  >
                    {state.counts.problems}
                  </div>
                  <div className="text-[11px] text-[#64748B]">تحتاج مراجعة</div>
                </div>
              </div>
            </div>

            <button
              type="button"
              disabled={bookBusy || state.busy}
              onClick={() => void handleBookNow()}
              className="w-full min-h-[48px] bg-[#1565C0] hover:bg-[#0D47A1] disabled:opacity-55 text-white text-[15px] font-bold rounded-[12px] px-4 cursor-pointer transition"
            >
              {bookBusy || state.busy ? 'جارٍ تنفيذ الحجز…' : 'الحجز الآن للأيام الثلاثة القادمة'}
            </button>

            {editingTime ? (
              <div className="bg-white border border-[#E2E8F0] rounded-[16px] p-3.5 shadow-sm flex items-center gap-2">
                <span className="text-[14px] text-[#64748B]">وقت الحجز التلقائي:</span>
                <input
                  type="time"
                  value={timeInput}
                  onChange={(e) => setTimeInput(e.target.value)}
                  className="bg-[#F8FAFC] border border-[#CBD5E1] rounded-[10px] px-2.5 py-1.5 text-[15px]"
                />
                <button
                  type="button"
                  onClick={() => void handleSaveTime()}
                  className="bg-[#1565C0] text-white px-3.5 py-1.5 rounded-[10px] text-[14px] font-bold cursor-pointer"
                >
                  حفظ
                </button>
                <button
                  type="button"
                  onClick={() => setEditingTime(false)}
                  className="text-[#64748B] px-2 py-1.5 text-[14px] cursor-pointer"
                >
                  إلغاء
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setEditingTime(true)}
                  className="min-h-[46px] bg-[#E8F1FB] hover:bg-[#DCEAFE] text-[#1565C0] border border-[#E2E8F0] text-[14px] font-bold rounded-[12px] px-3 cursor-pointer transition"
                >
                  {`الوقت: ${timeText}`}
                </button>
                <button
                  type="button"
                  disabled={refreshBusy}
                  onClick={() => void handleRefreshDepots()}
                  className="min-h-[46px] bg-[#E8F1FB] hover:bg-[#DCEAFE] disabled:opacity-55 text-[#1565C0] border border-[#E2E8F0] text-[14px] font-bold rounded-[12px] px-3 cursor-pointer transition"
                >
                  {refreshBusy ? 'جارٍ التحديث…' : 'تحديث المطاعم'}
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleOpenDebug()}
              className="w-full min-h-[46px] bg-white hover:bg-[#F8FAFC] text-[#0F172A] border border-[#E2E8F0] text-[14px] font-bold rounded-[12px] px-4 cursor-pointer transition"
            >
              شاشة المهام والسجل (Debug)
            </button>

            <a
              href="/api/download/android-v19"
              download="MealBot-v1_19.zip"
              className="flex items-center justify-center w-full min-h-[44px] bg-white hover:bg-[#F8FAFC] text-[#1565C0] border border-[#E2E8F0] text-[14px] font-bold rounded-[12px] px-4 transition"
            >
              تحميل كود Android v1.19 (.zip) لبناء الـ APK
            </a>

            {/* Auto switch & ONOU last-request policy */}
            <div className="bg-white border border-[#E2E8F0] rounded-[16px] p-4 shadow-sm space-y-3">
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <span className="text-[16px] font-bold">تفعيل الحجز التلقائي يومياً</span>
                <input
                  type="checkbox"
                  checked={state.auto}
                  onChange={(e) => void handleAutoToggle(e.target.checked)}
                  className="w-5 h-5 accent-[#1565C0]"
                />
              </label>

              <label className="flex items-center justify-between gap-3 cursor-pointer pt-2.5 border-t border-[#E2E8F0]">
                <span className="text-[13px] text-[#64748B]">
                  إعادة المحاولة عند انقطاع الرد أو 408/503 (ONOU يحفظ آخر طلب حجز فقط)
                </span>
                <input
                  type="checkbox"
                  checked={state.onouLastWriteWins}
                  onChange={(e) => void handlePolicyToggle(e.target.checked)}
                  className="w-4 h-4 accent-[#1565C0]"
                />
              </label>
            </div>

            <p className="text-[13px] text-[#64748B] px-1">
              في كل تشغيل يُفحص اليوم +1 و+2 و+3. فعّل الأيام والوجبات المطلوبة ثم اختر المطعم لكل وجبة.
            </p>

            {/* 7 Day Cards */}
            <div className="space-y-2.5">
              {DAY_NAMES.map((dayName, dayIdx) => {
                const day = state.schedule[dayIdx];
                return (
                  <div
                    key={dayName}
                    className="bg-white border border-[#E2E8F0] rounded-[16px] p-4 shadow-sm space-y-2.5"
                  >
                    <label className="flex items-center gap-2.5 text-[17px] text-[#1565C0] font-bold cursor-pointer pb-2 border-b border-[#E2E8F0]">
                      <input
                        type="checkbox"
                        checked={day.enabled}
                        onChange={(e) => {
                          const next = state.schedule.map((d, i) =>
                            i === dayIdx ? { ...d, enabled: e.target.checked } : d
                          );
                          void pushSchedule(next);
                        }}
                        className="w-4 h-4 accent-[#1565C0]"
                      />
                      <span>{dayName}</span>
                    </label>

                    {([1, 2, 3] as const).map((meal) => {
                      const mealState = day.meals[meal];
                      return (
                        <div key={meal} className="flex items-center gap-2 py-0.5">
                          <label className="flex items-center gap-2 flex-1 text-[15px] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={mealState.checked}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                const next = state.schedule.map((d, i) =>
                                  i === dayIdx
                                    ? {
                                        ...d,
                                        enabled: checked ? true : d.enabled,
                                        meals: {
                                          ...d.meals,
                                          [meal]: { ...d.meals[meal], checked },
                                        },
                                      }
                                    : d
                                );
                                void pushSchedule(next);
                              }}
                              className="w-4 h-4 accent-[#1565C0]"
                            />
                            <span>{MEAL_NAMES[meal - 1]}</span>
                          </label>

                          <select
                            value={mealState.depotId}
                            onChange={(e) => {
                              const depotId = e.target.value;
                              const next = state.schedule.map((d, i) =>
                                i === dayIdx
                                  ? {
                                      ...d,
                                      meals: {
                                        ...d.meals,
                                        [meal]: { ...d.meals[meal], depotId },
                                      },
                                    }
                                  : d
                              );
                              void pushSchedule(next);
                            }}
                            className="flex-[2] bg-[#F8FAFC] border border-[#E2E8F0] rounded-[10px] px-2.5 py-2 text-[14px]"
                          >
                            {state.depots.length === 0 ? (
                              <option value="">لم يتم تحميل المطاعم</option>
                            ) : (
                              state.depots.map((depot) => (
                                <option key={depot.id} value={depot.id}>
                                  {depot.name}
                                </option>
                              ))
                            )}
                          </select>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setConfirmLogoutOpen(true)}
              className="w-full min-h-[48px] mt-3 bg-[#FEE2E2] hover:bg-[#FECACA] text-[#C62828] border border-[#FCA5A5] text-[15px] font-bold rounded-[12px] px-4 cursor-pointer transition"
            >
              تسجيل الخروج وحذف بيانات الحساب
            </button>
          </div>
        )}
      </main>

      {toast && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 bg-[#0F172A] text-white text-[14px] px-4 py-2.5 rounded-[12px] shadow-lg max-w-[90vw] text-center">
          {toast}
        </div>
      )}

      {confirmLogoutOpen && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-[16px] p-5 max-w-sm w-full space-y-4 shadow-xl">
            <h2 className="text-[18px] font-bold">تسجيل الخروج</h2>
            <p className="text-[14px] text-[#64748B]">
              سيتم حذف بيانات الحساب وكل المهام المجدولة وإيقاف أي عملية جارية. هل تريد المتابعة؟
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmLogoutOpen(false)}
                className="px-4 py-2 text-[14px] text-[#64748B] cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="px-4 py-2 text-[14px] bg-[#C62828] text-white font-bold rounded-[10px] cursor-pointer"
              >
                تسجيل الخروج
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmResetTask && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-[16px] p-5 max-w-sm w-full space-y-4 shadow-xl">
            <h2 className="text-[18px] font-bold">إعادة جدولة المهمة</h2>
            <p className="text-[14px] text-[#64748B] whitespace-pre-line">
              {confirmResetTask.status === TaskStatus.UNKNOWN_RESULT
                ? 'نتيجة هذه المهمة غير مؤكدة وقد يكون الحجز تم فعلاً؛ تحقق من موقع الخدمات الجامعية أولاً.\n\n'
                : ''}
              ستُنفَّذ عند الضغط على «الحجز الآن» أو في الجولة التلقائية القادمة.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmResetTask(null)}
                className="px-4 py-2 text-[14px] text-[#64748B] cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmReset()}
                className="px-4 py-2 text-[14px] bg-[#1565C0] text-white font-bold rounded-[10px] cursor-pointer"
              >
                إعادة الجدولة
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
