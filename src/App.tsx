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

  // Login form state
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [demoMode, setDemoMode] = useState(false);
  const [loginStatus, setLoginStatus] = useState('جاهز للاتصال');
  const [loginBusy, setLoginBusy] = useState(false);

  // Dashboard interactive states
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
      <div className="min-h-screen bg-[#F7F9FC] flex items-center justify-center text-[#606C7A]">
        جارٍ التحميل…
      </div>
    );
  }

  const timeText = `${String(state.bookingHour).padStart(2, '0')}:${String(
    state.bookingMinute
  ).padStart(2, '0')}`;

  return (
    <div dir="rtl" className="min-h-screen bg-[#F7F9FC] text-[#212B36] flex flex-col">
      {/* Header matching Ui.java */}
      <header className="bg-[#1769AA] text-white px-5 py-3.5 shadow-sm flex items-center justify-between">
        <div className="flex items-center gap-3">
          <h1 className="text-[22px] font-bold">
            {screen === 'debug' ? 'المهام المحفوظة' : 'MealBot'}
          </h1>
          {state.loggedIn && state.demoMode && (
            <span className="text-xs bg-white/20 px-2 py-0.5 rounded">وضع المحاكاة</span>
          )}
        </div>
        {screen === 'debug' && (
          <button
            type="button"
            onClick={() => setScreen('main')}
            className="text-sm font-medium bg-white/15 hover:bg-white/25 px-3 py-1.5 rounded-[10px] cursor-pointer"
          >
            عودة
          </button>
        )}
      </header>

      <main className="w-full max-w-xl mx-auto px-4 pt-3 pb-8 flex-1">
        {!state.loggedIn ? (
          <form onSubmit={handleLogin} className="space-y-3 mt-2">
            <p className="text-[16px] text-[#606C7A]">نظام حجز الوجبات الجامعية تلقائياً</p>

            {state.authFailed && (
              <p className="text-[14px] text-[#B02A37]">
                توقف الحجز التلقائي لأن الجامعة رفضت بيانات الدخول. سجّل الدخول من جديد ثم فعّل الحجز التلقائي.
              </p>
            )}

            <div className="bg-white border border-[#DEE4EC] rounded-[12px] p-3.5 space-y-3">
              <input
                type="text"
                placeholder="رقم التسجيل الجامعي"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full border-b border-[#DEE4EC] focus:border-[#1769AA] outline-none py-2 text-[15px] bg-transparent"
              />
              <input
                type={showPass ? 'text' : 'password'}
                placeholder="كلمة المرور"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full border-b border-[#DEE4EC] focus:border-[#1769AA] outline-none py-2 text-[15px] bg-transparent"
              />
              <label className="flex items-center gap-2 text-[14px] text-[#212B36] cursor-pointer">
                <input
                  type="checkbox"
                  checked={showPass}
                  onChange={(e) => setShowPass(e.target.checked)}
                  className="w-4 h-4 accent-[#1769AA]"
                />
                <span>إظهار كلمة المرور</span>
              </label>
              <label className="flex items-center gap-2 text-[14px] text-[#606C7A] cursor-pointer">
                <input
                  type="checkbox"
                  checked={demoMode}
                  onChange={(e) => setDemoMode(e.target.checked)}
                  className="w-4 h-4 accent-[#1769AA]"
                />
                <span>تشغيل في وضع المحاكاة (ONOU Demo) للاختبار المحلي</span>
              </label>
            </div>

            <button
              type="submit"
              disabled={loginBusy}
              className="w-full min-h-[48px] bg-[#1769AA] hover:bg-[#13588F] disabled:opacity-50 text-white text-[15px] font-medium rounded-[10px] px-4 cursor-pointer"
            >
              {loginBusy ? 'جارٍ الاتصال…' : 'تسجيل الدخول'}
            </button>

            <p className="text-[14px] text-[#606C7A] pt-1">{loginStatus}</p>
          </form>
        ) : screen === 'debug' ? (
          <div className="space-y-3 mt-2">
            <button
              type="button"
              onClick={() => void loadTasks()}
              className="w-full min-h-[48px] bg-[#1769AA] hover:bg-[#13588F] text-white text-[15px] font-medium rounded-[10px] px-4 cursor-pointer"
            >
              تحديث
            </button>

            {tasks.length === 0 ? (
              <p className="text-[15px] text-[#606C7A] py-2">لا توجد مهام محفوظة</p>
            ) : (
              tasks.map((t) => {
                const colorClass =
                  t.status === TaskStatus.SUCCESS
                    ? 'text-[#1B783E]'
                    : t.status === TaskStatus.FAILED || t.status === TaskStatus.UNKNOWN_RESULT
                    ? 'text-[#B02A37]'
                    : 'text-[#212B36]';
                const depotName = state.depots.find((d) => d.id === t.depotId)?.name || t.depotId;
                return (
                  <div
                    key={t.id}
                    className="bg-white border border-[#DEE4EC] rounded-[12px] p-3.5 space-y-1.5"
                  >
                    <div className="text-[16px] font-medium text-[#1769AA]">
                      {t.date} — {MEAL_NAMES[t.meal - 1] || 'وجبة'}
                    </div>
                    <div className={`text-[14px] whitespace-pre-line ${colorClass}`}>
                      {`الحالة: ${STATUS_LABELS[t.status]} (${STATUS_NAMES[t.status]})`}
                      {`\nالمطعم: ${depotName} • المحاولات: ${t.attempts}`}
                      {t.lastAttemptAt > 0 ? `\nآخر محاولة: ${formatWhen(t.lastAttemptAt)}` : ''}
                      {(t.status === TaskStatus.SCHEDULED || t.status === TaskStatus.RETRY_WAIT) &&
                        `\nالتنفيذ القادم: ${formatWhen(t.nextRunAt)}`}
                      {t.lastError ? `\nالتفاصيل: ${t.lastError}` : ''}
                    </div>
                    {(t.status === TaskStatus.FAILED || t.status === TaskStatus.UNKNOWN_RESULT) && (
                      <button
                        type="button"
                        onClick={() => setConfirmResetTask(t)}
                        className="w-full min-h-[44px] mt-2 bg-[#1769AA] hover:bg-[#13588F] text-white text-[15px] font-medium rounded-[10px] px-4 cursor-pointer"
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
          <div className="space-y-3 mt-2">
            {state.authFailed && (
              <div className="bg-white border border-[#DEE4EC] rounded-[12px] p-3.5 space-y-2">
                <p className="text-[14px] text-[#B02A37]">
                  توقف الحجز التلقائي: {state.lastLog || 'يلزم تسجيل الدخول من جديد'}
                </p>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="w-full min-h-[44px] bg-[#B02A37] text-white text-[15px] rounded-[10px] px-4 cursor-pointer"
                >
                  تسجيل الدخول من جديد
                </button>
              </div>
            )}

            {/* Status card */}
            <div className="bg-white border border-[#DEE4EC] rounded-[12px] p-3.5 text-[15px] leading-relaxed whitespace-pre-line">
              {`الحجز التلقائي: ${state.auto ? 'مفعّل' : 'متوقف'}`}
              {state.auto ? `\nالجولة القادمة: ${formatWhen(state.nextDailyAt)}` : ''}
              {state.busy || bookBusy ? '\nجارٍ التنفيذ الآن…' : ''}
              {`\nآخر نتيجة: ${state.lastRunAt > 0 ? `${formatWhen(state.lastRunAt)} — ` : ''}${state.lastLog}`}
              {`\nالمهام: ${state.counts.pending} بانتظار التنفيذ • ${state.counts.booked} محجوزة`}
              {state.counts.problems > 0 ? ` • ${state.counts.problems} تحتاج مراجعة` : ''}
            </div>

            <button
              type="button"
              disabled={bookBusy || state.busy}
              onClick={() => void handleBookNow()}
              className="w-full min-h-[48px] bg-[#1769AA] hover:bg-[#13588F] disabled:opacity-50 text-white text-[15px] font-medium rounded-[10px] px-4 cursor-pointer"
            >
              {bookBusy || state.busy ? 'جارٍ تنفيذ الحجز…' : 'الحجز الآن للأيام الثلاثة القادمة'}
            </button>

            {editingTime ? (
              <div className="bg-white border border-[#DEE4EC] rounded-[12px] p-3 flex items-center gap-2">
                <span className="text-[14px] text-[#606C7A]">وقت الحجز التلقائي:</span>
                <input
                  type="time"
                  value={timeInput}
                  onChange={(e) => setTimeInput(e.target.value)}
                  className="border border-[#DEE4EC] rounded px-2 py-1 text-[15px]"
                />
                <button
                  type="button"
                  onClick={() => void handleSaveTime()}
                  className="bg-[#1769AA] text-white px-3 py-1.5 rounded-[8px] text-[14px] cursor-pointer"
                >
                  حفظ
                </button>
                <button
                  type="button"
                  onClick={() => setEditingTime(false)}
                  className="text-[#606C7A] px-2 py-1.5 text-[14px] cursor-pointer"
                >
                  إلغاء
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setEditingTime(true)}
                className="w-full min-h-[48px] bg-[#1769AA] hover:bg-[#13588F] text-white text-[15px] font-medium rounded-[10px] px-4 cursor-pointer"
              >
                {`تعديل وقت الحجز (حالياً ${timeText})`}
              </button>
            )}

            <button
              type="button"
              disabled={refreshBusy}
              onClick={() => void handleRefreshDepots()}
              className="w-full min-h-[48px] bg-[#1769AA] hover:bg-[#13588F] disabled:opacity-50 text-white text-[15px] font-medium rounded-[10px] px-4 cursor-pointer"
            >
              {refreshBusy ? 'جارٍ التحديث…' : 'تحديث قائمة المطاعم'}
            </button>

            <button
              type="button"
              onClick={() => void handleOpenDebug()}
              className="w-full min-h-[48px] bg-[#606C7A] hover:bg-[#4F5965] text-white text-[15px] font-medium rounded-[10px] px-4 cursor-pointer"
            >
              شاشة المهام (Debug)
            </button>

            {/* Auto switch & ONOU last-request policy */}
            <div className="bg-white border border-[#DEE4EC] rounded-[12px] p-3.5 space-y-2.5">
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <span className="text-[16px]">تفعيل الحجز التلقائي يومياً</span>
                <input
                  type="checkbox"
                  checked={state.auto}
                  onChange={(e) => void handleAutoToggle(e.target.checked)}
                  className="w-5 h-5 accent-[#1769AA]"
                />
              </label>

              <label className="flex items-center justify-between gap-3 cursor-pointer pt-1 border-t border-[#DEE4EC]">
                <span className="text-[13px] text-[#606C7A]">
                  إعادة المحاولة عند انقطاع الرد أو 408/503 (ONOU يحفظ آخر طلب حجز فقط)
                </span>
                <input
                  type="checkbox"
                  checked={state.onouLastWriteWins}
                  onChange={(e) => void handlePolicyToggle(e.target.checked)}
                  className="w-4 h-4 accent-[#1769AA]"
                />
              </label>
            </div>

            <p className="text-[13px] text-[#606C7A]">
              في كل تشغيل يُفحص اليوم +1 و+2 و+3. فعّل الأيام والوجبات المطلوبة ثم اختر المطعم لكل وجبة.
            </p>

            {/* 7 Day Cards */}
            <div className="space-y-2.5">
              {DAY_NAMES.map((dayName, dayIdx) => {
                const day = state.schedule[dayIdx];
                return (
                  <div
                    key={dayName}
                    className="bg-white border border-[#DEE4EC] rounded-[12px] p-3.5 space-y-2"
                  >
                    <label className="flex items-center gap-2.5 text-[18px] text-[#1769AA] font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        checked={day.enabled}
                        onChange={(e) => {
                          const next = state.schedule.map((d, i) =>
                            i === dayIdx ? { ...d, enabled: e.target.checked } : d
                          );
                          void pushSchedule(next);
                        }}
                        className="w-4 h-4 accent-[#1769AA]"
                      />
                      <span>{dayName}</span>
                    </label>

                    {([1, 2, 3] as const).map((meal) => {
                      const mealState = day.meals[meal];
                      return (
                        <div key={meal} className="flex items-center gap-2">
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
                                        // v1.18 fix: ticking a meal on a disabled day enables the day automatically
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
                              className="w-4 h-4 accent-[#1769AA]"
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
                            className="flex-[2] border border-[#DEE4EC] rounded-[8px] px-2.5 py-1.5 text-[14px] bg-white"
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
              className="w-full min-h-[48px] mt-3 bg-[#B02A37] hover:bg-[#96232E] text-white text-[15px] font-medium rounded-[10px] px-4 cursor-pointer"
            >
              تسجيل الخروج وحذف بيانات الحساب
            </button>
          </div>
        )}
      </main>

      {toast && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 bg-[#212B36] text-white text-[14px] px-4 py-2.5 rounded-[10px] shadow-lg max-w-[90vw] text-center">
          {toast}
        </div>
      )}

      {confirmLogoutOpen && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-[12px] p-5 max-w-sm w-full space-y-4">
            <h2 className="text-[18px] font-bold">تسجيل الخروج</h2>
            <p className="text-[14px] text-[#606C7A]">
              سيتم حذف بيانات الحساب وكل المهام المجدولة. هل تريد المتابعة؟
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmLogoutOpen(false)}
                className="px-4 py-2 text-[14px] text-[#606C7A] cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="px-4 py-2 text-[14px] bg-[#B02A37] text-white rounded-[8px] cursor-pointer"
              >
                تسجيل الخروج
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmResetTask && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-[12px] p-5 max-w-sm w-full space-y-4">
            <h2 className="text-[18px] font-bold">إعادة جدولة المهمة</h2>
            <p className="text-[14px] text-[#606C7A] whitespace-pre-line">
              {confirmResetTask.status === TaskStatus.UNKNOWN_RESULT
                ? 'نتيجة هذه المهمة غير مؤكدة وقد يكون الحجز تم فعلاً؛ تحقق من موقع الخدمات الجامعية أولاً.\n\n'
                : ''}
              ستُنفَّذ عند الضغط على «الحجز الآن» أو في الجولة التلقائية القادمة.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmResetTask(null)}
                className="px-4 py-2 text-[14px] text-[#606C7A] cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmReset()}
                className="px-4 py-2 text-[14px] bg-[#1769AA] text-white rounded-[8px] cursor-pointer"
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
