// functions/api/lib/users-db.ts
export interface User {
  id: string;
  email: string;
  password_hash: string | null;
  provider: 'email' | 'google' | 'microsoft';
  provider_sub: string | null;
  homeroom: string | null;
  student_number: number | null;
  student_name: string | null;
  created_at: string;
  last_login_at: string | null;
}

export type PublicUser = {
  id: string;
  email: string;
  provider: User['provider'];
  homeroom: string | null;
  student_number: number | null;
  student_name: string | null;
  profileComplete: boolean;
};

/** Returns a user safe for client responses. */
export function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    email: user.email,
    provider: user.provider,
    homeroom: user.homeroom,
    student_number: user.student_number,
    student_name: user.student_name,
    profileComplete: isProfileComplete(user),
  };
}

/** Returns whether the user has homeroom identity filled in. */
export function isProfileComplete(user: User): boolean {
  return Boolean(user.homeroom && user.student_number && user.student_name?.trim());
}

/** Fetches a user by ID. */
export async function getUserById(db: D1Database, id: string): Promise<User | null> {
  return db.prepare('SELECT * FROM users WHERE id = ?').bind(id).first<User>();
}

/** Fetches a user by email. */
export async function getUserByEmail(db: D1Database, email: string): Promise<User | null> {
  return db
    .prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE')
    .bind(email.trim().toLowerCase())
    .first<User>();
}

/** Fetches a user by OAuth provider subject. */
export async function getUserByProviderSub(
  db: D1Database,
  provider: User['provider'],
  providerSub: string
): Promise<User | null> {
  return db
    .prepare('SELECT * FROM users WHERE provider = ? AND provider_sub = ?')
    .bind(provider, providerSub)
    .first<User>();
}

/** Inserts a new user record. */
export async function createUser(
  db: D1Database,
  data: Omit<User, 'last_login_at'> & { last_login_at?: string | null }
): Promise<User> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO users (
        id, email, password_hash, provider, provider_sub,
        homeroom, student_number, student_name, created_at, last_login_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      data.id,
      data.email.trim().toLowerCase(),
      data.password_hash,
      data.provider,
      data.provider_sub,
      data.homeroom,
      data.student_number,
      data.student_name,
      data.created_at ?? now,
      data.last_login_at ?? now
    )
    .run();

  const user = await getUserById(db, data.id);
  if (!user) throw new Error('ユーザー作成に失敗しました');
  return user;
}

/** Updates user profile fields used for reservation identity. */
export async function updateUserProfile(
  db: D1Database,
  userId: string,
  profile: { homeroom: string; student_number: number; student_name: string }
): Promise<User | null> {
  await db
    .prepare(
      `UPDATE users SET homeroom = ?, student_number = ?, student_name = ? WHERE id = ?`
    )
    .bind(profile.homeroom, profile.student_number, profile.student_name.trim(), userId)
    .run();
  return getUserById(db, userId);
}

export type DevUserRow = {
  id: string;
  email: string;
  provider: User['provider'];
  provider_sub: string | null;
  homeroom: string | null;
  student_number: number | null;
  student_name: string | null;
  has_password: boolean;
  created_at: string;
  last_login_at: string | null;
};

/** Lists all users for the developer console (no password hash). */
export async function getAllUsers(db: D1Database): Promise<DevUserRow[]> {
  const rows = await db
    .prepare(
      `SELECT id, email, provider, provider_sub, homeroom, student_number, student_name,
              password_hash, created_at, last_login_at
       FROM users
       ORDER BY created_at DESC`
    )
    .all<
      Pick<User, 'id' | 'email' | 'provider' | 'provider_sub' | 'homeroom' | 'student_number' | 'student_name' | 'password_hash' | 'created_at' | 'last_login_at'>
    >();

  return (rows.results ?? []).map((row) => ({
    id: row.id,
    email: row.email,
    provider: row.provider,
    provider_sub: row.provider_sub,
    homeroom: row.homeroom,
    student_number: row.student_number,
    student_name: row.student_name,
    has_password: Boolean(row.password_hash),
    created_at: row.created_at,
    last_login_at: row.last_login_at,
  }));
}

/** Updates last login timestamp. */
export async function touchUserLogin(db: D1Database, userId: string): Promise<void> {
  await db
    .prepare(`UPDATE users SET last_login_at = ? WHERE id = ?`)
    .bind(new Date().toISOString(), userId)
    .run();
}
