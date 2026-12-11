import {
  AmbiguousPostException,
  AuthException,
  BusinessRejectionException,
  HttpStatusException,
  NotSentException,
  OnouApiClient,
  RetryableHttpException,
} from './onouClient';
import {
  MEAL_NAMES,
  TaskStatus,
  type AppStateResponse,
  type BookingTask,
  type DaySchedule,
  type Depot,
} from '../src/types';

const BACKOFF_BASE_MS = 5 * 60_000;
const BACKOFF_CAP_MS = 60 * 60_000;
const RETRY_MIN_MS = 30_000;
const RETRY_MAX_MS = 6 * 3600_000;

function formatDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseDate(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function startOfToday(): number {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

function backoffMs(attempts: number): number {
  const shift = Math.min(Math.max(attempts, 1) - 1, 10);
  return Math.min(BACKOFF_BASE_MS * Math.pow(2, shift), BACKOFF_CAP_MS);
}

function retryAfterMillis(value: string | null, fallback: number): number {
  let ms = fallback;
  if (value) {
    const secs = Number.parseInt(value.trim(), 10);
    if (Number.isFinite(secs)) {
      ms = secs * 1000;
    } else {
      const parsed = Date.parse(value.trim());
      if (Number.isFinite(parsed)) {
        ms = parsed - Date.now();
      }
    }
  }
  return Math.max(RETRY_MIN_MS, Math.min(RETRY_MAX_MS, ms));
}

function emptySchedule(): DaySchedule[] {
  return Array.from({ length: 7 }, () => ({
    enabled: false,
    meals: {
      1: { checked: false, depotId: '' },
      2: { checked: false, depotId: '' },
      3: { checked: false, depotId: '' },
    },
  }));
}

export class MealBotEngine {
  private username: string | null = null;
  private password: string | null = null;
  private demoMode = false;
  private authFailed = false;
  private auto = false;
  private bookingHour = 10;
  private bookingMinute = 0;
  private lastRunAt = 0;
  private lastLog = 'لا توجد عمليات';
  private engineFailures = 0;
  // User insight: ONOU host saves only the last booking request per (date, meal),
  // so retrying 408/503/ambiguous timeouts does not create duplicate bookings.
  // Users can still toggle conservative strict mode if desired.
  private onouLastWriteWins = true;

  private depots: Depot[] = [];
  private schedule: DaySchedule[] = emptySchedule();
  private tasks: BookingTask[] = [];
  private nextTaskId = 1;

  // Fix for P0 #2: sessionEpoch + AbortController ensure logout/auto-off immediately invalidates
  // any in-flight or queued booking run so stale credentials are never used.
  private sessionEpoch = 1;
  private autoEpoch = 1;
  private activeAbort: AbortController | null = null;
  private busy = false;
  private lastDailyKey = '';
  private schedulerTimer: NodeJS.Timeout | null = null;

  startScheduler(): void {
    if (this.schedulerTimer) return;
    this.schedulerTimer = setInterval(() => {
      void this.tick();
    }, 15_000);
  }

  private async tick(): Promise<void> {
    if (!this.username || this.busy) return;
    const now = new Date();
    const todayKey = formatDate(now);

    if (
      this.auto &&
      !this.authFailed &&
      now.getHours() === this.bookingHour &&
      now.getMinutes() >= this.bookingMinute &&
      this.lastDailyKey !== todayKey
    ) {
      this.lastDailyKey = todayKey;
      await this.runEngine(false, false);
      return;
    }

    if (this.auto && !this.authFailed) {
      const hasDueRetry = this.tasks.some(
        (t) => t.status === TaskStatus.RETRY_WAIT && t.nextRunAt <= Date.now()
      );
      if (hasDueRetry) {
        await this.runEngine(true, false);
      }
    }
  }

  getNextDailyAt(): number | null {
    if (!this.auto) return null;
    const now = new Date();
    const next = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      this.bookingHour,
      this.bookingMinute,
      0,
      0
    );
    if (next.getTime() <= now.getTime()) {
      next.setDate(next.getDate() + 1);
    }
    return next.getTime();
  }

  private selectedDepotId(day: number, meal: 1 | 2 | 3): string {
    if (this.depots.length === 0) return '';
    const saved = this.schedule[day]?.meals[meal]?.depotId;
    if (saved && this.depots.some((d) => d.id === saved)) return saved;
    return this.depots[0].id;
  }

  getState(): AppStateResponse {
    const pending = this.tasks.filter(
      (t) => t.status === TaskStatus.SCHEDULED || t.status === TaskStatus.RETRY_WAIT
    ).length;
    const booked = this.tasks.filter((t) => t.status === TaskStatus.SUCCESS).length;
    const problems = this.tasks.filter(
      (t) => t.status === TaskStatus.FAILED || t.status === TaskStatus.UNKNOWN_RESULT
    ).length;

    const normalizedSchedule = this.schedule.map((d, dayIdx) => ({
      enabled: d.enabled,
      meals: {
        1: { checked: d.meals[1].checked, depotId: this.selectedDepotId(dayIdx, 1) },
        2: { checked: d.meals[2].checked, depotId: this.selectedDepotId(dayIdx, 2) },
        3: { checked: d.meals[3].checked, depotId: this.selectedDepotId(dayIdx, 3) },
      },
    }));

    return {
      loggedIn: Boolean(this.username),
      demoMode: this.demoMode,
      username: this.username,
      authFailed: this.authFailed,
      auto: this.auto,
      bookingHour: this.bookingHour,
      bookingMinute: this.bookingMinute,
      nextDailyAt: this.getNextDailyAt(),
      busy: this.busy,
      lastRunAt: this.lastRunAt,
      lastLog: this.lastLog,
      onouLastWriteWins: this.onouLastWriteWins,
      depots: this.depots,
      schedule: normalizedSchedule,
      counts: { pending, booked, problems },
    };
  }

  getTasks(): BookingTask[] {
    return [...this.tasks].sort((a, b) =>
      a.date === b.date ? a.meal - b.meal : a.date.localeCompare(b.date)
    );
  }

  async login(username: string, password: string, demoMode: boolean): Promise<AppStateResponse> {
    const u = username.trim();
    if (!u || !password) {
      throw new Error('أدخل بيانات الدخول');
    }
    const api = new OnouApiClient(demoMode);
    await api.login(u, password);
    const depots = await api.depots();
    if (depots.length === 0) {
      throw new Error('لم تصل أي مطاعم لهذا الحساب');
    }

    this.sessionEpoch++;
    this.username = u;
    this.password = password;
    this.demoMode = demoMode;
    this.depots = depots;
    this.authFailed = false;
    this.engineFailures = 0;
    return this.getState();
  }

  async refreshDepots(): Promise<AppStateResponse> {
    if (!this.username || !this.password) {
      throw new Error('سجّل الدخول من جديد');
    }
    const epoch = this.sessionEpoch;
    const api = new OnouApiClient(this.demoMode);
    await api.login(this.username, this.password);
    const depots = await api.depots();
    if (epoch !== this.sessionEpoch) throw new Error('انتهت الجلسة');
    if (depots.length === 0) throw new Error('وصلت قائمة مطاعم فارغة');
    this.depots = depots;
    return this.getState();
  }

  updateSchedule(schedule: DaySchedule[]): AppStateResponse {
    if (!Array.isArray(schedule) || schedule.length !== 7) {
      throw new Error('صيغة الجدول غير صالحة');
    }
    this.schedule = schedule.map((day) => ({
      enabled: Boolean(day.enabled),
      meals: {
        1: { checked: Boolean(day.meals?.[1]?.checked), depotId: String(day.meals?.[1]?.depotId ?? '') },
        2: { checked: Boolean(day.meals?.[2]?.checked), depotId: String(day.meals?.[2]?.depotId ?? '') },
        3: { checked: Boolean(day.meals?.[3]?.checked), depotId: String(day.meals?.[3]?.depotId ?? '') },
      },
    }));
    this.syncSelections();
    return this.getState();
  }

  setAuto(on: boolean): AppStateResponse {
    if (on && this.authFailed) {
      throw new Error('سجّل الدخول من جديد أولاً');
    }
    this.auto = on;
    if (!on) {
      this.autoEpoch++;
      if (this.activeAbort) {
        this.activeAbort.abort(new Error('أُوقف الحجز التلقائي'));
      }
      this.cancelPending('أُوقف الحجز التلقائي');
    }
    return this.getState();
  }

  setTime(hour: number, minute: number): AppStateResponse {
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
      throw new Error('الوقت غير صالح');
    }
    this.bookingHour = hour;
    this.bookingMinute = minute;
    this.lastDailyKey = '';
    return this.getState();
  }

  setOnouLastWriteWins(enabled: boolean): AppStateResponse {
    this.onouLastWriteWins = enabled;
    return this.getState();
  }

  resetTask(taskId: number): BookingTask[] {
    const t = this.tasks.find((item) => item.id === taskId);
    if (t && (t.status === TaskStatus.FAILED || t.status === TaskStatus.UNKNOWN_RESULT)) {
      t.status = TaskStatus.SCHEDULED;
      t.nextRunAt = Date.now();
      t.lastError = null;
    }
    return this.getTasks();
  }

  logout(): AppStateResponse {
    // Invalidate epoch & abort active HTTP calls so background runs cannot use old credentials
    this.sessionEpoch++;
    this.autoEpoch++;
    if (this.activeAbort) {
      this.activeAbort.abort(new Error('تم تسجيل الخروج'));
      this.activeAbort = null;
    }
    this.username = null;
    this.password = null;
    this.demoMode = false;
    this.authFailed = false;
    this.auto = false;
    this.busy = false;
    this.depots = [];
    this.schedule = emptySchedule();
    this.tasks = [];
    this.lastRunAt = 0;
    this.lastLog = 'لا توجد عمليات';
    this.engineFailures = 0;
    this.lastDailyKey = '';
    return this.getState();
  }

  private syncSelections(): void {
    const now = Date.now();
    for (const t of this.tasks) {
      if (t.status !== TaskStatus.SCHEDULED && t.status !== TaskStatus.RETRY_WAIT) continue;
      const d = parseDate(t.date);
      if (!d) continue;
      const day = d.getDay();
      const mealKey = t.meal as 1 | 2 | 3;
      const wanted = this.schedule[day]?.enabled && this.schedule[day]?.meals[mealKey]?.checked;
      if (!wanted) {
        t.status = TaskStatus.CANCELLED;
        t.lastError = 'أُلغي من جدول المستخدم';
      } else {
        const depot = this.selectedDepotId(day, mealKey);
        if (depot) t.depotId = depot;
      }
      t.nextRunAt = Math.min(t.nextRunAt, now);
    }
  }

  private seed(manual: boolean): void {
    const now = Date.now();
    const today = startOfToday();
    for (let off = 1; off <= 3; off++) {
      const d = new Date();
      d.setDate(d.getDate() + off);
      const day = d.getDay();
      const target = formatDate(d);
      if (!this.schedule[day]?.enabled) continue;

      for (const meal of [1, 2, 3] as const) {
        if (!this.schedule[day].meals[meal].checked) continue;
        const depotId = this.selectedDepotId(day, meal);
        if (!depotId) continue;

        const existing = this.tasks.find((t) => t.date === target && t.meal === meal);
        if (!existing) {
          this.tasks.push({
            id: this.nextTaskId++,
            date: target,
            meal,
            depotId,
            status: TaskStatus.SCHEDULED,
            attempts: 0,
            nextRunAt: now,
            lastAttemptAt: 0,
            lastError: null,
          });
          continue;
        }

        if (existing.status === TaskStatus.SCHEDULED || existing.status === TaskStatus.RETRY_WAIT) {
          existing.depotId = depotId;
          if (manual) existing.nextRunAt = now;
        } else if (existing.status === TaskStatus.CANCELLED) {
          existing.status = TaskStatus.SCHEDULED;
          existing.depotId = depotId;
          existing.nextRunAt = now;
          existing.lastError = null;
        } else if (
          existing.status === TaskStatus.FAILED &&
          (manual || existing.lastAttemptAt < today)
        ) {
          existing.status = TaskStatus.SCHEDULED;
          existing.depotId = depotId;
          existing.nextRunAt = now;
          existing.lastError = null;
        }
      }
    }
  }

  private cancelPending(reason: string): void {
    for (const t of this.tasks) {
      if (t.status === TaskStatus.SCHEDULED || t.status === TaskStatus.RETRY_WAIT) {
        t.status = TaskStatus.CANCELLED;
        t.lastError = reason;
      }
    }
  }

  private cleanupExpired(): void {
    const today = formatDate(new Date());
    this.tasks = this.tasks.filter((t) => t.date >= today);
  }

  async runEngine(retryOnly: boolean, manual: boolean): Promise<AppStateResponse> {
    if (this.busy) {
      return this.getState();
    }
    if (!this.username || !this.password) {
      return this.getState();
    }
    if (!manual && !this.auto) {
      return this.getState();
    }
    if (this.authFailed) {
      return this.getState();
    }

    const runSessionEpoch = this.sessionEpoch;
    const runAutoEpoch = this.autoEpoch;
    const abort = new AbortController();
    this.activeAbort = abort;
    this.busy = true;

    const isStale = () =>
      runSessionEpoch !== this.sessionEpoch || (!manual && runAutoEpoch !== this.autoEpoch);

    try {
      this.cleanupExpired();
      if (!retryOnly) {
        this.seed(manual);
      }
      this.syncSelections();

      const now = Date.now();
      const due = this.tasks
        .filter((t) =>
          retryOnly
            ? t.status === TaskStatus.RETRY_WAIT && t.nextRunAt <= now
            : (t.status === TaskStatus.SCHEDULED || t.status === TaskStatus.RETRY_WAIT) &&
              t.nextRunAt <= now
        )
        .sort((a, b) => (a.date === b.date ? a.meal - b.meal : a.date.localeCompare(b.date)));

      if (due.length === 0) {
        if (manual) {
          this.lastLog = 'لا توجد وجبات مستحقة للتنفيذ حسب جدولك الحالي';
          this.lastRunAt = Date.now();
        }
        return this.getState();
      }

      const api = new OnouApiClient(this.demoMode);
      try {
        await api.login(this.username, this.password, abort.signal);
        if (isStale()) return this.getState();
        const freshDepots = await api.depots(abort.signal);
        if (isStale()) return this.getState();
        if (freshDepots.length > 0) this.depots = freshDepots;
        this.engineFailures = 0;
      } catch (err) {
        if (isStale()) return this.getState();
        if (err instanceof AuthException) {
          this.auto = false;
          this.authFailed = true;
          this.lastLog = err.message;
          this.lastRunAt = Date.now();
          this.cancelPending(`أُوقف الحجز التلقائي: ${err.message}`);
          return this.getState();
        }
        this.engineFailures++;
        const delay = backoffMs(this.engineFailures);
        const msg = `تعذّر الاتصال أو تسجيل الدخول: ${(err as Error).message || 'خطأ غير معروف'}`;
        for (const t of due) {
          t.status = TaskStatus.RETRY_WAIT;
          t.nextRunAt = Date.now() + delay;
          t.lastError = msg;
        }
        this.lastLog = msg;
        this.lastRunAt = Date.now();
        return this.getState();
      }

      let booked = 0;
      let failed = 0;
      let unknown = 0;
      let retry = 0;

      for (const t of due) {
        if (isStale()) break;
        const depot = this.depots.find((d) => d.id === t.depotId);
        if (!depot) {
          t.status = TaskStatus.FAILED;
          t.lastError = 'المطعم غير موجود في القائمة الحالية؛ راجع اختيار المطعم';
          failed++;
          continue;
        }
        if (t.status !== TaskStatus.SCHEDULED && t.status !== TaskStatus.RETRY_WAIT) {
          continue;
        }

        t.status = TaskStatus.RUNNING;
        t.lastAttemptAt = Date.now();
        t.attempts++;

        try {
          await api.reserve(depot, t.date, t.meal, this.onouLastWriteWins, abort.signal);
          if (isStale()) break;
          t.status = TaskStatus.SUCCESS;
          t.lastError = `تم الحجز في ${depot.name}`;
          booked++;
        } catch (err) {
          if (isStale()) break;
          if (err instanceof BusinessRejectionException) {
            t.status = TaskStatus.FAILED;
            t.lastError = err.message;
            failed++;
          } else if (err instanceof AmbiguousPostException) {
            if (this.onouLastWriteWins) {
              const delay = backoffMs(t.attempts);
              t.status = TaskStatus.RETRY_WAIT;
              t.nextRunAt = Date.now() + delay;
              t.lastError = `${err.message} — ستُعاد المحاولة (ONOU يحفظ آخر طلب)`;
              retry++;
            } else {
              t.status = TaskStatus.UNKNOWN_RESULT;
              t.lastError = err.message;
              unknown++;
            }
          } else if (err instanceof RetryableHttpException) {
            if (this.onouLastWriteWins || err.status === 429) {
              const delay = retryAfterMillis(err.retryAfter, backoffMs(t.attempts));
              t.status = TaskStatus.RETRY_WAIT;
              t.nextRunAt = Date.now() + delay;
              t.lastError = err.message;
              retry++;
            } else {
              t.status = TaskStatus.UNKNOWN_RESULT;
              t.lastError = `استجابة ${err.status} غير مؤكدة — تحقق من موقع الخدمات الجامعية`;
              unknown++;
            }
          } else if (err instanceof NotSentException) {
            const delay = backoffMs(t.attempts);
            t.status = TaskStatus.RETRY_WAIT;
            t.nextRunAt = Date.now() + delay;
            t.lastError = err.message;
            retry++;
          } else {
            t.status = TaskStatus.FAILED;
            t.lastError = (err as Error).message || 'فشل الطلب';
            failed++;
          }
        }
      }

      if (!isStale()) {
        const parts: string[] = [];
        if (booked > 0) parts.push(`تم حجز ${booked}`);
        if (failed > 0) parts.push(`فشل ${failed}`);
        if (unknown > 0) parts.push(`غير مؤكد ${unknown}`);
        if (retry > 0) parts.push(`ستُعاد ${retry}`);
        this.lastLog = parts.length > 0 ? parts.join(' • ') : `لم تُنفَّذ أي مهمة (${MEAL_NAMES[0]})`;
        if (parts.length === 0) this.lastLog = 'لم تُنفَّذ أي مهمة';
        this.lastRunAt = Date.now();
      }
    } finally {
      if (this.activeAbort === abort) this.activeAbort = null;
      this.busy = false;
    }

    return this.getState();
  }
}
