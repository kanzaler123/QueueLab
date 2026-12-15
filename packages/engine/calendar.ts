export type Calendar = {
  zone: "Asia/Singapore" | "UTC" | "";
  open: string;
  close: string;
  days: number[];
  holidays: string[];
  goal: number;
};

const minute = 60_000;
const day = 1440 * minute;
const time = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s)
  ? Number(s.slice(0, 2)) * 60 + Number(s.slice(3)) : NaN;
const dow = (d: number) => ((d % 7) + 11) % 7;

const MONTH_DAYS = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
function isLeap(y: number) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}
function daysInMonth(y: number, m: number) {
  return m === 2 && isLeap(y) ? 29 : MONTH_DAYS[m];
}
function daysFromCivil(y: number, m: number, d: number) {
  const yr = m <= 2 ? y - 1 : y;
  const era = Math.floor(yr / 400);
  const yoe = yr - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}
function parse2(s: string, i: number) {
  const a = s.charCodeAt(i) - 48;
  const b = s.charCodeAt(i + 1) - 48;
  return a >= 0 && a <= 9 && b >= 0 && b <= 9 ? a * 10 + b : -1;
}
function parse4(s: string, i: number) {
  const hi = parse2(s, i);
  const lo = parse2(s, i + 2);
  return hi >= 0 && lo >= 0 ? hi * 100 + lo : -1;
}
function parseUtcTimestamp(s: string): number {
  const len = s.length;
  if ((len === 16 || len === 19) && s.charCodeAt(4) === 45 && s.charCodeAt(7) === 45
    && s.charCodeAt(10) === 84 && s.charCodeAt(13) === 58 && (len === 16 || s.charCodeAt(16) === 58)) {
    const y = parse4(s, 0);
    const m = parse2(s, 5);
    const d = parse2(s, 8);
    const hh = parse2(s, 11);
    const mm = parse2(s, 14);
    const ss = len === 19 ? parse2(s, 17) : 0;
    if (y >= 0 && m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m)
      && hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59 && ss >= 0 && ss <= 59) {
      return daysFromCivil(y, m, d) * day + (hh * 60 + mm) * minute + ss * 1000;
    }
    return NaN;
  }
  return Date.parse(s + "Z");
}
function pad2(n: number) {
  return n < 10 ? "0" + n : String(n);
}
function formatDue(dueMs: number): string {
  const dayIdx = Math.floor(dueMs / day);
  const z = dayIdx + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const y0 = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const dd = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const mm = mp + (mp < 10 ? 3 : -9);
  const yyyy = y0 + (mm <= 2 ? 1 : 0);
  if (yyyy < 1000 || yyyy > 9999) return new Date(dueMs).toISOString().slice(0, 16).replace("T", " ");
  const totalMin = Math.floor((dueMs - dayIdx * day) / minute);
  const hh = Math.floor(totalMin / 60);
  const min = totalMin - hh * 60;
  return `${yyyy}-${pad2(mm)}-${pad2(dd)} ${pad2(hh)}:${pad2(min)}`;
}

export function businessClock(calendar: Calendar, start: string, at: string, pauses: [string, string][], running = true) {
  const { days, holidays, goal, zone } = calendar;
  const open = time(calendar.open), close = time(calendar.close);
  const from = parseUtcTimestamp(start), now = parseUtcTimestamp(at);
  if (!zone || !days.length || !(open < close) || !Number.isInteger(goal) || goal <= 0
    || !(from <= now) || now - from > 3660 * day) return;

  const hCount = holidays.length;
  const holidayDays: number[] = [];
  for (let i = 0; i < hCount; i++) {
    const h = holidays[i];
    if (h.length !== 10 || h.charCodeAt(4) !== 45 || h.charCodeAt(7) !== 45) return;
    const y = parse4(h, 0);
    const m = parse2(h, 5);
    const dd = parse2(h, 8);
    if (y < 0 || m < 1 || m > 12 || dd < 1 || dd > daysInMonth(y, m)) return;
    holidayDays.push(daysFromCivil(y, m, dd));
  }
  if (holidayDays.length > 1) {
    holidayDays.sort((a, b) => a - b);
    let w = 1;
    for (let i = 1; i < holidayDays.length; i++) {
      if (holidayDays[i] !== holidayDays[w - 1]) holidayDays[w++] = holidayDays[i];
    }
    holidayDays.length = w;
  }

  const spanLen = pauses.length;
  const spanStarts = spanLen ? new Array<number>(spanLen) : [];
  const spanEnds = spanLen ? new Array<number>(spanLen) : [];
  for (let i = 0; i < spanLen; i++) {
    const a = parseUtcTimestamp(pauses[i][0]);
    const b = parseUtcTimestamp(pauses[i][1]);
    if (!(from <= a && a <= b && b <= now) || (i > 0 && spanEnds[i - 1] > a)) return;
    spanStarts[i] = a;
    spanEnds[i] = b;
  }

  let dayMask = 0;
  for (let i = 0; i < days.length; i++) {
    const v = days[i];
    if (Number.isInteger(v) && v >= 0 && v <= 6) dayMask |= 1 << v;
  }
  if (dayMask === 0) return;
  let workingPerWeek = 0;
  for (let b = 0; b < 7; b++) if ((dayMask & (1 << b)) !== 0) workingPerWeek++;

  const openMs = open * minute;
  const closeMs = close * minute;
  const dayMins = close - open;
  const firstDay = Math.floor(from / day);
  const nowDay = Math.floor(now / day);
  const lastDay = Math.floor((now + 3660 * day) / day);

  let remaining = goal;
  let budget = goal;
  let due: number | undefined;
  let working = false;
  let hIdx = 0;
  const hLen = holidayDays.length;
  let sIdx = 0;

  const countWorking = (d0: number, d1: number) => {
    const count = d1 - d0;
    const weeks = Math.floor(count / 7);
    let wd = weeks * workingPerWeek;
    const rem = count - weeks * 7;
    for (let r = 0; r < rem; r++) {
      if ((dayMask & (1 << dow(d0 + r))) !== 0) wd++;
    }
    return wd;
  };

  for (let d = firstDay; d <= lastDay;) {
    if (d > nowDay && due !== undefined) break;
    while (hIdx < hLen && holidayDays[hIdx] < d) hIdx++;
    if (hIdx < hLen && holidayDays[hIdx] === d) { d++; continue; }

    const date = d * day;
    const dayOpen = date + openMs;
    const dayClose = date + closeMs;
    while (sIdx < spanLen && spanEnds[sIdx] <= dayOpen) sIdx++;

    if (d !== firstDay && d !== nowDay) {
      if (sIdx < spanLen && spanStarts[sIdx] <= dayOpen && spanEnds[sIdx] >= dayClose) {
        const pauseEndDay = Math.floor(spanEnds[sIdx] / day);
        const skipTo = pauseEndDay < nowDay ? pauseEndDay : nowDay;
        d = skipTo > d ? skipTo : d + 1;
        continue;
      }
      if (sIdx >= spanLen || spanStarts[sIdx] >= dayClose) {
        let jumpEnd = d < nowDay ? nowDay : lastDay + 1;
        if (hIdx < hLen && holidayDays[hIdx] < jumpEnd) jumpEnd = holidayDays[hIdx];
        if (sIdx < spanLen) {
          const pDay = Math.floor(spanStarts[sIdx] / day);
          if (pDay < jumpEnd) jumpEnd = pDay;
        }
        if (jumpEnd > d + 1) {
          const wd = countWorking(d, jumpEnd);
          const blockMins = wd * dayMins;
          if (due !== undefined || budget > blockMins) {
            budget -= blockMins;
            if (d < nowDay) remaining -= blockMins;
            d = jumpEnd;
            continue;
          }
          const neededDays = budget <= 0 ? 0 : Math.ceil(budget / dayMins) - 1;
          const skipWeeks = Math.floor(neededDays / workingPerWeek) - 1;
          if (skipWeeks > 0) {
            const skipDays = skipWeeks * 7;
            if (d + skipDays < jumpEnd) {
              const skipMins = skipWeeks * workingPerWeek * dayMins;
              budget -= skipMins;
              if (d < nowDay) remaining -= skipMins;
              d += skipDays;
              continue;
            }
          }
        }
      }
    }

    if ((dayMask & (1 << dow(d))) === 0) { d++; continue; }
    let left = from > dayOpen ? from : dayOpen;
    if (left <= now && now < dayClose) working = true;
    for (let i = sIdx; i < spanLen; i++) {
      const a = spanStarts[i];
      if (a >= dayClose) break;
      const b = spanEnds[i];
      if (b <= left) continue;
      if (a > left) {
        if (due === undefined && left + budget * minute <= a) due = left + budget * minute;
        budget -= (a - left) / minute;
        const covered = (now < a ? now : a) - left;
        if (covered > 0) remaining -= covered / minute;
      }
      if (b > left) left = b;
    }
    if (dayClose > left) {
      if (due === undefined && left + budget * minute <= dayClose) due = left + budget * minute;
      budget -= (dayClose - left) / minute;
      const covered = (now < dayClose ? now : dayClose) - left;
      if (covered > 0) remaining -= covered / minute;
    }
    d++;
  }
  if (due === undefined) return;
  return { remaining, working, due: running ? formatDue(due) : undefined };
}
