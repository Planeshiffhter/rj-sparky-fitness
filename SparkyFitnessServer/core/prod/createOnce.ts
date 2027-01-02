export async function createOnce<T>(
  constraint: string,
  insert: () => Promise<T>,
  replay: () => Promise<T | null>
) {
  try {
    return { record: await insert(), replayed: false };
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !('code' in error) ||
      error.code !== '23505' ||
      !('constraint' in error) ||
      error.constraint !== constraint
    )
      throw error;
    // PostgreSQL has resolved the conflicting transaction before returning 23505.
    // Read in a new snapshot, after rollback, and check the original request digest.
    return { record: await replay(), replayed: true };
  }
}
