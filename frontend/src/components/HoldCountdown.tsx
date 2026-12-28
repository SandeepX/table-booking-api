import { useEffect, useState } from 'react';

export function formatRemaining(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, '0')}m`;
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function HoldCountdown({ dueAt }: { dueAt: string | null }) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [dueAt]);

  if (!dueAt) return null;
  const remaining = new Date(dueAt).getTime() - now;
  if (remaining <= 0) {
    return <span className="countdown countdown--expired">Hold expired</span>;
  }
  return (
    <span className="countdown">
      <span className="countdown-dot" aria-hidden="true" />
      Pay within {formatRemaining(remaining)}
    </span>
  );
}

/** Returns true while the hold is still active; re-renders every second. */
export function useHoldActive(dueAt: string | null | undefined): boolean {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  if (!dueAt) return true;
  return new Date(dueAt).getTime() > now;
}
