import { and, eq, gt, lte } from 'drizzle-orm';
import { db } from './database/drizzle.js';
import { sessions, users } from './database/schema.js';
import { TRPCError } from '@trpc/server';
export async function fetchUserFromSession(sessionId: string | null) {
  if (!sessionId) throw new TRPCError({ code: 'UNAUTHORIZED' });
  const session = db
    .select({ user: sessions.user })
    .from(sessions)
    .where(
      and(
        eq(sessions.id, sessionId),
        gt(sessions.end, new Date()),
        lte(sessions.begin, new Date())
      )
    )
    .all();
  if (session.length <= 0) throw new TRPCError({ code: 'UNAUTHORIZED' });
  return session[0].user;
}

// Like fetchUserFromSession, but only for administrators.
export async function requireAdministrator(sessionId: string | null) {
  const user = await fetchUserFromSession(sessionId);
  const entry = db
    .select({ role: users.role })
    .from(users)
    .where(eq(users.id, user))
    .get();
  if (entry?.role !== 'Administrator')
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'Only administrators can do this.',
    });
  return user;
}
