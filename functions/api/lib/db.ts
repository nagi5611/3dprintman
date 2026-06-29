// functions/api/lib/db.ts
import type { PrintScale } from './slots';

export interface Reservation {
  id: string;
  grade: number;
  homeroom: string;
  student_number: number;
  student_name: string;
  title: string;
  purpose: 'ss_s_tan' | 'club' | 'other';
  purpose_other: string | null;
  summary: string | null;
  print_notes: string | null;
  print_scale: PrintScale;
  desired_date: string;
  stl_r2_key: string;
  stl_filename: string;
  stl_size_bytes: number;
  status: 'applied' | 'accepted' | 'printing' | 'delivered' | 'failed' | 'cancelled';
  status_comment: string | null;
  print_staff: string | null;
  print_staff_member_id: string | null;
  delivery_staff: string | null;
  google_event_id: string | null;
  user_id: string | null;
  created_at: string;
}

export interface Member {
  id: string;
  homeroom: string;
  student_number: number;
  name: string;
  color_index: number;
  discord_user_id: string | null;
  created_at: string;
}

export interface MemberAvailability {
  member_id: string;
  date: string;
}

/** Formats a member for dropdown display. */
export function formatMemberLabel(member: Member): string {
  return `${member.name}（${member.homeroom}）`;
}

export interface UploadSession {
  id: string;
  upload_id: string;
  r2_key: string;
  filename: string;
  total_size: number;
  part_size: number;
  parts_json: string;
  status: string;
  created_at: string;
}

export interface UploadedPart {
  partNumber: number;
  etag: string;
}

/** Fetches active reservations for a given date. */
export async function getReservationsByDate(db: D1Database, date: string): Promise<Reservation[]> {
  const result = await db
    .prepare(
      `SELECT * FROM reservations WHERE desired_date = ? AND status != 'cancelled' ORDER BY created_at`
    )
    .bind(date)
    .all<Reservation>();
  return result.results ?? [];
}

/** Fetches reservations within a month range. */
export async function getReservationsInRange(
  db: D1Database,
  startDate: string,
  endDate: string
): Promise<Reservation[]> {
  const result = await db
    .prepare(
      `SELECT * FROM reservations WHERE desired_date >= ? AND desired_date <= ? AND status != 'cancelled' ORDER BY desired_date, created_at`
    )
    .bind(startDate, endDate)
    .all<Reservation>();
  return result.results ?? [];
}

/** Cursor for paginating older public reservations. */
export interface ReservationListCursor {
  desired_date: string;
  created_at: string;
  id: string;
}

/** Fetches upcoming public reservations (today and later). */
export async function getPublicUpcomingReservations(
  db: D1Database,
  today: string
): Promise<Reservation[]> {
  const result = await db
    .prepare(
      `SELECT * FROM reservations
       WHERE desired_date >= ? AND status != 'cancelled'
       ORDER BY desired_date ASC, created_at ASC`
    )
    .bind(today)
    .all<Reservation>();
  return result.results ?? [];
}

/** Fetches recent past public reservations within a date range. */
export async function getPublicRecentPastReservations(
  db: D1Database,
  startDate: string,
  beforeDate: string
): Promise<Reservation[]> {
  const result = await db
    .prepare(
      `SELECT * FROM reservations
       WHERE desired_date >= ? AND desired_date < ? AND status != 'cancelled'
       ORDER BY desired_date DESC, created_at DESC`
    )
    .bind(startDate, beforeDate)
    .all<Reservation>();
  return result.results ?? [];
}

/** Returns whether any reservation exists before a date boundary. */
export async function hasReservationsBeforeDate(
  db: D1Database,
  beforeDate: string
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT 1 AS ok FROM reservations
       WHERE desired_date < ? AND status != 'cancelled'
       LIMIT 1`
    )
    .bind(beforeDate)
    .first<{ ok: number }>();
  return !!row;
}

/** Fetches a page of older public reservations. */
export async function getPublicOlderReservations(
  db: D1Database,
  beforeExclusiveDate: string,
  limit: number,
  cursor?: ReservationListCursor | null
): Promise<Reservation[]> {
  if (!cursor) {
    const result = await db
      .prepare(
        `SELECT * FROM reservations
         WHERE desired_date < ? AND status != 'cancelled'
         ORDER BY desired_date DESC, created_at DESC, id DESC
         LIMIT ?`
      )
      .bind(beforeExclusiveDate, limit)
      .all<Reservation>();
    return result.results ?? [];
  }

  const result = await db
    .prepare(
      `SELECT * FROM reservations
       WHERE status != 'cancelled'
         AND (
           desired_date < ?
           OR (desired_date = ? AND created_at < ?)
           OR (desired_date = ? AND created_at = ? AND id < ?)
         )
       ORDER BY desired_date DESC, created_at DESC, id DESC
       LIMIT ?`
    )
    .bind(
      cursor.desired_date,
      cursor.desired_date,
      cursor.created_at,
      cursor.desired_date,
      cursor.created_at,
      cursor.id,
      limit
    )
    .all<Reservation>();
  return result.results ?? [];
}

/** Fetches a single reservation by ID. */
export async function getReservationById(db: D1Database, id: string): Promise<Reservation | null> {
  return db.prepare('SELECT * FROM reservations WHERE id = ?').bind(id).first<Reservation>();
}

/** Fetches all reservations ordered by date. */
export async function getAllReservations(db: D1Database): Promise<Reservation[]> {
  const result = await db
    .prepare(`SELECT * FROM reservations ORDER BY desired_date DESC, created_at DESC`)
    .all<Reservation>();
  return result.results ?? [];
}

/** Inserts a new reservation. */
export async function createReservation(db: D1Database, data: Reservation): Promise<void> {
  await db
    .prepare(
      `INSERT INTO reservations (
        id, grade, homeroom, student_number, student_name, title,
        purpose, purpose_other, summary, print_notes, print_scale, desired_date,
        stl_r2_key, stl_filename, stl_size_bytes, status, user_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      data.id,
      data.grade,
      data.homeroom,
      data.student_number,
      data.student_name,
      data.title,
      data.purpose,
      data.purpose_other,
      data.summary ?? '',
      data.print_notes ?? '',
      data.print_scale,
      data.desired_date,
      data.stl_r2_key,
      data.stl_filename,
      data.stl_size_bytes,
      data.status,
      data.user_id ?? null,
      data.created_at
    )
    .run();
}

/** Updates reservation content and resets to applied (pending re-approval). */
export async function updateReservationContent(
  db: D1Database,
  id: string,
  data: {
    grade: number;
    homeroom: string;
    student_number: number;
    student_name: string;
    title: string;
    purpose: Reservation['purpose'];
    purpose_other: string | null;
    summary: string | null;
    print_notes: string | null;
    print_scale: PrintScale;
    desired_date: string;
    stl_r2_key: string;
    stl_filename: string;
    stl_size_bytes: number;
  }
): Promise<void> {
  await db
    .prepare(
      `UPDATE reservations SET
        grade = ?, homeroom = ?, student_number = ?, student_name = ?,
        title = ?, purpose = ?, purpose_other = ?, summary = ?, print_notes = ?,
        print_scale = ?, desired_date = ?,
        stl_r2_key = ?, stl_filename = ?, stl_size_bytes = ?,
        status = 'applied', print_staff_member_id = NULL, google_event_id = NULL,
        status_comment = NULL
       WHERE id = ?`
    )
    .bind(
      data.grade,
      data.homeroom,
      data.student_number,
      data.student_name,
      data.title,
      data.purpose,
      data.purpose_other,
      data.summary ?? '',
      data.print_notes ?? '',
      data.print_scale,
      data.desired_date,
      data.stl_r2_key,
      data.stl_filename,
      data.stl_size_bytes,
      id
    )
    .run();
}

/** Updates admin fields on a reservation. */
export async function updateReservationAdmin(
  db: D1Database,
  id: string,
  fields: {
    print_staff_member_id?: string | null;
    status?: string;
    status_comment?: string | null;
  }
): Promise<void> {
  const sets: string[] = [];
  const values: unknown[] = [];

  if (fields.print_staff_member_id !== undefined) {
    sets.push('print_staff_member_id = ?');
    values.push(fields.print_staff_member_id);
  }
  if (fields.status !== undefined) {
    sets.push('status = ?');
    values.push(fields.status);
  }
  if (fields.status_comment !== undefined) {
    sets.push('status_comment = ?');
    values.push(fields.status_comment);
  }

  if (sets.length === 0) return;

  values.push(id);
  await db.prepare(`UPDATE reservations SET ${sets.join(', ')} WHERE id = ?`).bind(...values)    .run();
}

/** Stores the Google Calendar event ID for a reservation. */
export async function setGoogleEventId(
  db: D1Database,
  id: string,
  googleEventId: string | null
): Promise<void> {
  await db
    .prepare('UPDATE reservations SET google_event_id = ? WHERE id = ?')
    .bind(googleEventId, id)
    .run();
}

/** Accepts an application and assigns print staff. */
export async function acceptReservation(
  db: D1Database,
  id: string,
  printStaffMemberId: string
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE reservations SET status = 'accepted', print_staff_member_id = ?
       WHERE id = ? AND status = 'applied'`
    )
    .bind(printStaffMemberId, id)
    .run();
  return (result.meta.changes ?? 0) > 0;
}

/** Fetches all members ordered by homeroom and student number. */
export async function getAllMembers(db: D1Database): Promise<Member[]> {
  const result = await db
    .prepare(`SELECT * FROM members ORDER BY homeroom, student_number`)
    .all<Member>();
  return result.results ?? [];
}

/** Fetches a member by ID. */
export async function getMemberById(db: D1Database, id: string): Promise<Member | null> {
  return db.prepare('SELECT * FROM members WHERE id = ?').bind(id).first<Member>();
}

/** Inserts a new member. */
export async function createMember(db: D1Database, data: Member): Promise<void> {
  await db
    .prepare(
      `INSERT INTO members (id, homeroom, student_number, name, color_index, discord_user_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      data.id,
      data.homeroom,
      data.student_number,
      data.name,
      data.color_index ?? 0,
      data.discord_user_id ?? null,
      data.created_at
    )
    .run();
}

/** Updates a member's Discord user ID. */
export async function updateMemberDiscordUserId(
  db: D1Database,
  id: string,
  discordUserId: string | null
): Promise<void> {
  await db
    .prepare('UPDATE members SET discord_user_id = ? WHERE id = ?')
    .bind(discordUserId, id)
    .run();
}

/** Updates a member's shift color index. */
export async function updateMemberColor(db: D1Database, id: string, colorIndex: number): Promise<void> {
  await db.prepare('UPDATE members SET color_index = ? WHERE id = ?').bind(colorIndex, id).run();
}

/** Deletes a member by ID. */
export async function deleteMember(db: D1Database, id: string): Promise<boolean> {
  await db
    .prepare('UPDATE reservations SET print_staff_member_id = NULL WHERE print_staff_member_id = ?')
    .bind(id)
    .run();
  await db.prepare('DELETE FROM member_availability WHERE member_id = ?').bind(id).run();
  const result = await db.prepare('DELETE FROM members WHERE id = ?').bind(id).run();
  return (result.meta.changes ?? 0) > 0;
}

/** Fetches availability rows within a date range. */
export async function getAvailabilityInRange(
  db: D1Database,
  startDate: string,
  endDate: string
): Promise<MemberAvailability[]> {
  const result = await db
    .prepare(
      `SELECT member_id, date FROM member_availability
       WHERE date >= ? AND date <= ?
       ORDER BY date, member_id`
    )
    .bind(startDate, endDate)
    .all<MemberAvailability>();
  return result.results ?? [];
}

/** Returns member IDs available on a given date. */
export async function getAvailableMemberIdsOnDate(db: D1Database, date: string): Promise<string[]> {
  const result = await db
    .prepare(`SELECT member_id FROM member_availability WHERE date = ?`)
    .bind(date)
    .all<{ member_id: string }>();
  return (result.results ?? []).map((r) => r.member_id);
}

/** Checks if at least one member is available on a date. */
export async function hasStaffOnDate(db: D1Database, date: string): Promise<boolean> {
  const row = await db
    .prepare(`SELECT 1 AS ok FROM member_availability WHERE date = ? LIMIT 1`)
    .bind(date)
    .first<{ ok: number }>();
  return !!row;
}

/** Returns dates in range that have at least one available member. */
export async function getDatesWithStaffInRange(
  db: D1Database,
  startDate: string,
  endDate: string
): Promise<string[]> {
  const result = await db
    .prepare(
      `SELECT DISTINCT date FROM member_availability
       WHERE date >= ? AND date <= ?
       ORDER BY date`
    )
    .bind(startDate, endDate)
    .all<{ date: string }>();
  return (result.results ?? []).map((r) => r.date);
}

/** Sets availability for a member on multiple dates. */
export async function setMemberAvailability(
  db: D1Database,
  memberId: string,
  dates: string[],
  available: boolean
): Promise<void> {
  if (!dates.length) return;

  if (available) {
    const stmt = db.prepare(
      `INSERT OR IGNORE INTO member_availability (member_id, date) VALUES (?, ?)`
    );
    const batch = dates.map((date) => stmt.bind(memberId, date));
    await db.batch(batch);
    return;
  }

  const placeholders = dates.map(() => '?').join(', ');
  await db
    .prepare(
      `DELETE FROM member_availability WHERE member_id = ? AND date IN (${placeholders})`
    )
    .bind(memberId, ...dates)
    .run();
}

/** Toggles availability for one member on one date. Returns new state. */
export async function toggleMemberAvailability(
  db: D1Database,
  memberId: string,
  date: string
): Promise<boolean> {
  const existing = await db
    .prepare(`SELECT 1 AS ok FROM member_availability WHERE member_id = ? AND date = ?`)
    .bind(memberId, date)
    .first<{ ok: number }>();

  if (existing) {
    await db
      .prepare(`DELETE FROM member_availability WHERE member_id = ? AND date = ?`)
      .bind(memberId, date)
      .run();
    return false;
  }

  await db
    .prepare(`INSERT INTO member_availability (member_id, date) VALUES (?, ?)`)
    .bind(memberId, date)
    .run();
  return true;
}

/** Updates a reservation's desired date. */
export async function updateReservationDesiredDate(
  db: D1Database,
  id: string,
  desiredDate: string
): Promise<void> {
  await db
    .prepare('UPDATE reservations SET desired_date = ? WHERE id = ?')
    .bind(desiredDate, id)
    .run();
}

/** Fetches today's assigned reservations for daily staff notifications. */
export async function getAssignedReservationsByDate(
  db: D1Database,
  date: string
): Promise<Reservation[]> {
  const result = await db
    .prepare(
      `SELECT * FROM reservations
       WHERE desired_date = ?
         AND status IN ('accepted', 'printing')
         AND print_staff_member_id IS NOT NULL
       ORDER BY created_at`
    )
    .bind(date)
    .all<Reservation>();
  return result.results ?? [];
}

/** Deletes a reservation by ID. */
export async function deleteReservation(db: D1Database, id: string): Promise<boolean> {
  const result = await db.prepare('DELETE FROM reservations WHERE id = ?').bind(id).run();
  return (result.meta.changes ?? 0) > 0;
}

/** Fetches reservations for a specific date (including all statuses for admin). */
export async function getReservationsByDateAdmin(db: D1Database, date: string): Promise<Reservation[]> {
  const result = await db
    .prepare(`SELECT * FROM reservations WHERE desired_date = ? AND status != 'cancelled' ORDER BY created_at`)
    .bind(date)
    .all<Reservation>();
  return result.results ?? [];
}

/** Fetches an upload session by ID. */
export async function getUploadSession(db: D1Database, id: string): Promise<UploadSession | null> {
  return db.prepare('SELECT * FROM upload_sessions WHERE id = ?').bind(id).first<UploadSession>();
}

/** Creates a new upload session record. */
export async function createUploadSession(db: D1Database, session: UploadSession): Promise<void> {
  await db
    .prepare(
      `INSERT INTO upload_sessions (id, upload_id, r2_key, filename, total_size, part_size, parts_json, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      session.id,
      session.upload_id,
      session.r2_key,
      session.filename,
      session.total_size,
      session.part_size,
      session.parts_json,
      session.status,
      session.created_at
    )
    .run();
}

/** Updates parts_json and status on an upload session. */
export async function updateUploadSession(
  db: D1Database,
  id: string,
  partsJson: string,
  status: string
): Promise<void> {
  await db
    .prepare('UPDATE upload_sessions SET parts_json = ?, status = ? WHERE id = ?')
    .bind(partsJson, status, id)
    .run();
}
