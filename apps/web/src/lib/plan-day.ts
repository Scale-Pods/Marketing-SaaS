/** A planned day (YYYY-MM-DD) in words. It is a day on the calendar, not a moment, so no time zone can move it. */
export const planDay = (day: string): string => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
