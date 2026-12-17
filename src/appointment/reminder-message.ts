import { assertTimeZone, zonedParts } from 'src/scheduling/time-zone';

/** Client visit page. Check-in is the authorized POST /appointment/:id/checkin on that visit. */
export function clientAppointmentPath(appointmentId: string): string {
  return `/client/appointments/${appointmentId}`;
}

export function formatVisitTime(instant: Date, timeZone: string): string {
  const zone = timeZone.trim() || 'UTC';
  assertTimeZone(zone);
  const parts = zonedParts(instant, zone);
  const zoneName =
    new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      timeZoneName: 'short',
    })
      .formatToParts(instant)
      .find((part) => part.type === 'timeZoneName')?.value ?? zone;
  return `${parts.date} ${parts.time} ${zoneName} (${zone})`;
}

export function reminderMessage(input: {
  appointmentId: string;
  startAt: Date;
  timeZone: string;
  frontendUrl: string;
}): string {
  const base = input.frontendUrl.replace(/\/$/, '');
  const when = formatVisitTime(input.startAt, input.timeZone);
  const link = `${base}${clientAppointmentPath(input.appointmentId)}`;
  return `Reminder: You have a nail appointment at ${when}. Please check in online: ${link}`;
}
