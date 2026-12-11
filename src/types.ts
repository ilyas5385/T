export const DAY_NAMES = [
  'الأحد',
  'الاثنين',
  'الثلاثاء',
  'الأربعاء',
  'الخميس',
  'الجمعة',
  'السبت',
] as const;

export const MEAL_NAMES = ['الإفطار', 'الغداء', 'العشاء'] as const;

export enum TaskStatus {
  SCHEDULED = 0,
  RUNNING = 1,
  SUCCESS = 2,
  RETRY_WAIT = 3,
  UNKNOWN_RESULT = 4,
  FAILED = 5,
  CANCELLED = 6,
}

export const STATUS_NAMES: Record<TaskStatus, string> = {
  [TaskStatus.SCHEDULED]: 'SCHEDULED',
  [TaskStatus.RUNNING]: 'RUNNING',
  [TaskStatus.SUCCESS]: 'SUCCESS',
  [TaskStatus.RETRY_WAIT]: 'RETRY_WAIT',
  [TaskStatus.UNKNOWN_RESULT]: 'UNKNOWN_RESULT',
  [TaskStatus.FAILED]: 'FAILED',
  [TaskStatus.CANCELLED]: 'CANCELLED',
};

export const STATUS_LABELS: Record<TaskStatus, string> = {
  [TaskStatus.SCHEDULED]: 'مجدولة',
  [TaskStatus.RUNNING]: 'قيد التنفيذ',
  [TaskStatus.SUCCESS]: 'تم الحجز',
  [TaskStatus.RETRY_WAIT]: 'بانتظار إعادة المحاولة',
  [TaskStatus.UNKNOWN_RESULT]: 'نتيجة غير مؤكدة',
  [TaskStatus.FAILED]: 'فشلت',
  [TaskStatus.CANCELLED]: 'ملغاة',
};

export interface Depot {
  id: string;
  name: string;
  breakfast: boolean;
  lunch: boolean;
  dinner: boolean;
}

export interface BookingTask {
  id: number;
  date: string;
  meal: number; // 1..3
  depotId: string;
  status: TaskStatus;
  attempts: number;
  nextRunAt: number;
  lastAttemptAt: number;
  lastError: string | null;
}

export interface DaySchedule {
  enabled: boolean;
  meals: {
    1: { checked: boolean; depotId: string };
    2: { checked: boolean; depotId: string };
    3: { checked: boolean; depotId: string };
  };
}

export interface AppStateResponse {
  loggedIn: boolean;
  demoMode: boolean;
  username: string | null;
  authFailed: boolean;
  auto: boolean;
  bookingHour: number;
  bookingMinute: number;
  nextDailyAt: number | null;
  busy: boolean;
  lastRunAt: number;
  lastLog: string;
  onouLastWriteWins: boolean;
  depots: Depot[];
  schedule: DaySchedule[];
  counts: {
    pending: number;
    booked: number;
    problems: number;
  };
}
