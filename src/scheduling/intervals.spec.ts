import { rangesConflict, slotsInside } from './intervals';

describe('booking increments', () => {
  it('includes 10:00 when a 60-minute service is placed on a 15-minute grid', () => {
    const slots = slotsInside(
      [
        {
          start: new Date('2026-12-23T09:00:00.000Z'),
          end: new Date('2026-12-23T11:00:00.000Z'),
        },
      ],
      60,
      15,
      new Date('2026-12-01T00:00:00.000Z'),
    );
    expect(slots.map((slot) => slot.start.toISOString())).toContain(
      '2026-12-23T10:00:00.000Z',
    );
    expect(
      slots
        .find((slot) => slot.start.toISOString() === '2026-12-23T10:00:00.000Z')
        ?.end.toISOString(),
    ).toBe('2026-12-23T11:00:00.000Z');
  });

  it('starts a slot at the opening after a reserved cleaning period', () => {
    const slots = slotsInside(
      [
        {
          start: new Date('2026-12-23T09:00:00.000Z'),
          end: new Date('2026-12-23T12:00:00.000Z'),
        },
      ],
      60,
      15,
      new Date('2026-12-01T00:00:00.000Z'),
      15,
      [new Date('2026-12-23T10:05:00.000Z')],
    );
    const starts = slots.map((slot) => slot.start.toISOString());
    expect(starts).toContain('2026-12-23T10:05:00.000Z');
    expect(starts).toContain('2026-12-23T09:00:00.000Z');
  });

  it('keeps a stored cleaning buffer and the proposed cleaning buffer', () => {
    expect(
      rangesConflict(
        new Date('2026-12-31T09:45:00.000Z'),
        new Date('2026-12-31T10:45:00.000Z'),
        new Date('2026-12-31T09:00:00.000Z'),
        new Date('2026-12-31T09:45:00.000Z'),
        0,
        15,
      ),
    ).toBe(true);
    expect(
      rangesConflict(
        new Date('2026-12-31T10:00:00.000Z'),
        new Date('2026-12-31T11:00:00.000Z'),
        new Date('2026-12-31T11:00:00.000Z'),
        new Date('2026-12-31T12:00:00.000Z'),
        15,
        0,
      ),
    ).toBe(true);
    expect(
      rangesConflict(
        new Date('2026-12-23T10:00:00.000Z'),
        new Date('2026-12-23T11:00:00.000Z'),
        new Date('2026-12-23T09:00:00.000Z'),
        new Date('2026-12-23T09:45:00.000Z'),
        15,
        15,
      ),
    ).toBe(false);
  });
});
