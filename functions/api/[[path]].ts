// functions/api/[[path]].ts
import {
  buildClearSessionCookie,
  buildSessionCookie,
  isAdmin,
  validatePassword,
} from './lib/auth';
import {
  getEarliestBookableDate,
  getAdminEarliestBookableDate,
  getTodayJst,
  addDays,
  canBookSlot,
  isDateBookable,
  isAdminDateBookable,
  getRemainingCapacity,
  getAvailableScales,
  isDayFull,
} from './lib/slots';
import {
  acceptReservation,
  setGoogleEventId,
  createReservation,
  createMember,
  deleteMember,
  formatMemberLabel,
  getAllMembers,
  getAllReservations,
  getAvailableMemberIdsOnDate,
  getAvailabilityInRange,
  getMemberById,
  getReservationById,
  getReservationsByDate,
  getReservationsInRange,
  getPublicUpcomingReservations,
  getPublicRecentPastReservations,
  hasReservationsBeforeDate,
  getPublicOlderReservations,
  type ReservationListCursor,
  hasStaffOnDate,
  setMemberAvailability,
  toggleMemberAvailability,
  updateMemberColor,
  updateMemberDiscordUserId,
  updateReservationAdmin,
  updateReservationContent,
  deleteReservation,
  type Member,
  type Reservation,
} from './lib/db';
import { adminRescheduleReservation } from './lib/reschedule';
import { guestRetryFailedReservation } from './lib/retry-reservation';
import {
  checkShiftRemovalBlocked,
  checkShiftRemovalBlockedForDates,
  isMemberAvailableOnDate,
  isValidDiscordUserId,
  type ShiftBlockReservation,
} from './lib/shift-guard';
import { notifyReservationApplication, notifyReservationModified } from './lib/discord';
import {
  createCalendarEventForReservation,
  deleteCalendarEvent,
  testGoogleCalendarConnection,
} from './lib/google-calendar';
import {
  canEditReservation,
  validateGuestStaffAvailability,
  validateReservationContentFields,
  validateReservationSlot,
  type ReservationContentInput,
} from './lib/reservation-edit';
import { isValidColorIndex } from './lib/shifts';
import { isValidHomeroom, gradeFromHomeroom } from './lib/homeroom';
import {
  abortUpload,
  completeUpload,
  initiateUpload,
  simpleUpload,
  uploadPart,
  verifyR2Key,
  streamPrintFile,
} from './lib/upload';
import { error, json } from './lib/response';
import type { PrintScale } from './lib/slots';
import {
  canAccessReservation,
  handleAuthLogout,
  handleAuthProfile,
  handleAuthSendCode,
  handleAuthSession,
  handleAuthVerifyCode,
  handleOAuthCallback,
  handleOAuthLoginStart,
  resolveReservationIdentity,
} from './lib/auth-handlers';
import { getAuthenticatedUser } from './lib/user-auth';
import {
  buildClearDevSessionCookie,
  buildDevSessionCookie,
  isDevAuthenticated,
  validateDevPassword,
} from './lib/dev-auth';
import { getAllUsers } from './lib/users-db';

interface Env {
  DB: D1Database;
  STL_BUCKET: R2Bucket;
  ADMIN_PASSWORD: string;
  SESSION_SECRET: string;
  DISCORD_WEBHOOK_URL?: string;
  GOOGLE_CALENDAR_ID?: string;
  GOOGLE_SERVICE_ACCOUNT_EMAIL?: string;
  GOOGLE_PRIVATE_KEY?: string;
  GOOGLE_OAUTH_CLIENT_ID?: string;
  GOOGLE_OAUTH_CLIENT_SECRET?: string;
  MICROSOFT_OAUTH_CLIENT_ID?: string;
  MICROSOFT_OAUTH_CLIENT_SECRET?: string;
  EMAIL?: SendEmail;
  AUTH_EMAIL_FROM?: string;
  AUTH_EMAIL_FROM_NAME?: string;
  RESEND_API_KEY?: string;
  DEV_PASSWORD?: string;
}

/** Parses route segments from the catch-all path param. */
function parsePath(path: string | string[] | undefined): string[] {
  if (Array.isArray(path)) return path.filter(Boolean);
  return (path ?? '').split('/').filter(Boolean);
}

/** Returns first/last day of month for calendar queries. */
function getMonthRange(year: number, month: number): { start: string; end: string } {
  const start = `${year}-${String(month).padStart(2, '0')}-01`;
  const lastDay = new Date(year, month, 0).getDate();
  const end = `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  return { start, end };
}

/** Resolves print staff display label from member ID map. */
function resolvePrintStaffLabel(
  r: Reservation,
  memberMap: Map<string, Member>
): string | null {
  if (!r.print_staff_member_id) return null;
  const member = memberMap.get(r.print_staff_member_id);
  return member ? formatMemberLabel(member) : null;
}

/** Formats reservation for public calendar API. */
function publicCalendarReservation(r: Reservation, memberMap: Map<string, Member>) {
  return {
    id: r.id,
    print_scale: r.print_scale,
    desired_date: r.desired_date,
    status: r.status,
    title: r.title,
    print_staff: resolvePrintStaffLabel(r, memberMap),
    retryable: r.status === 'failed',
  };
}

/** Formats reservation for public detail API (PII excluded). */
function publicReservationDetail(r: Reservation, memberMap: Map<string, Member>) {
  return {
    id: r.id,
    title: r.title,
    print_scale: r.print_scale,
    desired_date: r.desired_date,
    status: r.status,
    purpose: r.purpose,
    purpose_other: r.purpose_other || null,
    summary: r.summary || null,
    print_notes: r.print_notes || null,
    print_staff: resolvePrintStaffLabel(r, memberMap),
    status_comment: r.status_comment || null,
    stl_filename: r.stl_filename,
    stl_size_bytes: r.stl_size_bytes,
    retryable: r.status === 'failed',
    editable: canEditReservation(r) && r.status !== 'failed',
  };
}

/** Builds a member ID lookup map. */
async function buildMemberMap(db: D1Database): Promise<Map<string, Member>> {
  const members = await getAllMembers(db);
  return new Map(members.map((m) => [m.id, m]));
}

/** Returns 409 when shift removal is blocked by existing reservations. */
function shiftBlockError(date: string, reservations: ShiftBlockReservation[]): Response {
  return error('この日には予約があるため、対応者を外せません。予約の日付を変更してください', 409, {
    code: 'RESERVATIONS_ON_DATE',
    date,
    reservations,
  });
}

/** Enriches a reservation with print staff label for admin responses. */
function enrichReservationForAdmin(r: Reservation, memberMap: Map<string, Member>) {
  return {
    ...r,
    print_staff_label: resolvePrintStaffLabel(r, memberMap),
  };
}

/** Verifies guest cancel identity against a reservation. */
function verifyGuestIdentity(
  reservation: Reservation,
  homeroom: string,
  studentNumber: number,
  studentName: string
): boolean {
  return (
    reservation.homeroom === homeroom &&
    reservation.student_number === studentNumber &&
    reservation.student_name === studentName
  );
}

/** Applies reservation content edit: validates, updates DB, clears calendar, notifies Discord. */
async function applyReservationContentEdit(
  context: EventContext<Env, string, unknown>,
  reservation: Reservation,
  body: ReservationContentInput,
  options: { guest: boolean }
): Promise<Response> {
  const { env } = context;

  if (!canEditReservation(reservation)) {
    return error('この予約は修正できません', 400);
  }

  const validationError = validateReservationContentFields(body);
  if (validationError) return error(validationError);

  const dateOk = options.guest
    ? isDateBookable(body.desired_date)
    : isAdminDateBookable(body.desired_date);
  if (!dateOk) {
    const minDate = options.guest ? getEarliestBookableDate() : getAdminEarliestBookableDate();
    return error(`希望印刷日は ${minDate} 以降を選択してください`);
  }

  const slotError = await validateReservationSlot(
    env.DB,
    body.desired_date,
    body.print_scale,
    reservation.id
  );
  if (slotError) return error(slotError);

  if (options.guest) {
    const staffError = await validateGuestStaffAvailability(env.DB, body.desired_date);
    if (staffError) return error(staffError);
  }

  let stlR2Key = reservation.stl_r2_key;
  let stlFilename = reservation.stl_filename;
  let stlSizeBytes = reservation.stl_size_bytes;

  if (body.stl_r2_key) {
    if (!body.stl_filename || body.stl_size_bytes === undefined) {
      return error('ファイル情報が不完全です');
    }
    const keyExists = await verifyR2Key(env.STL_BUCKET, body.stl_r2_key);
    if (!keyExists) {
      return error('ファイルが見つかりません。再度アップロードしてください');
    }
    if (body.stl_r2_key !== reservation.stl_r2_key) {
      await env.STL_BUCKET.delete(reservation.stl_r2_key);
    }
    stlR2Key = body.stl_r2_key;
    stlFilename = body.stl_filename;
    stlSizeBytes = Number(body.stl_size_bytes);
  }

  await deleteCalendarEvent(env, reservation.google_event_id);

  await updateReservationContent(env.DB, reservation.id, {
    grade: gradeFromHomeroom(String(body.homeroom)),
    homeroom: String(body.homeroom),
    student_number: Number(body.student_number),
    student_name: String(body.student_name).trim(),
    title: String(body.title).trim(),
    purpose: body.purpose,
    purpose_other: body.purpose === 'other' ? body.purpose_other?.trim() ?? null : null,
    summary: body.summary?.trim() || null,
    print_notes: body.print_notes?.trim() || null,
    print_scale: body.print_scale,
    desired_date: body.desired_date,
    stl_r2_key: stlR2Key,
    stl_filename: stlFilename,
    stl_size_bytes: stlSizeBytes,
  });

  context.waitUntil(
    notifyReservationModified(env.DISCORD_WEBHOOK_URL, {
      title: String(body.title).trim(),
      desired_date: body.desired_date,
      print_scale: body.print_scale,
    })
  );

  const updated = await getReservationById(env.DB, reservation.id);
  const memberMap = await buildMemberMap(env.DB);
  return json({
    reservation: updated
      ? options.guest
        ? publicReservationDetail(updated, memberMap)
        : enrichReservationForAdmin(updated, memberMap)
      : null,
    message: '予約内容を修正しました。再承認をお待ちください',
  });
}

/** Handles all API routes. */
export const onRequest: PagesFunction<Env> = async (context) => {
  const { request, env, params } = context;
  const url = new URL(request.url);
  const segments = parsePath(params.path as string);
  const method = request.method;

  if (method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      },
    });
  }

  try {
    // POST /api/upload/initiate
    if (method === 'POST' && segments[0] === 'upload' && segments[1] === 'initiate') {
      const body = await request.json<{ filename: string; size: number }>();
      if (!body.filename || !body.size) return error('filename と size が必要です');
      const result = await initiateUpload(env, body.filename, body.size);
      return json(result);
    }

    // PUT /api/upload/simple?r2Key=...&filename=...
    if (method === 'PUT' && segments[0] === 'upload' && segments[1] === 'simple') {
      const r2Key = url.searchParams.get('r2Key');
      const filename = url.searchParams.get('filename');
      if (!r2Key || !filename) return error('r2Key と filename が必要です');
      const body = await request.arrayBuffer();
      const result = await simpleUpload(env, r2Key, body, filename);
      return json(result);
    }

    // PUT /api/upload/part?sessionId=...&partNumber=...
    if (method === 'PUT' && segments[0] === 'upload' && segments[1] === 'part') {
      const sessionId = url.searchParams.get('sessionId');
      const partNumber = parseInt(url.searchParams.get('partNumber') ?? '', 10);
      if (!sessionId || !partNumber) return error('sessionId と partNumber が必要です');
      const body = await request.arrayBuffer();
      const part = await uploadPart(env, sessionId, partNumber, body);
      return json(part);
    }

    // POST /api/upload/complete
    if (method === 'POST' && segments[0] === 'upload' && segments[1] === 'complete') {
      const body = await request.json<{ sessionId: string }>();
      if (!body.sessionId) return error('sessionId が必要です');
      const result = await completeUpload(env, body.sessionId);
      return json(result);
    }

    // DELETE /api/upload/abort
    if (method === 'DELETE' && segments[0] === 'upload' && segments[1] === 'abort') {
      const body = await request.json<{ sessionId: string }>();
      if (!body.sessionId) return error('sessionId が必要です');
      await abortUpload(env, body.sessionId);
      return json({ ok: true });
    }

    // --- User auth routes ---
    if (segments[0] === 'auth') {
      if (method === 'GET' && segments[1] === 'session') {
        return handleAuthSession(request, env);
      }
      if (method === 'POST' && segments[1] === 'logout') {
        return handleAuthLogout();
      }
      if (method === 'POST' && segments[1] === 'email' && segments[2] === 'send-code') {
        return handleAuthSendCode(request, env);
      }
      if (method === 'POST' && segments[1] === 'email' && segments[2] === 'verify') {
        return handleAuthVerifyCode(request, env);
      }
      if (method === 'PATCH' && segments[1] === 'profile') {
        return handleAuthProfile(request, env);
      }
      if (method === 'GET' && segments[1] === 'google' && segments[2] === 'login') {
        return handleOAuthLoginStart(request, env, 'google');
      }
      if (method === 'GET' && segments[1] === 'google' && segments[2] === 'callback') {
        return handleOAuthCallback(request, env, 'google');
      }
      if (method === 'GET' && segments[1] === 'microsoft' && segments[2] === 'login') {
        return handleOAuthLoginStart(request, env, 'microsoft');
      }
      if (method === 'GET' && segments[1] === 'microsoft' && segments[2] === 'callback') {
        return handleOAuthCallback(request, env, 'microsoft');
      }
    }

    // POST /api/reservations
    if (method === 'POST' && segments[0] === 'reservations' && segments.length === 1) {
      const authUser = await getAuthenticatedUser(request, env);
      const body = await request.json<{
        homeroom?: string;
        student_number?: number;
        student_name?: string;
        title: string;
        purpose: 'ss_s_tan' | 'club' | 'other';
        purpose_other?: string;
        summary?: string;
        print_notes?: string;
        print_scale: PrintScale;
        desired_date: string;
        stl_r2_key: string;
        stl_filename: string;
        stl_size_bytes: number;
      }>();

      const identity = resolveReservationIdentity(authUser, body);
      if ('error' in identity) return error(identity.error);

      const required = [
        'title',
        'purpose', 'print_scale', 'desired_date',
        'stl_r2_key', 'stl_filename', 'stl_size_bytes',
      ] as const;

      for (const field of required) {
        if (body[field] === undefined || body[field] === null || body[field] === '') {
          return error(`${field} は必須です`);
        }
      }

      if (!['small', 'medium', 'large'].includes(body.print_scale)) {
        return error('印刷規模が不正です');
      }

      if (!['ss_s_tan', 'club', 'other'].includes(body.purpose)) {
        return error('目的が不正です');
      }

      if (body.purpose === 'other' && !body.purpose_other?.trim()) {
        return error('目的が「その他」の場合は内容を入力してください');
      }

      if (!isValidHomeroom(String(identity.homeroom))) {
        return error('ホームルームは 101〜109、201〜209、301〜309 から選択してください');
      }

      if (!isDateBookable(body.desired_date)) {
        return error(`希望印刷日は ${getEarliestBookableDate()} 以降を選択してください`);
      }

      const existing = await getReservationsByDate(env.DB, body.desired_date);
      const existingScales = existing.map((r) => r.print_scale);
      if (isDayFull(existingScales)) {
        return error('この日はもう満杯です。別の日付を選んでください');
      }

      if (!canBookSlot(existingScales, body.print_scale)) {
        const available = getAvailableScales(existingScales);
        if (hasSmallConflict(existingScales, body.print_scale)) {
          return error('この日はスモール印刷が入っているため、ミディアム・ラージは選択できません');
        }
        return error('選択した日付の予約枠がいっぱいです。別の日付を選んでください');
      }

      const staffAvailable = await hasStaffOnDate(env.DB, body.desired_date);
      if (!staffAvailable) {
        return error('この日は対応可能な印刷担当者がいないため予約できません');
      }

      const keyExists = await verifyR2Key(env.STL_BUCKET, body.stl_r2_key);
      if (!keyExists) {
        return error('ファイルが見つかりません。再度アップロードしてください');
      }

      const reservation: Reservation = {
        id: crypto.randomUUID(),
        grade: gradeFromHomeroom(String(identity.homeroom)),
        homeroom: String(identity.homeroom),
        student_number: Number(identity.student_number),
        student_name: String(identity.student_name),
        title: String(body.title).trim(),
        purpose: body.purpose as Reservation['purpose'],
        purpose_other: body.purpose_other ?? null,
        summary: body.summary?.trim() || null,
        print_notes: body.print_notes?.trim() || null,
        print_scale: body.print_scale,
        desired_date: body.desired_date,
        stl_r2_key: body.stl_r2_key,
        stl_filename: body.stl_filename,
        stl_size_bytes: Number(body.stl_size_bytes),
        status: 'applied',
        status_comment: null,
        print_staff: null,
        print_staff_member_id: null,
        delivery_staff: null,
        google_event_id: null,
        user_id: authUser?.id ?? null,
        created_at: new Date().toISOString(),
      };

      await createReservation(env.DB, reservation);

      context.waitUntil(
        notifyReservationApplication(env.DISCORD_WEBHOOK_URL, {
          title: reservation.title,
          desired_date: reservation.desired_date,
          print_scale: reservation.print_scale,
        })
      );

      return json({ id: reservation.id, message: '予約申請を受け付けました' }, 201);
    }

    const RECENT_PAST_DAYS = 7;
    const OLDER_PAGE_SIZE = 15;

    // GET /api/calendar/reservation-list — upcoming + recent past
    if (method === 'GET' && segments[0] === 'calendar' && segments[1] === 'reservation-list' && segments.length === 2) {
      const today = url.searchParams.get('today') ?? getTodayJst();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) {
        return error('today が不正です');
      }

      const recentPastStart = addDays(today, -RECENT_PAST_DAYS);
      const memberMap = await buildMemberMap(env.DB);
      const [upcoming, recentPast] = await Promise.all([
        getPublicUpcomingReservations(env.DB, today),
        getPublicRecentPastReservations(env.DB, recentPastStart, today),
      ]);
      const hasOlderPast = await hasReservationsBeforeDate(env.DB, recentPastStart);

      return json({
        today,
        recentPastStart,
        upcoming: upcoming.map((r) => publicCalendarReservation(r, memberMap)),
        recentPast: recentPast.map((r) => publicCalendarReservation(r, memberMap)),
        hasOlderPast,
      });
    }

    // GET /api/calendar/reservation-list/older — paginated older past
    if (
      method === 'GET' &&
      segments[0] === 'calendar' &&
      segments[1] === 'reservation-list' &&
      segments[2] === 'older' &&
      segments.length === 3
    ) {
      const today = url.searchParams.get('today') ?? getTodayJst();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) {
        return error('today が不正です');
      }

      const recentPastStart = addDays(today, -RECENT_PAST_DAYS);
      const cursorDate = url.searchParams.get('cursor_date');
      const cursorCreatedAt = url.searchParams.get('cursor_created_at');
      const cursorId = url.searchParams.get('cursor_id');

      let cursor: ReservationListCursor | null = null;
      if (cursorDate && cursorCreatedAt && cursorId) {
        cursor = {
          desired_date: cursorDate,
          created_at: cursorCreatedAt,
          id: cursorId,
        };
      }

      const memberMap = await buildMemberMap(env.DB);
      const batch = await getPublicOlderReservations(
        env.DB,
        recentPastStart,
        OLDER_PAGE_SIZE + 1,
        cursor
      );
      const hasMore = batch.length > OLDER_PAGE_SIZE;
      const page = batch.slice(0, OLDER_PAGE_SIZE);
      const last = page[page.length - 1];

      return json({
        reservations: page.map((r) => publicCalendarReservation(r, memberMap)),
        hasMore,
        cursor: last
          ? {
              desired_date: last.desired_date,
              created_at: last.created_at,
              id: last.id,
            }
          : null,
      });
    }

    // GET /api/calendar?year=2026&month=6
    if (method === 'GET' && segments[0] === 'calendar' && segments.length === 1) {
      const year = parseInt(url.searchParams.get('year') ?? '', 10);
      const month = parseInt(url.searchParams.get('month') ?? '', 10);
      if (!year || !month) return error('year と month が必要です');

      const { start, end } = getMonthRange(year, month);
      const reservations = await getReservationsInRange(env.DB, start, end);
      const memberMap = await buildMemberMap(env.DB);
      const shiftAvailability = await getAvailabilityInRange(env.DB, start, end);
      const staffCountByDate: Record<string, number> = {};
      for (const row of shiftAvailability) {
        staffCountByDate[row.date] = (staffCountByDate[row.date] ?? 0) + 1;
      }
      return json({
        year,
        month,
        earliestBookable: getEarliestBookableDate(),
        staffAvailableDates: Object.keys(staffCountByDate),
        staffCountByDate,
        reservations: reservations.map((r) => publicCalendarReservation(r, memberMap)),
      });
    }

    // GET /api/reservations/:id
    if (method === 'GET' && segments[0] === 'reservations' && segments.length === 2) {
      const reservation = await getReservationById(env.DB, segments[1]);
      if (!reservation || reservation.status === 'cancelled') {
        return error('予約が見つかりません', 404);
      }
      const memberMap = await buildMemberMap(env.DB);
      return json({ reservation: publicReservationDetail(reservation, memberMap) });
    }

    // PATCH /api/reservations/:id — guest content edit with identity verification
    if (method === 'PATCH' && segments[0] === 'reservations' && segments.length === 2) {
      const authUser = await getAuthenticatedUser(request, env);
      const body = await request.json<
        ReservationContentInput & {
          homeroom?: string;
          student_number?: number;
          student_name?: string;
        }
      >();

      const reservation = await getReservationById(env.DB, segments[1]);
      if (!reservation || reservation.status === 'cancelled') {
        return error('予約が見つかりません', 404);
      }

      const identity = resolveReservationIdentity(authUser, body);
      if ('error' in identity) {
        if (!authUser) return error('本人確認のため、ホームルーム・出席番号・名前を入力してください');
        return error(identity.error);
      }

      if (!canAccessReservation(authUser, reservation, identity)) {
        return error('本人確認に失敗しました。入力内容を確認してください', 403);
      }

      return applyReservationContentEdit(
        context,
        reservation,
        {
          ...body,
          homeroom: identity.homeroom,
          student_number: identity.student_number,
          student_name: identity.student_name,
        },
        { guest: true }
      );
    }

    // POST /api/reservations/:id/retry — guest retry after print failure
    if (method === 'POST' && segments[0] === 'reservations' && segments[2] === 'retry' && segments.length === 3) {
      const authUser = await getAuthenticatedUser(request, env);
      const body = await request.json<{
        homeroom?: string;
        student_number?: number;
        student_name?: string;
        desired_date: string;
        title: string;
        purpose: Reservation['purpose'];
        purpose_other?: string | null;
        summary?: string | null;
        print_notes?: string | null;
        print_scale: Reservation['print_scale'];
        stl_r2_key?: string;
        stl_filename?: string;
        stl_size_bytes?: number;
      }>();

      const failedReservation = await getReservationById(env.DB, segments[1]);
      if (!failedReservation || failedReservation.status !== 'failed') {
        return error('印刷失敗の予約のみ再予約できます', 400);
      }

      const identity = resolveReservationIdentity(authUser, body);
      if ('error' in identity) {
        if (!authUser) return error('本人確認のため、ホームルーム・出席番号・名前を入力してください');
        return error(identity.error);
      }

      if (!canAccessReservation(authUser, failedReservation, identity)) {
        return error('本人確認に失敗しました。入力内容を確認してください', 403);
      }

      if (!isValidHomeroom(String(identity.homeroom))) {
        return error('ホームルームが不正です');
      }

      try {
        const created = await guestRetryFailedReservation(env, segments[1], {
          ...body,
          homeroom: identity.homeroom,
          student_number: identity.student_number,
          student_name: identity.student_name,
        }, authUser?.id ?? null);
        const memberMap = await buildMemberMap(env.DB);

        context.waitUntil(
          notifyReservationApplication(env.DISCORD_WEBHOOK_URL, {
            title: created.title,
            desired_date: created.desired_date,
            print_scale: created.print_scale,
          })
        );

        return json({
          reservation: publicReservationDetail(created, memberMap),
          message: '再予約を申請しました。受領後に確定します。',
        });
      } catch (err) {
        return error(err instanceof Error ? err.message : '再予約に失敗しました');
      }
    }

    // POST /api/reservations/:id/cancel — guest cancel with identity verification
    if (method === 'POST' && segments[0] === 'reservations' && segments[2] === 'cancel' && segments.length === 3) {
      const authUser = await getAuthenticatedUser(request, env);
      const body = await request.json<{
        homeroom?: string;
        student_number?: number;
        student_name?: string;
      }>();

      const reservation = await getReservationById(env.DB, segments[1]);
      if (!reservation || reservation.status === 'cancelled') {
        return error('予約が見つかりません', 404);
      }

      const identity = resolveReservationIdentity(authUser, body);
      if ('error' in identity) {
        if (!authUser) return error('ホームルーム・出席番号・名前を入力してください');
        return error(identity.error);
      }

      if (!isValidHomeroom(String(identity.homeroom))) {
        return error('ホームルームが不正です');
      }

      if (!canAccessReservation(authUser, reservation, identity)) {
        return error('本人確認に失敗しました。入力内容を確認してください', 403);
      }

      await deleteCalendarEvent(env, reservation.google_event_id);
      await env.STL_BUCKET.delete(reservation.stl_r2_key);
      await deleteReservation(env.DB, segments[1]);
      return json({ ok: true, message: '予約を取り消しました' });
    }

    // GET /api/calendar/availability?date=2026-06-09&scale=small
    if (method === 'GET' && segments[0] === 'calendar' && segments[1] === 'availability') {
      const date = url.searchParams.get('date');
      const scale = url.searchParams.get('scale') as PrintScale | null;
      const excludeId = url.searchParams.get('exclude_reservation_id');
      if (!date) return error('date が必要です');

      const existing = await getReservationsByDate(env.DB, date);
      const filtered = excludeId ? existing.filter((r) => r.id !== excludeId) : existing;
      const existingScales = filtered.map((r) => r.print_scale);
      const remaining = getRemainingCapacity(existingScales);
      const bookable = isDateBookable(date);
      const availableScales = getAvailableScales(existingScales);
      const full = isDayFull(existingScales);
      const staffAvailable = await hasStaffOnDate(env.DB, date);
      const slotOk = scale ? canBookSlot(existingScales, scale) : !full;
      const canBook = bookable && staffAvailable && slotOk;

      return json({
        date,
        bookable,
        remaining,
        canBook,
        isFull: full,
        staffAvailable,
        availableScales,
        count: filtered.length,
        scales: existingScales,
      });
    }

    // POST /api/dev/login
    if (method === 'POST' && segments[0] === 'dev' && segments[1] === 'login') {
      const body = await request.json<{ password: string }>();
      if (!validateDevPassword(body.password ?? '', env)) {
        return error('パスワードが正しくありません', 401);
      }
      const secure = url.protocol === 'https:';
      const cookie = await buildDevSessionCookie(env, secure);
      return json({ ok: true }, 200, { 'Set-Cookie': cookie });
    }

    const devRoutes = segments[0] === 'dev';
    if (devRoutes && !(segments[1] === 'login' && method === 'POST')) {
      const authed = await isDevAuthenticated(request, env);
      if (!authed) return error('認証が必要です', 401);
    }

    // POST /api/dev/logout
    if (method === 'POST' && segments[0] === 'dev' && segments[1] === 'logout') {
      return json({ ok: true }, 200, { 'Set-Cookie': buildClearDevSessionCookie() });
    }

    // GET /api/dev/session
    if (method === 'GET' && segments[0] === 'dev' && segments[1] === 'session') {
      return json({ authenticated: true });
    }

    // GET /api/dev/users
    if (method === 'GET' && segments[0] === 'dev' && segments[1] === 'users') {
      const users = await getAllUsers(env.DB);
      return json({ users, count: users.length });
    }

    // POST /api/admin/login
    if (method === 'POST' && segments[0] === 'admin' && segments[1] === 'login') {
      const body = await request.json<{ password: string }>();
      if (!validatePassword(body.password ?? '', env)) {
        return error('パスワードが正しくありません', 401);
      }
      const secure = url.protocol === 'https:';
      const cookie = await buildSessionCookie(env, secure);
      return json({ ok: true }, 200, { 'Set-Cookie': cookie });
    }

    // Admin routes require authentication
    const adminRoutes = segments[0] === 'admin';
    if (adminRoutes && !(segments[1] === 'login' && method === 'POST')) {
      const authed = await isAdmin(request, env);
      if (!authed) return error('認証が必要です', 401);
    }

    // POST /api/admin/logout
    if (method === 'POST' && segments[0] === 'admin' && segments[1] === 'logout') {
      return json({ ok: true }, 200, { 'Set-Cookie': buildClearSessionCookie() });
    }

    // GET /api/admin/session
    if (method === 'GET' && segments[0] === 'admin' && segments[1] === 'session') {
      return json({ authenticated: true });
    }

    // GET /api/admin/calendar/availability?date=2026-06-09&scale=small
    if (
      method === 'GET' &&
      segments[0] === 'admin' &&
      segments[1] === 'calendar' &&
      segments[2] === 'availability'
    ) {
      const date = url.searchParams.get('date');
      const scale = url.searchParams.get('scale') as PrintScale | null;
      const excludeId = url.searchParams.get('exclude_reservation_id');
      if (!date) return error('date が必要です');

      const existing = await getReservationsByDate(env.DB, date);
      const filtered = excludeId ? existing.filter((r) => r.id !== excludeId) : existing;
      const existingScales = filtered.map((r) => r.print_scale);
      const remaining = getRemainingCapacity(existingScales);
      const bookable = isAdminDateBookable(date);
      const availableScales = getAvailableScales(existingScales);
      const full = isDayFull(existingScales);
      const slotOk = scale ? canBookSlot(existingScales, scale) : !full;
      const canBook = bookable && slotOk;

      return json({
        date,
        bookable,
        remaining,
        canBook,
        isFull: full,
        availableScales,
        count: filtered.length,
        scales: existingScales,
      });
    }

    // POST /api/admin/reservations
    if (method === 'POST' && segments[0] === 'admin' && segments[1] === 'reservations' && segments.length === 2) {
      const body = await request.json<{
        homeroom: string;
        student_number: number;
        student_name: string;
        title: string;
        purpose: string;
        purpose_other?: string | null;
        summary?: string | null;
        print_notes?: string | null;
        print_scale: PrintScale;
        desired_date: string;
        stl_r2_key: string;
        stl_filename: string;
        stl_size_bytes: number;
      }>();

      const required = [
        'homeroom', 'student_number', 'student_name', 'title',
        'purpose', 'print_scale', 'desired_date',
        'stl_r2_key', 'stl_filename', 'stl_size_bytes',
      ] as const;

      for (const field of required) {
        if (body[field] === undefined || body[field] === null || body[field] === '') {
          return error(`${field} は必須です`);
        }
      }

      if (!['small', 'medium', 'large'].includes(body.print_scale)) {
        return error('印刷規模が不正です');
      }

      if (!['ss_s_tan', 'club', 'other'].includes(body.purpose)) {
        return error('目的が不正です');
      }

      if (body.purpose === 'other' && !body.purpose_other?.trim()) {
        return error('目的が「その他」の場合は内容を入力してください');
      }

      if (!isValidHomeroom(String(body.homeroom))) {
        return error('ホームルームは 101〜109、201〜209、301〜309 から選択してください');
      }

      if (!isAdminDateBookable(body.desired_date)) {
        return error(`希望印刷日は ${getAdminEarliestBookableDate()} 以降を選択してください`);
      }

      const existing = await getReservationsByDate(env.DB, body.desired_date);
      const existingScales = existing.map((r) => r.print_scale);
      if (isDayFull(existingScales)) {
        return error('この日はもう満杯です。別の日付を選んでください');
      }

      if (!canBookSlot(existingScales, body.print_scale)) {
        if (hasSmallConflict(existingScales, body.print_scale)) {
          return error('この日はスモール印刷が入っているため、ミディアム・ラージは選択できません');
        }
        return error('選択した日付の予約枠がいっぱいです。別の日付を選んでください');
      }

      const keyExists = await verifyR2Key(env.STL_BUCKET, body.stl_r2_key);
      if (!keyExists) {
        return error('ファイルが見つかりません。再度アップロードしてください');
      }

      const reservation: Reservation = {
        id: crypto.randomUUID(),
        grade: gradeFromHomeroom(String(body.homeroom)),
        homeroom: String(body.homeroom),
        student_number: Number(body.student_number),
        student_name: String(body.student_name),
        title: String(body.title).trim(),
        purpose: body.purpose as Reservation['purpose'],
        purpose_other: body.purpose_other ?? null,
        summary: body.summary?.trim() || null,
        print_notes: body.print_notes?.trim() || null,
        print_scale: body.print_scale,
        desired_date: body.desired_date,
        stl_r2_key: body.stl_r2_key,
        stl_filename: body.stl_filename,
        stl_size_bytes: Number(body.stl_size_bytes),
        status: 'applied',
        status_comment: null,
        print_staff: null,
        print_staff_member_id: null,
        delivery_staff: null,
        google_event_id: null,
        user_id: null,
        created_at: new Date().toISOString(),
      };

      await createReservation(env.DB, reservation);

      context.waitUntil(
        notifyReservationApplication(env.DISCORD_WEBHOOK_URL, {
          title: reservation.title,
          desired_date: reservation.desired_date,
          print_scale: reservation.print_scale,
        })
      );

      const memberMap = await buildMemberMap(env.DB);
      return json(
        { id: reservation.id, reservation: enrichReservationForAdmin(reservation, memberMap) },
        201
      );
    }

    // GET /api/admin/reservations
    if (method === 'GET' && segments[0] === 'admin' && segments[1] === 'reservations' && segments.length === 2) {
      const reservations = await getAllReservations(env.DB);
      const memberMap = await buildMemberMap(env.DB);
      return json({ reservations: reservations.map((r) => enrichReservationForAdmin(r, memberMap)) });
    }

    // GET /api/admin/reservations/:id
    if (method === 'GET' && segments[0] === 'admin' && segments[1] === 'reservations' && segments.length === 3) {
      const reservation = await getReservationById(env.DB, segments[2]);
      if (!reservation) return error('予約が見つかりません', 404);
      const memberMap = await buildMemberMap(env.DB);
      const availableIds = await getAvailableMemberIdsOnDate(env.DB, reservation.desired_date);
      const members = await getAllMembers(env.DB);
      const available_staff = members.filter(
        (m) =>
          availableIds.includes(m.id) ||
          m.id === reservation.print_staff_member_id
      );
      return json({
        reservation: enrichReservationForAdmin(reservation, memberMap),
        available_staff,
      });
    }

    // PATCH /api/admin/reservations/:id
    if (method === 'PATCH' && segments[0] === 'admin' && segments[1] === 'reservations' && segments.length === 3) {
      const body = await request.json<{
        print_staff_member_id?: string | null;
        status?: string;
        status_comment?: string | null;
      }>();

      const validStatuses = ['applied', 'accepted', 'printing', 'delivered', 'failed', 'cancelled'];
      if (body.status && !validStatuses.includes(body.status)) {
        return error('ステータスが不正です');
      }

      let statusComment: string | null | undefined = undefined;
      if (body.status_comment !== undefined) {
        const trimmed = body.status_comment?.trim() ?? '';
        if (trimmed.length > 500) {
          return error('ステータスコメントは500文字以内で入力してください');
        }
        statusComment = trimmed || null;
      }

      const existing = await getReservationById(env.DB, segments[2]);
      if (!existing) return error('予約が見つかりません', 404);

      if (body.status === 'accepted' && existing.status === 'applied') {
        return error('申請中の予約は「予約を受領」ボタンから受領してください', 400);
      }

      if (body.print_staff_member_id) {
        const member = await getMemberById(env.DB, body.print_staff_member_id);
        if (!member) return error('指定されたメンバーが見つかりません', 400);
        const availableIds = await getAvailableMemberIdsOnDate(env.DB, existing.desired_date);
        if (
          !availableIds.includes(body.print_staff_member_id) &&
          body.print_staff_member_id !== existing.print_staff_member_id
        ) {
          return error('この日に対応可能なメンバーのみ割り当てできます', 400);
        }
      }

      await updateReservationAdmin(env.DB, segments[2], {
        ...body,
        status_comment: statusComment,
      });
      const updated = await getReservationById(env.DB, segments[2]);
      const memberMap = await buildMemberMap(env.DB);
      return json({ reservation: updated ? enrichReservationForAdmin(updated, memberMap) : null });
    }

    // PATCH /api/admin/reservations/:id/content — admin content edit (no identity check)
    if (
      method === 'PATCH' &&
      segments[0] === 'admin' &&
      segments[1] === 'reservations' &&
      segments[3] === 'content' &&
      segments.length === 4
    ) {
      const body = await request.json<ReservationContentInput>();
      const reservation = await getReservationById(env.DB, segments[2]);
      if (!reservation) return error('予約が見つかりません', 404);

      return applyReservationContentEdit(context, reservation, body, { guest: false });
    }

    // PATCH /api/admin/reservations/:id/reschedule — admin date reschedule
    if (
      method === 'PATCH' &&
      segments[0] === 'admin' &&
      segments[1] === 'reservations' &&
      segments[3] === 'reschedule' &&
      segments.length === 4
    ) {
      const body = await request.json<{ desired_date: string }>();
      if (!body.desired_date || !/^\d{4}-\d{2}-\d{2}$/.test(body.desired_date)) {
        return error('desired_date が不正です');
      }

      try {
        const updated = await adminRescheduleReservation(env, segments[2], body.desired_date);
        const memberMap = await buildMemberMap(env.DB);
        return json({ reservation: enrichReservationForAdmin(updated, memberMap) });
      } catch (err) {
        return error(err instanceof Error ? err.message : 'リスケに失敗しました');
      }
    }

    // POST /api/admin/reservations/:id/accept
    if (
      method === 'POST' &&
      segments[0] === 'admin' &&
      segments[1] === 'reservations' &&
      segments[3] === 'accept' &&
      segments.length === 4
    ) {
      const body = await request.json<{ print_staff_member_id: string }>();
      if (!body.print_staff_member_id) {
        return error('印刷担当者を選択してください');
      }

      const existing = await getReservationById(env.DB, segments[2]);
      if (!existing) return error('予約が見つかりません', 404);
      if (existing.status !== 'applied') {
        return error('申請中の予約のみ受領できます', 400);
      }

      const member = await getMemberById(env.DB, body.print_staff_member_id);
      if (!member) return error('指定されたメンバーが見つかりません', 400);

      const availableIds = await getAvailableMemberIdsOnDate(env.DB, existing.desired_date);
      if (!availableIds.includes(body.print_staff_member_id)) {
        return error('この日に対応可能なメンバーのみ割り当てできます', 400);
      }

      const accepted = await acceptReservation(env.DB, segments[2], body.print_staff_member_id);
      if (!accepted) return error('予約の受領に失敗しました', 400);

      const updated = await getReservationById(env.DB, segments[2]);
      const memberMap = await buildMemberMap(env.DB);

      let calendar: { ok: boolean; error?: string } = { ok: false, error: '予約データの取得に失敗しました' };

      if (updated) {
        const calendarResult = await createCalendarEventForReservation(env, updated, memberMap);
        if (calendarResult.ok && calendarResult.eventId) {
          await setGoogleEventId(env.DB, segments[2], calendarResult.eventId);
          calendar = { ok: true };
        } else {
          calendar = { ok: false, error: calendarResult.error ?? 'カレンダーへの追加に失敗しました' };
        }
      }

      const finalReservation = await getReservationById(env.DB, segments[2]);
      return json({
        reservation: finalReservation ? enrichReservationForAdmin(finalReservation, memberMap) : null,
        calendar,
      });
    }

    // GET /api/admin/calendar/status
    if (method === 'GET' && segments[0] === 'admin' && segments[1] === 'calendar' && segments[2] === 'status') {
      const status = await testGoogleCalendarConnection(env);
      return json(status);
    }

    // GET /api/admin/members
    if (method === 'GET' && segments[0] === 'admin' && segments[1] === 'members' && segments.length === 2) {
      const members = await getAllMembers(env.DB);
      return json({ members });
    }

    // POST /api/admin/members
    if (method === 'POST' && segments[0] === 'admin' && segments[1] === 'members' && segments.length === 2) {
      const body = await request.json<{
        homeroom: string;
        student_number: number;
        name: string;
        discord_user_id?: string | null;
      }>();

      if (!body.homeroom || !body.student_number || !body.name?.trim()) {
        return error('ホームルーム・出席番号・名前は必須です');
      }

      if (!isValidHomeroom(String(body.homeroom))) {
        return error('ホームルームは 101〜109、201〜209、301〜309 から選択してください');
      }

      if (!isValidDiscordUserId(body.discord_user_id)) {
        return error('DiscordユーザーIDの形式が不正です（17〜20桁の数字）');
      }

      const existingMembers = await getAllMembers(env.DB);
      const member: Member = {
        id: crypto.randomUUID(),
        homeroom: String(body.homeroom),
        student_number: Number(body.student_number),
        name: String(body.name).trim(),
        color_index: existingMembers.length % 8,
        discord_user_id: body.discord_user_id?.trim() || null,
        created_at: new Date().toISOString(),
      };

      try {
        await createMember(env.DB, member);
      } catch {
        return error('同じホームルーム・出席番号のメンバーが既に登録されています', 409);
      }

      return json({ member }, 201);
    }

    // PATCH /api/admin/members/:id
    if (method === 'PATCH' && segments[0] === 'admin' && segments[1] === 'members' && segments.length === 3) {
      const body = await request.json<{ color_index?: number; discord_user_id?: string | null }>();
      const hasColor = body.color_index !== undefined;
      const hasDiscord = body.discord_user_id !== undefined;

      if (!hasColor && !hasDiscord) {
        return error('color_index または discord_user_id が必要です');
      }

      if (hasColor && !isValidColorIndex(body.color_index!)) {
        return error('color_index が不正です（0〜7）');
      }

      if (hasDiscord && !isValidDiscordUserId(body.discord_user_id)) {
        return error('DiscordユーザーIDの形式が不正です（17〜20桁の数字）');
      }

      const member = await getMemberById(env.DB, segments[2]);
      if (!member) return error('メンバーが見つかりません', 404);

      if (hasColor) {
        await updateMemberColor(env.DB, segments[2], body.color_index!);
      }
      if (hasDiscord) {
        const discordId = body.discord_user_id?.trim() || null;
        await updateMemberDiscordUserId(env.DB, segments[2], discordId);
      }

      const updated = await getMemberById(env.DB, segments[2]);
      return json({ member: updated });
    }

    // DELETE /api/admin/members/:id
    if (method === 'DELETE' && segments[0] === 'admin' && segments[1] === 'members' && segments.length === 3) {
      const deleted = await deleteMember(env.DB, segments[2]);
      if (!deleted) return error('メンバーが見つかりません', 404);
      return json({ ok: true });
    }

    // GET /api/admin/shifts?year=2026&month=6
    if (method === 'GET' && segments[0] === 'admin' && segments[1] === 'shifts' && segments.length === 2) {
      const year = parseInt(url.searchParams.get('year') ?? '', 10);
      const month = parseInt(url.searchParams.get('month') ?? '', 10);
      if (!year || !month) return error('year と month が必要です');

      const { start, end } = getMonthRange(year, month);
      const members = await getAllMembers(env.DB);
      const availability = await getAvailabilityInRange(env.DB, start, end);
      return json({ year, month, members, availability });
    }

    // PUT /api/admin/shifts/availability
    if (method === 'PUT' && segments[0] === 'admin' && segments[1] === 'shifts' && segments[2] === 'availability') {
      const body = await request.json<{
        member_id: string;
        dates: string[];
        available: boolean;
      }>();

      if (!body.member_id || !Array.isArray(body.dates)) {
        return error('member_id と dates が必要です');
      }

      const member = await getMemberById(env.DB, body.member_id);
      if (!member) return error('メンバーが見つかりません', 404);

      const validDates = body.dates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));

      if (body.available === false) {
        const block = await checkShiftRemovalBlockedForDates(env.DB, body.member_id, validDates);
        if (block.blocked && block.date) {
          return shiftBlockError(block.date, block.reservations);
        }
      }

      await setMemberAvailability(env.DB, body.member_id, validDates, body.available !== false);
      return json({ ok: true });
    }

    // POST /api/admin/shifts/toggle
    if (method === 'POST' && segments[0] === 'admin' && segments[1] === 'shifts' && segments[2] === 'toggle') {
      const body = await request.json<{ member_id: string; date: string }>();
      if (!body.member_id || !body.date) return error('member_id と date が必要です');

      const member = await getMemberById(env.DB, body.member_id);
      if (!member) return error('メンバーが見つかりません', 404);

      const isCurrentlyAvailable = await isMemberAvailableOnDate(env.DB, body.member_id, body.date);
      if (isCurrentlyAvailable) {
        const block = await checkShiftRemovalBlocked(env.DB, body.member_id, body.date);
        if (block.blocked) {
          return shiftBlockError(body.date, block.reservations);
        }
      }

      const available = await toggleMemberAvailability(env.DB, body.member_id, body.date);
      return json({ available });
    }

    // DELETE /api/admin/reservations/:id
    if (method === 'DELETE' && segments[0] === 'admin' && segments[1] === 'reservations' && segments.length === 3) {
      const reservation = await getReservationById(env.DB, segments[2]);
      if (!reservation) return error('予約が見つかりません', 404);

      await deleteCalendarEvent(env, reservation.google_event_id);
      await env.STL_BUCKET.delete(reservation.stl_r2_key);
      await deleteReservation(env.DB, segments[2]);
      return json({ ok: true, message: '予約を削除しました' });
    }

    // GET /api/admin/stl/:id
    if (method === 'GET' && segments[0] === 'admin' && segments[1] === 'stl' && segments.length === 3) {
      const reservation = await getReservationById(env.DB, segments[2]);
      if (!reservation) return error('予約が見つかりません', 404);
      return streamPrintFile(env.STL_BUCKET, reservation.stl_r2_key, reservation.stl_filename);
    }

    return error('Not Found', 404);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'サーバーエラーが発生しました';
    return error(message, 500);
  }
};

/** Checks if booking fails due to small/medium-large conflict. */
function hasSmallConflict(existingScales: PrintScale[], newScale: PrintScale): boolean {
  return existingScales.includes('small') && (newScale === 'medium' || newScale === 'large');
}
