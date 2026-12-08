(() => {
const MONTHS_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getInitials(name) {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'T';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function getTodayDateKey(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function getNotificationKey(reminder, dateKey = getTodayDateKey()) {
  return `${dateKey}|${reminder.id}|${reminder.deadlineLocal}`;
}

function parseLocalDateTime(deadlineLocal) {
  const [datePart, timePart = '00:00'] = String(deadlineLocal || '').split('T');
  const [year, month, day] = datePart.split('-').map(Number);
  const [hours, minutes] = timePart.split(':').map(Number);
  return new Date(year, (month || 1) - 1, day || 1, hours || 0, minutes || 0, 0, 0);
}

function toInputDisplayDateTime(deadlineLocal) {
  const [datePart, timePart = '00:00'] = String(deadlineLocal || '').split('T');
  const [year, month, day] = datePart.split('-');
  if (!year || !month || !day) return '';
  return `${day}/${month}/${year} ${timePart.slice(0, 5)}`;
}

function parseInputDisplayDateTime(displayValue) {
  const trimmed = String(displayValue || '').trim();
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2})[:.](\d{2})$/.exec(trimmed);
  if (!match) return null;

  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);

  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) {
    return null;
  }

  const testDate = new Date(year, month - 1, day, hour, minute);
  if (
    testDate.getFullYear() !== year ||
    testDate.getMonth() !== month - 1 ||
    testDate.getDate() !== day
  ) {
    return null;
  }

  const pad = (n) => String(n).padStart(2, '0');
  return `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}`;
}

function formatDeadlineDisplay(deadlineLocal) {
  const d = parseLocalDateTime(deadlineLocal);
  if (Number.isNaN(d.getTime())) return deadlineLocal;
  const day = d.getDate();
  const month = MONTHS_ID[d.getMonth()] ?? '';
  const year = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${day} ${month} ${year}, ${hh}.${mm}`;
}

function getCountdownMeta(deadlineLocal, thresholdDays, now = new Date()) {
  const target = parseLocalDateTime(deadlineLocal);
  const diffMs = target.getTime() - now.getTime();
  const oneDayMs = 1000 * 60 * 60 * 24;

  if (diffMs < 0) {
    const overdueDays = Math.floor(Math.abs(diffMs) / oneDayMs);
    return {
      daysRemaining: -overdueDays,
      label: overdueDays === 0 ? 'Overdue today' : `Overdue ${overdueDays} days`,
      isOverdue: true,
      isUrgent: true,
    };
  }

  const daysRemaining = Math.ceil(diffMs / oneDayMs);
  let label = `In ${daysRemaining} days`;
  if (diffMs < 1000 * 60 * 60) {
    const mins = Math.max(1, Math.ceil(diffMs / (1000 * 60)));
    label = `In ${mins} minutes`;
  } else if (daysRemaining === 0) {
    label = 'Today';
  }

  return {
    daysRemaining,
    label,
    isOverdue: false,
    isUrgent: daysRemaining <= thresholdDays,
  };
}

function getDefaultNewDeadlineLocal(daysAhead = 3) {
  const now = new Date();
  now.setDate(now.getDate() + daysAhead);
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T17:00`;
}

function addDaysToDeadlineLocal(deadlineLocal, days) {
  const d = parseLocalDateTime(deadlineLocal);
  d.setDate(d.getDate() + days);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function getDefaultState() {
  return {
    isAuthenticated: false,
    currentUser: null,
    accounts: [],
    reminders: [],
    categories: ['Umum'],
    categoryRecords: [],
    importantThresholdDays: 5,
    seenNotificationKeys: [],
  };
}

window.TempoUtils = {
  addDaysToDeadlineLocal, escapeHtml, formatDeadlineDisplay,
  getCountdownMeta, getDefaultNewDeadlineLocal, getInitials, getNotificationKey,
  getTodayDateKey, getDefaultState, parseInputDisplayDateTime, parseLocalDateTime,
  toInputDisplayDateTime,
};
})();
