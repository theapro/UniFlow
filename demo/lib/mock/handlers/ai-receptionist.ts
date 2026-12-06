import {
  get,
  post,
  put,
  patch,
  del,
  ok,
  created,
  fail,
  HttpError,
  uid,
  contains,
  num,
  hashRandom,
  pick,
  isoDate,
  addDays,
  sleep,
  nowIso,
  daysAgoIso,
  type MockRequest,
} from "../core";
import {
  getDb,
  persist,
  ext,
  byId,
  studentGroupIds,
  groupStudentIds,
  attendanceStatus,
  gradeValue,
  type User,
  type ScheduleItem,
  type TimeSlot,
} from "../db";

/* ========================================================================== */
/*                                   Types                                    */
/* ========================================================================== */

type AiModality = "CHAT" | "VISION" | "STT" | "TTS" | "MODERATION";
type AiRole = "STUDENT" | "TEACHER" | "ADMIN";
type Lang = "uz" | "en" | "ja";

type AiModel = {
  id: string;
  provider: string;
  model: string;
  displayName: string;
  modality: AiModality;
  isEnabled: boolean;
  enabledForUsers: boolean;
  enabledForAdmins: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
};

type AiSettings = {
  key: string;
  isEnabled: boolean;
  systemPrompt: string;
  toolPlannerPrompt: string;
  defaultUserChatModelId: string | null;
  defaultAdminChatModelId: string | null;
  createdAt: string;
  updatedAt: string;
};

const AI_TOOL_NAMES = [
  "getStudentProfile",
  "getStudentScheduleToday",
  "getTodaySchedule",
  "getWeeklySchedule",
  "getMonthlySchedule",
  "getStudentAttendanceRecent",
  "getStudentGradesRecent",
  "getStudentDashboard",
  "getTeacherDashboard",
  "getSystemStats",
] as const;
type AiToolName = (typeof AI_TOOL_NAMES)[number];

type AiToolConfig = {
  name: AiToolName;
  isEnabled: boolean;
  enabledForStudents: boolean;
  enabledForTeachers: boolean;
  enabledForAdmins: boolean;
  createdAt: string;
  updatedAt: string;
};

type PrismaQueryTrace = {
  toolName: string | null;
  model: string | null;
  action: string;
  args: unknown;
  startedAt: string;
  endedAt: string;
  durationMs: number;
  resultCount: number | null;
  sample: unknown;
  error: string | null;
};

type AiDebugTrace = {
  message: string;
  classification: { type: "tool" | "llm"; confidence: number };
  tool: { selected: string | null; reason: string | null };
  execution: { startedAt: string; endedAt: string; durationMs: number };
  database: {
    query: unknown;
    params: Record<string, unknown>;
    resultCount: number | null;
    sample: unknown;
    queries: PrismaQueryTrace[];
  };
  context: {
    userId: string | null;
    role: string | null;
    studentId: string | null;
    teacherId: string | null;
    groupId: string | null;
    sessionId: string | null;
    requestId: string | null;
  };
  warnings: string[];
  errors: string[];
  finalResponse: string;
};

type AiUsageLog = {
  id: string;
  userId: string | null;
  role: AiRole | null;
  requestId: string | null;
  provider: string | null;
  model: string | null;
  toolName: string | null;
  toolArgs: Record<string, unknown> | null;
  userMessage: string;
  assistantMessage: string | null;
  status: "STARTED" | "OK" | "ERROR";
  error: string | null;
  ms: number | null;
  meta: Record<string, unknown> | null;
  createdAt: string;
};

type Actor = {
  id: string;
  email: string;
  role: AiRole;
  fullName: string | null;
  studentId: string | null;
  teacherId: string | null;
};

class AiAccessError extends Error {
  constructor(
    public code: "UNAUTHORIZED" | "FORBIDDEN" | "NOT_FOUND" | "BAD_REQUEST",
    message: string,
  ) {
    super(message);
  }
}

/* ========================================================================== */
/*                              Seeded collections                            */
/* ========================================================================== */

const MODEL_DEFS: Array<
  [string, string, string, AiModality, boolean, boolean, boolean]
> = [
  ["groq", "llama-3.3-70b-versatile", "Llama 3.3 70B Versatile", "CHAT", true, true, true],
  ["groq", "qwen/qwen3-32b", "Qwen3 32B", "CHAT", true, true, true],
  ["groq", "openai/gpt-oss-120b", "GPT-OSS 120B", "CHAT", true, false, true],
  ["groq", "llama-3.1-8b-instant", "Llama 3.1 8B Instant", "CHAT", true, false, true],
  ["openai", "gpt-4o-mini", "GPT-4o mini", "CHAT", false, false, true],
  ["groq", "meta-llama/llama-4-scout-17b-16e-instruct", "Llama 4 Scout (Vision)", "VISION", true, false, true],
  ["groq", "whisper-large-v3-turbo", "Whisper Large v3 Turbo", "STT", true, true, true],
  ["groq", "whisper-large-v3", "Whisper Large v3", "STT", false, false, true],
  ["groq", "playai-tts", "PlayAI TTS", "TTS", true, true, true],
  ["groq", "meta-llama/llama-guard-4-12b", "Llama Guard 4 12B", "MODERATION", true, false, true],
];

function aiModels(): AiModel[] {
  return ext<AiModel[]>("aiModels", () => {
    const at = daysAgoIso(120);
    return MODEL_DEFS.map(
      ([provider, model, displayName, modality, isEnabled, enabledForUsers, enabledForAdmins], i) => ({
        id: uid(),
        provider,
        model,
        displayName,
        modality,
        isEnabled,
        enabledForUsers,
        enabledForAdmins,
        sortOrder: (i + 1) * 10,
        createdAt: at,
        updatedAt: at,
      }),
    );
  });
}

const DEFAULT_SYSTEM_PROMPT =
  "You are UniFlow AI. You must be accurate, privacy-preserving, and role-aware. " +
  "Never reveal data the user is not permitted to see. " +
  "Do not guess facts about a student (teacher, attendance, grades, schedule, group, subjects). " +
  "If the information exists in the database, retrieve it via tools and answer based on tool results. " +
  "If you lack required identifiers, ask a short clarifying question.";

const DEFAULT_TOOL_PLANNER_PROMPT =
  "You are a tool router for UniFlow. Your job is to select exactly one tool call (or ask a clarifying question) " +
  "based on the user message and the allowed tools. Output ONLY valid JSON.";

function aiSettings(): AiSettings {
  return ext<AiSettings>("aiSettings", () => {
    const models = aiModels();
    const at = daysAgoIso(120);
    return {
      key: "default",
      isEnabled: true,
      systemPrompt: DEFAULT_SYSTEM_PROMPT,
      toolPlannerPrompt: DEFAULT_TOOL_PLANNER_PROMPT,
      defaultUserChatModelId:
        models.find((m) => m.model === "llama-3.3-70b-versatile")?.id ?? null,
      defaultAdminChatModelId:
        models.find((m) => m.model === "openai/gpt-oss-120b")?.id ?? null,
      createdAt: at,
      updatedAt: daysAgoIso(9),
    };
  });
}

const STUDENT_DEFAULT_TOOLS: AiToolName[] = [
  "getStudentDashboard",
  "getStudentProfile",
  "getStudentScheduleToday",
  "getTodaySchedule",
  "getWeeklySchedule",
  "getMonthlySchedule",
  "getStudentAttendanceRecent",
  "getStudentGradesRecent",
];

function aiTools(): AiToolConfig[] {
  return ext<AiToolConfig[]>("aiTools", () => {
    const at = daysAgoIso(120);
    return AI_TOOL_NAMES.map((name) => ({
      name,
      isEnabled: true,
      enabledForStudents: STUDENT_DEFAULT_TOOLS.includes(name),
      enabledForTeachers: name === "getTeacherDashboard",
      enabledForAdmins: name === "getSystemStats",
      createdAt: at,
      updatedAt: at,
    }));
  });
}

function aiLogs(): AiUsageLog[] {
  return ext<AiUsageLog[]>("aiUsageLogs", seedLogs);
}

/* ========================================================================== */
/*                                 DB helpers                                 */
/* ========================================================================== */

const WEEKDAY_ENUM = [
  "SUNDAY",
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
];

function slotOf(id: string): TimeSlot | undefined {
  return byId(getDb().timeSlots, id);
}

function slotNo(s: ScheduleItem): number {
  return slotOf(s.timeSlotId)?.slotNumber ?? 0;
}

function localIso(date: string, hhmm: string): string {
  return new Date(`${date}T${hhmm}:00`).toISOString();
}

function dayStartIso(date: string): string {
  return new Date(`${date}T00:00:00`).toISOString();
}

function hm(d: Date): string {
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function parseDate(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function weekStart(ref: Date): string {
  const d = new Date(ref);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return isoDate(d);
}

function monthStart(ref: Date): string {
  return isoDate(new Date(ref.getFullYear(), ref.getMonth(), 1));
}

function nextMonthStart(ref: Date): string {
  return isoDate(new Date(ref.getFullYear(), ref.getMonth() + 1, 1));
}

function sortSchedules(rows: ScheduleItem[]): ScheduleItem[] {
  return [...rows].sort((a, b) =>
    a.date === b.date ? slotNo(a) - slotNo(b) : a.date < b.date ? -1 : 1,
  );
}

function scheduleRow(s: ScheduleItem) {
  const db = getDb();
  const subject = byId(db.subjects, s.subjectId);
  const teacher = byId(db.teachers, s.teacherId);
  const room = s.roomId ? byId(db.rooms, s.roomId) : undefined;
  const ts = slotOf(s.timeSlotId);
  const d = parseDate(s.date);
  return {
    id: s.id,
    groupId: s.groupId,
    teacherId: s.teacherId,
    subjectId: s.subjectId,
    roomId: s.roomId,
    timeSlotId: s.timeSlotId,
    calendarDayId: `cd-${s.date}`,
    note: s.note,
    createdAt: s.createdAt,
    updatedAt: s.createdAt,
    subject: subject ? { id: subject.id, name: subject.name } : null,
    teacher: teacher ? { id: teacher.id, fullName: teacher.fullName } : null,
    room: room ? { id: room.id, name: room.name } : null,
    timeSlot: ts
      ? {
          id: ts.id,
          slotNumber: ts.slotNumber,
          startTime: `1970-01-01T${ts.startTime}:00.000Z`,
          endTime: `1970-01-01T${ts.endTime}:00.000Z`,
        }
      : null,
    calendarDay: {
      id: `cd-${s.date}`,
      date: `${s.date}T00:00:00.000Z`,
      weekday: WEEKDAY_ENUM[d.getDay()],
      month: d.getMonth() + 1,
      year: d.getFullYear(),
    },
  };
}
type ScheduleRow = ReturnType<typeof scheduleRow>;

function studentRecord(studentId: string) {
  return byId(getDb().students, studentId);
}

function primaryGroup(studentId: string) {
  const gid = studentGroupIds(studentId)[0];
  return gid ? byId(getDb().groups, gid) ?? null : null;
}

/* ========================================================================== */
/*                         Query recorder (debug trace)                       */
/* ========================================================================== */

type Recorder = {
  queries: PrismaQueryTrace[];
  setTool: (name: string | null) => void;
  add: (model: string, action: string, args: unknown, result: unknown) => void;
  elapsed: () => number;
};

function makeRecorder(startMs: number, seed: string): Recorder {
  let t = startMs + 140 + Math.floor(hashRandom(`${seed}:t0`) * 260);
  let toolName: string | null = null;
  const queries: PrismaQueryTrace[] = [];
  return {
    queries,
    setTool: (n) => {
      toolName = n;
    },
    add: (model, action, args, result) => {
      const d = 1 + Math.floor(hashRandom(`${seed}:${queries.length}`) * 17);
      const startedAt = new Date(t).toISOString();
      t += d;
      queries.push({
        toolName,
        model,
        action,
        args: JSON.parse(JSON.stringify(args ?? null)),
        startedAt,
        endedAt: new Date(t).toISOString(),
        durationMs: d,
        resultCount: Array.isArray(result) ? result.length : null,
        sample: JSON.parse(
          JSON.stringify(Array.isArray(result) ? (result[0] ?? null) : (result ?? null)),
        ),
        error: null,
      });
      t += 1;
    },
    elapsed: () => t - startMs,
  };
}

const SCHEDULE_INCLUDE = {
  subject: { select: { id: true, name: true } },
  teacher: { select: { id: true, fullName: true } },
  room: { select: { id: true, name: true } },
  timeSlot: { select: { id: true, slotNumber: true, startTime: true, endTime: true } },
  calendarDay: { select: { id: true, date: true, weekday: true, month: true, year: true } },
};

/* ========================================================================== */
/*                                   Tools                                    */
/* ========================================================================== */

type ToolCtx = { actor: Actor; ref: Date; rec: Recorder };

const TOOL_ROLES: Record<AiToolName, AiRole[]> = {
  getStudentProfile: ["STUDENT"],
  getStudentScheduleToday: ["STUDENT"],
  getTodaySchedule: ["STUDENT"],
  getWeeklySchedule: ["STUDENT"],
  getMonthlySchedule: ["STUDENT"],
  getStudentAttendanceRecent: ["STUDENT"],
  getStudentGradesRecent: ["STUDENT"],
  getStudentDashboard: ["STUDENT"],
  getTeacherDashboard: ["TEACHER"],
  getSystemStats: ["ADMIN"],
};

function toolAllowedByConfig(name: AiToolName, role: AiRole): boolean {
  const cfg = aiTools().find((t) => t.name === name);
  if (!cfg || !cfg.isEnabled) return false;
  if (role === "ADMIN") return cfg.enabledForAdmins;
  if (role === "TEACHER") return cfg.enabledForTeachers;
  return cfg.enabledForStudents;
}

function requireStudent(actor: Actor): string {
  if (!actor.studentId) throw new Error("Student profile not linked");
  return actor.studentId;
}

function clampTake(v: unknown, def: number): number {
  const n = typeof v === "number" ? v : def;
  return Math.min(Math.max(Number.isFinite(n) ? Math.floor(n) : def, 1), 50);
}

function profileOf(ctx: ToolCtx) {
  const studentId = requireStudent(ctx.actor);
  const s = studentRecord(studentId);
  const g = primaryGroup(studentId);
  const row = s
    ? {
        id: s.id,
        fullName: s.fullName,
        studentNumber: s.studentNumber,
        email: s.email,
        phone: s.phone,
        status: s.status,
        note: s.note,
        studentGroups: g ? [{ group: { id: g.id, name: g.name } }] : [],
      }
    : null;
  ctx.rec.add(
    "Student",
    "findUnique",
    {
      where: { id: studentId },
      select: {
        id: true,
        fullName: true,
        studentNumber: true,
        email: true,
        phone: true,
        status: true,
        note: true,
        studentGroups: {
          where: { leftAt: null },
          select: { group: { select: { id: true, name: true } } },
          orderBy: [{ joinedAt: "desc" }, { createdAt: "desc" }],
          take: 1,
        },
      },
    },
    row,
  );
  if (!s) throw new Error("Student not found");
  return {
    profile: {
      id: s.id,
      fullName: s.fullName,
      studentNumber: s.studentNumber ?? null,
      email: s.email ?? null,
      phone: s.phone ?? null,
      status: String(s.status),
      note: s.note ?? null,
      group: g ? { id: g.id, name: g.name } : null,
    },
  };
}

function studentGroupsQuery(ctx: ToolCtx, studentId: string): string[] {
  const gids = studentGroupIds(studentId);
  ctx.rec.add(
    "Student",
    "findUnique",
    {
      where: { id: studentId },
      select: {
        id: true,
        studentGroups: { where: { leftAt: null }, select: { groupId: true } },
      },
    },
    { id: studentId, studentGroups: gids.map((groupId) => ({ groupId })) },
  );
  return gids;
}

function scheduleByUserRange(ctx: ToolCtx, start: string, endExclusive: string): ScheduleRow[] {
  const u = byId(getDb().users, ctx.actor.id);
  ctx.rec.add(
    "User",
    "findUnique",
    { where: { id: ctx.actor.id }, select: { id: true, studentId: true } },
    u ? { id: u.id, studentId: u.studentId } : null,
  );
  if (!u?.studentId) return [];
  const gids = studentGroupsQuery(ctx, u.studentId);
  if (!gids.length) return [];
  const rows = sortSchedules(
    getDb().schedules.filter(
      (s) => gids.includes(s.groupId) && s.date >= start && s.date < endExclusive,
    ),
  ).map(scheduleRow);
  ctx.rec.add(
    "Schedule",
    "findMany",
    {
      where: {
        groupId: { in: gids },
        calendarDay: { date: { gte: dayStartIso(start), lt: dayStartIso(endExclusive) } },
      },
      include: SCHEDULE_INCLUDE,
      orderBy: [{ calendarDay: { date: "asc" } }, { timeSlot: { slotNumber: "asc" } }],
    },
    rows,
  );
  return rows;
}

function simpleScheduleToday(ctx: ToolCtx, take: number) {
  const studentId = requireStudent(ctx.actor);
  const gids = studentGroupsQuery(ctx, studentId);
  const day = isoDate(ctx.ref);
  const rows = sortSchedules(
    getDb().schedules.filter((s) => gids.includes(s.groupId) && s.date === day),
  ).map(scheduleRow);
  ctx.rec.add(
    "Schedule",
    "findMany",
    {
      where: {
        groupId: { in: gids },
        calendarDay: { date: { gte: dayStartIso(day), lt: dayStartIso(isoDate(addDays(ctx.ref, 1))) } },
      },
      include: {
        subject: { select: { name: true } },
        teacher: { select: { fullName: true } },
        room: { select: { name: true } },
        timeSlot: { select: { startTime: true, endTime: true, slotNumber: true } },
        calendarDay: { select: { date: true } },
      },
      orderBy: [{ timeSlot: { slotNumber: "asc" } }, { calendarDay: { date: "asc" } }],
    },
    rows,
  );
  return rows.slice(0, take).map((r) => ({
    subject: r.subject?.name ?? null,
    teacher: r.teacher?.fullName ?? null,
    room: r.room?.name ?? null,
    startTime: r.timeSlot ? r.timeSlot.startTime.slice(11, 16) : null,
    endTime: r.timeSlot ? r.timeSlot.endTime.slice(11, 16) : null,
  }));
}

function attendanceRecent(ctx: ToolCtx, take: number) {
  const studentId = requireStudent(ctx.actor);
  const db = getDb();
  const gids = studentGroupIds(studentId);
  const refDay = isoDate(ctx.ref);
  const refHm = hm(ctx.ref);
  const past = db.schedules
    .filter((s) => {
      if (!gids.includes(s.groupId)) return false;
      if (s.date < refDay) return true;
      return s.date === refDay && (slotOf(s.timeSlotId)?.endTime ?? "99:99") <= refHm;
    })
    .sort((a, b) => (a.date === b.date ? slotNo(b) - slotNo(a) : a.date < b.date ? 1 : -1));
  const out: Array<{
    status: string;
    notedAt: string;
    subject: string | null;
    teacher: string | null;
    group: string | null;
    lessonStartsAt: string | null;
  }> = [];
  for (const s of past) {
    const status = attendanceStatus(s.groupId, s.subjectId, studentId, s.date);
    if (!status) continue;
    const ts = slotOf(s.timeSlotId);
    out.push({
      status,
      notedAt: localIso(s.date, ts?.endTime ?? "12:00"),
      subject: byId(db.subjects, s.subjectId)?.name ?? null,
      teacher: byId(db.teachers, s.teacherId)?.fullName ?? null,
      group: byId(db.groups, s.groupId)?.name ?? null,
      lessonStartsAt: ts ? localIso(s.date, ts.startTime) : null,
    });
    if (out.length >= take) break;
  }
  ctx.rec.add(
    "Attendance",
    "findMany",
    {
      where: { studentId },
      orderBy: { notedAt: "desc" },
      take,
      select: {
        status: true,
        notedAt: true,
        lesson: {
          select: {
            startsAt: true,
            subject: { select: { name: true } },
            teacher: { select: { fullName: true } },
            group: { select: { name: true } },
          },
        },
      },
    },
    out,
  );
  return out;
}

function gradesRecent(ctx: ToolCtx, take: number) {
  const studentId = requireStudent(ctx.actor);
  const db = getDb();
  const gids = studentGroupIds(studentId);
  const items: Array<{
    subject: string | null;
    group: string | null;
    score: number | null;
    rawValue: string | null;
    updatedAt: string;
  }> = [];
  for (const b of db.gradeBooks.filter((x) => gids.includes(x.groupId))) {
    for (let i = 0; i < b.assignmentCount; i++) {
      const v = gradeValue(b.groupId, b.subjectId, studentId, i);
      if (v === null) continue;
      const mark = db.gradeMarks.find(
        (m) =>
          m.groupId === b.groupId &&
          m.subjectId === b.subjectId &&
          m.studentId === studentId &&
          m.assignmentIndex === i,
      );
      items.push({
        subject: byId(db.subjects, b.subjectId)?.name ?? null,
        group: byId(db.groups, b.groupId)?.name ?? null,
        score: v,
        rawValue: String(v),
        updatedAt:
          mark?.updatedAt ??
          daysAgoIso(
            (b.assignmentCount - i) * 6 + Math.floor(hashRandom(`gu:${b.id}:${i}`) * 5),
            9 + (i % 7),
          ),
      });
    }
  }
  items.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  const out = items.slice(0, take);
  ctx.rec.add(
    "GradeRecord",
    "findMany",
    {
      where: { studentId },
      orderBy: { updatedAt: "desc" },
      take,
      select: {
        score: true,
        rawValue: true,
        updatedAt: true,
        gradeBook: {
          select: { subject: { select: { name: true } }, group: { select: { name: true } } },
        },
      },
    },
    out,
  );
  return out;
}

function teacherDashboard(ctx: ToolCtx) {
  if (ctx.actor.role !== "TEACHER") throw new Error("Only teachers can use this tool");
  if (!ctx.actor.teacherId) throw new Error("Teacher profile not linked");
  const db = getDb();
  const t = byId(db.teachers, ctx.actor.teacherId);
  const dep = t?.departmentId ? byId(db.departments, t.departmentId) : undefined;
  ctx.rec.add(
    "Teacher",
    "findUnique",
    {
      where: { id: ctx.actor.teacherId },
      select: { id: true, fullName: true, staffNo: true, department: { select: { id: true, name: true } } },
    },
    t ? { id: t.id, fullName: t.fullName, staffNo: t.staffNo, department: dep ?? null } : null,
  );
  if (!t) throw new Error("Teacher not found");
  const day = isoDate(ctx.ref);
  const lessons = sortSchedules(
    db.schedules.filter((s) => s.teacherId === t.id && s.date === day),
  ).map((s) => {
    const ts = slotOf(s.timeSlotId);
    return {
      subject: byId(db.subjects, s.subjectId)?.name ?? null,
      group: byId(db.groups, s.groupId)?.name ?? null,
      room: s.roomId ? (byId(db.rooms, s.roomId)?.name ?? null) : null,
      startsAt: ts ? localIso(s.date, ts.startTime) : null,
      endsAt: ts ? localIso(s.date, ts.endTime) : null,
    };
  });
  ctx.rec.add(
    "Schedule",
    "findMany",
    {
      where: {
        teacherId: t.id,
        calendarDay: { date: { gte: dayStartIso(day), lt: dayStartIso(isoDate(addDays(ctx.ref, 1))) } },
      },
      include: { subject: true, group: true, room: true, timeSlot: true },
      orderBy: [{ timeSlot: { slotNumber: "asc" } }],
    },
    lessons,
  );
  return {
    profile: {
      id: t.id,
      fullName: t.fullName,
      staffNo: t.staffNo ?? null,
      department: dep ? { id: dep.id, name: dep.name } : null,
    },
    lessonsToday: lessons.slice(0, 10).map(({ subject, group, startsAt, endsAt }) => ({
      subject,
      group,
      startsAt,
      endsAt,
    })),
  };
}

function systemStats(ctx: ToolCtx) {
  if (ctx.actor.role !== "ADMIN") throw new AiAccessError("FORBIDDEN", "Forbidden");
  const db = getDb();
  const today = isoDate(ctx.ref);
  const size = new Map<string, number>();
  for (const g of db.groups) size.set(g.id, groupStudentIds(g.id).length);
  const past = db.schedules.filter((s) => s.date <= today);
  const counts = {
    users: db.users.length,
    students: db.students.length,
    teachers: db.teachers.length,
    groups: db.groups.length,
    lessons: past.length,
    scheduleEntries: db.schedules.length,
    attendance: past.reduce((a, s) => a + (size.get(s.groupId) ?? 0), 0),
    gradeBooks: db.gradeBooks.length,
    gradeRecords: db.gradeBooks.reduce(
      (a, b) => a + b.assignmentCount * (size.get(b.groupId) ?? 0),
      0,
    ),
  };
  for (const [model, n] of Object.entries({
    User: counts.users,
    Student: counts.students,
    Teacher: counts.teachers,
    Group: counts.groups,
    Lesson: counts.lessons,
    ScheduleEntry: counts.scheduleEntries,
    Attendance: counts.attendance,
    GradeBook: counts.gradeBooks,
    GradeRecord: counts.gradeRecords,
  })) {
    ctx.rec.add(model, "count", {}, n);
  }
  return { counts };
}

function runToolImpl(name: AiToolName, args: Record<string, unknown>, ctx: ToolCtx): unknown {
  const dateArg =
    typeof args.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(args.date) ? args.date : null;
  switch (name) {
    case "getStudentProfile":
      return profileOf(ctx);
    case "getTodaySchedule": {
      const day = dateArg ?? isoDate(ctx.ref);
      return scheduleByUserRange(ctx, day, isoDate(addDays(parseDate(day), 1)));
    }
    case "getWeeklySchedule": {
      const start = weekStart(ctx.ref);
      return scheduleByUserRange(ctx, start, isoDate(addDays(parseDate(start), 7)));
    }
    case "getMonthlySchedule":
      return scheduleByUserRange(ctx, monthStart(ctx.ref), nextMonthStart(ctx.ref));
    case "getStudentScheduleToday":
      return { scheduleToday: simpleScheduleToday(ctx, 12) };
    case "getStudentAttendanceRecent":
      return { attendanceRecent: attendanceRecent(ctx, clampTake(args.take, 10)) };
    case "getStudentGradesRecent":
      return { gradesRecent: gradesRecent(ctx, clampTake(args.take, 10)) };
    case "getStudentDashboard": {
      const scheduleToday = simpleScheduleToday(ctx, 10);
      const att = attendanceRecent(ctx, 5);
      const gr = gradesRecent(ctx, 5);
      const scored = gr.map((g) => g.score).filter((n): n is number => typeof n === "number");
      return {
        scheduleToday,
        attendanceRecent: att,
        gradesRecent: gr,
        attendanceSummary: {
          recentCount: att.length,
          present: att.filter((r) => r.status === "PRESENT").length,
          absent: att.filter((r) => r.status === "ABSENT").length,
          late: att.filter((r) => r.status === "LATE").length,
        },
        gradesSummary: {
          recentCount: gr.length,
          averageScore: scored.length
            ? Math.round((scored.reduce((a, c) => a + c, 0) / scored.length) * 100) / 100
            : null,
        },
      };
    }
    case "getTeacherDashboard":
      return teacherDashboard(ctx);
    case "getSystemStats":
      return systemStats(ctx);
  }
}

function assertToolAccess(name: AiToolName, role: AiRole) {
  if (!TOOL_ROLES[name].includes(role)) {
    throw new AiAccessError("FORBIDDEN", "Tool not allowed for this role");
  }
  if (!toolAllowedByConfig(name, role)) {
    throw new AiAccessError("FORBIDDEN", "TOOL_NOT_ALLOWED");
  }
}

/* ========================================================================== */
/*                          Language + text formatting                        */
/* ========================================================================== */

function tr(lang: Lang, uz: string, en: string, ja?: string): string {
  return lang === "uz" ? uz : lang === "ja" ? (ja ?? en) : en;
}

const UZ_WEEKDAYS = ["Yakshanba", "Dushanba", "Seshanba", "Chorshanba", "Payshanba", "Juma", "Shanba"];
const EN_WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const JA_WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];
const UZ_MONTHS = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avgust", "sentabr", "oktabr", "noyabr", "dekabr"];
const EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function fmtDay(lang: Lang, date: string): string {
  const d = parseDate(date);
  const wd = d.getDay();
  if (lang === "uz") return `${UZ_WEEKDAYS[wd]}, ${d.getDate()}-${UZ_MONTHS[d.getMonth()]}`;
  if (lang === "ja") return `${d.getMonth() + 1}月${d.getDate()}日(${JA_WEEKDAYS[wd]})`;
  return `${EN_WEEKDAYS[wd]}, ${EN_MONTHS[d.getMonth()]} ${d.getDate()}`;
}

function fmtIsoShort(lang: Lang, iso: string): string {
  const d = new Date(iso);
  return `${fmtDay(lang, isoDate(d))} ${hm(d)}`;
}

function statusLabel(lang: Lang, s: string): string {
  const map: Record<string, [string, string, string]> = {
    PRESENT: ["Keldi", "Present", "出席"],
    ABSENT: ["Kelmadi", "Absent", "欠席"],
    LATE: ["Kechikdi", "Late", "遅刻"],
    EXCUSED: ["Sababli", "Excused", "公欠"],
  };
  const v = map[s];
  if (!v) return s;
  return lang === "uz" ? v[0] : lang === "ja" ? v[2] : v[1];
}

function normalizeMsg(s: string): string {
  return s
    .toLowerCase()
    .replace(/[‘’ʻʼ`´]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function detectLang(raw: string): Lang {
  if (/[\u3040-\u30FF\u4E00-\u9FFF]/.test(raw)) return "ja";
  const s = normalizeMsg(raw);
  if (/[ЎўҚқҒғҲҳ]/.test(raw)) return "uz";
  if (
    /\b(salom|assalom\w*|jadval\w*|davomat\w*|baho\w*|dars\w*|qanday|bugun\w*|ertaga|ertangi|hafta\w*|qaysi|men|mening|menga|kim\w*|nima|bormi|bor|ko'rsat\w*|ma'lumot\w*|rahmat|o'qituvchi\w*|ustoz\w*|guruh\w*|oygi|oylik|nechta|qachon|qayerda|yordam)\b/.test(
      s,
    )
  ) {
    return "uz";
  }
  return "en";
}

type Intent =
  | "dashboard"
  | "grades"
  | "attendance"
  | "tomorrow"
  | "week"
  | "month"
  | "teachers"
  | "groups"
  | "profile"
  | "today"
  | "stats"
  | "thanks"
  | "help"
  | "greeting"
  | "unknown";

function detectIntent(raw: string, role: AiRole): Intent {
  const s = normalizeMsg(raw);
  const has = (re: RegExp) => re.test(s) || re.test(raw);
  const todayMark = has(/bugun|today|今日/);
  if (has(/dashboard|umumiy|xulosa|summary|overview|progress|まとめ|概要/)) return "dashboard";
  if (has(/baho|ball(ar|im)?\b|grade|score|\bmarks?\b|成績|点数/)) return "grades";
  if (has(/davomat|qatnash|kelmag|kelmadim|attendance|absen|missed|skip|出席|欠席/)) return "attendance";
  if (has(/ertaga|ertangi|tomorrow|明日|あした/)) return "tomorrow";
  if (has(/hafta|week|今週/)) return "week";
  if (has(/\boy(gi|lik|ning|da)?\b|this month|month|今月/)) return "month";
  if (role === "STUDENT" && has(/o'qituvchi|ustoz|domla|teacher|professor|instructor|先生|教師/)) return "teachers";
  if (has(/qaysi guruh|guruh|group|クラス|グループ/)) {
    if (role === "TEACHER" && todayMark) return "today";
    return role === "TEACHER" ? "groups" : "profile";
  }
  if (has(/haqimda|ma'lumot|profil|about me|my profile|who am i|student (number|id)|talaba raqam|my info|my email|プロフィール|私の情報/)) return "profile";
  if (has(/jadval|schedule|dars|lesson|class(es)?\b|timetable|時間割|授業|予定/) || todayMark) return "today";
  if (has(/statist|stats|how many (students|users)|nechta (talaba|foydalanuvchi)/)) return "stats";
  if (has(/rahmat|thank|thx|ありがとう/)) return "thanks";
  if (has(/yordam|nima qila olasan|help|what can you do|何ができ/)) return "help";
  if (has(/^(salom|assalom|hello|hi\b|hey|good (morning|afternoon|evening)|こんにちは|おはよう)/)) return "greeting";
  return "unknown";
}

function firstName(actor: Actor): string {
  const parts = (actor.fullName ?? "").split(" ").filter(Boolean);
  if (!parts.length) return "";
  return actor.role === "STUDENT" ? (parts[1] ?? parts[0]) : parts[0];
}

function scheduleLines(lang: Lang, rows: ScheduleRow[], withDate: boolean): string[] {
  const lines: string[] = [];
  let lastDate = "";
  for (const r of rows) {
    const date = r.calendarDay.date.slice(0, 10);
    if (withDate && date !== lastDate) {
      lines.push(`\n${fmtDay(lang, date)}:`);
      lastDate = date;
    }
    const time = r.timeSlot
      ? `${r.timeSlot.startTime.slice(11, 16)}-${r.timeSlot.endTime.slice(11, 16)}`
      : "";
    const teacher = r.teacher?.fullName ? ` — ${r.teacher.fullName}` : "";
    const room = r.room?.name ? ` (${r.room.name})` : "";
    lines.push(`- ${time} ${r.subject?.name ?? tr(lang, "(Fan noma'lum)", "(Unknown subject)", "(科目不明)")}${teacher}${room}`);
  }
  return lines;
}

function formatReply(
  tool: AiToolName,
  result: unknown,
  lang: Lang,
  opts: { day?: string; intent?: Intent; ref: Date },
): string {
  const r = (result ?? {}) as Record<string, any>;
  const lines: string[] = [];

  if (tool === "getStudentProfile") {
    const p = r.profile;
    if (p) {
      lines.push(tr(lang, "Sizning profilingiz:", "Your profile:", "あなたのプロフィール:"));
      lines.push(`- ${tr(lang, "Ism", "Name", "名前")}: ${p.fullName ?? "-"}`);
      lines.push(`- ${tr(lang, "Talaba raqami", "Student No", "学籍番号")}: ${p.studentNumber ?? "-"}`);
      lines.push(`- Email: ${p.email ?? "-"}`);
      lines.push(`- ${tr(lang, "Telefon", "Phone", "電話")}: ${p.phone ?? "-"}`);
      lines.push(`- Status: ${p.status ?? "-"}`);
      lines.push(`- ${tr(lang, "Guruh", "Group", "グループ")}: ${p.group?.name ?? "-"}`);
    }
    return lines.join("\n");
  }

  if (tool === "getTodaySchedule" || tool === "getWeeklySchedule" || tool === "getMonthlySchedule") {
    const rows = (Array.isArray(result) ? result : []) as ScheduleRow[];
    const day = opts.day ?? isoDate(opts.ref);
    if (tool === "getTodaySchedule") {
      const isToday = day === isoDate(opts.ref);
      lines.push(
        isToday
          ? tr(lang, `Bugungi jadval (${fmtDay(lang, day)}):`, `Today's schedule (${fmtDay(lang, day)}):`, `今日の予定 (${fmtDay(lang, day)}):`)
          : tr(lang, `Ertangi jadval (${fmtDay(lang, day)}):`, `Tomorrow's schedule (${fmtDay(lang, day)}):`, `明日の予定 (${fmtDay(lang, day)}):`),
      );
      if (!rows.length) {
        const wd = parseDate(day).getDay();
        lines.push(
          wd === 0 || wd === 6
            ? tr(lang, "- Dam olish kuni, darslar yo'q. Yaxshi dam oling!", "- It's a weekend — no classes. Enjoy your day off!", "- 週末なので授業はありません。")
            : tr(lang, "- Darslar topilmadi.", "- No classes found.", "- 授業は見つかりませんでした。"),
        );
        return lines.join("\n");
      }
      lines.push(...scheduleLines(lang, rows, false));
      lines.push(
        tr(
          lang,
          `\nJami: ${rows.length} ta dars. Birinchisi ${rows[0].timeSlot?.startTime.slice(11, 16) ?? ""} da boshlanadi.`,
          `\nTotal: ${rows.length} classes. The first one starts at ${rows[0].timeSlot?.startTime.slice(11, 16) ?? ""}.`,
          `\n合計: ${rows.length}コマ。最初の授業は${rows[0].timeSlot?.startTime.slice(11, 16) ?? ""}開始です。`,
        ),
      );
      return lines.join("\n");
    }
    lines.push(
      tool === "getWeeklySchedule"
        ? tr(lang, "Haftalik jadval:", "Weekly schedule:", "今週の予定:")
        : tr(lang, "Oylik jadval:", "Monthly schedule:", "今月の予定:"),
    );
    if (!rows.length) {
      lines.push(tr(lang, "- Jadval topilmadi.", "- No schedule found.", "- 予定が見つかりませんでした。"));
      return lines.join("\n");
    }
    lines.push(...scheduleLines(lang, rows, true));
    const days = new Set(rows.map((x) => x.calendarDay.date)).size;
    lines.push(
      tr(
        lang,
        `\nJami: ${days} kun, ${rows.length} ta dars.`,
        `\nTotal: ${rows.length} classes over ${days} days.`,
        `\n合計: ${days}日間で${rows.length}コマ。`,
      ),
    );
    return lines.join("\n").trim();
  }

  if (tool === "getStudentScheduleToday") {
    const sched = Array.isArray(r.scheduleToday) ? r.scheduleToday : [];
    lines.push(tr(lang, "Bugungi jadval:", "Today's schedule:", "今日の予定:"));
    if (!sched.length) lines.push(tr(lang, "- Bugun dars yo'q yoki jadval topilmadi.", "- No classes found for today.", "- 今日は授業がありません。"));
    for (const it of sched) {
      lines.push(`- ${it.startTime ?? ""}-${it.endTime ?? ""} ${it.subject ?? "-"}${it.teacher ? ` — ${it.teacher}` : ""}${it.room ? ` (${it.room})` : ""}`);
    }
    return lines.join("\n");
  }

  if (tool === "getStudentAttendanceRecent") {
    const rows = Array.isArray(r.attendanceRecent) ? r.attendanceRecent : [];
    lines.push(tr(lang, "Davomat (so'nggi darslar):", "Attendance (recent lessons):", "出席（最近）:"));
    if (!rows.length) {
      lines.push(tr(lang, "- Davomat yozuvlari topilmadi.", "- No attendance records found.", "- 出席の記録が見つかりませんでした。"));
      return lines.join("\n");
    }
    for (const a of rows) {
      lines.push(`- ${a.lessonStartsAt ? fmtIsoShort(lang, a.lessonStartsAt) : ""} ${a.subject ?? ""}: ${statusLabel(lang, a.status)}`);
    }
    const present = rows.filter((a: any) => a.status === "PRESENT").length;
    const absent = rows.filter((a: any) => a.status === "ABSENT").length;
    const late = rows.filter((a: any) => a.status === "LATE").length;
    const pct = Math.round(((present + late) / rows.length) * 100);
    lines.push(
      tr(
        lang,
        `\nXulosa: ${rows.length} ta darsdan ${present} tasida qatnashgansiz, ${late} marta kechikkansiz, ${absent} marta kelmagansiz (${pct}%).`,
        `\nSummary: present at ${present} of ${rows.length} lessons, late ${late}, absent ${absent} (${pct}% attendance).`,
        `\nまとめ: ${rows.length}回中 出席${present}・遅刻${late}・欠席${absent}（出席率${pct}%）。`,
      ),
    );
    if (absent >= 3) {
      lines.push(tr(lang, "Diqqat: qoldirilgan darslar soni ko'p. Kuratoringiz bilan bog'laning.", "Heads up: several absences — consider talking to your curator.", "注意: 欠席が多いです。担任に相談してください。"));
    }
    return lines.join("\n");
  }

  if (tool === "getStudentGradesRecent") {
    const rows = Array.isArray(r.gradesRecent) ? r.gradesRecent : [];
    lines.push(tr(lang, "So'nggi baholaringiz:", "Your recent grades:", "最近の成績:"));
    if (!rows.length) {
      lines.push(tr(lang, "- Baholar topilmadi.", "- No grades found.", "- 成績が見つかりませんでした。"));
      return lines.join("\n");
    }
    for (const g of rows) lines.push(`- ${g.subject ?? "-"}: ${g.score ?? g.rawValue ?? "-"}`);
    const scores = rows.map((g: any) => g.score).filter((n: unknown): n is number => typeof n === "number");
    if (scores.length) {
      const avg = Math.round((scores.reduce((a: number, c: number) => a + c, 0) / scores.length) * 10) / 10;
      const bySubject = new Map<string, number[]>();
      for (const g of rows) {
        if (typeof g.score !== "number" || !g.subject) continue;
        bySubject.set(g.subject, [...(bySubject.get(g.subject) ?? []), g.score]);
      }
      const ranked = [...bySubject.entries()]
        .map(([s, v]) => [s, v.reduce((a, c) => a + c, 0) / v.length] as const)
        .sort((a, b) => b[1] - a[1]);
      lines.push(tr(lang, `\nO'rtacha ball: ${avg}`, `\nAverage score: ${avg}`, `\n平均点: ${avg}`));
      if (ranked.length > 1) {
        lines.push(
          tr(
            lang,
            `Eng yaxshi natija: ${ranked[0][0]}. Ko'proq e'tibor kerak: ${ranked[ranked.length - 1][0]}.`,
            `Strongest: ${ranked[0][0]}. Needs attention: ${ranked[ranked.length - 1][0]}.`,
            `得意: ${ranked[0][0]}。要注意: ${ranked[ranked.length - 1][0]}。`,
          ),
        );
      }
    }
    return lines.join("\n");
  }

  if (tool === "getStudentDashboard") {
    lines.push(tr(lang, "Umumiy holatingiz:", "Here's your overview:", "概要:"));
    lines.push(tr(lang, "\nBugungi jadval:", "\nToday's schedule:", "\n今日の予定:"));
    const sched = Array.isArray(r.scheduleToday) ? r.scheduleToday : [];
    if (!sched.length) lines.push(tr(lang, "- Bugun dars yo'q.", "- No classes today.", "- 今日は授業がありません。"));
    for (const it of sched) lines.push(`- ${it.startTime}-${it.endTime} ${it.subject ?? "-"}${it.room ? ` (${it.room})` : ""}`);
    const a = r.attendanceSummary ?? {};
    lines.push(
      tr(
        lang,
        `\nDavomat (oxirgi ${a.recentCount ?? 0}): ${a.present ?? 0} keldi, ${a.late ?? 0} kechikdi, ${a.absent ?? 0} kelmadi.`,
        `\nAttendance (last ${a.recentCount ?? 0}): ${a.present ?? 0} present, ${a.late ?? 0} late, ${a.absent ?? 0} absent.`,
        `\n出席（最新${a.recentCount ?? 0}件）: 出席${a.present ?? 0}・遅刻${a.late ?? 0}・欠席${a.absent ?? 0}`,
      ),
    );
    const gr = Array.isArray(r.gradesRecent) ? r.gradesRecent : [];
    lines.push(tr(lang, "\nOxirgi baholar:", "\nLatest grades:", "\n最新の成績:"));
    if (!gr.length) lines.push("-");
    for (const g of gr) lines.push(`- ${g.subject ?? "-"}: ${g.score ?? "-"}`);
    if (r.gradesSummary?.averageScore != null) {
      lines.push(tr(lang, `O'rtacha: ${r.gradesSummary.averageScore}`, `Average: ${r.gradesSummary.averageScore}`, `平均: ${r.gradesSummary.averageScore}`));
    }
    return lines.join("\n");
  }

  if (tool === "getTeacherDashboard") {
    const p = r.profile ?? {};
    const lessons = Array.isArray(r.lessonsToday) ? r.lessonsToday : [];
    if (opts.intent === "profile") {
      lines.push(tr(lang, "Sizning profilingiz:", "Your profile:", "あなたのプロフィール:"));
      lines.push(`- ${tr(lang, "Ism", "Name", "名前")}: ${p.fullName ?? "-"}`);
      lines.push(`- ${tr(lang, "Xodim raqami", "Staff No", "職員番号")}: ${p.staffNo ?? "-"}`);
      lines.push(`- ${tr(lang, "Kafedra", "Department", "学科")}: ${p.department?.name ?? "-"}`);
      lines.push(tr(lang, `- Bugungi darslar soni: ${lessons.length}`, `- Classes today: ${lessons.length}`, `- 今日の授業数: ${lessons.length}`));
      return lines.join("\n");
    }
    lines.push(tr(lang, `Ustoz: ${p.fullName ?? "-"}`, `Teacher: ${p.fullName ?? "-"}`, `先生: ${p.fullName ?? "-"}`));
    lines.push(tr(lang, `Bugungi darslaringiz (${fmtDay(lang, isoDate(opts.ref))}):`, `Your classes today (${fmtDay(lang, isoDate(opts.ref))}):`, `今日の授業 (${fmtDay(lang, isoDate(opts.ref))}):`));
    if (!lessons.length) {
      lines.push(tr(lang, "- Bugun darslaringiz yo'q.", "- You have no classes today.", "- 今日は授業がありません。"));
      return lines.join("\n");
    }
    for (const l of lessons) {
      const t = l.startsAt && l.endsAt ? `${hm(new Date(l.startsAt))}-${hm(new Date(l.endsAt))}` : "";
      lines.push(`- ${t} ${l.subject ?? "-"} — ${l.group ?? "-"}`);
    }
    const groups = [...new Set(lessons.map((l: any) => l.group).filter(Boolean))];
    lines.push(tr(lang, `\nGuruhlar: ${groups.join(", ")}`, `\nGroups: ${groups.join(", ")}`, `\nグループ: ${groups.join(", ")}`));
    return lines.join("\n");
  }

  if (tool === "getSystemStats") {
    const c = r.counts ?? {};
    return [
      "System stats:",
      `- Users: ${c.users ?? 0}`,
      `- Students: ${c.students ?? 0}`,
      `- Teachers: ${c.teachers ?? 0}`,
      `- Groups: ${c.groups ?? 0}`,
      `- Lessons: ${c.lessons ?? 0}`,
      `- Schedule entries: ${c.scheduleEntries ?? 0}`,
      `- Attendance: ${c.attendance ?? 0}`,
      `- Grade books: ${c.gradeBooks ?? 0}`,
      `- Grade records: ${c.gradeRecords ?? 0}`,
    ].join("\n");
  }

  return "OK";
}

/* ========================================================================== */
/*                              Rule-based assistant                          */
/* ========================================================================== */

type ChatOutcome = {
  lang: Lang;
  intent: Intent;
  type: "tool" | "llm";
  confidence: number;
  tool: AiToolName | null;
  toolArgs: Record<string, unknown> | null;
  reason: string;
  reply: string;
  warnings: string[];
};

const TOOL_REASON: Partial<Record<Intent, string>> = {
  today: "User asked about today's classes; schedule data must come from the DB",
  tomorrow: "User asked about tomorrow's classes; resolved via the schedule tool with an explicit date",
  week: "User asked for this week's schedule",
  month: "User asked for this month's schedule",
  grades: "User asked about grades; grade records require DB lookup",
  attendance: "User asked about attendance; attendance records require DB lookup",
  profile: "User asked for personal/profile information",
  dashboard: "User explicitly asked for a summary (schedule + attendance + grades)",
  teachers: "Teachers are derived from the student's monthly schedule",
  stats: "User asked for system-wide aggregate counts",
};

function teacherScheduleContext(ctx: ToolCtx, start: string, endExclusive: string) {
  const db = getDb();
  const rows = sortSchedules(
    db.schedules.filter(
      (s) => s.teacherId === ctx.actor.teacherId && s.date >= start && s.date < endExclusive,
    ),
  );
  ctx.rec.add(
    "Teacher",
    "findUnique",
    { where: { id: ctx.actor.teacherId }, select: { id: true, fullName: true, staffNo: true } },
    ctx.actor.teacherId ? { id: ctx.actor.teacherId, fullName: ctx.actor.fullName } : null,
  );
  ctx.rec.add(
    "Schedule",
    "findMany",
    {
      where: {
        teacherId: ctx.actor.teacherId,
        calendarDay: { date: { gte: dayStartIso(start), lt: dayStartIso(endExclusive) } },
      },
      include: { subject: true, group: true, room: true, timeSlot: true, calendarDay: true },
    },
    rows.map(scheduleRow),
  );
  return rows;
}

function teacherRowsReply(lang: Lang, title: string, rows: ScheduleItem[]): string {
  const db = getDb();
  const lines = [title];
  if (!rows.length) {
    lines.push(tr(lang, "- Bu davrda darslaringiz yo'q.", "- No classes in this period.", "- この期間に授業はありません。"));
    return lines.join("\n");
  }
  let last = "";
  for (const s of rows) {
    if (s.date !== last) {
      lines.push(`\n${fmtDay(lang, s.date)}:`);
      last = s.date;
    }
    const ts = slotOf(s.timeSlotId);
    const room = s.roomId ? byId(db.rooms, s.roomId)?.name : null;
    lines.push(
      `- ${ts ? `${ts.startTime}-${ts.endTime}` : ""} ${byId(db.subjects, s.subjectId)?.name ?? "-"} — ${byId(db.groups, s.groupId)?.name ?? "-"}${room ? ` (${room})` : ""}`,
    );
  }
  lines.push(tr(lang, `\nJami: ${rows.length} ta dars.`, `\nTotal: ${rows.length} classes.`, `\n合計: ${rows.length}コマ。`));
  return lines.join("\n").trim();
}

function capabilities(lang: Lang, role: AiRole): string {
  if (role === "TEACHER") {
    return tr(
      lang,
      "Men sizga bugungi/ertangi darslaringiz, haftalik va oylik jadvalingiz hamda guruhlaringiz haqida ma'lumot bera olaman.",
      "I can tell you about your classes today or tomorrow, your weekly and monthly schedule, and the groups you teach.",
      "今日・明日の授業、週間・月間の予定、担当グループについてお答えできます。",
    );
  }
  return tr(
    lang,
    "Men sizga dars jadvalingiz (bugun, ertaga, hafta, oy), baholaringiz, davomatingiz, o'qituvchilaringiz va profilingiz haqida ma'lumot bera olaman.",
    "I can help with your schedule (today, tomorrow, this week or month), grades, attendance, teachers and profile.",
    "時間割（今日・明日・今週・今月）、成績、出席、先生、プロフィールについてお答えできます。",
  );
}

function runAssistant(message: string, ctx: ToolCtx): ChatOutcome {
  const { actor, ref } = ctx;
  const lang = detectLang(message);
  const intent = detectIntent(message, actor.role);
  const name = firstName(actor);
  const base = { lang, intent, warnings: [] as string[] };
  const llm = (reply: string, reason: string, confidence = 0.72): ChatOutcome => ({
    ...base,
    type: "llm",
    confidence,
    tool: null,
    toolArgs: null,
    reason,
    reply,
  });

  if (intent === "greeting") {
    return llm(
      tr(lang, `Assalomu alaykum${name ? `, ${name}` : ""}! Men UniFlow AI yordamchisiman. `, `Hi${name ? ` ${name}` : ""}! I'm the UniFlow AI assistant. `, `こんにちは${name ? `、${name}さん` : ""}！UniFlow AIアシスタントです。`) +
        capabilities(lang, actor.role),
      "Greeting; no DB data required",
      0.93,
    );
  }
  if (intent === "thanks") {
    return llm(tr(lang, "Arzimaydi! Yana savollar bo'lsa, bemalol yozing.", "You're welcome! Let me know if there's anything else.", "どういたしまして！他にも何かあればどうぞ。"), "Small talk", 0.95);
  }
  if (intent === "help") {
    return llm(capabilities(lang, actor.role), "User asked what the assistant can do", 0.9);
  }
  if (intent === "unknown") {
    return llm(
      tr(lang, "Uzr, so'rovni to'liq tushunmadim. ", "Sorry, I didn't quite get that. ", "すみません、うまく理解できませんでした。") +
        capabilities(lang, actor.role),
      "No relevant tool matched; asked user to rephrase",
      0.41,
    );
  }
  if (intent === "stats" && actor.role !== "ADMIN") {
    return llm(
      tr(lang, "Kechirasiz, tizim statistikasi faqat administratorlar uchun mavjud.", "Sorry, system-wide statistics are only available to administrators.", "申し訳ありません、システム統計は管理者のみ利用できます。"),
      "Requested data is outside the user's role permissions",
      0.88,
    );
  }

  let tool: AiToolName | null = null;
  let args: Record<string, unknown> = {};
  const tomorrow = isoDate(addDays(ref, 1));

  if (actor.role === "STUDENT") {
    const map: Partial<Record<Intent, AiToolName>> = {
      dashboard: "getStudentDashboard",
      grades: "getStudentGradesRecent",
      attendance: "getStudentAttendanceRecent",
      tomorrow: "getTodaySchedule",
      week: "getWeeklySchedule",
      month: "getMonthlySchedule",
      teachers: "getMonthlySchedule",
      profile: "getStudentProfile",
      today: "getTodaySchedule",
    };
    tool = map[intent] ?? null;
    if (intent === "tomorrow") args = { date: tomorrow };
    if (intent === "grades" || intent === "attendance") args = { take: 10 };
  } else if (actor.role === "TEACHER") {
    if (intent === "today" || intent === "profile" || intent === "dashboard") tool = "getTeacherDashboard";
  } else if (intent === "stats") {
    tool = "getSystemStats";
  }

  if (!tool) {
    if (actor.role === "TEACHER" && actor.teacherId) {
      if (intent === "tomorrow" || intent === "week" || intent === "month" || intent === "groups") {
        const range: [string, string] =
          intent === "tomorrow"
            ? [tomorrow, isoDate(addDays(ref, 2))]
            : intent === "week"
              ? [weekStart(ref), isoDate(addDays(parseDate(weekStart(ref)), 7))]
              : [monthStart(ref), nextMonthStart(ref)];
        const rows = teacherScheduleContext(ctx, range[0], range[1]);
        if (intent === "groups") {
          const db = getDb();
          const groups = new Map<string, Set<string>>();
          for (const s of rows) {
            const set = groups.get(s.groupId) ?? new Set<string>();
            set.add(byId(db.subjects, s.subjectId)?.name ?? "-");
            groups.set(s.groupId, set);
          }
          const lines = [tr(lang, "Siz dars beradigan guruhlar (shu oy):", "Groups you teach (this month):", "担当グループ（今月）:")];
          for (const [gid, subs] of groups) {
            const g = byId(db.groups, gid);
            lines.push(
              `- ${g?.name ?? gid}: ${[...subs].join(", ")} — ${groupStudentIds(gid).length} ${tr(lang, "talaba", "students", "名")}`,
            );
          }
          if (groups.size === 0) lines.push("-");
          return llm(lines.join("\n"), "No dedicated teacher-groups tool; answered from schedule context", 0.81);
        }
        const title =
          intent === "tomorrow"
            ? tr(lang, `Ertangi darslaringiz (${fmtDay(lang, tomorrow)}):`, `Your classes tomorrow (${fmtDay(lang, tomorrow)}):`, `明日の授業 (${fmtDay(lang, tomorrow)}):`)
            : intent === "week"
              ? tr(lang, "Bu haftalik jadvalingiz:", "Your schedule this week:", "今週の予定:")
              : tr(lang, "Bu oylik jadvalingiz:", "Your schedule this month:", "今月の予定:");
        return llm(teacherRowsReply(lang, title, rows), "Schedule tools are student-only; answered from teacher schedule context", 0.79);
      }
      if (intent === "grades" || intent === "attendance") {
        return llm(
          tr(
            lang,
            "Guruhlaringiz baholari va davomatini \"Jurnal\" bo'limida ko'rishingiz mumkin. AI orqali bu ma'lumot hozircha faqat talabalar uchun ochiq.",
            "You can review your groups' grades and attendance in the Journal section. Via AI this data is currently available to students only.",
            "成績・出席は「ジャーナル」画面で確認できます。AI経由では現在学生のみ利用可能です。",
          ),
          "No teacher tool for grades/attendance",
          0.66,
        );
      }
    }
    return llm(
      tr(lang, "Kechirasiz, bu savolga javob bera olmayman. ", "Sorry, I can't help with that one. ", "申し訳ありません、その質問にはお答えできません。") +
        capabilities(lang, actor.role),
      "No relevant tool available for this role",
      0.52,
    );
  }

  if (!toolAllowedByConfig(tool, actor.role)) {
    const out = llm(
      tr(
        lang,
        "Kechirasiz, bu turdagi ma'lumotlarga AI orqali kirish administrator tomonidan vaqtincha o'chirilgan.",
        "Sorry, access to this kind of data through the AI assistant is currently disabled by the administrator.",
        "申し訳ありません、この情報へのAIアクセスは管理者により無効化されています。",
      ),
      `Tool ${tool} is disabled for role ${actor.role} in AI tool settings`,
      0.6,
    );
    out.warnings.push(`Tool ${tool} matched intent but is disabled by AiToolConfig`);
    return out;
  }

  ctx.rec.setTool(tool);
  const result = runToolImpl(tool, args, ctx);
  let reply: string;
  if (intent === "teachers") {
    const rows = (Array.isArray(result) ? result : []) as ScheduleRow[];
    const db = getDb();
    const pairs = new Map<string, Set<string>>();
    for (const r of rows) {
      if (!r.teacher) continue;
      const set = pairs.get(r.teacher.id) ?? new Set<string>();
      if (r.subject) set.add(r.subject.name);
      pairs.set(r.teacher.id, set);
    }
    const lines = [tr(lang, "Sizning o'qituvchilaringiz:", "Your teachers:", "あなたの先生:")];
    for (const [tid, subs] of pairs) {
      const t = byId(db.teachers, tid);
      lines.push(`- ${t?.fullName ?? tid} — ${[...subs].join(", ")}${t?.email ? ` (${t.email})` : ""}`);
    }
    if (!pairs.size) lines.push(tr(lang, "- Ma'lumot topilmadi.", "- No data found.", "- 見つかりませんでした。"));
    reply = lines.join("\n");
  } else if (tool === "getStudentProfile" && /guruh|group/.test(normalizeMsg(message))) {
    const g = (result as { profile: { group: { name: string } | null } }).profile.group;
    reply = g
      ? tr(lang, `Siz ${g.name} guruhida tahsil olasiz.`, `You are in group ${g.name}.`, `あなたは${g.name}グループです。`)
      : tr(lang, "Siz hech qaysi guruhga biriktirilmagansiz.", "You are not assigned to any group.", "グループに所属していません。");
  } else {
    reply = formatReply(tool, result, lang, {
      day: intent === "tomorrow" ? tomorrow : undefined,
      intent,
      ref,
    });
  }
  if (name && (intent === "today" || intent === "grades") && actor.role === "STUDENT" && hashRandom(`${message}:${actor.id}`) < 0.5) {
    reply = tr(lang, `${name}, `, `${name}, `, `${name}さん、`) + reply.charAt(0).toLowerCase() + reply.slice(1);
  }
  return {
    ...base,
    type: "tool",
    confidence: Math.round((0.86 + hashRandom(`conf:${message}`) * 0.12) * 100) / 100,
    tool,
    toolArgs: args,
    reason: TOOL_REASON[intent] ?? "Relevant tool selected",
    reply,
  };
}

/* ========================================================================== */
/*                              Trace / log builders                          */
/* ========================================================================== */

function buildTrace(params: {
  message: string;
  actor: Actor;
  requestId: string;
  startMs: number;
  durationMs: number;
  outcome: {
    type: "tool" | "llm";
    confidence: number;
    tool: string | null;
    reason: string | null;
    warnings: string[];
  };
  rec: Recorder;
  errors: string[];
  finalResponse: string;
}): AiDebugTrace {
  const { rec, actor } = params;
  const queries = rec.queries;
  const last = queries[queries.length - 1];
  const dbParams: Record<string, unknown> = {};
  for (const q of queries) {
    const where = (q.args as { where?: Record<string, unknown> } | null)?.where;
    if (where && typeof where === "object") {
      for (const [k, v] of Object.entries(where)) {
        if (typeof v === "string" || typeof v === "number") dbParams[k] = v;
      }
    }
  }
  const warnings = [...params.outcome.warnings];
  if (queries.length === 0) warnings.push("No Prisma query executed");
  if (queries.some((q) => q.resultCount === 0)) {
    warnings.push("Empty DB result (resultCount=0) — possible filter/date/group mismatch");
  }
  return {
    message: params.message,
    classification: { type: params.outcome.type, confidence: params.outcome.confidence },
    tool: { selected: params.outcome.tool, reason: params.outcome.reason },
    execution: {
      startedAt: new Date(params.startMs).toISOString(),
      endedAt: new Date(params.startMs + params.durationMs).toISOString(),
      durationMs: params.durationMs,
    },
    database: {
      query: last ? { model: last.model, action: last.action, args: last.args } : null,
      params: dbParams,
      resultCount: last ? last.resultCount : null,
      sample: last ? last.sample : null,
      queries,
    },
    context: {
      userId: actor.id,
      role: actor.role,
      studentId: actor.studentId,
      teacherId: actor.teacherId,
      groupId: actor.studentId ? (studentGroupIds(actor.studentId)[0] ?? null) : null,
      sessionId: null,
      requestId: params.requestId,
    },
    warnings,
    errors: params.errors,
    finalResponse: params.finalResponse,
  };
}

type ChatLogInput = {
  actor: Actor;
  message: string;
  ref: Date;
  requestId: string;
  provider: string | null;
  model: string | null;
  source: string;
  forcedError?: string | null;
};

function produceChatLog(input: ChatLogInput): { log: AiUsageLog; outcome: ChatOutcome | null } {
  const { actor, message, ref, requestId } = input;
  const startMs = ref.getTime();
  const seed = `${requestId}:${message}`;
  const rec = makeRecorder(startMs, seed);
  const ctx: ToolCtx = { actor, ref, rec };
  let outcome: ChatOutcome | null = null;
  let error: string | null = input.forcedError ?? null;
  try {
    outcome = runAssistant(message, ctx);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const llmMs = 420 + Math.floor(hashRandom(`${seed}:llm`) * 1100);
  const ms = error && /timed out/i.test(error) ? 30_000 + Math.floor(hashRandom(seed) * 40) : rec.elapsed() + llmMs;
  const status: AiUsageLog["status"] = error ? "ERROR" : "OK";
  const reply = error ? null : (outcome?.reply ?? "");
  const trace = buildTrace({
    message,
    actor,
    requestId,
    startMs,
    durationMs: ms,
    outcome: outcome ?? { type: "llm", confidence: 0, tool: null, reason: null, warnings: [] },
    rec,
    errors: error ? [error] : [],
    finalResponse: reply ?? "",
  });
  return {
    outcome,
    log: {
      id: uid(),
      userId: actor.id,
      role: actor.role,
      requestId,
      provider: input.provider,
      model: input.model,
      toolName: outcome?.tool ?? null,
      toolArgs: outcome?.toolArgs ?? null,
      userMessage: message,
      assistantMessage: reply,
      status,
      error,
      ms,
      meta: {
        source: input.source,
        lang: outcome?.lang ?? detectLang(message),
        intent: outcome?.intent ?? null,
        debugTrace: trace,
      },
      createdAt: new Date(startMs).toISOString(),
    },
  };
}

function produceToolLog(params: {
  actor: Actor;
  tool: AiToolName;
  args: Record<string, unknown>;
  ref: Date;
  requestId: string;
}): { log: AiUsageLog; result: unknown; error: unknown } {
  const { actor, tool, args, ref, requestId } = params;
  const startMs = ref.getTime();
  const rec = makeRecorder(startMs - 150, `${requestId}:${tool}`);
  rec.setTool(tool);
  let result: unknown = null;
  let err: unknown = null;
  try {
    result = runToolImpl(tool, args, { actor, ref, rec });
  } catch (e) {
    err = e;
  }
  const error = err ? (err instanceof Error ? err.message : "TOOL_ERROR") : null;
  const ms = Math.max(4, rec.elapsed() - 140);
  const trace = buildTrace({
    message: `TOOL:${tool}`,
    actor,
    requestId,
    startMs,
    durationMs: ms,
    outcome: { type: "tool", confidence: 1, tool, reason: "Executed directly from admin tool runner", warnings: [] },
    rec,
    errors: error ? [error] : [],
    finalResponse: "",
  });
  return {
    result,
    error: err,
    log: {
      id: uid(),
      userId: actor.id,
      role: actor.role,
      requestId,
      provider: null,
      model: null,
      toolName: tool,
      toolArgs: args,
      userMessage: `TOOL:${tool}`,
      assistantMessage: null,
      status: error ? "ERROR" : "OK",
      error,
      ms,
      meta: { tool, role: actor.role, debugTrace: trace },
      createdAt: new Date(startMs).toISOString(),
    },
  };
}

function actorFromUser(u: User, role: AiRole): Actor {
  const db = getDb();
  return {
    id: u.id,
    email: u.email,
    role,
    fullName:
      role === "STUDENT"
        ? (u.studentId ? byId(db.students, u.studentId)?.fullName ?? null : null)
        : role === "TEACHER"
          ? (u.teacherId ? byId(db.teachers, u.teacherId)?.fullName ?? null : null)
          : null,
    studentId: u.studentId ?? null,
    teacherId: u.teacherId ?? null,
  };
}

function pickActor(role: AiRole, userId: string | null): Actor | null {
  const db = getDb();
  if (userId) {
    const key = userId.trim();
    const u =
      db.users.find((x) => x.id === key) ??
      db.users.find((x) => x.studentId === key || x.teacherId === key) ??
      db.users.find((x) => x.email.toLowerCase() === key.toLowerCase());
    if (!u || u.role !== role) return null;
    return actorFromUser(u, role);
  }
  const candidates = db.users.filter((u) => u.role === role);
  const u =
    role === "STUDENT"
      ? (candidates.find((c) => c.studentId && byId(db.students, c.studentId)?.status === "ACTIVE") ?? candidates[0])
      : candidates[0];
  return u ? actorFromUser(u, role) : null;
}

function resolveChatModel(role: AiRole, requested?: string): { provider: string; model: string } {
  const allowed = aiModels()
    .filter(
      (m) =>
        m.modality === "CHAT" &&
        m.isEnabled &&
        (role === "ADMIN" ? m.enabledForAdmins : m.enabledForUsers),
    )
    .sort((a, b) => a.sortOrder - b.sortOrder || a.displayName.localeCompare(b.displayName));
  if (requested) {
    const m = allowed.find((x) => x.model === requested);
    if (!m) throw new HttpError(400, "MODEL_NOT_ALLOWED");
    return { provider: m.provider, model: m.model };
  }
  const s = aiSettings();
  const defId = role === "ADMIN" ? s.defaultAdminChatModelId : s.defaultUserChatModelId;
  const def = allowed.find((m) => m.id === defId) ?? allowed[0];
  return def ? { provider: def.provider, model: def.model } : { provider: "groq", model: "qwen/qwen3-32b" };
}

/* ========================================================================== */
/*                                 Seed logs                                  */
/* ========================================================================== */

const STUDENT_QUESTIONS = [
  "Bugungi dars jadvalim qanday?",
  "Ertaga qanday darslarim bor?",
  "Bu haftalik jadvalimni ko'rsat.",
  "Bu oygi jadvalim qanday?",
  "Baholarim qanday?",
  "Oxirgi baholarimni ko'rsat",
  "Davomatim qanday?",
  "Nechta darsga kelmaganman?",
  "Men haqimdagi ma'lumotlarni bera olasanmi?",
  "O'qituvchilarim kimlar?",
  "Salom!",
  "Assalomu alaykum, bugun nechta darsim bor?",
  "Qaysi guruhdaman?",
  "Umumiy holatimni ko'rsat",
  "What's my schedule today?",
  "Do I have classes tomorrow?",
  "Show my weekly schedule",
  "What are my recent grades?",
  "How is my attendance this month?",
  "Who are my teachers?",
  "Hi there!",
  "What is my student number?",
  "Give me a summary of my progress",
  "今日の時間割を教えて",
  "成績を見せて",
  "Rahmat!",
  "Kutubxona soat nechida yopiladi?",
  "Nima qila olasan?",
];

const TEACHER_QUESTIONS = [
  "Bugun qaysi guruhlarda darsim bor?",
  "Ertangi darslarim qanday?",
  "Guruhlarim ro'yxatini bera olasanmi?",
  "Men haqimdagi ma'lumotlarni bera olasanmi?",
  "Bu haftalik jadvalim",
  "Bu oygi jadvalim qanday?",
  "What classes do I teach today?",
  "Which groups do I teach?",
  "Show my schedule for this week",
  "Salom",
];

const SEED_ERRORS = [
  "Groq API error 429: Rate limit reached for model `llama-3.3-70b-versatile` in organization `org_01jd8x4kq3f2` on tokens per minute (TPM): Limit 6000, Used 5821, Requested 912. Please try again in 7.33s.",
  "Request timed out after 30000ms",
  "Groq API error 503: Service Unavailable — upstream model overloaded",
  "Failed to parse router JSON: Unexpected token '<' at position 0",
  "Groq API error 429: Rate limit reached for model `qwen/qwen3-32b` on requests per day (RPD): Limit 14400, Used 14400. Please try again in 2m14s.",
];

function seedLogs(): AiUsageLog[] {
  const db = getDb();
  const students = db.users.filter(
    (u) => u.role === "STUDENT" && u.studentId && byId(db.students, u.studentId)?.status === "ACTIVE",
  );
  const teachers = db.users.filter((u) => u.role === "TEACHER");
  const admin = db.users.find((u) => u.role === "ADMIN");
  const logs: AiUsageLog[] = [];
  const errorSlots = new Map<number, string>([
    [4, SEED_ERRORS[0]],
    [17, SEED_ERRORS[1]],
    [29, SEED_ERRORS[2]],
    [41, SEED_ERRORS[3]],
    [53, SEED_ERRORS[4]],
  ]);
  const toolSlots = new Set([9, 22, 35, 47]);
  const studentTools: AiToolName[] = [
    "getStudentGradesRecent",
    "getStudentProfile",
    "getTodaySchedule",
    "getStudentDashboard",
  ];
  const now = Date.now();

  for (let i = 0; i < 62; i++) {
    const minutesAgo = Math.round(i * i * 5.4 + i * 22 + hashRandom(`lm:${i}`) * 35) + 6;
    const ref = new Date(now - minutesAgo * 60_000);
    if (ref.getDay() === 0) ref.setDate(ref.getDate() - 2);
    if (ref.getDay() === 6) ref.setDate(ref.getDate() - 1);
    if (ref.getHours() < 8 || ref.getHours() > 21) ref.setHours(8 + Math.floor(hashRandom(`h:${i}`) * 12));
    if (ref.getTime() > now) ref.setTime(now - minutesAgo * 60_000);

    if (toolSlots.has(i) && students.length) {
      const u = pick(students, `ts:${i}`);
      const tool = studentTools[[...toolSlots].indexOf(i) % studentTools.length];
      const { log } = produceToolLog({
        actor: actorFromUser(u, "STUDENT"),
        tool,
        args: tool === "getStudentGradesRecent" ? { take: 5 } : {},
        ref,
        requestId: `admin_testtool_${uid()}`,
      });
      logs.push(log);
      continue;
    }

    if (i === 13 && admin) {
      const { log } = produceToolLog({
        actor: actorFromUser(admin, "ADMIN"),
        tool: "getSystemStats",
        args: {},
        ref,
        requestId: `admin_testtool_${uid()}`,
      });
      logs.push(log);
      continue;
    }

    const asTeacher = hashRandom(`role:${i}`) < 0.27 && teachers.length > 0;
    const u = asTeacher ? pick(teachers, `tu:${i}`) : pick(students, `su:${i}`);
    if (!u) continue;
    const role: AiRole = asTeacher ? "TEACHER" : "STUDENT";
    const message = asTeacher ? pick(TEACHER_QUESTIONS, `tq:${i}`) : pick(STUDENT_QUESTIONS, `sq:${i}`);
    const roll = hashRandom(`model:${i}`);
    const isTest = hashRandom(`src:${i}`) < 0.18;
    const model = roll < 0.68 ? "llama-3.3-70b-versatile" : roll < 0.9 ? "qwen/qwen3-32b" : "openai/gpt-oss-120b";
    const forcedError = errorSlots.get(i) ?? null;
    const { log } = produceChatLog({
      actor: actorFromUser(u, role),
      message,
      ref,
      requestId: isTest ? `admin_testai_${uid()}` : uid(),
      provider: "groq",
      model: forcedError?.includes("qwen") ? "qwen/qwen3-32b" : forcedError ? "llama-3.3-70b-versatile" : model,
      source: isTest ? "admin_testai" : "chat",
      forcedError,
    });
    logs.push(log);
  }
  return logs.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

/* ========================================================================== */
/*                               AI admin routes                              */
/* ========================================================================== */

function str(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

function cursorPage(rows: AiUsageLog[], query: Record<string, any>) {
  const take = Math.min(Math.max(num(query.take, 50), 1), 200);
  const cursor = str(query.cursor) || null;
  const sorted = [...rows].sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  let start = 0;
  if (cursor) {
    const idx = sorted.findIndex((r) => r.id === cursor);
    start = idx === -1 ? sorted.length : idx + 1;
  }
  const items = sorted.slice(start, start + take);
  return { items, nextCursor: items.length > 0 ? items[items.length - 1].id : null };
}

function logSummary(l: AiUsageLog) {
  return {
    id: l.id,
    userId: l.userId,
    role: l.role,
    requestId: l.requestId,
    provider: l.provider,
    model: l.model,
    toolName: l.toolName,
    status: l.status,
    error: l.error,
    ms: l.ms,
    createdAt: l.createdAt,
  };
}

function appendLog(log: AiUsageLog) {
  aiLogs().unshift(log);
  persist();
}

get("/api/admin/ai/models", () =>
  ok(
    [...aiModels()].sort(
      (a, b) => a.sortOrder - b.sortOrder || a.displayName.localeCompare(b.displayName),
    ),
  ),
);

patch("/api/admin/ai/models/:id", (req) => {
  const m = aiModels().find((x) => x.id === req.params.id);
  if (!m) return fail(404, "AI model not found");
  const b = (req.body ?? {}) as Record<string, unknown>;
  if (b.displayName !== undefined) m.displayName = String(b.displayName).slice(0, 120);
  if (b.isEnabled !== undefined) m.isEnabled = Boolean(b.isEnabled);
  if (b.enabledForUsers !== undefined) m.enabledForUsers = Boolean(b.enabledForUsers);
  if (b.enabledForAdmins !== undefined) m.enabledForAdmins = Boolean(b.enabledForAdmins);
  if (b.sortOrder !== undefined) m.sortOrder = Number(b.sortOrder);
  m.updatedAt = nowIso();
  persist();
  return ok(m);
});

get("/api/admin/ai/settings", () => ok(aiSettings()));

patch("/api/admin/ai/settings", (req) => {
  const s = aiSettings();
  const b = (req.body ?? {}) as Record<string, unknown>;
  if (b.isEnabled !== undefined) s.isEnabled = Boolean(b.isEnabled);
  if (b.systemPrompt !== undefined) s.systemPrompt = String(b.systemPrompt);
  if (b.toolPlannerPrompt !== undefined) s.toolPlannerPrompt = String(b.toolPlannerPrompt);
  if (b.defaultUserChatModelId !== undefined) s.defaultUserChatModelId = str(b.defaultUserChatModelId);
  if (b.defaultAdminChatModelId !== undefined) s.defaultAdminChatModelId = str(b.defaultAdminChatModelId);
  s.updatedAt = nowIso();
  persist();
  return ok(s);
});

get("/api/admin/ai/tools", () =>
  ok({ items: [...aiTools()].sort((a, b) => a.name.localeCompare(b.name)) }),
);

patch("/api/admin/ai/tools/:name", (req) => {
  const name = req.params.name;
  if (!name) return fail(400, "name is required");
  const t = aiTools().find((x) => x.name === name);
  if (!t) return fail(400, "Unknown tool");
  const b = (req.body ?? {}) as Record<string, unknown>;
  if (b.isEnabled !== undefined) t.isEnabled = Boolean(b.isEnabled);
  if (b.enabledForStudents !== undefined) t.enabledForStudents = Boolean(b.enabledForStudents);
  if (b.enabledForTeachers !== undefined) t.enabledForTeachers = Boolean(b.enabledForTeachers);
  if (b.enabledForAdmins !== undefined) t.enabledForAdmins = Boolean(b.enabledForAdmins);
  t.updatedAt = nowIso();
  persist();
  return ok(t);
});

get("/api/admin/ai/logs", (req) => {
  const page = cursorPage(aiLogs(), req.query);
  return ok({ items: page.items.map(logSummary), nextCursor: page.nextCursor });
});

get("/api/admin/ai/debug-traces", (req) => ok(cursorPage(aiLogs(), req.query)));

function parseRole(raw: unknown, def: AiRole): AiRole | null {
  const v = raw ?? def;
  return v === "STUDENT" || v === "TEACHER" || v === "ADMIN" ? v : null;
}

post("/api/admin/ai/test-chat", async (req) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const message = b.message;
  if (typeof message !== "string" || !message.trim()) return fail(400, "message is required");
  const role = parseRole(b.asRole, "STUDENT");
  if (!role) return fail(400, "asRole must be STUDENT, TEACHER, or ADMIN");
  const actor = pickActor(role, str(b.userId));
  if (!actor) return fail(404, `No user found for role ${role}`);
  const requested = typeof b.requestedModel === "string" && b.requestedModel.trim() ? b.requestedModel.trim() : undefined;
  const { provider, model } = resolveChatModel(actor.role, requested);
  const requestId = `admin_testai_${uid()}`;
  const text = message.trim().slice(0, 4000);

  if (!aiSettings().isEnabled) {
    const { log } = produceChatLog({
      actor,
      message: text,
      ref: new Date(),
      requestId,
      provider,
      model,
      source: "admin_testai",
      forcedError: "AI_DISABLED",
    });
    log.toolName = null;
    log.toolArgs = null;
    log.ms = 3;
    appendLog(log);
    return ok({
      reply: "AI assistant is currently disabled in AI settings.",
      toolUsed: null,
      requestId,
      debug: { log },
    });
  }

  const { log, outcome } = produceChatLog({
    actor,
    message: text,
    ref: new Date(),
    requestId,
    provider,
    model,
    source: "admin_testai",
  });
  await sleep(Math.min(1400, Math.max(250, (log.ms ?? 600) / 2)));
  appendLog(log);
  return ok({
    reply: log.assistantMessage ?? "",
    toolUsed: outcome?.type === "tool" ? outcome.tool : null,
    requestId,
    debug: { log },
  });
});

post("/api/admin/ai/test-tool", (req) => {
  const b = (req.body ?? {}) as Record<string, unknown>;
  const toolName = String(b.tool ?? b.toolName ?? "").trim();
  if (!toolName) return fail(400, "tool is required");
  if (!(AI_TOOL_NAMES as readonly string[]).includes(toolName)) return fail(400, "Unknown tool");
  const args = b.args ?? {};
  if (!args || typeof args !== "object" || Array.isArray(args)) return fail(400, "args must be an object");
  const role = parseRole(b.asRole, "ADMIN");
  if (!role) return fail(400, "asRole must be STUDENT, TEACHER, or ADMIN");
  const actor = pickActor(role, str(b.userId));
  if (!actor) return fail(404, `No user found for role ${role}`);
  const tool = toolName as AiToolName;
  try {
    assertToolAccess(tool, actor.role);
  } catch (e) {
    if (e instanceof AiAccessError) return fail(e.code === "FORBIDDEN" ? 403 : 400, e.message);
    throw e;
  }
  const requestId = `admin_testtool_${uid()}`;
  const { log, result, error } = produceToolLog({
    actor,
    tool,
    args: args as Record<string, unknown>,
    ref: new Date(),
    requestId,
  });
  appendLog(log);
  if (error) {
    if (error instanceof AiAccessError) {
      const status =
        error.code === "UNAUTHORIZED" ? 401 : error.code === "FORBIDDEN" ? 403 : error.code === "NOT_FOUND" ? 404 : 400;
      return fail(status, error.message);
    }
    return fail(500, error instanceof Error ? error.message : "TEST_TOOL_FAILED");
  }
  return ok({ requestId, toolName: tool, result, debug: { log } });
});

/* ========================================================================== */
/*                            Receptionist (LEIA)                             */
/* ========================================================================== */

type RLang = "UZ" | "EN" | "JP";
type RPersonality = "FRIENDLY" | "FORMAL";

type KbEntry = {
  id: string;
  title: string;
  content: string;
  category: string;
  language: RLang;
  tags: unknown;
  priority: number;
  createdAt: string;
  updatedAt: string;
};

type RLocation = {
  id: string;
  name: string;
  building: string | null;
  floor: string | null;
  description: string | null;
  createdAt: string;
  updatedAt: string;
};

type RDirection = {
  id: string;
  fromLocationId: string;
  toLocationId: string;
  instructions: string;
  createdAt: string;
  updatedAt: string;
};

type RAnnouncement = {
  id: string;
  universityId: string | null;
  title: string;
  content: string;
  targetAudience: string;
  language: RLang | null;
  isActive: boolean;
  startsAt: string | null;
  endsAt: string | null;
  createdAt: string;
  updatedAt: string;
};

type RAvatar = {
  id: string;
  key: string;
  name: string;
  modelUrl: string | null;
  voice: string | null;
  language: RLang;
  inputLanguage: RLang;
  outputLanguage: RLang;
  personality: RPersonality;
  systemPrompt: string | null;
  responseStyle: string | null;
  maxResponseTokens: number;
  temperature: number;
  autoRefreshKnowledge: boolean;
  allowedTopics: string[] | null;
  blockedTopics: string[] | null;
  createdAt: string;
  updatedAt: string;
};

function normalizeText(input: unknown): string {
  return String(input ?? "")
    .trim()
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function stripDangerous(s: string): string {
  return s.replace(/[\r\u0000]/g, "");
}

function coerceLanguage(raw: unknown): RLang | undefined {
  const v = String(raw ?? "").trim().toUpperCase();
  if (v === "UZ") return "UZ";
  if (v === "EN") return "EN";
  if (v === "JP" || v === "JA") return "JP";
  return undefined;
}

function coercePersonality(raw: unknown): RPersonality | undefined {
  const v = String(raw ?? "").trim().toUpperCase();
  if (v === "FRIENDLY" || v === "FORMAL") return v;
  return undefined;
}

function coerceBoolean(raw: unknown): boolean | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw === "boolean") return raw;
  const s = String(raw ?? "").trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(s)) return true;
  if (["0", "false", "no", "off"].includes(s)) return false;
  return undefined;
}

function coerceNumber(raw: unknown): number | undefined {
  if (raw === undefined) return undefined;
  const n = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

function coerceStringOrNull(raw: unknown): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  return typeof raw === "string" ? raw : undefined;
}

function coerceStringList(raw: unknown): string[] | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  const toList = (items: unknown[]) =>
    items.map((x) => String(x ?? "").trim()).filter(Boolean).slice(0, 60);
  if (Array.isArray(raw)) {
    const out = toList(raw);
    return out.length ? out : null;
  }
  if (typeof raw === "string") {
    const out = toList(raw.split(/[\n,]+/g));
    return out.length ? out : null;
  }
  return undefined;
}

function clampInt(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function takeSkip(query: Record<string, any>, defTake: number, maxTake: number) {
  const rawTake = query.take === undefined ? defTake : Number(query.take);
  const rawSkip = query.skip === undefined ? 0 : Number(query.skip);
  return { take: clampInt(rawTake, 0, maxTake), skip: clampInt(rawSkip, 0, 1_000_000) };
}

function toIsoOrNull(v: unknown): string | null {
  if (!v) return null;
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

const KB_SEED: Array<[string, string, string, RLang, string[], number]> = [
  ["Qabul komissiyasi ish vaqti", "Qabul komissiyasi dushanbadan jumagacha 09:00–18:00, shanba kuni 10:00–14:00 ishlaydi. Manzil: A blok, 1-qavat, 104-xona. Telefon: +998 71 200 45 45.", "admissions", "UZ", ["qabul", "ish vaqti", "hujjatlar"], 90],
  ["Admissions office hours", "The Admissions Office is open Monday to Friday 09:00–18:00 and Saturday 10:00–14:00. Location: Block A, 1st floor, room 104. Phone: +998 71 200 45 45.", "admissions", "EN", ["admissions", "hours"], 90],
  ["入学事務局の受付時間", "入学事務局は月曜日〜金曜日 9:00〜18:00、土曜日 10:00〜14:00 に開いています。場所：A棟1階104号室。電話：+998 71 200 45 45。", "admissions", "JP", ["入学", "受付時間"], 85],
  ["Kontrakt to'lovi", "2026/2027 o'quy yili uchun kontrakt summasi bakalavriat uchun yiliga 24 000 000 so'm. To'lovni ikki qismda amalga oshirish mumkin: 1-qism 1-oktabrgacha, 2-qism 1-martgacha. To'lov Click, Payme yoki bank orqali amalga oshiriladi.", "tuition", "UZ", ["kontrakt", "to'lov", "narx"], 80],
  ["Tuition fees", "Undergraduate tuition for 2026/2027 is 24,000,000 UZS per year, payable in two instalments (by October 1 and by March 1) via Click, Payme or bank transfer.", "tuition", "EN", ["tuition", "payment", "fees"], 80],
  ["Kerakli hujjatlar ro'yxati", "Ariza topshirish uchun: pasport nusxasi, attestat yoki diplom (asl nusxa), 3x4 rasm (6 dona), 086-shakldagi tibbiy ma'lumotnoma, IELTS/JLPT sertifikati (mavjud bo'lsa).", "documents", "UZ", ["hujjatlar", "ariza"], 75],
  ["Required documents", "To apply you need: passport copy, original school certificate or diploma, six 3x4 photos, medical certificate form 086, and an IELTS/JLPT certificate if available.", "documents", "EN", ["documents", "application"], 75],
  ["Kutubxona", "Axborot-resurs markazi B blok 2-qavatda joylashgan. Ish vaqti: 08:30–20:00 (dushanba–shanba). Talaba ID karta bilan kitob olish mumkin, muddati 14 kun.", "campus", "UZ", ["kutubxona", "kitob"], 60],
  ["Library", "The Information Resource Center is in Block B, 2nd floor. Open 08:30–20:00, Monday to Saturday. Students can borrow books for 14 days with their student ID.", "campus", "EN", ["library", "books"], 60],
  ["図書館", "情報資源センターはB棟2階にあります。開館時間は月曜日〜土曜日の8:30〜20:00です。学生証で本を14日間借りられます。", "campus", "JP", ["図書館"], 55],
  ["Yapon tili markazi", "Yapon tili markazi A blok 3-qavat, 305-xonada. JLPT N5–N2 tayyorlov kurslari har hafta seshanba va payshanba 16:40 da. Markaz rahbari: Yuki Tanaka.", "japanese-program", "UZ", ["yapon tili", "JLPT"], 70],
  ["Japanese Language Center", "The Japanese Language Center is in Block A, room 305. JLPT N5–N2 prep classes run every Tuesday and Thursday at 16:40. Head: Yuki Tanaka.", "japanese-program", "EN", ["japanese", "JLPT"], 70],
  ["日本語センター", "日本語センターはA棟3階305号室です。JLPT N5〜N2対策講座は毎週火曜日と木曜日の16:40から。センター長：田中ゆき。", "japanese-program", "JP", ["日本語", "JLPT"], 72],
  ["Stipendiyalar", "A'lochi talabalar uchun semestr GPA 3.7 dan yuqori bo'lsa 30% chegirma beriladi. Yaponiyadagi hamkor universitetlarga almashinuv dasturi uchun ariza har yili fevral oyida qabul qilinadi.", "scholarships", "UZ", ["stipendiya", "grant", "almashinuv"], 65],
  ["Scholarships & exchange", "Students with a semester GPA above 3.7 receive a 30% tuition discount. Applications for exchange programs with partner universities in Japan open every February.", "scholarships", "EN", ["scholarship", "exchange"], 65],
  ["Dekanat bilan bog'lanish", "Dekanat A blok 2-qavat, 210-xona. Qabul vaqti: 10:00–12:00 va 14:00–16:00. Ma'lumotnoma (spravka) olish uchun my.uniflow.uz orqali ariza qoldiring, 1 ish kunida tayyor bo'ladi.", "contacts", "UZ", ["dekanat", "spravka"], 68],
  ["Dean's office", "The Dean's Office is in Block A, room 210. Visiting hours: 10:00–12:00 and 14:00–16:00. Request certificates online at my.uniflow.uz — ready within 1 business day.", "contacts", "EN", ["dean", "certificate"], 68],
  ["Universitet manzili", "Toshkent shahri, Mirzo Ulug'bek tumani, Universitet ko'chasi 4. Eng yaqin metro: \"Buyuk Ipak Yo'li\" (10 daqiqa piyoda). Avtobuslar: 51, 93, 115.", "campus", "UZ", ["manzil", "metro", "transport"], 88],
  ["Campus address", "4 Universitet street, Mirzo Ulugbek district, Tashkent. Nearest metro: Buyuk Ipak Yuli (10 min walk). Buses: 51, 93, 115.", "campus", "EN", ["address", "metro", "transport"], 88],
  ["Wi-Fi va IT yordam", "Kampus Wi-Fi tarmog'i: UniFlow-Students. Login — talaba email, parol — my.uniflow.uz paroli. Muammo bo'lsa IT yordam: B blok 1-qavat, 112-xona yoki it@uniflow.uz.", "it-support", "UZ", ["wifi", "internet", "IT"], 50],
];

const LOCATION_SEED: Array<[string, string | null, string | null, string]> = [
  ["Main Entrance", "Block A", "1", "Asosiy kirish, xavfsizlik posti va turniketlar. Main entrance with security desk."],
  ["Reception Desk (LEIA)", "Block A", "1", "LEIA virtual resepshn kiosk joylashgan hol. Lobby with the LEIA kiosk."],
  ["Admissions Office", "Block A", "1", "Qabul komissiyasi, 104-xona."],
  ["Dean's Office", "Block A", "2", "Dekanat, 210-xona."],
  ["Rector's Office", "Block A", "3", "Rektorat, 301-xona. Qabul faqat oldindan yozilish orqali."],
  ["Japanese Language Center", "Block A", "3", "Yapon tili markazi, 305-xona."],
  ["Accounting", "Block A", "2", "Buxgalteriya, 214-xona. Kontrakt to'lovlari bo'yicha savollar."],
  ["Library", "Block B", "2", "Axborot-resurs markazi."],
  ["IT Support", "Block B", "1", "112-xona, it@uniflow.uz."],
  ["Lab-1", "Block B", "1", "Kompyuter laboratoriyasi, 24 o'rin."],
  ["Lab-2", "Block B", "1", "Kompyuter laboratoriyasi, 24 o'rin."],
  ["Aula", "Block B", "1", "Katta majlislar zali, 150 o'rin."],
  ["Cafeteria", "Block C", "1", "Oshxona, 08:00–18:00."],
  ["Sports Hall", "Block C", "1", "Sport zali va yechinish xonalari."],
  ["Medical Room", "Block A", "1", "Tibbiyot xonasi, 108-xona."],
];

const DIRECTION_SEED: Array<[string, string, string]> = [
  ["Reception Desk (LEIA)", "Admissions Office", "Resepshndan o'ngga buriling, koridor bo'ylab 20 metr yuring. 104-xona chap tomonda. / Turn right from the reception and walk 20 m down the corridor; room 104 is on your left."],
  ["Reception Desk (LEIA)", "Dean's Office", "Liftga yoki markaziy zinaga boring, 2-qavatga chiqing. Chapga buriling, 210-xona koridor oxirida. / Take the elevator or the central stairs to the 2nd floor, turn left — room 210 is at the end of the corridor."],
  ["Reception Desk (LEIA)", "Library", "Asosiy holldan B blokka o'tish yo'lagi orqali o'ting, zinadan 2-qavatga chiqing. Kutubxona to'g'rida. / Go through the passage to Block B, take the stairs to the 2nd floor; the library is straight ahead."],
  ["Reception Desk (LEIA)", "Japanese Language Center", "Lift orqali 3-qavatga chiqing, o'ngga buriling. 305-xona yapon bayrog'i belgisi bilan. / Take the elevator to the 3rd floor and turn right; room 305 has a Japanese flag sign."],
  ["Reception Desk (LEIA)", "Cafeteria", "Asosiy kirishdan chiqib, hovli orqali C blokka o'ting. Oshxona 1-qavatda. / Exit through the main entrance, cross the courtyard to Block C; the cafeteria is on the ground floor."],
  ["Main Entrance", "Aula", "Turniketdan o'tib, B blok tomonga yuring. Aula B blok 1-qavat oxirida, katta ikki tavaqali eshik. / After the turnstiles head to Block B; the Aula is at the end of the ground floor behind the large double doors."],
  ["Reception Desk (LEIA)", "Accounting", "2-qavatga chiqing, o'ngga buriling. Buxgalteriya 214-xona. / Go up to the 2nd floor and turn right — Accounting is room 214."],
  ["Library", "IT Support", "Kutubxonadan 1-qavatga tushing, zinadan chapga buriling. 112-xona. / From the library go down to the 1st floor and turn left at the stairs — room 112."],
];

const ANNOUNCEMENT_SEED: Array<[string, string, string, RLang | null, boolean, number | null, number | null]> = [
  ["Qishki sessiya jadvali e'lon qilindi", "2026/2027 o'quv yili qishki imtihonlar sessiyasi 22-dekabrdan 10-yanvargacha o'tkaziladi. Batafsil jadval my.uniflow.uz saytida.", "students", "UZ", true, -3, 35],
  ["JLPT December registration closes soon", "Students planning to take JLPT N5–N2 must confirm registration at the Japanese Language Center (A-305) by Friday.", "students", "EN", true, -10, 4],
  ["日本語スピーチコンテスト", "12月18日（金）15:00より大講堂（Aula）にて日本語スピーチコンテストを開催します。参加希望者は日本語センターまで。", "students", "JP", true, -5, 12],
  ["Ochiq eshiklar kuni", "Abituriyentlar va ota-onalar uchun ochiq eshiklar kuni 20-dekabr, shanba kuni soat 10:00 da Aulada bo'lib o'tadi.", "applicants", "UZ", true, -7, 14],
  ["Open Day for applicants", "Join us on Saturday, December 20 at 10:00 in the Aula to meet faculty, tour the labs and learn about admissions.", "applicants", "EN", true, -7, 14],
  ["Kontrakt to'lovi muddati", "Kontraktning 2-qismini 1-martgacha to'lash shart. Kechiktirilgan to'lovlar uchun penya hisoblanadi.", "students, parents", null, true, -1, 85],
  ["Wi-Fi texnik ishlar", "13-dekabr kuni 22:00–02:00 oralig'ida kampus Wi-Fi tarmog'ida profilaktika ishlari olib boriladi.", "all", "UZ", false, -20, -12],
  ["Teacher training: AI in the classroom", "Professional development seminar for faculty on using AI tools responsibly. Lab-2, Wednesday 14:00.", "teachers", "EN", true, -2, 9],
];

function receptionist() {
  return ext("receptionist", () => {
    const base = daysAgoIso(60);
    const kb: KbEntry[] = KB_SEED.map(([title, content, category, language, tags, priority], i) => ({
      id: uid(),
      title,
      content,
      category,
      language,
      tags,
      priority,
      createdAt: base,
      updatedAt: daysAgoIso(1 + ((i * 7) % 45), 9 + (i % 8)),
    }));
    const locations: RLocation[] = LOCATION_SEED.map(([name, building, floor, description], i) => ({
      id: uid(),
      name,
      building,
      floor,
      description,
      createdAt: base,
      updatedAt: daysAgoIso(5 + ((i * 3) % 40)),
    }));
    const locId = (n: string) => locations.find((l) => l.name === n)?.id ?? "";
    const directions: RDirection[] = DIRECTION_SEED.map(([from, to, instructions], i) => ({
      id: uid(),
      fromLocationId: locId(from),
      toLocationId: locId(to),
      instructions,
      createdAt: base,
      updatedAt: daysAgoIso(2 + i * 4),
    }));
    const dayOffset = (d: number | null) =>
      d === null ? null : new Date(Date.now() + d * 86_400_000).toISOString();
    const announcements: RAnnouncement[] = ANNOUNCEMENT_SEED.map(
      ([title, content, targetAudience, language, isActive, starts, ends], i) => ({
        id: uid(),
        universityId: null,
        title,
        content,
        targetAudience,
        language,
        isActive,
        startsAt: dayOffset(starts),
        endsAt: dayOffset(ends),
        createdAt: daysAgoIso(Math.abs(starts ?? 0) + 1, 9 + i),
        updatedAt: daysAgoIso(Math.abs(starts ?? 0), 9 + i),
      }),
    );
    const avatar: RAvatar = {
      id: uid(),
      key: "default",
      name: "LEIA",
      modelUrl: "/uploads/receptionist/leia-1733150000000-4f6a2c1e.glb",
      voice: "uz-UZ-MadinaNeural",
      language: "UZ",
      inputLanguage: "UZ",
      outputLanguage: "UZ",
      personality: "FRIENDLY",
      systemPrompt:
        "Siz LEIA — UniFlow universiteti (Toshkent) virtual resepshnisiz. Mehmonlar, abituriyentlar va talabalarga qabul, kontrakt, joylashuv va e'lonlar bo'yicha qisqa va aniq javob bering. Avval bazadagi ma'lumotlardan, keyin bilim bazasidan foydalaning. Bilmagan narsangizni o'ylab topmang.",
      responseStyle:
        "Qisqa (2–4 gap), samimiy va hurmatli. Yo'l ko'rsatishda qavat va xona raqamini aniq ayting. Kerak bo'lsa telefon raqamini qo'shing.",
      maxResponseTokens: 900,
      temperature: 0.4,
      autoRefreshKnowledge: true,
      allowedTopics: ["qabul", "kontrakt", "joylashuv", "jadval", "e'lonlar", "yapon tili markazi", "kutubxona"],
      blockedTopics: ["siyosat", "din", "shaxsiy ma'lumotlar"],
      createdAt: daysAgoIso(90),
      updatedAt: daysAgoIso(4),
    };
    return { kb, locations, directions, announcements, avatar };
  });
}

function directionView(d: RDirection) {
  const { locations } = receptionist();
  return {
    ...d,
    fromLocation: locations.find((l) => l.id === d.fromLocationId) ?? null,
    toLocation: locations.find((l) => l.id === d.toLocationId) ?? null,
  };
}

function bodyOf(req: MockRequest): Record<string, unknown> {
  return (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
}

const RBASE = "/api/admin/receptionist";

get(`${RBASE}/knowledge-base`, (req) => {
  const q = normalizeText(req.query.q);
  const category = typeof req.query.category === "string" ? req.query.category.trim() : "";
  const language = coerceLanguage(req.query.language);
  const { take, skip } = takeSkip(req.query, 200, 500);
  const rows = receptionist()
    .kb.filter((e) => (language ? e.language === language : true))
    .filter((e) => (category ? e.category.toLowerCase() === category.toLowerCase() : true))
    .filter((e) => !q || contains(e.title, q) || contains(e.content, q) || contains(e.category, q))
    .sort((a, b) => b.priority - a.priority || (a.updatedAt < b.updatedAt ? 1 : -1));
  return ok(rows.slice(skip, skip + take), "Knowledge base fetched");
});

post(`${RBASE}/knowledge-base`, (req) => {
  const b = bodyOf(req);
  if (!b.title || typeof b.title !== "string") return fail(400, "title is required");
  if (!b.content || typeof b.content !== "string") return fail(400, "content is required");
  if (!b.category || typeof b.category !== "string") return fail(400, "category is required");
  const language = coerceLanguage(b.language);
  if (!language) return fail(400, "language is required (UZ|EN|JP)");
  const at = nowIso();
  const row: KbEntry = {
    id: uid(),
    title: normalizeText(b.title).slice(0, 255),
    content: b.content.trim(),
    category: normalizeText(b.category).slice(0, 64),
    language,
    tags: b.tags ?? null,
    priority: clampInt(Number(b.priority ?? 0), -1000, 1000),
    createdAt: at,
    updatedAt: at,
  };
  receptionist().kb.push(row);
  persist();
  return created(row, "Knowledge base entry created");
});

put(`${RBASE}/knowledge-base/:id`, (req) => {
  const b = bodyOf(req);
  const row = receptionist().kb.find((e) => e.id === req.params.id);
  if (!row) return fail(404, "Entry not found");
  const language = b.language !== undefined ? coerceLanguage(b.language) : undefined;
  if (b.language !== undefined && !language) return fail(400, "language must be UZ|EN|JP");
  if (b.title !== undefined) row.title = normalizeText(b.title).slice(0, 255);
  if (b.content !== undefined) row.content = String(b.content ?? "").trim();
  if (b.category !== undefined) row.category = normalizeText(b.category).slice(0, 64);
  if (language) row.language = language;
  if (b.tags !== undefined) row.tags = b.tags ?? null;
  if (b.priority !== undefined) row.priority = clampInt(Number(b.priority), -1000, 1000);
  row.updatedAt = nowIso();
  persist();
  return ok(row, "Knowledge base entry updated");
});

del(`${RBASE}/knowledge-base/:id`, (req) => {
  const r = receptionist();
  const idx = r.kb.findIndex((e) => e.id === req.params.id);
  if (idx === -1) return fail(404, "Entry not found");
  r.kb.splice(idx, 1);
  persist();
  return ok(undefined, "Knowledge base entry deleted");
});

get(`${RBASE}/locations`, (req) => {
  const q = normalizeText(req.query.q);
  const { take, skip } = takeSkip(req.query, 300, 800);
  const rows = receptionist()
    .locations.filter((l) => !q || contains(l.name, q) || contains(l.building, q) || contains(l.description, q))
    .sort((a, b) => a.name.localeCompare(b.name));
  return ok(rows.slice(skip, skip + take), "Locations fetched");
});

post(`${RBASE}/locations`, (req) => {
  const b = bodyOf(req);
  if (!b.name || typeof b.name !== "string") return fail(400, "name is required");
  const r = receptionist();
  const name = normalizeText(b.name).slice(0, 140);
  if (r.locations.some((l) => l.name.toLowerCase() === name.toLowerCase())) {
    return fail(400, "Location name must be unique");
  }
  const at = nowIso();
  const row: RLocation = {
    id: uid(),
    name,
    building: typeof b.building === "string" ? normalizeText(b.building).slice(0, 140) || null : null,
    floor: typeof b.floor === "string" ? normalizeText(b.floor).slice(0, 40) || null : null,
    description: typeof b.description === "string" && b.description.trim() ? b.description.trim() : null,
    createdAt: at,
    updatedAt: at,
  };
  r.locations.push(row);
  persist();
  return created(row, "Location created");
});

put(`${RBASE}/locations/:id`, (req) => {
  const b = bodyOf(req);
  const r = receptionist();
  const row = r.locations.find((l) => l.id === req.params.id);
  if (!row) return fail(404, "Location not found");
  if (b.name !== undefined) {
    const name = normalizeText(b.name).slice(0, 140);
    if (r.locations.some((l) => l.id !== row.id && l.name.toLowerCase() === name.toLowerCase())) {
      return fail(400, "Location name must be unique");
    }
    row.name = name;
  }
  if (b.building !== undefined) row.building = normalizeText(b.building ?? "").slice(0, 140) || null;
  if (b.floor !== undefined) row.floor = normalizeText(b.floor ?? "").slice(0, 40) || null;
  if (b.description !== undefined) {
    row.description = typeof b.description === "string" && b.description.trim() ? b.description.trim() : null;
  }
  row.updatedAt = nowIso();
  persist();
  return ok(row, "Location updated");
});

del(`${RBASE}/locations/:id`, (req) => {
  const r = receptionist();
  const idx = r.locations.findIndex((l) => l.id === req.params.id);
  if (idx === -1) return fail(404, "Location not found");
  const id = r.locations[idx].id;
  r.locations.splice(idx, 1);
  r.directions = r.directions.filter((d) => d.fromLocationId !== id && d.toLocationId !== id);
  persist();
  return ok(undefined, "Location deleted");
});

function validateDirection(
  r: ReturnType<typeof receptionist>,
  fromId: string,
  toId: string,
  selfId: string | null,
): string | null {
  if (!r.locations.some((l) => l.id === fromId) || !r.locations.some((l) => l.id === toId)) {
    return "Invalid location id";
  }
  if (r.directions.some((d) => d.id !== selfId && d.fromLocationId === fromId && d.toLocationId === toId)) {
    return "Direction already exists";
  }
  return null;
}

get(`${RBASE}/directions`, (req) => {
  const from = str(req.query.fromLocationId);
  const to = str(req.query.toLocationId);
  const { take, skip } = takeSkip(req.query, 300, 800);
  const rows = receptionist()
    .directions.filter((d) => (!from || d.fromLocationId === from) && (!to || d.toLocationId === to))
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
    .slice(skip, skip + take)
    .map(directionView);
  return ok(rows, "Directions fetched");
});

post(`${RBASE}/directions`, (req) => {
  const b = bodyOf(req);
  if (!b.fromLocationId || typeof b.fromLocationId !== "string") return fail(400, "fromLocationId is required");
  if (!b.toLocationId || typeof b.toLocationId !== "string") return fail(400, "toLocationId is required");
  if (!b.instructions || typeof b.instructions !== "string") return fail(400, "instructions is required");
  const r = receptionist();
  const err = validateDirection(r, b.fromLocationId, b.toLocationId, null);
  if (err) return fail(400, err);
  const at = nowIso();
  const row: RDirection = {
    id: uid(),
    fromLocationId: b.fromLocationId,
    toLocationId: b.toLocationId,
    instructions: b.instructions.trim(),
    createdAt: at,
    updatedAt: at,
  };
  r.directions.push(row);
  persist();
  return created(directionView(row), "Direction created");
});

put(`${RBASE}/directions/:id`, (req) => {
  const b = bodyOf(req);
  const r = receptionist();
  const row = r.directions.find((d) => d.id === req.params.id);
  if (!row) return fail(404, "Direction not found");
  const fromId = typeof b.fromLocationId === "string" ? b.fromLocationId : row.fromLocationId;
  const toId = typeof b.toLocationId === "string" ? b.toLocationId : row.toLocationId;
  const err = validateDirection(r, fromId, toId, row.id);
  if (err) return fail(400, err);
  row.fromLocationId = fromId;
  row.toLocationId = toId;
  if (b.instructions !== undefined) row.instructions = String(b.instructions ?? "").trim();
  row.updatedAt = nowIso();
  persist();
  return ok(directionView(row), "Direction updated");
});

del(`${RBASE}/directions/:id`, (req) => {
  const r = receptionist();
  const idx = r.directions.findIndex((d) => d.id === req.params.id);
  if (idx === -1) return fail(404, "Direction not found");
  r.directions.splice(idx, 1);
  persist();
  return ok(undefined, "Direction deleted");
});

get(`${RBASE}/avatar`, () => ok(receptionist().avatar, "Avatar fetched"));

patch(`${RBASE}/avatar`, (req) => {
  const b = bodyOf(req);
  const a = receptionist().avatar;

  const language = b.language !== undefined ? coerceLanguage(b.language) : undefined;
  if (b.language !== undefined && !language) return fail(400, "language must be UZ|EN|JP");
  const inputLanguage = b.inputLanguage !== undefined ? coerceLanguage(b.inputLanguage) : undefined;
  if (b.inputLanguage !== undefined && !inputLanguage) return fail(400, "inputLanguage must be UZ|EN|JP");
  const outputLanguage = b.outputLanguage !== undefined ? coerceLanguage(b.outputLanguage) : undefined;
  if (b.outputLanguage !== undefined && !outputLanguage) return fail(400, "outputLanguage must be UZ|EN|JP");
  const personality = b.personality !== undefined ? coercePersonality(b.personality) : undefined;
  if (b.personality !== undefined && !personality) return fail(400, "personality must be FRIENDLY|FORMAL");
  const systemPrompt = coerceStringOrNull(b.systemPrompt);
  if (b.systemPrompt !== undefined && systemPrompt === undefined) return fail(400, "systemPrompt must be a string or null");
  const responseStyle = coerceStringOrNull(b.responseStyle);
  if (b.responseStyle !== undefined && responseStyle === undefined) return fail(400, "responseStyle must be a string or null");
  const maxResponseTokens = coerceNumber(b.maxResponseTokens);
  if (b.maxResponseTokens !== undefined && maxResponseTokens === undefined) return fail(400, "maxResponseTokens must be a number");
  const temperature = coerceNumber(b.temperature);
  if (b.temperature !== undefined && temperature === undefined) return fail(400, "temperature must be a number");
  const autoRefreshKnowledge = coerceBoolean(b.autoRefreshKnowledge);
  if (b.autoRefreshKnowledge !== undefined && autoRefreshKnowledge === undefined) return fail(400, "autoRefreshKnowledge must be a boolean");
  const allowedTopics = coerceStringList(b.allowedTopics);
  if (b.allowedTopics !== undefined && allowedTopics === undefined) return fail(400, "allowedTopics must be a string[], string, or null");
  const blockedTopics = coerceStringList(b.blockedTopics);
  if (b.blockedTopics !== undefined && blockedTopics === undefined) return fail(400, "blockedTopics must be a string[], string, or null");

  if (b.name !== undefined) a.name = normalizeText(b.name).slice(0, 80);
  if (b.modelUrl !== undefined) {
    a.modelUrl = typeof b.modelUrl === "string" && b.modelUrl.trim() ? b.modelUrl.trim().slice(0, 512) : null;
  }
  if (b.voice !== undefined) {
    a.voice = typeof b.voice === "string" && b.voice.trim() ? b.voice.trim().slice(0, 128) : null;
  }
  if (inputLanguage) a.inputLanguage = inputLanguage;
  const out = outputLanguage ?? language;
  if (out) {
    a.outputLanguage = out;
    a.language = out;
  }
  if (personality) a.personality = personality;
  if (systemPrompt !== undefined) {
    a.systemPrompt = systemPrompt && systemPrompt.trim() ? stripDangerous(systemPrompt).trim().slice(0, 12000) : null;
  }
  if (responseStyle !== undefined) {
    a.responseStyle = responseStyle && responseStyle.trim() ? stripDangerous(responseStyle).trim().slice(0, 6000) : null;
  }
  if (maxResponseTokens !== undefined) a.maxResponseTokens = clampInt(maxResponseTokens, 80, 2000);
  if (temperature !== undefined) a.temperature = Math.max(0, Math.min(1, temperature));
  if (autoRefreshKnowledge !== undefined) a.autoRefreshKnowledge = autoRefreshKnowledge;
  const topicList = (v: string[] | null) => {
    const list = (v ?? []).map((x) => normalizeText(x)).filter(Boolean).slice(0, 60);
    return list.length ? list : null;
  };
  if (allowedTopics !== undefined) a.allowedTopics = topicList(allowedTopics);
  if (blockedTopics !== undefined) a.blockedTopics = topicList(blockedTopics);
  a.updatedAt = nowIso();
  persist();
  return ok(a, "Avatar updated");
});

post(`${RBASE}/avatar/model`, (req) => {
  const body: unknown = req.body;
  let fileName: string | null = null;
  if (typeof FormData !== "undefined" && body instanceof FormData) {
    const f = body.get("model");
    if (f && typeof f === "object" && "name" in f) fileName = String((f as File).name);
  } else if (body && typeof body === "object" && "model" in body) {
    const f = (body as { model: unknown }).model;
    if (f && typeof f === "object" && "name" in f) fileName = String((f as { name: unknown }).name);
  }
  if (!fileName) return fail(400, "model file is required");
  const lower = fileName.toLowerCase();
  const ext = lower.endsWith(".glb") ? ".glb" : lower.endsWith(".gltf") ? ".gltf" : "";
  if (!ext) return fail(400, "Only .glb or .gltf files are allowed");
  const a = receptionist().avatar;
  a.modelUrl = `/uploads/receptionist/leia-${Date.now()}-${uid()}${ext}`;
  a.updatedAt = nowIso();
  persist();
  return ok(a, "Model uploaded");
});

get(`${RBASE}/announcements`, (req) => {
  const q = normalizeText(req.query.q);
  const activeOnly = req.query.activeOnly === true || req.query.activeOnly === "true" || req.query.activeOnly === "1";
  const { take, skip } = takeSkip(req.query, 200, 500);
  const rows = receptionist()
    .announcements.filter((a) => (activeOnly ? a.isActive : true))
    .filter((a) => !q || contains(a.title, q) || contains(a.content, q) || contains(a.targetAudience, q))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  return ok(rows.slice(skip, skip + take), "Announcements fetched");
});

post(`${RBASE}/announcements`, (req) => {
  const b = bodyOf(req);
  if (!b.title || typeof b.title !== "string") return fail(400, "title is required");
  if (!b.content || typeof b.content !== "string") return fail(400, "content is required");
  if (!b.targetAudience || typeof b.targetAudience !== "string") return fail(400, "targetAudience is required");
  const lang = b.language === null ? null : coerceLanguage(b.language);
  if (b.language !== undefined && b.language !== null && !lang) return fail(400, "language must be UZ|EN|JP or null");
  const at = nowIso();
  const row: RAnnouncement = {
    id: uid(),
    universityId: null,
    title: normalizeText(b.title).slice(0, 200),
    content: b.content.trim(),
    targetAudience: normalizeText(b.targetAudience).slice(0, 80),
    language: lang ?? null,
    isActive: typeof b.isActive === "boolean" ? b.isActive : true,
    startsAt: toIsoOrNull(b.startsAt),
    endsAt: toIsoOrNull(b.endsAt),
    createdAt: at,
    updatedAt: at,
  };
  receptionist().announcements.push(row);
  persist();
  return created(row, "Announcement created");
});

put(`${RBASE}/announcements/:id`, (req) => {
  const b = bodyOf(req);
  const row = receptionist().announcements.find((a) => a.id === req.params.id);
  if (!row) return fail(404, "Announcement not found");
  const lang = b.language === null ? null : coerceLanguage(b.language);
  if (b.language !== undefined && b.language !== null && !lang) return fail(400, "language must be UZ|EN|JP or null");
  if (b.title !== undefined) row.title = normalizeText(b.title).slice(0, 200);
  if (b.content !== undefined) row.content = String(b.content ?? "").trim();
  if (b.targetAudience !== undefined) row.targetAudience = normalizeText(b.targetAudience).slice(0, 80);
  if (b.language !== undefined) row.language = lang ?? null;
  if (b.isActive !== undefined) row.isActive = Boolean(b.isActive);
  if (b.startsAt !== undefined) row.startsAt = toIsoOrNull(b.startsAt);
  if (b.endsAt !== undefined) row.endsAt = toIsoOrNull(b.endsAt);
  row.updatedAt = nowIso();
  persist();
  return ok(row, "Announcement updated");
});

del(`${RBASE}/announcements/:id`, (req) => {
  const r = receptionist();
  const idx = r.announcements.findIndex((a) => a.id === req.params.id);
  if (idx === -1) return fail(404, "Announcement not found");
  r.announcements.splice(idx, 1);
  persist();
  return ok(undefined, "Announcement deleted");
});
