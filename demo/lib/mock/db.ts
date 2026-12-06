import { addDays, hashRandom, isoDate, daysAgoIso, pick } from "./core";

export type Cohort = {
  id: string;
  code: string;
  sortOrder: number;
  year: number | null;
  createdAt: string;
  updatedAt: string;
};
export type ParentGroup = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
};
export type Group = {
  id: string;
  name: string;
  cohortId: string | null;
  parentGroupId: string | null;
  createdAt: string;
  updatedAt: string;
};
export type StudentStatus = "ACTIVE" | "INACTIVE" | "GRADUATED" | "DROPPED";
export type Student = {
  id: string;
  fullName: string;
  studentNumber: string | null;
  email: string | null;
  phone: string | null;
  note: string | null;
  parentIds: string[] | null;
  status: StudentStatus;
  createdAt: string;
  updatedAt: string;
};
export type StudentGroup = {
  id: string;
  studentId: string;
  groupId: string;
  joinedAt: string | null;
  leftAt: string | null;
  createdAt: string;
};
export type Department = { id: string; name: string };
export type Teacher = {
  id: string;
  fullName: string;
  staffNo: string | null;
  departmentId: string | null;
  email: string | null;
  phone: string | null;
  telegram: string | null;
  note: string | null;
  createdAt: string;
  updatedAt: string;
};
export type Subject = {
  id: string;
  name: string;
  code: string | null;
  weeklyLessons: number;
  totalLessons: number;
  cohortId: string | null;
  parentGroupId: string | null;
  teacherIds: string[];
  createdAt: string;
  updatedAt: string;
};
export type Role = "STUDENT" | "TEACHER" | "STAFF" | "MANAGER" | "ADMIN";
export type User = {
  id: string;
  email: string;
  role: Role;
  lastLoginAt: string | null;
  credentialsSentAt: string | null;
  studentId: string | null;
  teacherId: string | null;
  createdAt: string;
};
export type Room = {
  id: string;
  name: string;
  capacity: number | null;
  createdAt: string;
  updatedAt: string;
};
export type TimeSlot = {
  id: string;
  slotNumber: number;
  startTime: string; // "HH:mm"
  endTime: string; // "HH:mm"
  isBreak: boolean;
};
/** Monthly schedule cell (one lesson on a concrete calendar date). */
export type ScheduleItem = {
  id: string;
  date: string; // YYYY-MM-DD
  timeSlotId: string;
  groupId: string;
  teacherId: string;
  subjectId: string;
  roomId: string | null;
  note: string | null;
  createdAt: string;
};
/** Explicitly saved attendance cell (overrides the generated default). */
export type AttendanceMark = {
  id: string;
  groupId: string;
  subjectId: string;
  studentId: string;
  date: string;
  status: "PRESENT" | "ABSENT" | "LATE" | "EXCUSED" | null;
  updatedAt: string;
};
export type GradeBook = {
  id: string;
  groupId: string;
  subjectId: string;
  assignmentCount: number;
  updatedAt: string;
};
/** Explicitly saved grade cell (overrides the generated default). */
export type GradeMark = {
  id: string;
  groupId: string;
  subjectId: string;
  studentId: string;
  assignmentIndex: number;
  grade: number | null;
  updatedAt: string;
};

export type Db = {
  version: number;
  seededAt: string;
  cohorts: Cohort[];
  parentGroups: ParentGroup[];
  groups: Group[];
  students: Student[];
  studentGroups: StudentGroup[];
  departments: Department[];
  teachers: Teacher[];
  subjects: Subject[];
  users: User[];
  rooms: Room[];
  timeSlots: TimeSlot[];
  schedules: ScheduleItem[];
  attendanceMarks: AttendanceMark[];
  gradeBooks: GradeBook[];
  gradeMarks: GradeMark[];
  /** Feature-specific collections, initialised lazily via `ext()`. */
  ext: Record<string, any>;
};

const STORAGE_KEY = "uniflow-demo-db";
const DB_VERSION = 1;

let db: Db | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

const hasStorage = () =>
  typeof window !== "undefined" && typeof window.localStorage !== "undefined";

export function getDb(): Db {
  if (db) return db;
  if (hasStorage()) {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Db;
        if (parsed?.version === DB_VERSION) {
          parsed.ext ??= {};
          db = parsed;
          return db;
        }
      }
    } catch {
      // corrupted storage: fall through to a fresh seed
    }
  }
  db = seed();
  persist();
  return db;
}

export function persist() {
  if (!hasStorage()) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
    } catch (e) {
      console.warn("[demo-db] failed to persist", e);
    }
  }, 150);
}

export function resetDb() {
  if (hasStorage()) window.localStorage.removeItem(STORAGE_KEY);
  db = seed();
  persist();
}

/** Lazily initialised feature collection stored under `db.ext[key]`. */
export function ext<T>(key: string, init: () => T): T {
  const d = getDb();
  if (d.ext[key] === undefined) {
    d.ext[key] = init();
    persist();
  }
  return d.ext[key] as T;
}

export function setExt<T>(key: string, value: T) {
  getDb().ext[key] = value;
  persist();
}

// ---------------- relations helpers ----------------

export function groupStudentIds(groupId: string): string[] {
  return getDb()
    .studentGroups.filter((sg) => sg.groupId === groupId && !sg.leftAt)
    .map((sg) => sg.studentId);
}

export function studentGroupIds(studentId: string): string[] {
  return getDb()
    .studentGroups.filter((sg) => sg.studentId === studentId && !sg.leftAt)
    .map((sg) => sg.groupId);
}

export function byId<T extends { id: string }>(items: T[], id: unknown): T | undefined {
  return items.find((x) => x.id === id);
}

export function timeSlotLabel(ts: TimeSlot) {
  return `${ts.startTime}-${ts.endTime}`;
}

/**
 * Generated default attendance status for a past lesson day.
 * Saved marks in `attendanceMarks` take precedence.
 */
export function defaultAttendance(
  studentId: string,
  subjectId: string,
  date: string,
): AttendanceMark["status"] {
  if (date > isoDate(new Date())) return null;
  const r = hashRandom(`att:${studentId}:${subjectId}:${date}`);
  const studentBias = hashRandom(`bias:${studentId}`) * 0.12;
  if (r < 0.8 - studentBias) return "PRESENT";
  if (r < 0.88) return "LATE";
  if (r < 0.95) return "ABSENT";
  return "EXCUSED";
}

export function attendanceStatus(
  groupId: string,
  subjectId: string,
  studentId: string,
  date: string,
): AttendanceMark["status"] {
  const mark = getDb().attendanceMarks.find(
    (m) =>
      m.groupId === groupId &&
      m.subjectId === subjectId &&
      m.studentId === studentId &&
      m.date === date,
  );
  if (mark) return mark.status;
  return defaultAttendance(studentId, subjectId, date);
}

export function defaultGrade(
  studentId: string,
  subjectId: string,
  index: number,
): number | null {
  const skill = 3 + hashRandom(`skill:${studentId}`) * 2;
  const noise = (hashRandom(`grade:${studentId}:${subjectId}:${index}`) - 0.5) * 2;
  if (hashRandom(`miss:${studentId}:${subjectId}:${index}`) < 0.04) return null;
  return Math.max(2, Math.min(5, Math.round(skill + noise)));
}

export function gradeValue(
  groupId: string,
  subjectId: string,
  studentId: string,
  index: number,
): number | null {
  const mark = getDb().gradeMarks.find(
    (m) =>
      m.groupId === groupId &&
      m.subjectId === subjectId &&
      m.studentId === studentId &&
      m.assignmentIndex === index,
  );
  if (mark) return mark.grade;
  const book = getDb().gradeBooks.find(
    (b) => b.groupId === groupId && b.subjectId === subjectId,
  );
  if (!book || index >= book.assignmentCount) return null;
  return defaultGrade(studentId, subjectId, index);
}

// ---------------- seed ----------------

const FIRST_M = [
  "Aziz", "Jasur", "Bekzod", "Sardor", "Otabek", "Javohir", "Shoxrux", "Doniyor",
  "Sherzod", "Ulug'bek", "Akmal", "Islom", "Abdulloh", "Muhammadali", "Bobur",
  "Temur", "Asadbek", "Firdavs", "Nodir", "Ravshan", "Jamshid", "Kamron", "Eldor",
];
const FIRST_F = [
  "Madina", "Dilnoza", "Sevara", "Nilufar", "Malika", "Shahzoda", "Gulnoza",
  "Zarina", "Kamola", "Mohinur", "Feruza", "Mubina", "Diyora", "Sabina", "Laylo",
  "Munisa", "Nigora", "Ozoda", "Robiya", "Charos",
];
const LAST = [
  "Karimov", "Rahimov", "Tursunov", "Aliyev", "Yusupov", "Abdullayev", "Nazarov",
  "Ergashev", "Sobirov", "Qodirov", "Mirzayev", "Xolmatov", "Hamidov", "Ismoilov",
  "Saidov", "Normatov", "Rustamov", "Usmonov", "Jo'rayev", "Fayzullayev",
  "To'xtayev", "Islomov", "Zokirov", "Ahmedov",
];

function femaleLast(last: string) {
  return last.endsWith("ov") || last.endsWith("ev") ? `${last}a` : last;
}

function translit(s: string) {
  return s.toLowerCase().replace(/[^a-z]/g, "");
}

export function seed(): Db {
  const now = new Date();
  const created = daysAgoIso(200);
  let n = 0;
  const id = (prefix: string) => `${prefix}-${(++n).toString(36).padStart(5, "0")}`;

  const cohorts: Cohort[] = [2022, 2023, 2024, 2025].map((year, i) => ({
    id: id("coh"),
    code: String(year).slice(2),
    sortOrder: (i + 2) * 10,
    year,
    createdAt: created,
    updatedAt: created,
  }));
  const cohortByYy = new Map(cohorts.map((c) => [c.code, c] as const));

  const DEPARTMENTS = [
    "IT",
    "Japanese",
    "Partner University",
    "Employability/Cowork",
    "Language University",
  ] as const;
  type DeptName = (typeof DEPARTMENTS)[number];
  const parentGroups: ParentGroup[] = DEPARTMENTS.map((name) => ({
    id: id("pg"),
    name,
    createdAt: created,
    updatedAt: created,
  }));
  const deptId = (name: DeptName) => parentGroups.find((p) => p.name === name)!.id;

  const groupDefs: Array<[string, DeptName, string]> = [
    ["22A", "IT", "22"], ["22B", "IT", "22"],
    ["23A", "IT", "23"], ["23B", "IT", "23"],
    ["24A", "IT", "24"], ["24B", "IT", "24"],
    ["25A", "IT", "25"], ["25B", "IT", "25"],
    ["N2A", "Japanese", "22"], ["N3A", "Japanese", "23"],
    ["N4A", "Japanese", "24"], ["N5A", "Japanese", "25"],
    ["Sanno A", "Partner University", "23"], ["Okayama A", "Partner University", "24"],
    ["Employability 23", "Employability/Cowork", "23"],
    ["Employability 24", "Employability/Cowork", "24"],
    ["UZBEK TILI A", "Language University", "25"],
  ];
  const groups: Group[] = groupDefs.map(([name, dept, yy]) => ({
    id: id("grp"),
    name,
    cohortId: cohortByYy.get(yy)!.id,
    parentGroupId: deptId(dept),
    createdAt: created,
    updatedAt: created,
  }));

  const departments: Department[] = [
    "Computer Science",
    "Japanese Language",
    "Languages & Humanities",
    "Career Center",
  ].map((name) => ({ id: id("dep"), name }));

  const teacherDefs: Array<[string, number]> = [
    ["Alisher Usmonov", 0], ["Nodira Karimova", 0], ["Rustam Xasanov", 0],
    ["Dilshod Ergashev", 0], ["Bahodir Toshmatov", 0], ["Murod Ismoilov", 0],
    ["Gulchehra Saidova", 2], ["Farhod Mirzayev", 2], ["Yuki Tanaka", 1],
    ["Kenji Watanabe", 1], ["Aiko Suzuki", 1], ["Emily Johnson", 2],
    ["Zuhra Abdullayeva", 2], ["Anvar Qodirov", 3], ["Lola Nazarova", 3],
    ["Sanjar Yusupov", 2],
  ];
  const teachers: Teacher[] = teacherDefs.map(([fullName, dep], i) => {
    const [f, l] = fullName.split(" ");
    return {
      id: id("tch"),
      fullName,
      staffNo: `T-${String(1001 + i)}`,
      departmentId: departments[dep].id,
      email: `${translit(f)}.${translit(l)}@uniflow.uz`,
      phone: `+998 9${i % 10} ${String(100 + i * 37).slice(-3)} ${String(10 + i * 3).padStart(2, "0")} ${String(20 + i * 5).slice(-2)}`,
      telegram: `@${translit(f)}_${translit(l).slice(0, 4)}`,
      note: null,
      createdAt: created,
      updatedAt: created,
    };
  });

  // name, code, department, cohort (null = shared), teacher indexes, weekly lessons
  const curriculum: Array<[string, string, DeptName, string | null, number[], number]> = [
    ["Introduction to Programming", "IT-PRG", "IT", "25", [0, 1], 4],
    ["Data Structures", "IT-DS", "IT", "25", [2, 0], 4],
    ["Mathematics for IT", "IT-MATH", "IT", "25", [6, 7], 3],
    ["Algorithms", "IT-ALG", "IT", "24", [2, 3], 4],
    ["Databases", "IT-DB", "IT", "24", [3, 5], 3],
    ["Web Development", "IT-WEB", "IT", "24", [4, 1], 3],
    ["Backend Engineering", "IT-BE", "IT", "23", [5, 4], 4],
    ["Frontend Engineering", "IT-FE", "IT", "23", [1, 4], 3],
    ["Software Engineering", "IT-SE", "IT", "23", [5, 2], 3],
    ["DevOps Basics", "IT-DEVOPS", "IT", "22", [4, 3], 3],
    ["Machine Learning", "IT-ML", "IT", "22", [2, 3], 4],
    ["Cloud Computing", "IT-CLOUD", "IT", "22", [5, 0], 3],
    ["Japanese Grammar", "JP-G", "Japanese", null, [8, 9, 10], 4],
    ["Kanji", "JP-KAN", "Japanese", null, [9, 10], 3],
    ["Japanese Conversation", "JP-CONV", "Japanese", null, [10, 8], 3],
    ["JLPT Prep", "JP-JLPT", "Japanese", null, [8, 9], 4],
    ["Employability Skills", "EMP-SK", "Employability/Cowork", null, [13, 14], 3],
    ["Career Coaching", "EMP-CC", "Employability/Cowork", null, [14, 13], 2],
    ["Academic Writing", "UNI-AW", "Partner University", null, [11, 15], 3],
    ["Presentation Skills", "UNI-PS", "Partner University", null, [15, 7], 2],
    ["Critical Thinking", "UNI-CT", "Partner University", null, [7, 6], 2],
    ["English", "LANG-EN", "Language University", null, [11, 12], 4],
    ["Uzbek Language", "LANG-UZ", "Language University", null, [12, 15], 4],
    ["History", "UNI-HIS", "Language University", null, [15, 7], 3],
  ];
  const subjects: Subject[] = curriculum.map(([name, code, dept, yy, tIdx, weekly]) => ({
    id: id("sub"),
    name,
    code,
    weeklyLessons: weekly,
    totalLessons: weekly * 16,
    cohortId: yy ? cohortByYy.get(yy)!.id : null,
    parentGroupId: deptId(dept),
    teacherIds: tIdx.map((t) => teachers[t].id),
    createdAt: created,
    updatedAt: created,
  }));
  const subjectByCode = (code: string) => subjects.find((s) => s.code === code)!;

  const students: Student[] = [];
  const studentGroups: StudentGroup[] = [];
  let studentSeq = 0;
  for (const g of groups) {
    const cohort = cohorts.find((c) => c.id === g.cohortId)!;
    const size = 12 + Math.floor(hashRandom(`size:${g.name}`) * 7);
    for (let k = 0; k < size; k++) {
      studentSeq++;
      const key = `${g.name}:${k}`;
      const female = hashRandom(`sex:${key}`) < 0.45;
      const first = female ? pick(FIRST_F, `f:${key}`) : pick(FIRST_M, `m:${key}`);
      const lastBase = pick(LAST, `l:${key}`);
      const last = female ? femaleLast(lastBase) : lastBase;
      const statusRoll = hashRandom(`st:${key}`);
      const status: StudentStatus =
        statusRoll < 0.92 ? "ACTIVE" : statusRoll < 0.97 ? "INACTIVE" : "DROPPED";
      const sid = id("stu");
      const number = `${cohort.year}${String(studentSeq).padStart(4, "0")}`;
      students.push({
        id: sid,
        fullName: `${last} ${first}`,
        studentNumber: number,
        email: `${translit(first)}.${translit(lastBase)}${studentSeq}@student.uniflow.uz`,
        phone: `+998 9${studentSeq % 10} ${String(200 + ((studentSeq * 53) % 800)).padStart(3, "0")} ${String((studentSeq * 7) % 100).padStart(2, "0")} ${String((studentSeq * 13) % 100).padStart(2, "0")}`,
        note: null,
        parentIds: null,
        status,
        createdAt: created,
        updatedAt: created,
      });
      studentGroups.push({
        id: id("sg"),
        studentId: sid,
        groupId: g.id,
        joinedAt: `${cohort.year}-09-01`,
        leftAt: null,
        createdAt: created,
      });
    }
  }

  const users: User[] = [
    {
      id: "usr-admin",
      email: "admin@uniflow.uz",
      role: "ADMIN",
      lastLoginAt: now.toISOString(),
      credentialsSentAt: null,
      studentId: null,
      teacherId: null,
      createdAt: created,
    },
  ];
  students.forEach((s, i) => {
    const roll = hashRandom(`login:${s.id}`);
    users.push({
      id: id("usr"),
      email: s.email!,
      role: "STUDENT",
      lastLoginAt: roll < 0.75 ? daysAgoIso(Math.floor(roll * 40), 8 + (i % 10)) : null,
      credentialsSentAt: daysAgoIso(90),
      studentId: s.id,
      teacherId: null,
      createdAt: created,
    });
  });
  teachers.forEach((t, i) => {
    const roll = hashRandom(`login:${t.id}`);
    users.push({
      id: id("usr"),
      email: t.email!,
      role: "TEACHER",
      lastLoginAt: roll < 0.85 ? daysAgoIso(Math.floor(roll * 10), 9 + (i % 8)) : null,
      credentialsSentAt: daysAgoIso(120),
      studentId: null,
      teacherId: t.id,
      createdAt: created,
    });
  });
  users.push(
    {
      id: id("usr"),
      email: "manager@uniflow.uz",
      role: "MANAGER",
      lastLoginAt: daysAgoIso(1),
      credentialsSentAt: daysAgoIso(150),
      studentId: null,
      teacherId: null,
      createdAt: created,
    },
    {
      id: id("usr"),
      email: "staff@uniflow.uz",
      role: "STAFF",
      lastLoginAt: daysAgoIso(3),
      credentialsSentAt: daysAgoIso(150),
      studentId: null,
      teacherId: null,
      createdAt: created,
    },
  );

  const rooms: Room[] = [
    ["A-101", 40], ["A-102", 40], ["A-201", 30], ["A-202", 30], ["B-101", 60],
    ["B-201", 25], ["B-202", 25], ["Lab-1", 24], ["Lab-2", 24], ["Aula", 150],
  ].map(([name, capacity]) => ({
    id: id("room"),
    name: name as string,
    capacity: capacity as number,
    createdAt: created,
    updatedAt: created,
  }));

  const timeSlots: TimeSlot[] = [
    ["09:00", "10:15"], ["10:25", "11:40"], ["11:50", "13:05"],
    ["13:50", "15:05"], ["15:15", "16:30"], ["16:40", "17:55"],
  ].map(([startTime, endTime], i) => ({
    id: id("ts"),
    slotNumber: i + 1,
    startTime,
    endTime,
    isBreak: false,
  }));

  // ---- Monthly schedule: previous, current and next month ----
  const schedules: ScheduleItem[] = [];
  const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const end = new Date(now.getFullYear(), now.getMonth() + 2, 0);
  const groupSubjects = new Map<string, Subject[]>();
  for (const g of groups) {
    const dept = parentGroups.find((p) => p.id === g.parentGroupId)?.name;
    const own = subjects.filter(
      (s) =>
        s.parentGroupId === g.parentGroupId &&
        (s.cohortId === null || s.cohortId === g.cohortId),
    );
    if (dept === "IT") own.push(subjectByCode("JP-G"), subjectByCode("LANG-EN"));
    groupSubjects.set(g.id, own);
  }
  // fixed teacher per (group, subject)
  const teacherFor = (g: Group, s: Subject) =>
    s.teacherIds[Math.floor(hashRandom(`tf:${g.id}:${s.id}`) * s.teacherIds.length)];
  const roomFor = (g: Group, s: Subject, day: string, slot: number) =>
    rooms[Math.floor(hashRandom(`rm:${g.id}:${s.id}:${day}:${slot}`) * 9)];

  for (let d = new Date(start); d <= end; d = addDays(d, 1)) {
    const wd = d.getDay();
    if (wd === 0 || wd === 6) continue;
    const day = isoDate(d);
    const busyTeacher = new Set<string>();
    const busyRoom = new Set<string>();
    groups.forEach((g, gi) => {
      const subs = groupSubjects.get(g.id) ?? [];
      if (!subs.length) return;
      // 3 lessons per day, morning or afternoon shift by group
      const shift = gi % 2 === 0 ? [0, 1, 2] : [3, 4, 5];
      shift.forEach((slotIdx, li) => {
        const offset = (wd + li + gi) % subs.length;
        for (let attempt = 0; attempt < subs.length; attempt++) {
          const s = subs[(offset + attempt) % subs.length];
          let teacherId = teacherFor(g, s);
          const slotKey = (x: string) => `${x}:${slotIdx}`;
          if (busyTeacher.has(slotKey(teacherId))) {
            const alt = s.teacherIds.find((t) => !busyTeacher.has(slotKey(t)));
            if (!alt) continue;
            teacherId = alt;
          }
          let room = roomFor(g, s, day, slotIdx);
          for (let r = 0; busyRoom.has(slotKey(room.id)) && r < rooms.length; r++) {
            room = rooms[(rooms.indexOf(room) + 1) % rooms.length];
          }
          busyTeacher.add(slotKey(teacherId));
          busyRoom.add(slotKey(room.id));
          schedules.push({
            id: id("sch"),
            date: day,
            timeSlotId: timeSlots[slotIdx].id,
            groupId: g.id,
            teacherId,
            subjectId: s.id,
            roomId: room.id,
            note: null,
            createdAt: created,
          });
          break;
        }
      });
    });
  }

  const gradeBooks: GradeBook[] = [];
  for (const g of groups) {
    for (const s of groupSubjects.get(g.id) ?? []) {
      gradeBooks.push({
        id: id("gb"),
        groupId: g.id,
        subjectId: s.id,
        assignmentCount: 4 + Math.floor(hashRandom(`ac:${g.id}:${s.id}`) * 4),
        updatedAt: daysAgoIso(5),
      });
    }
  }

  return {
    version: DB_VERSION,
    seededAt: now.toISOString(),
    cohorts,
    parentGroups,
    groups,
    students,
    studentGroups,
    departments,
    teachers,
    subjects,
    users,
    rooms,
    timeSlots,
    schedules,
    attendanceMarks: [],
    gradeBooks,
    gradeMarks: [],
    ext: {},
  };
}
