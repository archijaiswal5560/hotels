/**
 * Parse hotel_time values such as "06:15", "2026-05-01T06:15:00Z", or "Day 1 06:15".
 * Returns minutes since 00:00 of the hotel day, or null if unparseable.
 */
export function parseHotelMinutes(hotelTime) {
  if (!hotelTime || typeof hotelTime !== "string") return null;
  const match = hotelTime.match(/(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (Number.isNaN(hours) || Number.isNaN(minutes)) return null;
  return hours * 60 + minutes;
}

export function minutesBetween(startTime, endTime) {
  const a = parseHotelMinutes(startTime);
  const b = parseHotelMinutes(endTime);
  if (a === null || b === null) return 0;
  return b - a;
}
