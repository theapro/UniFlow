import {
  HttpError,
  created,
  del,
  fail,
  get,
  isoDate,
  nowIso,
  num,
  ok,
  pageOf,
  post,
  put,
  uid,
} from "../core";
import {
  attendanceStatus,
  byId,
  ext,
  getDb,
  gradeValue,
  groupStudentIds,
  persist,
  type AttendanceMark,
  type GradeBook,
  type ScheduleItem,
  type Student,
  type TimeSlot,
} from "../db";

type Weekday = "MON" | "TUE" | "WED" | "THU" | "FRI" | "SAT" | "SUN";
type Status = NonNullable<AttendanceMark["status"]>;
type ConflictKind = "TEACHER" | "GROUP" | "ROOM";

type ScheduleEntry = {
  id: string;
  weekday: Weekday;
  groupId: string;
  teacherId: string;
  subjectId: string;
  timeSlotId: string;
  roomId: string | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  createdAt: string;
  updatedAt: string;
};

type LessonRow = {
  id: string;
  startsAt: string;
  endsAt: string;
  room: string | null;
  groupId: string;
  teacherId: string;
  subjectId: string;
  createdAt: string;
  updatedAt: string;
};

const WEEKDAY_BY_DOW: Weekday[] = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const WEEKDAY_ORDER: Weekday[] = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];
const STATUSES: Status[] = ["PRESENT", "ABSENT", "LATE", "EXCUSED"];
const KNOWN_DEPARTMENTS = [
  "IT",
  "Japanese",
  "Partner University",
  "Employability/Cowork",
  "Language University",
];

const pad2 = (n: number) => String(n).padStart(2, "0");

function parseIsoDate(value: unknown): string | null {
  const v = String(value ?? "").trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return null;
  const mon = Number(m[2]);
  const d = Number(m[3]);
  if (mon < 1 || mon > 12 || d < 1 || d > 31) return null;
  return v;
}

function utcFromIso(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function isoFromUtc(d: Date): string {
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function dowOf(date: string): number {
  return utcFromIso(date).getUTCDay();
}

function weekdayOf(date: string): Weekday {
  return WEEKDAY_BY_DOW[dowOf(date)];
}

function nextIso(date: string): string {
  const d = utcFromIso(date);
  d.setUTCDate(d.getUTCDate() + 1);
  return isoFromUtc(d);
}

function monthDates(year: number, month: number): string[] {
  const out: string[] = [];
  const d = new Date(Date.UTC(year, month - 1, 1));
  while (d.getUTCMonth() === month - 1) {
    out.push(isoFromUtc(d));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

function sortedSlots(): TimeSlot[] {
  return getDb()
    .timeSlots.slice()
    .sort((a, b) => a.slotNumber - b.slotNumber);
}

function slotView(ts: TimeSlot | undefined) {
  if (!ts) return null;
  const at = getDb().seededAt;
  return { ...ts, createdAt: at, updatedAt: at };
}

function scheduleView(item: ScheduleItem) {
  const db = getDb();
  const [year, month] = item.date.split("-").map(Number);
  const weekday = weekdayOf(item.date);
  return {
    id: item.id,
    calendarDayId: `cd-${item.date}`,
    timeSlotId: item.timeSlotId,
    groupId: item.groupId,
    teacherId: item.teacherId,
    subjectId: item.subjectId,
    roomId: item.roomId,
    note: item.note,
    createdAt: item.createdAt,
    calendarDay: {
      id: `cd-${item.date}`,
      date: `${item.date}T00:00:00.000Z`,
      weekday,
      month,
      year,
      createdAt: item.createdAt,
    },
    timeSlot: slotView(byId(db.timeSlots, item.timeSlotId)),
    group: groupWithParent(item.groupId),
    teacher: byId(db.teachers, item.teacherId) ?? null,
    subject: byId(db.subjects, item.subjectId) ?? null,
    room: item.roomId ? (byId(db.rooms, item.roomId) ?? null) : null,
    date: item.date,
    weekday,
  };
}

function groupWithParent(groupId: string) {
  const db = getDb();
  const g = byId(db.groups, groupId);
  if (!g) return null;
  const parent = g.parentGroupId ? byId(db.parentGroups, g.parentGroupId) : undefined;
  return { ...g, parentGroup: parent ? { id: parent.id, name: parent.name } : null };
}

function compareSchedules(a: ScheduleItem, b: ScheduleItem): number {
  const db = getDb();
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  const sa = byId(db.timeSlots, a.timeSlotId)?.slotNumber ?? 0;
  const sb = byId(db.timeSlots, b.timeSlotId)?.slotNumber ?? 0;
  if (sa !== sb) return sa - sb;
  const ga = byId(db.groups, a.groupId)?.name ?? "";
  const gb = byId(db.groups, b.groupId)?.name ?? "";
  return ga.localeCompare(gb);
}

function validateRefs(input: {
  timeSlotId?: string;
  groupId?: string;
  teacherId?: string;
  subjectId?: string;
  roomId?: string | null;
}): string[] {
  const db = getDb();
  const errors: string[] = [];
  if (input.timeSlotId !== undefined) {
    const missing = /^missing:(\d+)$/.exec(input.timeSlotId);
    if (missing) errors.push(`TimeSlot is not configured for slot #${missing[1]}`);
    else if (!byId(db.timeSlots, input.timeSlotId)) errors.push("TimeSlot not found");
  }
  if (input.groupId !== undefined && !byId(db.groups, input.groupId)) {
    errors.push("Group not found");
  }
  if (input.teacherId !== undefined && !byId(db.teachers, input.teacherId)) {
    errors.push("Teacher not found");
  }
  if (input.subjectId !== undefined && !byId(db.subjects, input.subjectId)) {
    errors.push("Subject not found");
  }
  if (input.roomId && !byId(db.rooms, input.roomId)) errors.push("Room not found");
  return errors;
}

function detectConflict(
  input: {
    date: string;
    timeSlotId: string;
    groupId: string;
    teacherId: string;
    roomId: string | null;
  },
  excludeId?: string,
): ConflictKind | null {
  const same = getDb().schedules.filter(
    (s) => s.id !== excludeId && s.date === input.date && s.timeSlotId === input.timeSlotId,
  );
  if (same.some((s) => s.groupId === input.groupId)) return "GROUP";
  if (same.some((s) => s.teacherId === input.teacherId)) return "TEACHER";
  if (input.roomId && same.some((s) => s.roomId === input.roomId)) return "ROOM";
  return null;
}

function conflictMessage(kind: ConflictKind): string {
  const label = kind === "TEACHER" ? "Teacher" : kind === "GROUP" ? "Group" : "Room";
  return `${label} already has a lesson at that time`;
}

function linkTeacherToSubject(subjectId: string, teacherId: string) {
  const subject = byId(getDb().subjects, subjectId);
  if (subject && !subject.teacherIds.includes(teacherId)) {
    subject.teacherIds.push(teacherId);
  }
}

function scheduleEntries(): ScheduleEntry[] {
  return ext<ScheduleEntry[]>("scheduleEntries", () => {
    const db = getDb();
    const today = new Date();
    const dow = today.getDay();
    const monday = new Date(today);
    monday.setDate(today.getDate() - ((dow + 6) % 7));
    const weekDates = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday);
      d.setDate(monday.getDate() + i);
      return isoDate(d);
    });
    const at = nowIso();
    return db.schedules
      .filter((s) => weekDates.includes(s.date))
      .map((s) => ({
        id: uid(),
        weekday: weekdayOf(s.date),
        groupId: s.groupId,
        teacherId: s.teacherId,
        subjectId: s.subjectId,
        timeSlotId: s.timeSlotId,
        roomId: s.roomId,
        effectiveFrom: null,
        effectiveTo: null,
        createdAt: at,
        updatedAt: at,
      }));
  });
}

function entryView(e: ScheduleEntry) {
  const db = getDb();
  return {
    ...e,
    group: byId(db.groups, e.groupId) ?? null,
    teacher: byId(db.teachers, e.teacherId) ?? null,
    subject: byId(db.subjects, e.subjectId) ?? null,
    timeSlot: slotView(byId(db.timeSlots, e.timeSlotId)),
    room: e.roomId ? (byId(db.rooms, e.roomId) ?? null) : null,
  };
}

function entryViolatesUnique(e: ScheduleEntry): boolean {
  return scheduleEntries().some(
    (o) =>
      o.id !== e.id &&
      o.weekday === e.weekday &&
      o.timeSlotId === e.timeSlotId &&
      (o.groupId === e.groupId || o.teacherId === e.teacherId),
  );
}

function entryCoversDate(e: ScheduleEntry, date: string): boolean {
  if (e.weekday !== weekdayOf(date)) return false;
  if (e.effectiveFrom && date < e.effectiveFrom.slice(0, 10)) return false;
  if (e.effectiveTo && date > e.effectiveTo.slice(0, 10)) return false;
  return true;
}

function toIsoOrNull(v: unknown): string | null {
  if (!v) return null;
  const d = new Date(String(v));
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

function lessons(): LessonRow[] {
  return ext<LessonRow[]>("lessons", () => []);
}

function lessonDate(l: LessonRow): string {
  return isoDate(new Date(l.startsAt));
}

function findLesson(groupId: string, subjectId: string, date: string): LessonRow | undefined {
  return lessons()
    .filter((l) => l.groupId === groupId && l.subjectId === subjectId && lessonDate(l) === date)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0];
}

function getOrCreateLesson(groupId: string, subjectId: string, date: string): LessonRow {
  const db = getDb();
  if (!byId(db.groups, groupId)) throw new HttpError(400, "GROUP_NOT_FOUND");
  const subject = byId(db.subjects, subjectId);
  if (!subject) throw new HttpError(400, "SUBJECT_NOT_FOUND");
  const existing = findLesson(groupId, subjectId, date);
  if (existing) return existing;

  const sched = db.schedules
    .filter((s) => s.groupId === groupId && s.subjectId === subjectId && s.date === date)
    .sort(compareSchedules)[0];
  const teacherId = sched?.teacherId ?? subject.teacherIds[0];
  if (!teacherId) throw new HttpError(400, "MISSING_TEACHER_FOR_LESSON");
  const ts = sched ? byId(db.timeSlots, sched.timeSlotId) : undefined;
  const start = ts?.startTime ?? "09:00";
  const end = ts?.endTime ?? "10:00";
  const at = nowIso();
  const row: LessonRow = {
    id: uid(),
    startsAt: new Date(`${date}T${start}:00`).toISOString(),
    endsAt: new Date(`${date}T${end}:00`).toISOString(),
    room: sched?.roomId ? (byId(db.rooms, sched.roomId)?.name ?? null) : null,
    groupId,
    teacherId,
    subjectId,
    createdAt: at,
    updatedAt: at,
  };
  lessons().push(row);
  persist();
  return row;
}

function marksForLesson(l: LessonRow): AttendanceMark[] {
  const date = lessonDate(l);
  return getDb().attendanceMarks.filter(
    (m) => m.groupId === l.groupId && m.subjectId === l.subjectId && m.date === date && m.status,
  );
}

function lessonView(l: LessonRow) {
  const db = getDb();
  return {
    ...l,
    group: byId(db.groups, l.groupId) ?? null,
    teacher: byId(db.teachers, l.teacherId) ?? null,
    subject: byId(db.subjects, l.subjectId) ?? null,
  };
}

function upsertMark(
  groupId: string,
  subjectId: string,
  studentId: string,
  date: string,
  status: AttendanceMark["status"],
): AttendanceMark {
  const db = getDb();
  const existing = db.attendanceMarks.find(
    (m) =>
      m.groupId === groupId &&
      m.subjectId === subjectId &&
      m.studentId === studentId &&
      m.date === date,
  );
  const at = nowIso();
  if (existing) {
    existing.status = status;
    existing.updatedAt = at;
    return existing;
  }
  const mark: AttendanceMark = {
    id: uid(),
    groupId,
    subjectId,
    studentId,
    date,
    status,
    updatedAt: at,
  };
  db.attendanceMarks.push(mark);
  return mark;
}

function attendanceRecordView(m: AttendanceMark) {
  const lesson = findLesson(m.groupId, m.subjectId, m.date);
  return {
    id: m.id,
    status: m.status,
    lessonId: lesson?.id ?? null,
    studentId: m.studentId,
    notedAt: m.updatedAt,
    lesson: lesson ? lessonView(lesson) : null,
    student: byId(getDb().students, m.studentId) ?? null,
  };
}

function parseStatus(v: unknown): Status | null {
  const raw = String(v ?? "").trim().toUpperCase();
  if (raw === "P") return "PRESENT";
  if (raw === "A") return "ABSENT";
  if (raw === "L") return "LATE";
  if (raw === "E") return "EXCUSED";
  return (STATUSES as string[]).includes(raw) ? (raw as Status) : null;
}

function isScheduled(groupId: string, subjectId: string, date: string): boolean {
  return (
    getDb().schedules.some(
      (s) => s.groupId === groupId && s.subjectId === subjectId && s.date === date,
    ) ||
    scheduleEntries().some(
      (e) => e.groupId === groupId && e.subjectId === subjectId && entryCoversDate(e, date),
    )
  );
}

function groupStudents(groupId: string): Student[] {
  const ids = new Set(groupStudentIds(groupId));
  return getDb()
    .students.filter((s) => ids.has(s.id))
    .sort(
      (a, b) =>
        (a.studentNumber ?? "").localeCompare(b.studentNumber ?? "") ||
        a.fullName.localeCompare(b.fullName),
    );
}

function loadGroupSubject(groupId: string, subjectId: string, cohortId?: string) {
  const db = getDb();
  const group = byId(db.groups, groupId);
  if (!group) throw new HttpError(400, "GROUP_NOT_FOUND");
  if (cohortId && group.cohortId !== cohortId) throw new HttpError(400, "COHORT_MISMATCH");
  const subject = byId(db.subjects, subjectId);
  if (!subject) throw new HttpError(400, "SUBJECT_NOT_FOUND");
  return { group, subject };
}

function scheduledDatesInRange(groupId: string, subjectId: string, from: string, to: string) {
  const monthly = Array.from(
    new Set(
      getDb()
        .schedules.filter(
          (s) =>
            s.groupId === groupId &&
            s.subjectId === subjectId &&
            s.date >= from &&
            s.date <= to,
        )
        .map((s) => s.date),
    ),
  ).sort();
  if (monthly.length) return { dates: monthly, source: "monthly" as const };

  const entries = scheduleEntries().filter(
    (e) => e.groupId === groupId && e.subjectId === subjectId,
  );
  const out: string[] = [];
  for (let cur = from; cur <= to && out.length <= 200; cur = nextIso(cur)) {
    if (entries.some((e) => entryCoversDate(e, cur))) out.push(cur);
  }
  return { dates: out, source: "weekly" as const };
}

function toFivePoint(v: number | null): number | null {
  if (v === null || v === undefined) return null;
  if (v <= 5) return v;
  return Math.max(0, Math.min(5, Math.round(v / 20)));
}

function strQuery(v: unknown): string | undefined {
  return typeof v === "string" && v ? v : undefined;
}

// ---------------- weekly schedule entries ----------------

get("/api/admin/schedule", ({ query }) => {
  const db = getDb();
  const groupId = strQuery(query.groupId);
  const teacherId = strQuery(query.teacherId);
  const rows = scheduleEntries()
    .filter((e) => (!groupId || e.groupId === groupId) && (!teacherId || e.teacherId === teacherId))
    .sort((a, b) => {
      const w = WEEKDAY_ORDER.indexOf(a.weekday) - WEEKDAY_ORDER.indexOf(b.weekday);
      if (w !== 0) return w;
      return (
        (byId(db.timeSlots, a.timeSlotId)?.slotNumber ?? 0) -
        (byId(db.timeSlots, b.timeSlotId)?.slotNumber ?? 0)
      );
    });
  return ok(pageOf(rows, query, 100).items.map(entryView), "Schedule entries fetched");
});

get("/api/admin/schedule/:id", ({ params }) => {
  const e = byId(scheduleEntries(), params.id);
  if (!e) return fail(404, "Schedule entry not found");
  return ok(entryView(e), "Schedule entry fetched");
});

post("/api/admin/schedule", ({ body }) => {
  const { weekday, groupId, teacherId, subjectId, timeSlotId, roomId, effectiveFrom, effectiveTo } =
    body ?? {};
  if (!weekday || !groupId || !teacherId || !subjectId || !timeSlotId) {
    return fail(400, "weekday, groupId, teacherId, subjectId, timeSlotId are required");
  }
  const wd = String(weekday).toUpperCase() as Weekday;
  if (!WEEKDAY_ORDER.includes(wd)) return fail(500, "Failed to create schedule entry");
  if (validateRefs({ groupId, teacherId, subjectId, timeSlotId, roomId: roomId ?? null }).length) {
    return fail(500, "Failed to create schedule entry");
  }
  const at = nowIso();
  const entry: ScheduleEntry = {
    id: uid(),
    weekday: wd,
    groupId: String(groupId),
    teacherId: String(teacherId),
    subjectId: String(subjectId),
    timeSlotId: String(timeSlotId),
    roomId: roomId ? String(roomId) : null,
    effectiveFrom: toIsoOrNull(effectiveFrom),
    effectiveTo: toIsoOrNull(effectiveTo),
    createdAt: at,
    updatedAt: at,
  };
  if (entryViolatesUnique(entry)) return fail(500, "Failed to create schedule entry");
  scheduleEntries().push(entry);
  linkTeacherToSubject(entry.subjectId, entry.teacherId);
  persist();
  return created(entryView(entry), "Schedule entry created");
});

put("/api/admin/schedule/:id", ({ params, body }) => {
  const e = byId(scheduleEntries(), params.id);
  if (!e) return fail(500, "Failed to update schedule entry");
  const b = body ?? {};
  const next: ScheduleEntry = {
    ...e,
    ...(b.weekday !== undefined ? { weekday: String(b.weekday).toUpperCase() as Weekday } : {}),
    ...(b.groupId !== undefined ? { groupId: String(b.groupId) } : {}),
    ...(b.teacherId !== undefined ? { teacherId: String(b.teacherId) } : {}),
    ...(b.subjectId !== undefined ? { subjectId: String(b.subjectId) } : {}),
    ...(b.timeSlotId !== undefined ? { timeSlotId: String(b.timeSlotId) } : {}),
    ...(b.roomId !== undefined ? { roomId: b.roomId ? String(b.roomId) : null } : {}),
    ...(b.effectiveFrom !== undefined ? { effectiveFrom: toIsoOrNull(b.effectiveFrom) } : {}),
    ...(b.effectiveTo !== undefined ? { effectiveTo: toIsoOrNull(b.effectiveTo) } : {}),
    updatedAt: nowIso(),
  };
  if (
    !WEEKDAY_ORDER.includes(next.weekday) ||
    validateRefs(next).length ||
    entryViolatesUnique(next)
  ) {
    return fail(500, "Failed to update schedule entry");
  }
  Object.assign(e, next);
  linkTeacherToSubject(e.subjectId, e.teacherId);
  persist();
  return ok(entryView(e), "Schedule entry updated");
});

del("/api/admin/schedule/:id", ({ params }) => {
  const list = scheduleEntries();
  const idx = list.findIndex((e) => e.id === params.id);
  if (idx < 0) return fail(500, "Failed to delete schedule entry");
  list.splice(idx, 1);
  persist();
  return ok(undefined, "Schedule entry deleted");
});

// ---------------- monthly schedule ----------------

get("/api/admin/monthly-schedule/months", () => {
  const byMonth = new Map<string, { year: number; month: number; dates: Set<string> }>();
  for (const s of getDb().schedules) {
    const [year, month] = s.date.split("-").map(Number);
    const key = `${year}-${pad2(month)}`;
    const row = byMonth.get(key) ?? { year, month, dates: new Set<string>() };
    row.dates.add(s.date);
    byMonth.set(key, row);
  }
  const rows = Array.from(byMonth.values())
    .sort((a, b) => b.year - a.year || b.month - a.month)
    .map((r) => ({ year: r.year, month: r.month, days: r.dates.size }));
  return ok(rows, "Monthly schedule months fetched");
});

get("/api/admin/monthly-schedule", ({ query }) => {
  const month = Number(query.month);
  const year = Number(query.year);
  if (!Number.isFinite(month) || !Number.isFinite(year)) {
    return fail(400, "month and year are required");
  }
  if (month < 1 || month > 12) return fail(400, "month must be 1..12");
  if (year < 2000 || year > 2100) return fail(400, "year must be 2000..2100");
  const prefix = `${year}-${pad2(month)}-`;
  const groupId = strQuery(query.groupId);
  const teacherId = strQuery(query.teacherId);
  const rows = getDb()
    .schedules.filter(
      (s) =>
        s.date.startsWith(prefix) &&
        (!groupId || s.groupId === groupId) &&
        (!teacherId || s.teacherId === teacherId),
    )
    .sort(compareSchedules)
    .map(scheduleView);
  return ok(rows, "Monthly schedule fetched");
});

post("/api/admin/monthly-schedule", ({ body }) => {
  const { date, timeSlotId, groupId, teacherId, subjectId, roomId, note } = body ?? {};
  if (!date || !timeSlotId || !groupId || !teacherId || !subjectId) {
    return fail(400, "date, timeSlotId, groupId, teacherId, subjectId are required");
  }
  const input = {
    timeSlotId: String(timeSlotId),
    groupId: String(groupId),
    teacherId: String(teacherId),
    subjectId: String(subjectId),
    roomId: roomId ? String(roomId) : null,
  };
  const errors = validateRefs(input);
  if (errors.length) return fail(400, errors.join(", "));
  const iso = parseIsoDate(date);
  if (!iso) return fail(400, "Invalid date");

  const conflict = detectConflict({ ...input, date: iso });
  if (conflict) return fail(409, conflictMessage(conflict));

  const item: ScheduleItem = {
    id: uid(),
    date: iso,
    ...input,
    note: note ? String(note) : null,
    createdAt: nowIso(),
  };
  getDb().schedules.push(item);
  linkTeacherToSubject(item.subjectId, item.teacherId);
  persist();
  return created(scheduleView(item), "Schedule created");
});

put("/api/admin/monthly-schedule/:id", ({ params, body }) => {
  const b = body ?? {};
  const patch = {
    ...(b.timeSlotId !== undefined ? { timeSlotId: String(b.timeSlotId) } : {}),
    ...(b.groupId !== undefined ? { groupId: String(b.groupId) } : {}),
    ...(b.teacherId !== undefined ? { teacherId: String(b.teacherId) } : {}),
    ...(b.subjectId !== undefined ? { subjectId: String(b.subjectId) } : {}),
    ...(b.roomId !== undefined ? { roomId: b.roomId ? String(b.roomId) : null } : {}),
    ...(b.note !== undefined ? { note: b.note ? String(b.note) : null } : {}),
  };
  const errors = validateRefs(patch);
  if (errors.length) return fail(400, errors.join(", "));

  const item = byId(getDb().schedules, params.id);
  if (!item) return fail(404, "Schedule not found");

  let date = item.date;
  if (b.date !== undefined) {
    const iso = parseIsoDate(b.date);
    if (!iso) return fail(400, "Invalid date");
    date = iso;
  }
  const next: ScheduleItem = { ...item, ...patch, date };
  const conflict = detectConflict(next, item.id);
  if (conflict) return fail(409, conflictMessage(conflict));

  Object.assign(item, next);
  linkTeacherToSubject(item.subjectId, item.teacherId);
  persist();
  return ok(scheduleView(item), "Schedule updated");
});

del("/api/admin/monthly-schedule/:id", ({ params }) => {
  const db = getDb();
  const idx = db.schedules.findIndex((s) => s.id === params.id);
  if (idx < 0) return fail(404, "Schedule not found");
  db.schedules.splice(idx, 1);
  persist();
  return ok(undefined, "Schedule deleted");
});

// ---------------- AI schedule generator ----------------

type GenRule = {
  groupId: string;
  subjectId: string;
  teacherId: string;
  roomId: string | null;
  lessons: number;
  note: string | null;
};

type GeneratedLesson = {
  date: string;
  timeSlotId: string;
  groupId: string;
  teacherId: string;
  subjectId: string;
  roomId: string | null;
  note: string | null;
};

type GenResult =
  | { ok: true; generatedLessons: GeneratedLesson[]; unplaced: number }
  | { ok: false; status: number; message: string };

function generateMonthlySchedule(params: {
  month: number;
  year: number;
  requirements: any[];
  holidays: any[];
  workingDays?: any[];
  teacherUnavailable: any[];
}): GenResult {
  const { month, year } = params;
  if (!Number.isFinite(month) || month < 1 || month > 12) {
    return { ok: false, status: 400, message: "month must be 1..12" };
  }
  if (!Number.isFinite(year) || year < 2000 || year > 2100) {
    return { ok: false, status: 400, message: "year must be 2000..2100" };
  }
  const reqs = params.requirements;
  if (!reqs.length) return { ok: false, status: 400, message: "requirements are required" };

  const rules: GenRule[] = [];
  for (const [i, r] of reqs.entries()) {
    if (!r || typeof r !== "object") {
      return { ok: false, status: 400, message: `rule[${i}] is invalid` };
    }
    if (!r.groupId || !r.subjectId || !r.teacherId) {
      return { ok: false, status: 400, message: `rule[${i}] requires groupId, subjectId, teacherId` };
    }
    const lessonsCount = Number(r.lessons);
    if (!Number.isFinite(lessonsCount) || lessonsCount < 1 || lessonsCount > 2000) {
      return { ok: false, status: 400, message: `rule[${i}].lessons must be a positive number` };
    }
    rules.push({
      groupId: String(r.groupId),
      subjectId: String(r.subjectId),
      teacherId: String(r.teacherId),
      roomId: r.roomId ? String(r.roomId) : null,
      lessons: Math.floor(lessonsCount),
      note: r.note ? String(r.note) : null,
    });
  }

  const holidays = new Set(
    params.holidays.map((d) => parseIsoDate(d)).filter((d): d is string => !!d),
  );
  let workingDays: Set<number> | null = null;
  if (Array.isArray(params.workingDays)) {
    const wd = params.workingDays
      .map((v) => Number(v))
      .filter((v) => Number.isInteger(v) && v >= 0 && v <= 6);
    if (!wd.length) {
      return {
        ok: false,
        status: 400,
        message: "workingDays must include at least one weekday (0..6)",
      };
    }
    workingDays = new Set(wd);
  }

  const dates = monthDates(year, month).filter(
    (d) => (!workingDays || workingDays.has(dowOf(d))) && !holidays.has(d),
  );
  if (!dates.length) return { ok: false, status: 400, message: "No available days in month" };

  const slots = sortedSlots().filter((s) => !s.isBreak);
  if (!slots.length) return { ok: false, status: 400, message: "No TimeSlots configured in DB" };
  const slotIds = new Set(slots.map((s) => s.id));

  for (const [i, u] of params.teacherUnavailable.entries()) {
    if (!u?.teacherId || !u?.date || !u?.timeSlotId) {
      return {
        ok: false,
        status: 400,
        message: `teacherUnavailable[${i}] requires teacherId, date, timeSlotId`,
      };
    }
    if (!parseIsoDate(u.date)) {
      return { ok: false, status: 400, message: `teacherUnavailable[${i}].date is invalid` };
    }
    if (!slotIds.has(String(u.timeSlotId))) {
      return {
        ok: false,
        status: 400,
        message: `teacherUnavailable[${i}].timeSlotId is not a valid DB TimeSlot`,
      };
    }
  }

  const db = getDb();
  const missing: string[] = [];
  const check = (kind: string, ids: string[], exists: (id: string) => boolean) => {
    for (const id of Array.from(new Set(ids))) if (!exists(id)) missing.push(`${kind}:${id}`);
  };
  check("Group", rules.map((r) => r.groupId), (id) => !!byId(db.groups, id));
  check("Subject", rules.map((r) => r.subjectId), (id) => !!byId(db.subjects, id));
  check("Teacher", rules.map((r) => r.teacherId), (id) => !!byId(db.teachers, id));
  check(
    "Room",
    rules.map((r) => r.roomId).filter((x): x is string => !!x),
    (id) => !!byId(db.rooms, id),
  );
  if (missing.length) {
    return {
      ok: false,
      status: 400,
      message: `Invalid references: ${missing.slice(0, 10).join(", ")}${missing.length > 10 ? " …" : ""}`,
    };
  }

  const busy = new Set<string>();
  const subjectAt = new Set<string>();
  const teacherLoad = new Map<string, number>();
  const mark = (l: GeneratedLesson, slotIndex: number) => {
    busy.add(`g|${l.groupId}|${l.date}|${l.timeSlotId}`);
    busy.add(`t|${l.teacherId}|${l.date}|${l.timeSlotId}`);
    if (l.roomId) busy.add(`r|${l.roomId}|${l.date}|${l.timeSlotId}`);
    subjectAt.add(`${l.groupId}|${l.subjectId}|${l.date}|${slotIndex}`);
    const tk = `${l.teacherId}|${l.date}`;
    teacherLoad.set(tk, (teacherLoad.get(tk) ?? 0) + 1);
  };
  const prefix = `${year}-${pad2(month)}-`;
  for (const s of db.schedules) {
    if (!s.date.startsWith(prefix)) continue;
    const si = slots.findIndex((x) => x.id === s.timeSlotId);
    mark(s, si);
  }
  for (const u of params.teacherUnavailable) {
    busy.add(`t|${u.teacherId}|${u.date}|${u.timeSlotId}`);
  }

  const queue: number[] = [];
  const maxLessons = Math.max(...rules.map((r) => r.lessons));
  for (let k = 0; k < maxLessons; k++) {
    rules.forEach((r, ri) => {
      if (k < r.lessons) queue.push(ri);
    });
  }

  const attempts = rules.map(() => 0);
  const perDay = rules.map(() => new Map<string, number>());
  const out: GeneratedLesson[] = [];
  let unplaced = 0;

  for (const ri of queue) {
    const r = rules[ri];
    const k = attempts[ri]++;
    const ideal = Math.floor(((k + 0.5) * dates.length) / r.lessons);
    const dayOrder = dates
      .map((d, di) => ({ d, di }))
      .sort(
        (a, b) =>
          (perDay[ri].get(a.d) ?? 0) - (perDay[ri].get(b.d) ?? 0) ||
          (teacherLoad.get(`${r.teacherId}|${a.d}`) ?? 0) -
            (teacherLoad.get(`${r.teacherId}|${b.d}`) ?? 0) ||
          Math.abs(a.di - ideal) - Math.abs(b.di - ideal) ||
          a.di - b.di,
      );

    let placed: { date: string; si: number } | null = null;
    for (let pass = 0; pass < 2 && !placed; pass++) {
      for (const { d } of dayOrder) {
        for (let si = 0; si < slots.length; si++) {
          const ts = slots[si].id;
          if (busy.has(`g|${r.groupId}|${d}|${ts}`)) continue;
          if (busy.has(`t|${r.teacherId}|${d}|${ts}`)) continue;
          if (r.roomId && busy.has(`r|${r.roomId}|${d}|${ts}`)) continue;
          if (
            pass === 0 &&
            (subjectAt.has(`${r.groupId}|${r.subjectId}|${d}|${si - 1}`) ||
              subjectAt.has(`${r.groupId}|${r.subjectId}|${d}|${si + 1}`))
          ) {
            continue;
          }
          placed = { date: d, si };
          break;
        }
        if (placed) break;
      }
    }

    if (!placed) {
      unplaced++;
      continue;
    }
    const lesson: GeneratedLesson = {
      date: placed.date,
      timeSlotId: slots[placed.si].id,
      groupId: r.groupId,
      teacherId: r.teacherId,
      subjectId: r.subjectId,
      roomId: r.roomId,
      note: r.note,
    };
    mark(lesson, placed.si);
    perDay[ri].set(placed.date, (perDay[ri].get(placed.date) ?? 0) + 1);
    out.push(lesson);
  }

  if (!out.length) return { ok: false, status: 409, message: "No feasible schedule found" };
  out.sort((a, b) =>
    a.date !== b.date
      ? a.date.localeCompare(b.date)
      : slots.findIndex((s) => s.id === a.timeSlotId) - slots.findIndex((s) => s.id === b.timeSlotId),
  );
  return { ok: true, generatedLessons: out, unplaced };
}

function saveGenerated(list: GeneratedLesson[]): number {
  const db = getDb();
  const at = nowIso();
  for (const l of list) {
    db.schedules.push({
      id: uid(),
      date: l.date,
      timeSlotId: l.timeSlotId,
      groupId: l.groupId,
      teacherId: l.teacherId,
      subjectId: l.subjectId,
      roomId: l.roomId,
      note: l.note,
      createdAt: at,
    });
    linkTeacherToSubject(l.subjectId, l.teacherId);
  }
  persist();
  return list.length;
}

post("/api/admin/ai-schedule/generate", ({ body }) => {
  const b = body ?? {};
  const gen = generateMonthlySchedule({
    month: Number(b.month),
    year: Number(b.year),
    requirements: Array.isArray(b.requirements)
      ? b.requirements
      : Array.isArray(b.rules)
        ? b.rules
        : [],
    holidays: Array.isArray(b.holidays) ? b.holidays : [],
    workingDays: Array.isArray(b.workingDays) ? b.workingDays : undefined,
    teacherUnavailable: Array.isArray(b.teacherUnavailable) ? b.teacherUnavailable : [],
  });
  if (!gen.ok) return fail(gen.status, gen.message);
  const createdCount = saveGenerated(gen.generatedLessons);
  return ok(
    { generatedLessons: gen.generatedLessons, created: createdCount, unplaced: gen.unplaced },
    "AI schedule generated",
  );
});

post("/api/admin/ai-schedule/one-tap-generate", ({ body }) => {
  const b = body ?? {};
  const m = Number(b.month);
  const y = Number(b.year);
  if (!Number.isFinite(m) || m < 1 || m > 12) return fail(400, "month must be 1..12");
  if (!Number.isFinite(y) || y < 2000 || y > 2100) return fail(400, "year must be 2000..2100");

  const wd: number[] = Array.isArray(b.workingDays)
    ? b.workingDays
        .map((v: unknown) => Number(v))
        .filter((v: number) => Number.isInteger(v) && v >= 0 && v <= 6)
    : [1, 2, 3, 4, 5, 6];
  const holidays = new Set(
    (Array.isArray(b.holidays) ? b.holidays : [])
      .map((d: unknown) => parseIsoDate(d))
      .filter((d: string | null): d is string => !!d),
  );
  const datesInMonth = monthDates(y, m).filter(
    (d) => (wd.length ? wd.includes(dowOf(d)) : true) && !holidays.has(d),
  );
  if (!datesInMonth.length) return fail(400, "No available days in month");

  const db = getDb();
  const slotsPerDay = db.timeSlots.filter((t) => !t.isBreak).length;
  if (!slotsPerDay) return fail(400, "No non-break TimeSlots configured in DB");

  const cohortId = typeof b.cohortId === "string" ? b.cohortId.trim() : "";
  const groups = db.groups.filter((g) => !cohortId || g.cohortId === cohortId);
  if (!groups.length) return fail(404, "No groups found");
  const groupIds = new Set(groups.map((g) => g.id));

  const gradeBooks = db.gradeBooks.filter((gb) => groupIds.has(gb.groupId));
  if (!gradeBooks.length) {
    return fail(400, "No GradeBooks found. One tap uses GradeBooks (group-subject mapping).");
  }

  const teacherBySubject = new Map<string, string>();
  let missingTeachers = 0;
  for (const sid of Array.from(new Set(gradeBooks.map((gb) => gb.subjectId)))) {
    const subject = byId(db.subjects, sid);
    const first = (subject?.teacherIds ?? [])
      .map((tid) => byId(db.teachers, tid))
      .filter((t): t is NonNullable<typeof t> => !!t)
      .sort((a, b2) => a.fullName.localeCompare(b2.fullName))[0];
    if (first) teacherBySubject.set(sid, first.id);
    else missingTeachers++;
  }

  const prefix = `${y}-${pad2(m)}-`;
  const existingByGroup = new Map<string, number>();
  for (const s of db.schedules) {
    if (s.date.startsWith(prefix) && groupIds.has(s.groupId)) {
      existingByGroup.set(s.groupId, (existingByGroup.get(s.groupId) ?? 0) + 1);
    }
  }

  const requirements: Array<Omit<GenRule, "note">> = [];
  let groupsUsed = 0;
  let groupsSkippedNoTeacher = 0;
  let groupsSkippedNoCapacity = 0;

  for (const g of groups) {
    const pairs = Array.from(
      new Set(gradeBooks.filter((gb) => gb.groupId === g.id).map((gb) => gb.subjectId)),
    )
      .map((subjectId) => ({ subjectId, teacherId: teacherBySubject.get(subjectId) }))
      .filter((p): p is { subjectId: string; teacherId: string } => !!p.teacherId);
    if (!pairs.length) {
      groupsSkippedNoTeacher++;
      continue;
    }
    const capacity = Math.max(
      0,
      datesInMonth.length * slotsPerDay - (existingByGroup.get(g.id) ?? 0),
    );
    if (capacity <= 0) {
      groupsSkippedNoCapacity++;
      continue;
    }
    const base = Math.floor(capacity / pairs.length);
    let rem = capacity - base * pairs.length;
    for (const p of pairs) {
      const count = base + (rem > 0 ? 1 : 0);
      if (rem > 0) rem--;
      if (count <= 0) continue;
      requirements.push({ groupId: g.id, ...p, roomId: null, lessons: count });
    }
    groupsUsed++;
  }

  if (!requirements.length) {
    return fail(400, "No requirements could be inferred (missing teachers or no capacity)");
  }

  const gen = generateMonthlySchedule({
    month: m,
    year: y,
    requirements,
    holidays: Array.from(holidays),
    workingDays: wd,
    teacherUnavailable: [],
  });
  if (!gen.ok) return fail(gen.status, gen.message);
  const createdCount = saveGenerated(gen.generatedLessons);

  return ok(
    {
      created: createdCount,
      meta: {
        month: m,
        year: y,
        workingDays: wd,
        days: datesInMonth.length,
        slotsPerDay,
        groupsUsed,
        groupsSkippedNoTeacher,
        groupsSkippedNoCapacity,
        requirements: requirements.length,
        subjectsMissingTeachers: missingTeachers,
        unplaced: gen.unplaced,
      },
    },
    "AI one-tap schedule generated",
  );
});

// ---------------- AI group layout ----------------

post("/api/admin/ai-groups/arrange", ({ body }) => {
  const db = getDb();
  const maxColumns = Math.max(1, Math.min(Math.floor(num(body?.maxColumns, 30)), 60));

  type Meta = { id: string; name: string; department: string; cohortCode: string | null; sort: number };
  const metas: Meta[] = db.groups
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((g) => {
      const parent = g.parentGroupId ? byId(db.parentGroups, g.parentGroupId) : undefined;
      const cohort = g.cohortId ? byId(db.cohorts, g.cohortId) : undefined;
      const dept = parent?.name ?? "";
      return {
        id: g.id,
        name: g.name,
        department: KNOWN_DEPARTMENTS.includes(dept) ? dept : "IT",
        cohortCode: cohort?.code ?? null,
        sort: cohort?.sortOrder ?? Number(/\d+/.exec(cohort?.code ?? "")?.[0] ?? 999),
      };
    });

  const byDept = (dept: string) => metas.filter((g) => g.department === dept);
  const itGroups = byDept("IT")
    .sort(
      (a, b) =>
        a.sort - b.sort ||
        String(a.cohortCode ?? "").localeCompare(String(b.cohortCode ?? "")) ||
        a.name.localeCompare(b.name),
    )
    .slice(0, maxColumns);

  if (!itGroups.length) {
    return ok(
      {
        assignments: [],
        groupOrder: [],
        usedPositions: 0,
        meta: { mode: "deterministic", message: "No IT groups found" },
      },
      "Groups layout arranged",
    );
  }

  const assignments: Array<{ department: string; position: number; groupId: string }> = [];
  const spans: Array<{ code: string; start: number; end: number }> = [];
  itGroups.forEach((g, position) => {
    assignments.push({ department: "IT", position, groupId: g.id });
    if (!g.cohortCode) return;
    const last = spans[spans.length - 1];
    if (last && last.code === g.cohortCode && last.end === position - 1) last.end = position;
    else spans.push({ code: g.cohortCode, start: position, end: position });
  });

  const byCohort = (dept: string, code: string) =>
    byDept(dept)
      .filter((g) => g.cohortCode === code)
      .sort((a, b) => a.name.localeCompare(b.name));

  for (const s of spans) {
    const emp = byCohort("Employability/Cowork", s.code)[0];
    if (emp) assignments.push({ department: "Employability/Cowork", position: s.start, groupId: emp.id });
  }
  for (const dept of ["Partner University", "Language University"]) {
    for (const s of spans) {
      byCohort(dept, s.code).forEach((g, i) => {
        if (s.start + i <= s.end) assignments.push({ department: dept, position: s.start + i, groupId: g.id });
      });
    }
  }
  byDept("Japanese")
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, itGroups.length)
    .forEach((g, i) => assignments.push({ department: "Japanese", position: i, groupId: g.id }));

  return ok(
    {
      assignments,
      groupOrder: itGroups.map((g) => g.id),
      usedPositions: itGroups.length,
      meta: { mode: "deterministic" },
    },
    "Groups layout arranged",
  );
});

// ---------------- lessons ----------------

get("/api/admin/lessons", ({ query }) => {
  const groupId = strQuery(query.groupId);
  const subjectId = strQuery(query.subjectId);
  const teacherId = strQuery(query.teacherId);
  const from = strQuery(query.from) ? new Date(query.from).getTime() : null;
  const to = strQuery(query.to) ? new Date(query.to).getTime() : null;
  const rows = lessons()
    .filter((l) => {
      const t = new Date(l.startsAt).getTime();
      return (
        (!groupId || l.groupId === groupId) &&
        (!subjectId || l.subjectId === subjectId) &&
        (!teacherId || l.teacherId === teacherId) &&
        (from === null || !Number.isFinite(from) || t >= from) &&
        (to === null || !Number.isFinite(to) || t < to)
      );
    })
    .sort((a, b) => b.startsAt.localeCompare(a.startsAt));
  return ok(
    pageOf(rows, query, 100).items.map((l) => ({
      ...lessonView(l),
      _count: { attendance: marksForLesson(l).length },
    })),
    "Lessons fetched",
  );
});

get("/api/admin/lessons/:id", ({ params }) => {
  const l = byId(lessons(), params.id);
  if (!l) return fail(404, "Lesson not found");
  const db = getDb();
  return ok(
    {
      ...lessonView(l),
      attendance: marksForLesson(l).map((m) => ({
        id: m.id,
        status: m.status,
        lessonId: l.id,
        studentId: m.studentId,
        notedAt: m.updatedAt,
        student: byId(db.students, m.studentId) ?? null,
      })),
    },
    "Lesson fetched",
  );
});

post("/api/admin/lessons", ({ body }) => {
  const { startsAt, endsAt, room, groupId, teacherId, subjectId } = body ?? {};
  if (!startsAt || !endsAt || !groupId || !teacherId || !subjectId) {
    return fail(400, "startsAt, endsAt, groupId, teacherId, subjectId are required");
  }
  const s = toIsoOrNull(startsAt);
  const e = toIsoOrNull(endsAt);
  if (!s || !e || validateRefs({ groupId, teacherId, subjectId }).length) {
    return fail(500, "Failed to create lesson");
  }
  const at = nowIso();
  const row: LessonRow = {
    id: uid(),
    startsAt: s,
    endsAt: e,
    room: room ?? null,
    groupId: String(groupId),
    teacherId: String(teacherId),
    subjectId: String(subjectId),
    createdAt: at,
    updatedAt: at,
  };
  lessons().push(row);
  persist();
  return created(lessonView(row), "Lesson created");
});

put("/api/admin/lessons/:id", ({ params, body }) => {
  const l = byId(lessons(), params.id);
  if (!l) return fail(500, "Failed to update lesson");
  const b = body ?? {};
  const next: LessonRow = {
    ...l,
    ...(b.startsAt !== undefined ? { startsAt: toIsoOrNull(b.startsAt) ?? l.startsAt } : {}),
    ...(b.endsAt !== undefined ? { endsAt: toIsoOrNull(b.endsAt) ?? l.endsAt } : {}),
    ...(b.room !== undefined ? { room: b.room } : {}),
    ...(b.groupId !== undefined ? { groupId: String(b.groupId) } : {}),
    ...(b.teacherId !== undefined ? { teacherId: String(b.teacherId) } : {}),
    ...(b.subjectId !== undefined ? { subjectId: String(b.subjectId) } : {}),
    updatedAt: nowIso(),
  };
  if (validateRefs(next).length) return fail(500, "Failed to update lesson");
  Object.assign(l, next);
  persist();
  return ok(lessonView(l), "Lesson updated");
});

del("/api/admin/lessons/:id", ({ params }) => {
  const list = lessons();
  const idx = list.findIndex((l) => l.id === params.id);
  if (idx < 0) return fail(500, "Failed to delete lesson");
  list.splice(idx, 1);
  persist();
  return ok(undefined, "Lesson deleted");
});

// ---------------- attendance/grades matrix ----------------

get("/api/admin/attendance-grades/meta", () => {
  const db = getDb();
  const cohorts = db.cohorts
    .slice()
    .sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code))
    .map((c) => ({ id: c.id, code: c.code, sortOrder: c.sortOrder, year: c.year }));
  const groups = db.groups
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((g) => ({ id: g.id, name: g.name, cohortId: g.cohortId }));
  const subjects = db.subjects
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((s) => ({ id: s.id, name: s.name, cohortId: s.cohortId }));
  const unique = new Map<string, { groupId: string; subjectId: string }>();
  for (const p of [...scheduleEntries(), ...db.schedules]) {
    const key = `${p.groupId}@@${p.subjectId}`;
    if (!unique.has(key)) unique.set(key, { groupId: p.groupId, subjectId: p.subjectId });
  }
  return ok(
    { cohorts, groups, subjects, schedulePairs: Array.from(unique.values()) },
    "Attendance/Grades meta fetched",
  );
});

get("/api/admin/attendance/table", ({ query }) => {
  const from = parseIsoDate(query.from);
  const to = parseIsoDate(query.to);
  if (!from || !to) return fail(400, "INVALID_DATE");
  if (to < from) return fail(400, "INVALID_RANGE");
  const cohortId = strQuery(query.cohortId);
  const { group, subject } = loadGroupSubject(
    String(query.groupId ?? ""),
    String(query.subjectId ?? ""),
    cohortId,
  );
  const dates = scheduledDatesInRange(group.id, subject.id, from, to).dates.slice(0, 62);
  const rows = groupStudents(group.id).map((s) => {
    const cells: Record<string, Status | null> = {};
    for (const date of dates) cells[date] = attendanceStatus(group.id, subject.id, s.id, date);
    return { studentId: s.id, studentNumber: s.studentNumber ?? "", fullName: s.fullName, cells };
  });
  return ok(
    {
      cohortId: cohortId ?? null,
      group: { id: group.id, name: group.name },
      subject: { id: subject.id, name: subject.name },
      dates,
      rows,
    },
    "Attendance table fetched",
  );
});

post("/api/admin/attendance/table", ({ body }) => {
  const b = body ?? {};
  const { group, subject } = loadGroupSubject(
    String(b.groupId ?? ""),
    String(b.subjectId ?? ""),
    typeof b.cohortId === "string" ? b.cohortId : undefined,
  );
  const dates = (Array.isArray(b.dates) ? b.dates : []).map((d: unknown) => {
    const iso = parseIsoDate(d);
    if (!iso) throw new HttpError(400, "INVALID_DATE");
    return iso;
  });
  const parsed = (Array.isArray(b.records) ? b.records : []).map((r: any) => {
    const studentId = String(r?.studentId ?? "").trim();
    const date = parseIsoDate(r?.date);
    if (!date) throw new HttpError(400, "INVALID_DATE");
    const rawStatus = String(r?.status ?? "").trim();
    const status = rawStatus ? parseStatus(rawStatus) : null;
    if (!studentId || (rawStatus && !status)) throw new HttpError(400, "INVALID_STATUS");
    return { studentId, date, status };
  });

  const allowed = new Set(groupStudentIds(group.id));
  const byDate = new Map<string, Array<{ studentId: string; status: Status | null }>>();
  for (const p of parsed) {
    if (!allowed.has(p.studentId)) continue;
    const list = byDate.get(p.date) ?? [];
    list.push(p);
    byDate.set(p.date, list);
  }

  const results: Array<{ date: string; upserted: number }> = [];
  for (const date of Array.from(new Set<string>(dates))) {
    const list = byDate.get(date) ?? [];
    for (const rec of list) upsertMark(group.id, subject.id, rec.studentId, date, rec.status);
    results.push({ date, upserted: list.length });
  }
  persist();
  return ok({ saved: results.length, results }, "Attendance table saved");
});

get("/api/admin/grades/table", ({ query }) => {
  const from = strQuery(query.from) ? parseIsoDate(query.from) : null;
  const to = strQuery(query.to) ? parseIsoDate(query.to) : null;
  if ((strQuery(query.from) && !from) || (strQuery(query.to) && !to)) {
    return fail(400, "INVALID_DATE");
  }
  if (from && to && to < from) return fail(400, "INVALID_RANGE");
  const cohortId = strQuery(query.cohortId);
  const { group, subject } = loadGroupSubject(
    String(query.groupId ?? ""),
    String(query.subjectId ?? ""),
    cohortId,
  );
  const book = getDb().gradeBooks.find(
    (gb) => gb.groupId === group.id && gb.subjectId === subject.id,
  );

  let generatedCount: number | null = null;
  if (from && to) {
    const { dates, source } = scheduledDatesInRange(group.id, subject.id, from, to);
    generatedCount =
      source === "monthly" ? Math.min(Math.max(dates.length, 1), 200) : Math.max(dates.length, 1);
  }
  const assignmentCount = Math.max(generatedCount ?? book?.assignmentCount ?? 0, 1);
  const columns = Array.from({ length: assignmentCount }, (_, i) => String(i + 1));
  const rows = groupStudents(group.id).map((s) => {
    const cells: Record<string, number | null> = {};
    for (let i = 1; i <= assignmentCount; i++) {
      cells[String(i)] = toFivePoint(gradeValue(group.id, subject.id, s.id, i - 1));
    }
    return { studentId: s.id, studentNumber: s.studentNumber ?? "", fullName: s.fullName, cells };
  });
  return ok(
    {
      cohortId: cohortId ?? null,
      group: { id: group.id, name: group.name },
      subject: { id: subject.id, name: subject.name },
      assignmentCount,
      columns,
      rows,
    },
    "Grades table fetched",
  );
});

post("/api/admin/grades/table", ({ body }) => {
  const b = body ?? {};
  const count = Math.floor(Number(b.assignmentCount));
  if (!Number.isFinite(count) || count <= 0 || count > 200) {
    return fail(400, "INVALID_ASSIGNMENT_COUNT");
  }
  const { group, subject } = loadGroupSubject(
    String(b.groupId ?? ""),
    String(b.subjectId ?? ""),
    typeof b.cohortId === "string" ? b.cohortId : undefined,
  );

  const parsed = (Array.isArray(b.records) ? b.records : []).map((r: any) => {
    const studentId = String(r?.studentId ?? "").trim();
    const assignmentIndex = Math.floor(Number(r?.assignmentIndex));
    if (!studentId || !Number.isFinite(assignmentIndex) || assignmentIndex < 1 || assignmentIndex > count) {
      throw new HttpError(400, "INVALID_GRADE");
    }
    const g = r?.grade;
    let grade: number | null = null;
    if (g !== null && g !== undefined && g !== "") {
      const n = Math.floor(Number(g));
      if (!Number.isFinite(n) || n < 0 || n > 5) throw new HttpError(400, "INVALID_GRADE");
      grade = n;
    }
    return { studentId, assignmentIndex, grade };
  });

  const db = getDb();
  let book: GradeBook | undefined = db.gradeBooks.find(
    (gb) => gb.groupId === group.id && gb.subjectId === subject.id,
  );
  const prevCount = book?.assignmentCount ?? 0;
  if (!book) {
    book = { id: uid(), groupId: group.id, subjectId: subject.id, assignmentCount: count, updatedAt: nowIso() };
    db.gradeBooks.push(book);
  }

  const allowed = new Set(groupStudentIds(group.id));
  const setGrade = (studentId: string, index: number, grade: number | null) => {
    const existing = db.gradeMarks.find(
      (m) =>
        m.groupId === group.id &&
        m.subjectId === subject.id &&
        m.studentId === studentId &&
        m.assignmentIndex === index,
    );
    if (existing) {
      existing.grade = grade;
      existing.updatedAt = nowIso();
    } else {
      db.gradeMarks.push({
        id: uid(),
        groupId: group.id,
        subjectId: subject.id,
        studentId,
        assignmentIndex: index,
        grade,
        updatedAt: nowIso(),
      });
    }
  };

  if (count > prevCount) {
    for (const sid of allowed) {
      for (let i = prevCount; i < count; i++) {
        const hasMark = db.gradeMarks.some(
          (m) =>
            m.groupId === group.id &&
            m.subjectId === subject.id &&
            m.studentId === sid &&
            m.assignmentIndex === i,
        );
        if (!hasMark) setGrade(sid, i, null);
      }
    }
  }
  book.assignmentCount = count;
  book.updatedAt = nowIso();

  let updated = 0;
  for (const p of parsed) {
    if (!allowed.has(p.studentId)) continue;
    setGrade(p.studentId, p.assignmentIndex - 1, p.grade);
    updated++;
  }
  persist();
  return ok({ updated }, "Grades table saved");
});

// ---------------- legacy attendance ----------------

get("/api/admin/attendance/by-date", ({ query }) => {
  const groupId = strQuery(query.groupId) ?? "";
  const subjectId = strQuery(query.subjectId) ?? "";
  const rawDate = strQuery(query.date) ?? "";
  if (!groupId || !subjectId || !rawDate) {
    return fail(400, "groupId, subjectId, date are required");
  }
  const date = parseIsoDate(rawDate) ?? (Number.isFinite(new Date(rawDate).getTime()) ? isoDate(new Date(rawDate)) : null);
  if (!date) return fail(400, "INVALID_DATE");
  const db = getDb();
  const scheduled = isScheduled(groupId, subjectId, date);
  const saved = new Map(
    db.attendanceMarks
      .filter((m) => m.groupId === groupId && m.subjectId === subjectId && m.date === date)
      .map((m) => [m.studentId, m] as const),
  );
  const out: Array<{ id: string; studentId: string; status: Status }> = [];
  for (const sid of groupStudentIds(groupId)) {
    const mark = saved.get(sid);
    const status = mark
      ? mark.status
      : scheduled
        ? attendanceStatus(groupId, subjectId, sid, date)
        : null;
    if (status) out.push({ id: mark?.id ?? `att-${groupId}-${subjectId}-${sid}-${date}`, studentId: sid, status });
  }
  return ok(out, "Attendance fetched");
});

post("/api/admin/attendance/by-date/bulk", ({ body }) => {
  const { groupId, subjectId, date: rawDate, records } = body ?? {};
  if (!groupId || !subjectId || !rawDate || !Array.isArray(records)) {
    return fail(400, "groupId, subjectId, date, records are required");
  }
  const date = parseIsoDate(rawDate);
  if (!date) return fail(400, "INVALID_DATE");
  getOrCreateLesson(String(groupId), String(subjectId), date);
  const result: Array<{ id: string } | { count: number }> = [];
  for (const r of records) {
    const studentId = String(r?.studentId ?? "").trim();
    if (!studentId) continue;
    const status = parseStatus(r?.status);
    if (status) {
      result.push({ id: upsertMark(String(groupId), String(subjectId), studentId, date, status).id });
    } else {
      upsertMark(String(groupId), String(subjectId), studentId, date, null);
      result.push({ count: 1 });
    }
  }
  persist();
  return created(result, "Attendance marked in bulk");
});

post("/api/admin/attendance/bulk", ({ body }) => {
  const { lessonId, records } = body ?? {};
  if (!lessonId || !Array.isArray(records)) {
    return fail(400, "lessonId and records array are required");
  }
  const lesson = byId(lessons(), lessonId);
  if (!lesson) return fail(500, "Failed to mark attendance in bulk");
  const date = lessonDate(lesson);
  const out = [];
  for (const r of records) {
    const status = parseStatus(r?.status);
    const studentId = String(r?.studentId ?? "");
    if (!status || !studentId) return fail(500, "Failed to mark attendance in bulk");
    out.push(upsertMark(lesson.groupId, lesson.subjectId, studentId, date, status));
  }
  persist();
  return created(
    out.map((m) => ({ id: m.id, status: m.status, lessonId: lesson.id, studentId: m.studentId, notedAt: m.updatedAt })),
    "Attendance marked in bulk",
  );
});

get("/api/admin/attendance", ({ query }) => {
  const lessonId = strQuery(query.lessonId);
  const studentId = strQuery(query.studentId);
  const lesson = lessonId ? byId(lessons(), lessonId) : undefined;
  if (lessonId && !lesson) return ok([], "Attendance records fetched");
  const lessonDay = lesson ? lessonDate(lesson) : null;
  const rows = getDb()
    .attendanceMarks.filter(
      (m) =>
        m.status &&
        (!studentId || m.studentId === studentId) &&
        (!lesson ||
          (m.groupId === lesson.groupId && m.subjectId === lesson.subjectId && m.date === lessonDay)),
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return ok(pageOf(rows, query, 100).items.map(attendanceRecordView), "Attendance records fetched");
});

get("/api/admin/attendance/:id", ({ params }) => {
  const m = byId(getDb().attendanceMarks, params.id);
  if (!m || !m.status) return fail(404, "Attendance record not found");
  return ok(attendanceRecordView(m), "Attendance record fetched");
});

post("/api/admin/attendance", ({ body }) => {
  const { lessonId, studentId, status } = body ?? {};
  if (!lessonId || !studentId || !status) {
    return fail(400, "lessonId, studentId, status are required");
  }
  const lesson = byId(lessons(), lessonId);
  const st = parseStatus(status);
  if (!lesson || !st || !byId(getDb().students, studentId)) {
    return fail(500, "Failed to create attendance record");
  }
  const m = upsertMark(lesson.groupId, lesson.subjectId, String(studentId), lessonDate(lesson), st);
  persist();
  return created(attendanceRecordView(m), "Attendance record created");
});

put("/api/admin/attendance/:id", ({ params, body }) => {
  const m = byId(getDb().attendanceMarks, params.id);
  if (!m) return fail(500, "Failed to update attendance record");
  if (body?.status !== undefined) {
    const st = parseStatus(body.status);
    if (!st) return fail(500, "Failed to update attendance record");
    m.status = st;
    m.updatedAt = nowIso();
    persist();
  }
  return ok(attendanceRecordView(m), "Attendance record updated");
});

del("/api/admin/attendance/:id", ({ params }) => {
  const m = byId(getDb().attendanceMarks, params.id);
  if (!m) return fail(500, "Failed to delete attendance record");
  m.status = null;
  m.updatedAt = nowIso();
  persist();
  return ok(undefined, "Attendance record deleted");
});
