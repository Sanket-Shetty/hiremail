// The weekly count: how many application emails went out this week.
// A short log of sent emails is kept in Chrome on this computer; nothing is sent anywhere.

const KEEP_DAYS = 180;
const KEEP_ENTRIES = 500;

/** Midnight at the start of this week (weeks start on Monday), in local time. */
export function weekStart(now = new Date()) {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  return start.getTime();
}

export function sentThisWeek(log, now = new Date()) {
  const from = weekStart(now);
  return (log || []).filter((entry) => entry && entry.at >= from).length;
}

/** The log with one more email on it, trimmed so it never grows without limit. */
export function withEntry(log, entry, now = Date.now()) {
  const oldest = now - KEEP_DAYS * 86400000;
  return [...(log || []), { at: now, ...entry }].filter((item) => item && item.at >= oldest).slice(-KEEP_ENTRIES);
}

/** What the panel shows: "5 mails sent". */
export function sentLabel(count) {
  const sent = Math.max(0, Math.floor(Number(count) || 0));
  return `${sent} ${sent === 1 ? 'mail' : 'mails'} sent`;
}

export async function loadSentLog() {
  const { sentLog } = await chrome.storage.local.get('sentLog');
  return Array.isArray(sentLog) ? sentLog : [];
}

/** Adds an email that was just sent and returns the new log. */
export async function recordSent(entry) {
  const log = withEntry(await loadSentLog(), entry);
  await chrome.storage.local.set({ sentLog: log });
  return log;
}
