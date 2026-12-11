import crypto from 'node:crypto';
import type { Depot } from '../src/types';

export const WEBETU = 'https://api-webetu.mesrs.dz';
export const ONOU = 'https://gs-api.onou.dz';
const DEFAULT_HMAC_KEY = process.env.ONOU_HMAC_KEY || 'pUzHUW2WX54uCzhO8JC2eQ6g1Ol21upw';

export class HttpStatusException extends Error {
  constructor(
    public readonly status: number,
    public readonly body: string,
    public readonly retryAfter: string | null
  ) {
    super(`HTTP ${status}${body ? `: ${shorten(body)}` : ''}`);
  }
}

export class RetryableHttpException extends HttpStatusException {}
export class AmbiguousPostException extends Error {}
export class NotSentException extends Error {}
export class BusinessRejectionException extends Error {}
export class AuthException extends Error {}

export function shorten(s: string | null | undefined): string {
  if (!s) return '';
  const t = s.trim();
  return t.length > 300 ? `${t.slice(0, 300)}…` : t;
}

export interface SessionTokens {
  token: string;
  uuid: string;
  individu: string;
  year: string;
  dia: string;
  wilaya: string;
  residence: string;
  onouToken: string;
}

function findDeep(obj: unknown, key: string): string | null {
  if (obj === null || obj === undefined) return null;
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const found = findDeep(item, key);
      if (found !== null) return found;
    }
    return null;
  }
  if (typeof obj === 'object') {
    const rec = obj as Record<string, unknown>;
    if (key in rec && rec[key] !== null && rec[key] !== undefined) {
      return String(rec[key]);
    }
    for (const k of Object.keys(rec)) {
      const found = findDeep(rec[k], key);
      if (found !== null) return found;
    }
  }
  return null;
}

function parseJsonValue(raw: string, key: string): string | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw.trim());
    if (typeof parsed === 'object' && parsed !== null) {
      return findDeep(parsed, key);
    }
    const scalar = String(parsed);
    return scalar.length > 0 ? scalar : null;
  } catch {
    return null;
  }
}

function toLong(s: string | null | undefined): number {
  const n = Number.parseInt(String(s ?? ''), 10);
  return Number.isFinite(n) ? n : 0;
}

const DEMO_DEPOTS: Depot[] = [
  { id: '101', name: 'المطعم المركزي - القطب الجامعي', breakfast: true, lunch: true, dinner: true },
  { id: '102', name: 'مطعم الإقامة الجامعية 1', breakfast: true, lunch: true, dinner: true },
  { id: '103', name: 'مطعم الإقامة الجامعية 2', breakfast: false, lunch: true, dinner: true },
  { id: '104', name: 'مطعم كلية العلوم والتكنولوجيا', breakfast: false, lunch: true, dinner: false },
];

export class OnouApiClient {
  private session: SessionTokens | null = null;
  private demoReservations = new Map<string, { depotId: string; updatedAt: number }>();

  constructor(private readonly demoMode = false) {}

  private async request(
    method: string,
    url: string,
    headers: Record<string, string>,
    body: string | null,
    idempotent: boolean,
    signal?: AbortSignal
  ): Promise<string> {
    const timeoutController = new AbortController();
    const timer = setTimeout(() => timeoutController.abort(new Error('Request timeout')), 45000);
    const onAbort = () => timeoutController.abort(signal?.reason);
    signal?.addEventListener('abort', onAbort, { once: true });

    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers: {
          'User-Agent': 'MealBot/2.2',
          Accept: 'application/json',
          ...headers,
        },
        body: body ?? undefined,
        redirect: 'manual',
        signal: timeoutController.signal,
      });
    } catch (err: unknown) {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      const cause = err as { code?: string; name?: string; message?: string };
      if (signal?.aborted) {
        throw new NotSentException('تم إلغاء العملية من المستخدم');
      }
      const code = cause?.code || '';
      const msg = cause?.message || '';
      if (
        code === 'ENOTFOUND' ||
        code === 'ECONNREFUSED' ||
        code === 'EAI_AGAIN' ||
        code === 'EHOSTUNREACH' ||
        code === 'ENETUNREACH' ||
        code.startsWith('ERR_TLS')
      ) {
        throw new NotSentException(`تعذّر الوصول إلى الخادم (${code || msg})`);
      }
      if (idempotent) {
        throw new NotSentException(`انقطع الاتصال أثناء الطلب: ${msg}`);
      }
      throw new AmbiguousPostException(`انقطع الاتصال أثناء إرسال الحجز: ${msg}`);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }

    const retryAfter = res.headers.get('retry-after');
    const text = await res.text();
    if (res.status < 200 || res.status >= 300) {
      if (res.status === 429 || res.status === 408 || (res.status === 503 && retryAfter)) {
        throw new RetryableHttpException(res.status, text, retryAfter);
      }
      throw new HttpStatusException(res.status, text, retryAfter);
    }
    return text;
  }

  private async getWeb(path: string, signal?: AbortSignal): Promise<string> {
    if (!this.session) throw new AuthException('لا توجد جلسة نشطة');
    const headers: Record<string, string> = {
      Accept: 'application/json, text/plain, */*',
      'Content-Type': 'application/json; charset=utf-8',
      Authorization: this.session.token,
      'X-IND-ID': this.session.individu,
    };
    if (this.session.dia) headers['X-DIA-ID'] = this.session.dia;
    return this.request('GET', `${WEBETU}${path}`, headers, null, true, signal);
  }

  private async onou(
    method: string,
    path: string,
    bodyObj: Record<string, unknown> | null,
    idempotent: boolean,
    signal?: AbortSignal
  ): Promise<Record<string, unknown>> {
    if (!this.session) throw new AuthException('لا توجد جلسة نشطة');
    const raw = bodyObj ? JSON.stringify(bodyObj) : '';
    const ts = String(Math.floor(Date.now() / 1000));
    const nonce = crypto.randomBytes(16).toString('base64url');
    const sig = crypto
      .createHmac('sha256', DEFAULT_HMAC_KEY)
      .update(`${ts}|${nonce}|${raw}`)
      .digest('hex');

    const headers: Record<string, string> = {
      Accept: 'application/json',
      Authorization: `Bearer ${this.session.token}`,
      'X-Timestamp': ts,
      'X-Nonce': nonce,
      'X-Signature': sig,
    };
    if (bodyObj) headers['Content-Type'] = 'application/json; charset=utf-8';

    const text = await this.request(method, `${ONOU}${path}`, headers, bodyObj ? raw : null, idempotent, signal);
    if (!text.trim()) {
      if (!idempotent) {
        throw new AmbiguousPostException('رد الخادم فارغ ولا يؤكد نتيجة الحجز');
      }
      return {};
    }
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      if (!idempotent) {
        throw new AmbiguousPostException(`رد الخادم غير مفهوم: ${shorten(text)}`);
      }
      throw new Error(`استجابة غير صالحة من الخادم: ${shorten(text)}`);
    }
  }

  async login(username: string, password: string, signal?: AbortSignal): Promise<boolean> {
    if (this.demoMode) {
      if (!username.trim() || !password) {
        throw new AuthException('أدخل بيانات الدخول');
      }
      if (password === 'wrong') {
        throw new AuthException('رفضت الجامعة بيانات الدخول (HTTP 401)؛ تحقق من رقم التسجيل وكلمة المرور');
      }
      this.session = {
        token: 'demo-webetu-token',
        uuid: `demo-${username.trim()}`,
        individu: '10001',
        year: '2026',
        dia: '55001',
        wilaya: '16',
        residence: '42',
        onouToken: 'demo-onou-token',
      };
      return true;
    }

    let authResp: Record<string, unknown>;
    try {
      const raw = await this.request(
        'POST',
        `${WEBETU}/api/authentication/v1/`,
        {
          Accept: 'application/json',
          'Content-Type': 'application/json; charset=utf-8',
        },
        JSON.stringify({ username, password }),
        true,
        signal
      );
      authResp = JSON.parse(raw) as Record<string, unknown>;
    } catch (err) {
      if (err instanceof HttpStatusException && [400, 401, 403].includes(err.status)) {
        throw new AuthException(
          `رفضت الجامعة بيانات الدخول (HTTP ${err.status})؛ تحقق من رقم التسجيل وكلمة المرور`
        );
      }
      throw err;
    }

    const token = findDeep(authResp, 'token');
    const uuid = findDeep(authResp, 'uuid');
    const individu = findDeep(authResp, 'idIndividu');
    if (!token || !uuid || !individu) {
      throw new Error('بيانات الدخول غير مكتملة');
    }

    this.session = {
      token,
      uuid,
      individu,
      year: '',
      dia: '',
      wilaya: '',
      residence: '',
      onouToken: '',
    };

    const year = parseJsonValue(await this.getWeb('/api/infos/AnneeAcademiqueEncours', signal), 'id');
    if (!year) throw new Error('تعذّر تحديد السنة الجامعية الحالية');
    this.session.year = year;

    const dia = parseJsonValue(
      await this.getWeb(`/api/infos/bac/${uuid}/anneeAcademique/${year}/dia`, signal),
      'id'
    );
    if (!dia) throw new Error('تعذّر تحديد ملف التسجيل الجامعي');
    this.session.dia = dia;

    const wilayaRaw = await this.getWeb(`/api/infos/wilayaInscription/${dia}`, signal);
    const wilaya =
      parseJsonValue(wilayaRaw, 'codeWilaya') ||
      parseJsonValue(wilayaRaw, 'code') ||
      parseJsonValue(wilayaRaw, 'wilaya') ||
      '';
    this.session.wilaya = wilaya;

    const residence =
      parseJsonValue(await this.getWeb(`/api/infos/bac/${uuid}/demandesHebregement`, signal), 'idResidance') || '';
    this.session.residence = residence;

    const onouRes = await this.onou(
      'POST',
      '/api/loginpwebetu',
      {
        uuid,
        wilaya,
        residence: toLong(residence),
        token,
      },
      true,
      signal
    );
    const onouToken = findDeep(onouRes, 'token');
    if (!onouToken) return false;
    this.session.onouToken = onouToken;
    return true;
  }

  async depots(signal?: AbortSignal): Promise<Depot[]> {
    if (this.demoMode) {
      return DEMO_DEPOTS.map((d) => ({ ...d }));
    }
    if (!this.session) throw new AuthException('لا توجد جلسة نشطة');
    const q = `/api/getdepotres?uuid=${encodeURIComponent(this.session.uuid)}&wilaya=${encodeURIComponent(
      this.session.wilaya
    )}&residence=${encodeURIComponent(this.session.residence)}&token=${encodeURIComponent(this.session.token)}`;
    const res = await this.onou('GET', q, null, true, signal);
    const arr = Array.isArray(res.depots) ? res.depots : null;
    if (!arr) throw new Error('لم تصل قائمة المطاعم');
    const out: Depot[] = [];
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const x = item as Record<string, unknown>;
      const id = String(x.id ?? '').trim();
      if (!id) continue;
      out.push({
        id,
        name: String(x.nameAR ?? x.nameFR ?? id),
        breakfast: Boolean(x.breakfast),
        lunch: Boolean(x.lunch),
        dinner: Boolean(x.dinner),
      });
    }
    return out;
  }

  async reserve(
    depot: Depot,
    date: string,
    meal: number,
    treatAsIdempotent: boolean,
    signal?: AbortSignal
  ): Promise<void> {
    const depotId = Number.parseInt(depot.id.trim(), 10);
    if (!Number.isFinite(depotId)) {
      throw new BusinessRejectionException(`معرّف المطعم غير صالح: ${depot.id}`);
    }

    if (this.demoMode) {
      await new Promise((r) => setTimeout(r, 200));
      if (signal?.aborted) throw new NotSentException('تم إلغاء العملية');
      // Overwrites latest booking for (date, meal), matching ONOU behavior
      this.demoReservations.set(`${date}|${meal}`, { depotId: depot.id, updatedAt: Date.now() });
      return;
    }

    if (!this.session) throw new AuthException('لا توجد جلسة نشطة');
    const inner = JSON.stringify({ date_reserve: date, menu_type: meal, idDepot: depotId });
    const res = await this.onou(
      'POST',
      '/api/reservemeal',
      {
        uuid: this.session.uuid,
        wilaya: this.session.wilaya,
        residence: toLong(this.session.residence),
        token: this.session.token,
        details: [inner],
      },
      treatAsIdempotent,
      signal
    );

    if ('success' in res && !res.success) {
      throw new BusinessRejectionException(`الخادم رفض الحجز بشكل صريح: ${shorten(JSON.stringify(res))}`);
    }
    const state = String(res.status ?? '');
    if (state.toLowerCase() === 'failed' || state.toLowerCase() === 'error') {
      throw new BusinessRejectionException(`الخادم أعلن فشل الحجز: ${shorten(JSON.stringify(res))}`);
    }
  }
}
