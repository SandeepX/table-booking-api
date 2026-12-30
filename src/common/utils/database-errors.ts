export function isUniqueConstraintError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const record = error as Record<string, unknown>;
  if (record.code === 'P2002' || record.code === '23505') return true;
  if (
    typeof record.message === 'string' &&
    (record.message.includes('Unique constraint failed') ||
      record.message.includes('23505'))
  ) {
    return true;
  }
  return isUniqueConstraintError(record.cause);
}

export function isExclusionConstraintError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const record = error as Record<string, unknown>;
  if (record.code === '23P01') return true;
  if (typeof record.message === 'string') {
    const message = record.message.toLowerCase();
    if (
      record.message.includes('23P01') ||
      message.includes('booking_no_overlap') ||
      message.includes('exclusion constraint')
    ) {
      return true;
    }
  }
  return (
    isExclusionConstraintError(record.cause) ||
    isExclusionConstraintError(record.meta) ||
    isExclusionConstraintError(record.driverAdapterError) ||
    isExclusionConstraintError(record.originalError)
  );
}
