import { z } from 'zod';

// Checked in full: a date or an id that Postgres refuses would answer 500.
const cursorSchema = z.object({
  createdAt: z.string().datetime(),
  id: z.string().regex(/^[\w-]+$/),
});

/** The place in a list sorted by a date, then by id. */
export const encodeCursor = (createdAt: Date, id: string): string =>
  Buffer.from(JSON.stringify({ createdAt: createdAt.toISOString(), id })).toString('base64url');

export const decodeCursor = (cursor: string): { createdAt: Date; id: string } => {
  try {
    const { createdAt, id } = cursorSchema.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')));
    return { createdAt: new Date(createdAt), id };
  } catch {
    throw Object.assign(new Error('Invalid cursor'), { status: 400 });
  }
};
