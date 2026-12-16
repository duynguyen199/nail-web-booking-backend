export type Interval = {
  start: Date;
  end: Date;
};

export function rangesConflict(
  start: Date,
  end: Date,
  otherStart: Date,
  otherEnd: Date,
  bufferMinutes: number,
  reservedBufferMinutes = bufferMinutes,
): boolean {
  const proposedBufferMs = bufferMinutes * 60_000;
  const reservedBufferMs = reservedBufferMinutes * 60_000;
  return (
    start.getTime() < otherEnd.getTime() + reservedBufferMs &&
    otherStart.getTime() < end.getTime() + proposedBufferMs
  );
}

export function unionIntervals(intervals: Interval[]): Interval[] {
  const sorted = [...intervals].sort(
    (left, right) => left.start.getTime() - right.start.getTime(),
  );
  const merged: Interval[] = [];
  for (const interval of sorted) {
    if (interval.end.getTime() <= interval.start.getTime()) continue;
    const last = merged[merged.length - 1];
    if (!last || interval.start.getTime() > last.end.getTime()) {
      merged.push({ start: interval.start, end: interval.end });
    } else if (interval.end.getTime() > last.end.getTime()) {
      last.end = interval.end;
    }
  }
  return merged;
}

export function subtractIntervals(
  open: Interval[],
  blocks: Interval[],
): Interval[] {
  let remaining = unionIntervals(open);
  for (const block of blocks) {
    remaining = remaining.flatMap((interval) => subtractOne(interval, block));
  }
  return remaining;
}

function subtractOne(source: Interval, block: Interval): Interval[] {
  if (
    block.end.getTime() <= source.start.getTime() ||
    block.start.getTime() >= source.end.getTime()
  ) {
    return [source];
  }
  const parts: Interval[] = [];
  if (block.start.getTime() > source.start.getTime()) {
    parts.push({ start: source.start, end: block.start });
  }
  if (block.end.getTime() < source.end.getTime()) {
    parts.push({ start: block.end, end: source.end });
  }
  return parts.filter((part) => part.end.getTime() > part.start.getTime());
}

export function slotsInside(
  windows: Interval[],
  durationMinutes: number,
  bufferMinutes: number,
  now: Date,
  incrementMinutes = 15,
  openings: Date[] = [],
): Interval[] {
  if (durationMinutes < 1 || bufferMinutes < 0 || incrementMinutes < 1) {
    return [];
  }
  const durationMs = durationMinutes * 60_000;
  const stepMs = incrementMinutes * 60_000;
  const seen = new Set<number>();
  const slots: Interval[] = [];
  const push = (cursor: number) => {
    if (seen.has(cursor) || cursor < now.getTime()) return;
    seen.add(cursor);
    slots.push({ start: new Date(cursor), end: new Date(cursor + durationMs) });
  };
  const walk = (origin: number, limit: number) => {
    let cursor = origin;
    while (cursor + durationMs <= limit) {
      push(cursor);
      cursor += stepMs;
    }
  };
  for (const window of windows) {
    const limit = window.end.getTime();
    walk(window.start.getTime(), limit);
    for (const opening of openings) {
      const at = opening.getTime();
      if (at >= window.start.getTime() && at < limit) walk(at, limit);
    }
  }
  slots.sort((left, right) => left.start.getTime() - right.start.getTime());
  return slots;
}
