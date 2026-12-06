import {
  created,
  del,
  fail,
  get,
  hashRandom,
  HttpError,
  isoDate,
  matchesAny,
  nowIso,
  num,
  ok,
  pageOf,
  patch,
  post,
  put,
  raw,
  requireFound,
  uid,
  type MockRequest,
} from "../core";
import {
  byId,
  ext,
  getDb,
  persist,
  type Cohort,
  type Department,
  type Group,
  type ParentGroup,
  type Role,
  type Room,
  type Student,
  type StudentStatus,
  type Subject,
  type Teacher,
  type User,
} from "../db";

type Body = Record<string, any>;

const ADMIN_PREFIX = "/api/admin";

const DEFAULT_PERMISSIONS = [
  "VIEW_STUDENTS",
  "EDIT_STUDENTS",
  "VIEW_TEACHERS",
  "EDIT_TEACHERS",
  "MANAGE_SCHEDULE",
  "ACCESS_AI_SETTINGS",
  "VIEW_ATTENDANCE",
  "EDIT_ATTENDANCE",
  "VIEW_GRADES",
  "EDIT_GRADES",
];

const EDITABLE_ROLES = ["TEACHER", "STAFF", "MANAGER"] as const;
type EditableRole = (typeof EDITABLE_ROLES)[number];

const DEFAULT_ROLE_PERMISSIONS: Record<EditableRole, string[]> = {
  TEACHER: [
    "VIEW_STUDENTS",
    "MANAGE_SCHEDULE",
    "VIEW_ATTENDANCE",
    "EDIT_ATTENDANCE",
    "VIEW_GRADES",
    "EDIT_GRADES",
  ],
  MANAGER: [
    "VIEW_STUDENTS",
    "EDIT_STUDENTS",
    "VIEW_TEACHERS",
    "EDIT_TEACHERS",
    "MANAGE_SCHEDULE",
    "VIEW_ATTENDANCE",
    "EDIT_ATTENDANCE",
    "VIEW_GRADES",
    "EDIT_GRADES",
  ],
  STAFF: ["VIEW_STUDENTS", "VIEW_TEACHERS", "VIEW_ATTENDANCE", "VIEW_GRADES"],
};

const ALL_ROLES: Role[] = ["STUDENT", "TEACHER", "STAFF", "MANAGER", "ADMIN"];
const STUDENT_STATUSES: StudentStatus[] = ["ACTIVE", "INACTIVE", "GRADUATED", "DROPPED"];
const PURGE_CONFIRM_TEXT = "DELETE_ALL_NON_ADMIN_DATA";

type AccessControlState = {
  permissions: string[];
  rolePermissions: Record<string, string[]>;
};

function accessControl(): AccessControlState {
  return ext<AccessControlState>("accessControl", () => ({
    permissions: [...DEFAULT_PERMISSIONS],
    rolePermissions: {
      TEACHER: [...DEFAULT_ROLE_PERMISSIONS.TEACHER],
      STAFF: [...DEFAULT_ROLE_PERMISSIONS.STAFF],
      MANAGER: [...DEFAULT_ROLE_PERMISSIONS.MANAGER],
    },
  }));
}

// ---------------- generic helpers ----------------

function bodyOf(req: MockRequest): Body {
  return req.body && typeof req.body === "object" ? (req.body as Body) : {};
}

function str(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const s = String(value).trim();
  return s.length ? s : null;
}

function nullableId(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function sameText(a: unknown, b: unknown): boolean {
  return String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();
}

function byName<T extends { name: string }>(a: T, b: T) {
  return a.name.localeCompare(b.name);
}

function newestFirst<T extends { createdAt: string }>(a: T, b: T) {
  return b.createdAt.localeCompare(a.createdAt);
}

function generatePassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  let out = "";
  for (let i = 0; i < 10; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function parseStatus(value: unknown): StudentStatus | undefined {
  if (typeof value !== "string") return undefined;
  const v = value.toUpperCase() as StudentStatus;
  return STUDENT_STATUSES.includes(v) ? v : undefined;
}

function parseCapacity(value: unknown): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) {
    throw new HttpError(400, "capacity must be a non-negative number or null");
  }
  return Math.floor(n);
}

function emailTaken(email: string, exceptUserId?: string | null): boolean {
  return getDb().users.some(
    (u) => sameText(u.email, email) && u.id !== exceptUserId,
  );
}

function userForStudent(studentId: string): User | undefined {
  return getDb().users.find((u) => u.studentId === studentId);
}

function userForTeacher(teacherId: string): User | undefined {
  return getDb().users.find((u) => u.teacherId === teacherId);
}

function userSummary(u: User | undefined) {
  return u
    ? { email: u.email, lastLoginAt: u.lastLoginAt, credentialsSentAt: u.credentialsSentAt }
    : null;
}

function isoToday(): string {
  return isoDate(new Date());
}

// ---------------- DTO builders ----------------

function activeMemberships(studentId: string) {
  return getDb()
    .studentGroups.filter((sg) => sg.studentId === studentId && !sg.leftAt)
    .sort(
      (a, b) =>
        String(b.joinedAt ?? "").localeCompare(String(a.joinedAt ?? "")) ||
        b.createdAt.localeCompare(a.createdAt),
    );
}

function currentGroup(studentId: string): Group | null {
  const db = getDb();
  for (const sg of activeMemberships(studentId)) {
    const g = byId(db.groups, sg.groupId);
    if (g) return g;
  }
  return null;
}

function activeStudentCount(groupId: string): number {
  const db = getDb();
  const ids = new Set(
    db.studentGroups
      .filter((sg) => sg.groupId === groupId && !sg.leftAt)
      .map((sg) => sg.studentId),
  );
  return db.students.filter((s) => ids.has(s.id)).length;
}

function studentDto(s: Student) {
  const db = getDb();
  const group = currentGroup(s.id);
  const cohort = group?.cohortId ? byId(db.cohorts, group.cohortId) : undefined;
  return {
    ...s,
    parentIds: s.parentIds ?? [],
    studentNo: s.studentNumber,
    groupId: group?.id ?? null,
    groupIds: activeMemberships(s.id).map((sg) => sg.groupId),
    cohort: cohort?.code ?? null,
    group,
    user: userSummary(userForStudent(s.id)),
  };
}

function teacherSubjects(teacherId: string) {
  return getDb()
    .subjects.filter((s) => s.teacherIds.includes(teacherId))
    .map((s) => ({ id: s.id, name: s.name }));
}

function teacherDto(t: Teacher) {
  const db = getDb();
  const department: Department | null = t.departmentId
    ? (byId(db.departments, t.departmentId) ?? null)
    : null;
  return {
    ...t,
    sheetCreatedAt: null,
    sheetUpdatedAt: null,
    department,
    subjects: teacherSubjects(t.id),
    user: userSummary(userForTeacher(t.id)),
  };
}

function subjectDto(s: Subject) {
  const db = getDb();
  const teachers = s.teacherIds
    .map((id) => byId(db.teachers, id))
    .filter((t): t is Teacher => !!t);
  return {
    ...s,
    teacherIds: teachers.map((t) => t.id),
    cohort: s.cohortId ? (byId(db.cohorts, s.cohortId) ?? null) : null,
    parentGroup: s.parentGroupId ? (byId(db.parentGroups, s.parentGroupId) ?? null) : null,
    teachers: teachers.map((t) => ({ id: t.id, fullName: t.fullName })),
    _count: {
      teachers: teachers.length,
      lessons: db.schedules.filter((x) => x.subjectId === s.id).length,
    },
  };
}

function groupDto(g: Group) {
  const db = getDb();
  const pg = g.parentGroupId ? byId(db.parentGroups, g.parentGroupId) : undefined;
  const cohort = g.cohortId ? byId(db.cohorts, g.cohortId) : undefined;
  const count = activeStudentCount(g.id);
  return {
    ...g,
    parentGroup: pg ? { id: pg.id, name: pg.name } : null,
    cohort: cohort ? { id: cohort.id, code: cohort.code, sortOrder: cohort.sortOrder } : null,
    _count: { studentGroups: count, students: count },
  };
}

function groupDetailDto(g: Group) {
  const db = getDb();
  const students = db.studentGroups
    .filter((sg) => sg.groupId === g.id && !sg.leftAt)
    .sort(
      (a, b) =>
        String(b.joinedAt ?? "").localeCompare(String(a.joinedAt ?? "")) ||
        b.createdAt.localeCompare(a.createdAt),
    )
    .map((sg) => byId(db.students, sg.studentId))
    .filter((s): s is Student => !!s)
    .slice(0, 5);
  return { ...groupDto(g), students };
}

function cohortDto(c: Cohort) {
  return {
    ...c,
    _count: { groups: getDb().groups.filter((g) => g.cohortId === c.id).length },
  };
}

function cohortDetailDto(c: Cohort) {
  const db = getDb();
  const groups = db.groups
    .filter((g) => g.cohortId === c.id)
    .sort(byName)
    .map((g) => {
      const pg = g.parentGroupId ? byId(db.parentGroups, g.parentGroupId) : undefined;
      return {
        id: g.id,
        name: g.name,
        parentGroup: pg ? { id: pg.id, name: pg.name } : null,
      };
    });
  return { ...cohortDto(c), groups };
}

function parentGroupDto(p: ParentGroup) {
  return {
    ...p,
    _count: { groups: getDb().groups.filter((g) => g.parentGroupId === p.id).length },
  };
}

function parentGroupDetailDto(p: ParentGroup) {
  const groups = getDb()
    .groups.filter((g) => g.parentGroupId === p.id)
    .sort(byName)
    .map((g) => ({ id: g.id, name: g.name }));
  return { ...parentGroupDto(p), groups };
}

// ---------------- auth ----------------

function adminUserPayload(email: string) {
  return {
    id: "usr-admin",
    email,
    role: "ADMIN" as const,
    fullName: "Demo Admin",
    permissions: [...accessControl().permissions].sort(),
  };
}

function touchAdminLogin() {
  const admin = getDb().users.find((u) => u.id === "usr-admin");
  if (admin) {
    admin.lastLoginAt = nowIso();
    persist();
  }
}

post("/api/auth/login", (req) => {
  const b = bodyOf(req);
  const email = str(b.email);
  if (!email || !str(b.password)) return fail(400, "Email and password are required");
  touchAdminLogin();
  return ok({ token: "demo-token", user: adminUserPayload(email) }, "Login successful");
});

post("/api/auth/signup", (req) => {
  const email = str(bodyOf(req).email) ?? "admin@uniflow.uz";
  touchAdminLogin();
  return ok({ token: "demo-token", user: adminUserPayload(email) }, "Signup successful");
});

get(`${ADMIN_PREFIX}/verify`, () => {
  const admin = getDb().users.find((u) => u.id === "usr-admin");
  return raw({
    success: true,
    data: {
      user: {
        ...adminUserPayload(admin?.email ?? "admin@uniflow.uz"),
        studentId: null,
        teacherId: null,
      },
    },
  });
});

// ---------------- stats ----------------

function loginStatus(role: Role) {
  const users = getDb().users.filter((u) => u.role === role);
  const loggedIn = users.filter((u) => !!u.lastLoginAt).length;
  const missingProfileLink =
    role === "STUDENT"
      ? users.filter((u) => !u.studentId).length
      : role === "TEACHER"
        ? users.filter((u) => !u.teacherId).length
        : 0;
  const crossLinked =
    role === "STUDENT"
      ? users.filter((u) => !!u.teacherId).length
      : role === "TEACHER"
        ? users.filter((u) => !!u.studentId).length
        : 0;
  return {
    role,
    totalAccounts: users.length,
    loggedIn,
    neverLoggedIn: users.length - loggedIn,
    integrity: { missingProfileLink, crossLinked },
  };
}

function emptyRoleRecord(): Record<Role, number> {
  return { STUDENT: 0, TEACHER: 0, STAFF: 0, MANAGER: 0, ADMIN: 0 };
}

get(`${ADMIN_PREFIX}/stats/summary`, () => {
  const db = getDb();
  const perRole = ALL_ROLES.map(loginStatus);
  const byRole = emptyRoleRecord();
  const loggedInByRole = emptyRoleRecord();
  const neverLoggedInByRole = emptyRoleRecord();
  for (const r of perRole) {
    byRole[r.role] = r.totalAccounts;
    loggedInByRole[r.role] = r.loggedIn;
    neverLoggedInByRole[r.role] = r.neverLoggedIn;
  }
  const student = perRole.find((r) => r.role === "STUDENT")!;
  const teacher = perRole.find((r) => r.role === "TEACHER")!;
  const activeSince = Date.now() - 30 * 86_400_000;
  const today = isoToday();

  return ok(
    {
      accounts: { total: db.users.length, byRole, loggedInByRole, neverLoggedInByRole },
      integrity: {
        studentAccountsMissingStudentId: student.integrity.missingProfileLink,
        teacherAccountsMissingTeacherId: teacher.integrity.missingProfileLink,
        studentAccountsWithTeacherId: student.integrity.crossLinked,
        teacherAccountsWithStudentId: teacher.integrity.crossLinked,
      },
      entities: {
        students: db.students.length,
        teachers: db.teachers.length,
        groups: db.groups.length,
        cohorts: db.cohorts.length,
        subjects: db.subjects.length,
        rooms: db.rooms.length,
        timeSlots: db.timeSlots.length,
        lessons: db.schedules.filter((s) => s.date <= today).length,
        schedules: db.schedules.length,
      },
      users: {
        total: db.users.length,
        active30d: db.users.filter(
          (u) => u.lastLoginAt && Date.parse(u.lastLoginAt) >= activeSince,
        ).length,
        everLoggedIn: perRole.reduce((acc, r) => acc + r.loggedIn, 0),
        neverLoggedIn: perRole.reduce((acc, r) => acc + r.neverLoggedIn, 0),
      },
    },
    "OK",
  );
});

get(`${ADMIN_PREFIX}/stats/user-activity`, (req) => {
  const range: "7d" | "30d" | "90d" =
    req.query.range === "7d" || req.query.range === "90d" ? req.query.range : "30d";
  const days = range === "7d" ? 7 : range === "90d" ? 90 : 30;
  const users = getDb().users;
  const totalUsers = users.length;
  const windowStart = Date.now() - days * 86_400_000;
  const activeNow = users.filter(
    (u) => u.lastLoginAt && Date.parse(u.lastLoginAt) >= windowStart,
  ).length;

  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const series: Array<{ date: string; active: number; inactive: number }> = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = new Date(todayUtc - i * 86_400_000);
    const date = day.toISOString().slice(0, 10);
    const dow = day.getUTCDay();
    const weekday = dow === 0 ? 0.42 : dow === 6 ? 0.58 : 1;
    const trend = 0.78 + 0.22 * ((days - 1 - i) / Math.max(1, days - 1));
    const wave = 1 + 0.06 * Math.sin((day.getTime() / 86_400_000) * 0.45);
    const noise = 0.88 + 0.24 * hashRandom(`activity:${date}`);
    const active = Math.min(
      totalUsers,
      Math.max(0, Math.round(activeNow * weekday * trend * wave * noise)),
    );
    series.push({ date, active, inactive: Math.max(0, totalUsers - active) });
  }

  return ok(
    {
      range,
      totalUsers,
      activeNow,
      inactiveNow: Math.max(0, totalUsers - activeNow),
      series,
    },
    "OK",
  );
});

get(`${ADMIN_PREFIX}/stats/login-status`, (req) => {
  const role = String(req.query.role ?? "") as Role;
  if (!ALL_ROLES.includes(role)) {
    return fail(400, "role must be one of: STUDENT, TEACHER, STAFF, MANAGER, ADMIN");
  }
  return ok(loginStatus(role), "OK");
});

// ---------------- access control ----------------

get(`${ADMIN_PREFIX}/access-control`, () => {
  const ac = accessControl();
  const rolePermissions: Record<string, string[]> = {};
  for (const r of EDITABLE_ROLES) {
    rolePermissions[r] = Array.from(new Set(ac.rolePermissions[r] ?? [])).sort();
  }
  return ok(
    {
      roles: [...EDITABLE_ROLES],
      permissions: [...ac.permissions].sort(),
      rolePermissions,
    },
    "OK",
  );
});

patch(`${ADMIN_PREFIX}/access-control/toggle`, (req) => {
  const b = bodyOf(req);
  const role = b.role as EditableRole;
  if (!EDITABLE_ROLES.includes(role)) {
    return fail(400, "role must be one of: TEACHER, STAFF, MANAGER");
  }
  const permission = str(b.permission);
  if (!permission) return fail(400, "permission is required");
  const enabled = Boolean(b.enabled);

  const ac = accessControl();
  if (!ac.permissions.includes(permission)) ac.permissions.push(permission);
  const current = new Set(ac.rolePermissions[role] ?? []);
  if (enabled) current.add(permission);
  else current.delete(permission);
  ac.rolePermissions[role] = Array.from(current).sort();
  persist();

  return ok({ role, permissions: ac.rolePermissions[role] }, "OK");
});

// ---------------- students ----------------

function resolveGroupId(value: unknown, groupName?: unknown): string | null {
  const db = getDb();
  const id = nullableId(value);
  if (id) {
    if (!byId(db.groups, id)) throw new HttpError(400, "Group not found for provided groupId");
    return id;
  }
  const name = str(groupName);
  if (name) {
    const g = db.groups.find((x) => sameText(x.name, name));
    if (!g) throw new HttpError(400, "Group not found for provided groupId");
    return g.id;
  }
  return null;
}

function desiredGroupIds(b: Body): string[] | undefined {
  if (Array.isArray(b.groupIds)) {
    return Array.from(
      new Set(
        b.groupIds
          .map((x: unknown) => resolveGroupId(x))
          .filter((x: string | null): x is string => !!x),
      ),
    );
  }
  if (b.groupId !== undefined) {
    const id = resolveGroupId(b.groupId);
    return id ? [id] : [];
  }
  if (b.group !== undefined && typeof b.group === "string") {
    const id = resolveGroupId(null, b.group);
    return id ? [id] : [];
  }
  return undefined;
}

function syncStudentGroups(studentId: string, groupIds: string[]) {
  const db = getDb();
  const today = isoToday();
  const wanted = new Set(groupIds);
  for (const sg of db.studentGroups) {
    if (sg.studentId === studentId && !sg.leftAt && !wanted.has(sg.groupId)) {
      sg.leftAt = today;
    }
  }
  for (const groupId of groupIds) {
    const existing = db.studentGroups.find(
      (sg) => sg.studentId === studentId && sg.groupId === groupId,
    );
    if (existing) {
      if (existing.leftAt) {
        existing.leftAt = null;
        existing.joinedAt = today;
      }
    } else {
      db.studentGroups.push({
        id: uid(),
        studentId,
        groupId,
        joinedAt: today,
        leftAt: null,
        createdAt: nowIso(),
      });
    }
  }
}

function assertStudentNumberFree(studentNumber: string | null, exceptId?: string) {
  if (!studentNumber) return;
  const clash = getDb().students.some(
    (s) => s.id !== exceptId && sameText(s.studentNumber, studentNumber),
  );
  if (clash) throw new HttpError(409, "Student with this student number already exists");
}

get(`${ADMIN_PREFIX}/students`, (req) => {
  const db = getDb();
  const groupId = str(req.query.groupId);
  const memberIds = groupId
    ? new Set(
        db.studentGroups
          .filter((sg) => sg.groupId === groupId && !sg.leftAt)
          .map((sg) => sg.studentId),
      )
    : null;
  const rows = db.students
    .filter((s) => matchesAny([s.fullName, s.studentNumber, s.email], req.query.q))
    .filter((s) => !memberIds || memberIds.has(s.id))
    .sort(newestFirst);
  return ok(pageOf(rows, req.query, 50).items.map(studentDto), "Students fetched");
});

get(`${ADMIN_PREFIX}/students/:id`, (req) => {
  const s = byId(getDb().students, req.params.id);
  if (!s) return fail(404, "Student not found");
  return ok(studentDto(s), "Student fetched");
});

post(`${ADMIN_PREFIX}/students`, (req) => {
  const db = getDb();
  const b = bodyOf(req);
  const fullName = str(b.fullName);
  const email = str(b.email);
  if (!fullName) return fail(400, "fullName is required");
  if (!email) return fail(400, "email is required");
  const groupIds = desiredGroupIds(b) ?? [];
  if (!groupIds.length) return fail(400, "groupId (group selection) is required");
  if (emailTaken(email)) return fail(400, "User with this email already exists");
  const studentNumber = str(b.studentNo ?? b.studentNumber);
  assertStudentNumberFree(studentNumber);

  const ts = nowIso();
  const student: Student = {
    id: uid(),
    fullName,
    studentNumber,
    email,
    phone: str(b.phone),
    note: str(b.note),
    parentIds: Array.isArray(b.parentIds) ? b.parentIds.map(String) : [],
    status: parseStatus(b.status) ?? "ACTIVE",
    createdAt: ts,
    updatedAt: ts,
  };
  db.students.push(student);
  syncStudentGroups(student.id, groupIds);
  db.users.push({
    id: uid(),
    email,
    role: "STUDENT",
    lastLoginAt: null,
    credentialsSentAt: ts,
    studentId: student.id,
    teacherId: null,
    createdAt: ts,
  });
  persist();

  return created(
    {
      student: studentDto(student),
      credentials: { email, password: generatePassword(), emailSent: true },
    },
    "Student created",
  );
});

put(`${ADMIN_PREFIX}/students/:id`, (req) => {
  const db = getDb();
  const s = requireFound(byId(db.students, req.params.id), "Student");
  const b = bodyOf(req);

  const groupIds = desiredGroupIds(b);
  const user = userForStudent(s.id);
  const email = b.email !== undefined ? str(b.email) : null;
  if (email && !sameText(user?.email, email) && emailTaken(email, user?.id)) {
    return fail(400, "User with this email already exists");
  }
  if (b.studentNo !== undefined || b.studentNumber !== undefined) {
    const studentNumber = str(b.studentNo ?? b.studentNumber);
    assertStudentNumberFree(studentNumber, s.id);
    s.studentNumber = studentNumber;
  }

  if (b.fullName !== undefined) {
    const fullName = str(b.fullName);
    if (!fullName) return fail(400, "fullName is required");
    s.fullName = fullName;
  }
  if (b.phone !== undefined) s.phone = str(b.phone);
  if (b.note !== undefined) s.note = str(b.note);
  if (b.status !== undefined) s.status = parseStatus(b.status) ?? s.status;
  if (Array.isArray(b.parentIds)) s.parentIds = b.parentIds.map(String);
  if (groupIds !== undefined) syncStudentGroups(s.id, groupIds);

  if (email && !sameText(user?.email, email)) {
    s.email = email;
    if (user) {
      user.email = email;
      user.credentialsSentAt = nowIso();
    } else {
      db.users.push({
        id: uid(),
        email,
        role: "STUDENT",
        lastLoginAt: null,
        credentialsSentAt: nowIso(),
        studentId: s.id,
        teacherId: null,
        createdAt: nowIso(),
      });
    }
  }
  s.updatedAt = nowIso();
  persist();
  return ok(studentDto(s), "Student updated");
});

post(`${ADMIN_PREFIX}/students/:id/resend-credentials`, (req) => {
  const s = byId(getDb().students, req.params.id);
  if (!s) return fail(404, "Student not found");
  const user = userForStudent(s.id);
  if (!user?.email) return fail(400, "Student email is not set");
  user.credentialsSentAt = nowIso();
  persist();
  return ok({ email: user.email }, "Credentials resent");
});

del(`${ADMIN_PREFIX}/students/:id`, (req) => {
  const db = getDb();
  const id = req.params.id;
  if (!byId(db.students, id)) return fail(500, "Failed to delete student");
  db.attendanceMarks = db.attendanceMarks.filter((m) => m.studentId !== id);
  db.gradeMarks = db.gradeMarks.filter((m) => m.studentId !== id);
  db.users = db.users.filter((u) => u.studentId !== id);
  db.studentGroups = db.studentGroups.filter((sg) => sg.studentId !== id);
  db.students = db.students.filter((s) => s.id !== id);
  persist();
  return ok(undefined, "Student deleted");
});

// ---------------- teachers ----------------

function resolveDepartmentId(value: unknown): string | null {
  const db = getDb();
  const raw = str(value);
  if (!raw) return null;
  const found =
    byId(db.departments, raw) ?? db.departments.find((d) => sameText(d.name, raw));
  if (found) return found.id;
  const dep: Department = { id: uid(), name: raw };
  db.departments.push(dep);
  return dep.id;
}

function setTeacherSubjects(teacherId: string, subjectIds: string[]) {
  const wanted = new Set(subjectIds);
  const ts = nowIso();
  for (const s of getDb().subjects) {
    const has = s.teacherIds.includes(teacherId);
    if (wanted.has(s.id) && !has) {
      s.teacherIds = [...s.teacherIds, teacherId];
      s.updatedAt = ts;
    } else if (!wanted.has(s.id) && has) {
      s.teacherIds = s.teacherIds.filter((t) => t !== teacherId);
      s.updatedAt = ts;
    }
  }
}

function validSubjectIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const db = getDb();
  return Array.from(
    new Set(value.filter((x): x is string => typeof x === "string" && !!byId(db.subjects, x))),
  );
}

function assertStaffNoFree(staffNo: string | null, exceptId?: string) {
  if (!staffNo) return;
  const clash = getDb().teachers.some((t) => t.id !== exceptId && sameText(t.staffNo, staffNo));
  if (clash) throw new HttpError(409, "Teacher with this staff number already exists");
}

get(`${ADMIN_PREFIX}/teachers`, (req) => {
  const rows = getDb()
    .teachers.filter((t) => matchesAny([t.fullName, t.staffNo], req.query.q))
    .sort(newestFirst);
  return ok(pageOf(rows, req.query, 50).items.map(teacherDto), "Teachers fetched");
});

get(`${ADMIN_PREFIX}/teachers/:id`, (req) => {
  const t = byId(getDb().teachers, req.params.id);
  if (!t) return fail(404, "Teacher not found");
  return ok(teacherDto(t), "Teacher fetched");
});

post(`${ADMIN_PREFIX}/teachers`, (req) => {
  const db = getDb();
  const b = bodyOf(req);
  const fullName = str(b.fullName);
  if (!fullName) return fail(400, "fullName is required");
  if (!Array.isArray(b.subjectIds) || b.subjectIds.length === 0) {
    return fail(400, "subjectIds is required");
  }
  const subjectIds = validSubjectIds(b.subjectIds);
  if (!subjectIds.length) return fail(400, "Subject selection is required");
  const email = str(b.email);
  if (email && emailTaken(email)) return fail(400, "User with this email already exists");
  const staffNo = str(b.staffNo);
  assertStaffNoFree(staffNo);

  const ts = nowIso();
  const teacher: Teacher = {
    id: uid(),
    fullName,
    staffNo,
    departmentId: resolveDepartmentId(b.departmentId ?? b.department),
    email,
    phone: str(b.phone),
    telegram: str(b.telegram),
    note: str(b.note),
    createdAt: ts,
    updatedAt: ts,
  };
  db.teachers.push(teacher);
  setTeacherSubjects(teacher.id, subjectIds);
  if (email) {
    db.users.push({
      id: uid(),
      email,
      role: "TEACHER",
      lastLoginAt: null,
      credentialsSentAt: ts,
      studentId: null,
      teacherId: teacher.id,
      createdAt: ts,
    });
  }
  persist();
  return created(teacherDto(teacher), "Teacher created");
});

put(`${ADMIN_PREFIX}/teachers/:id`, (req) => {
  const db = getDb();
  const t = requireFound(byId(db.teachers, req.params.id), "Teacher");
  const b = bodyOf(req);
  const user = userForTeacher(t.id);
  const email = b.email !== undefined ? str(b.email) : null;
  if (email && !sameText(user?.email, email) && emailTaken(email, user?.id)) {
    return fail(400, "User with this email already exists");
  }
  if (b.staffNo !== undefined) {
    const staffNo = str(b.staffNo);
    assertStaffNoFree(staffNo, t.id);
    t.staffNo = staffNo;
  }
  if (b.fullName !== undefined) {
    const fullName = str(b.fullName);
    if (!fullName) return fail(400, "fullName is required");
    t.fullName = fullName;
  }
  if (b.departmentId !== undefined) t.departmentId = resolveDepartmentId(b.departmentId);
  if (b.phone !== undefined) t.phone = str(b.phone);
  if (b.telegram !== undefined) t.telegram = str(b.telegram);
  if (b.note !== undefined) t.note = str(b.note);
  if (b.subjectIds !== undefined) setTeacherSubjects(t.id, validSubjectIds(b.subjectIds));

  if (b.email !== undefined) t.email = email ?? t.email;
  if (email && !sameText(user?.email, email)) {
    if (user) {
      user.email = email;
      user.credentialsSentAt = nowIso();
    } else {
      db.users.push({
        id: uid(),
        email,
        role: "TEACHER",
        lastLoginAt: null,
        credentialsSentAt: nowIso(),
        studentId: null,
        teacherId: t.id,
        createdAt: nowIso(),
      });
    }
  }
  t.updatedAt = nowIso();
  persist();
  return ok(teacherDto(t), "Teacher updated");
});

post(`${ADMIN_PREFIX}/teachers/:id/resend-credentials`, (req) => {
  const t = byId(getDb().teachers, req.params.id);
  if (!t) return fail(404, "Teacher not found");
  const user = userForTeacher(t.id);
  if (!user?.email) return fail(400, "Teacher email is not set");
  user.credentialsSentAt = nowIso();
  persist();
  return ok({ email: user.email }, "Credentials resent");
});

del(`${ADMIN_PREFIX}/teachers/:id`, (req) => {
  const db = getDb();
  const id = req.params.id;
  if (!byId(db.teachers, id)) return fail(500, "Failed to delete teacher");
  db.schedules = db.schedules.filter((s) => s.teacherId !== id);
  setTeacherSubjects(id, []);
  db.users = db.users.filter((u) => u.teacherId !== id);
  db.teachers = db.teachers.filter((t) => t.id !== id);
  persist();
  return ok(undefined, "Teacher deleted");
});

// ---------------- subjects ----------------

function assertSubjectUnique(name: string | null, code: string | null, exceptId?: string) {
  const clash = getDb().subjects.some(
    (s) =>
      s.id !== exceptId &&
      ((name && sameText(s.name, name)) || (code && s.code && sameText(s.code, code))),
  );
  if (clash) throw new HttpError(400, "Subject with this name or code already exists");
}

function optionalRef<T extends { id: string }>(
  items: T[],
  value: unknown,
  what: string,
): string | null {
  const id = nullableId(value);
  if (id && !byId(items, id)) throw new HttpError(400, `${what} not found`);
  return id;
}

function lessonCount(value: unknown, fallback: number): number {
  return Math.max(0, Math.floor(num(value, fallback)));
}

function validTeacherIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const db = getDb();
  return Array.from(
    new Set(value.filter((x): x is string => typeof x === "string" && !!byId(db.teachers, x))),
  );
}

get(`${ADMIN_PREFIX}/subjects`, (req) => {
  const rows = getDb()
    .subjects.filter((s) => matchesAny([s.name, s.code], req.query.q))
    .sort(byName);
  return ok(pageOf(rows, req.query, 100).items.map(subjectDto), "Subjects fetched");
});

get(`${ADMIN_PREFIX}/subjects/:id`, (req) => {
  const s = byId(getDb().subjects, req.params.id);
  if (!s) return fail(404, "Subject not found");
  return ok(subjectDto(s), "Subject fetched");
});

post(`${ADMIN_PREFIX}/subjects`, (req) => {
  const db = getDb();
  const b = bodyOf(req);
  const name = str(b.name);
  if (!name) return fail(400, "name is required");
  const code = str(b.code);
  assertSubjectUnique(name, code);
  const weeklyLessons = lessonCount(b.weeklyLessons, 0);
  const ts = nowIso();
  const subject: Subject = {
    id: uid(),
    name,
    code,
    weeklyLessons,
    totalLessons: lessonCount(b.totalLessons, weeklyLessons * 16),
    cohortId: optionalRef(db.cohorts, b.cohortId, "Cohort"),
    parentGroupId: optionalRef(db.parentGroups, b.parentGroupId, "Department"),
    teacherIds: validTeacherIds(b.teacherIds),
    createdAt: ts,
    updatedAt: ts,
  };
  db.subjects.push(subject);
  persist();
  return created(subjectDto(subject), "Subject created");
});

put(`${ADMIN_PREFIX}/subjects/:id`, (req) => {
  const db = getDb();
  const s = requireFound(byId(db.subjects, req.params.id), "Subject");
  const b = bodyOf(req);
  const name = b.name !== undefined ? str(b.name) : s.name;
  if (!name) return fail(400, "name is required");
  const code = b.code !== undefined ? str(b.code) : s.code;
  assertSubjectUnique(name, code, s.id);

  s.name = name;
  s.code = code;
  if (b.cohortId !== undefined) s.cohortId = optionalRef(db.cohorts, b.cohortId, "Cohort");
  if (b.parentGroupId !== undefined) {
    s.parentGroupId = optionalRef(db.parentGroups, b.parentGroupId, "Department");
  }
  if (b.weeklyLessons !== undefined) s.weeklyLessons = lessonCount(b.weeklyLessons, s.weeklyLessons);
  if (b.totalLessons !== undefined) s.totalLessons = lessonCount(b.totalLessons, s.totalLessons);
  if (b.teacherIds !== undefined) s.teacherIds = validTeacherIds(b.teacherIds);
  s.updatedAt = nowIso();
  persist();
  return ok(subjectDto(s), "Subject updated");
});

del(`${ADMIN_PREFIX}/subjects/:id`, (req) => {
  const db = getDb();
  const id = req.params.id;
  if (!byId(db.subjects, id)) return fail(500, "Failed to delete subject: Subject not found");
  db.schedules = db.schedules.filter((x) => x.subjectId !== id);
  db.attendanceMarks = db.attendanceMarks.filter((x) => x.subjectId !== id);
  db.gradeMarks = db.gradeMarks.filter((x) => x.subjectId !== id);
  db.gradeBooks = db.gradeBooks.filter((x) => x.subjectId !== id);
  db.subjects = db.subjects.filter((x) => x.id !== id);
  persist();
  return ok(undefined, "Subject deleted");
});

// ---------------- groups ----------------

function groupRefField(value: unknown, field: string): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  if (typeof value !== "string") throw new HttpError(400, `${field} must be a string or null`);
  return value;
}

function assertGroupNameFree(name: string, exceptId?: string) {
  if (getDb().groups.some((g) => g.id !== exceptId && sameText(g.name, name))) {
    throw new HttpError(409, "Group with this name already exists");
  }
}

get(`${ADMIN_PREFIX}/groups`, (req) => {
  const rows = getDb()
    .groups.filter((g) => matchesAny([g.name], req.query.q))
    .sort(byName);
  return ok(pageOf(rows, req.query, 100).items.map(groupDto), "Groups fetched");
});

get(`${ADMIN_PREFIX}/groups/:id`, (req) => {
  const g = byId(getDb().groups, req.params.id);
  if (!g) return fail(404, "Group not found");
  return ok(groupDetailDto(g), "Group fetched");
});

post(`${ADMIN_PREFIX}/groups`, (req) => {
  const db = getDb();
  const b = bodyOf(req);
  const name = str(b.name);
  if (!name) return fail(400, "name is required");
  const cohortId = groupRefField(b.cohortId, "cohortId") ?? null;
  const parentGroupId = groupRefField(b.parentGroupId, "parentGroupId") ?? null;
  optionalRef(db.cohorts, cohortId, "Cohort");
  optionalRef(db.parentGroups, parentGroupId, "Department group");
  assertGroupNameFree(name);
  const ts = nowIso();
  const group: Group = { id: uid(), name, cohortId, parentGroupId, createdAt: ts, updatedAt: ts };
  db.groups.push(group);
  persist();
  return created(groupDto(group), "Group created");
});

put(`${ADMIN_PREFIX}/groups/:id`, (req) => {
  const db = getDb();
  const g = requireFound(byId(db.groups, req.params.id), "Group");
  const b = bodyOf(req);
  const cohortId = groupRefField(b.cohortId, "cohortId");
  const parentGroupId = groupRefField(b.parentGroupId, "parentGroupId");
  if (b.name !== undefined) {
    const name = str(b.name);
    if (!name) return fail(400, "name is required");
    assertGroupNameFree(name, g.id);
    g.name = name;
  }
  if (cohortId !== undefined) g.cohortId = optionalRef(db.cohorts, cohortId, "Cohort");
  if (parentGroupId !== undefined) {
    g.parentGroupId = optionalRef(db.parentGroups, parentGroupId, "Department group");
  }
  g.updatedAt = nowIso();
  persist();
  return ok(groupDto(g), "Group updated");
});

del(`${ADMIN_PREFIX}/groups/:id`, (req) => {
  const db = getDb();
  const id = req.params.id;
  if (!byId(db.groups, id)) return fail(500, "Failed to delete group");
  const students = activeStudentCount(id);
  if (students > 0) {
    return fail(
      409,
      `Group still has ${students} student(s); move or remove them before deleting the group`,
    );
  }
  db.studentGroups = db.studentGroups.filter((sg) => sg.groupId !== id);
  db.schedules = db.schedules.filter((x) => x.groupId !== id);
  db.attendanceMarks = db.attendanceMarks.filter((x) => x.groupId !== id);
  db.gradeMarks = db.gradeMarks.filter((x) => x.groupId !== id);
  db.gradeBooks = db.gradeBooks.filter((x) => x.groupId !== id);
  db.groups = db.groups.filter((x) => x.id !== id);
  persist();
  return ok(undefined, "Group deleted");
});

// ---------------- cohorts ----------------

function sortOrderValue(value: unknown): number {
  if (value === null || value === undefined || value === "") return 0;
  return Math.max(0, Math.floor(num(value, 0)));
}

function yearValue(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.floor(n) : null;
}

function assertCohortCodeFree(code: string, exceptId?: string) {
  if (getDb().cohorts.some((c) => c.id !== exceptId && sameText(c.code, code))) {
    throw new HttpError(409, "Cohort with this code already exists");
  }
}

get(`${ADMIN_PREFIX}/cohorts`, (req) => {
  const rows = getDb()
    .cohorts.filter((c) => matchesAny([c.code], req.query.q))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code));
  return ok(pageOf(rows, req.query, 200).items.map(cohortDto), "Cohorts fetched");
});

get(`${ADMIN_PREFIX}/cohorts/:id`, (req) => {
  const c = byId(getDb().cohorts, req.params.id);
  if (!c) return fail(404, "Cohort not found");
  return ok(cohortDetailDto(c), "Cohort fetched");
});

post(`${ADMIN_PREFIX}/cohorts`, (req) => {
  const db = getDb();
  const b = bodyOf(req);
  const code = typeof b.code === "string" ? b.code.trim() : "";
  if (!code) return fail(400, "code is required");
  assertCohortCodeFree(code);
  const ts = nowIso();
  const cohort: Cohort = {
    id: uid(),
    code,
    sortOrder: sortOrderValue(b.sortOrder),
    year: yearValue(b.year),
    createdAt: ts,
    updatedAt: ts,
  };
  db.cohorts.push(cohort);
  persist();
  return created(cohort, "Cohort created");
});

put(`${ADMIN_PREFIX}/cohorts/:id`, (req) => {
  const db = getDb();
  const c = requireFound(byId(db.cohorts, req.params.id), "Cohort");
  const b = bodyOf(req);
  if (b.code !== undefined) {
    const code = typeof b.code === "string" ? b.code.trim() : "";
    if (!code) return fail(400, "code must be a non-empty string");
    assertCohortCodeFree(code, c.id);
    c.code = code;
  }
  if (b.sortOrder !== undefined) c.sortOrder = sortOrderValue(b.sortOrder);
  if (b.year !== undefined) c.year = yearValue(b.year);
  c.updatedAt = nowIso();
  persist();
  return ok(c, "Cohort updated");
});

del(`${ADMIN_PREFIX}/cohorts/:id`, (req) => {
  const db = getDb();
  const id = req.params.id;
  if (!byId(db.cohorts, id)) return fail(500, "Cohort not found");
  if (db.groups.some((g) => g.cohortId === id)) {
    return fail(409, "Cohort has groups; remove/move them first");
  }
  for (const s of db.subjects) if (s.cohortId === id) s.cohortId = null;
  db.cohorts = db.cohorts.filter((c) => c.id !== id);
  persist();
  return ok(undefined, "Cohort deleted");
});

// ---------------- parent groups (departments) ----------------

function assertParentGroupNameFree(name: string, exceptId?: string) {
  if (getDb().parentGroups.some((p) => p.id !== exceptId && sameText(p.name, name))) {
    throw new HttpError(409, "Department group with this name already exists");
  }
}

get(`${ADMIN_PREFIX}/parent-groups`, (req) => {
  const rows = getDb()
    .parentGroups.filter((p) => matchesAny([p.name], req.query.q))
    .sort(byName);
  return ok(pageOf(rows, req.query, 200).items.map(parentGroupDto), "Department groups fetched");
});

get(`${ADMIN_PREFIX}/parent-groups/:id`, (req) => {
  const p = byId(getDb().parentGroups, req.params.id);
  if (!p) return fail(404, "Department group not found");
  return ok(parentGroupDetailDto(p), "Department group fetched");
});

post(`${ADMIN_PREFIX}/parent-groups`, (req) => {
  const db = getDb();
  const name = str(bodyOf(req).name);
  if (!name) return fail(400, "name is required");
  assertParentGroupNameFree(name);
  const ts = nowIso();
  const pg: ParentGroup = { id: uid(), name, createdAt: ts, updatedAt: ts };
  db.parentGroups.push(pg);
  persist();
  return created(parentGroupDto(pg), "Department group created");
});

put(`${ADMIN_PREFIX}/parent-groups/:id`, (req) => {
  const db = getDb();
  const p = requireFound(byId(db.parentGroups, req.params.id), "Department group");
  const b = bodyOf(req);
  if (b.name !== undefined) {
    const name = str(b.name);
    if (!name) return fail(400, "name is required");
    assertParentGroupNameFree(name, p.id);
    p.name = name;
  }
  p.updatedAt = nowIso();
  persist();
  return ok(parentGroupDto(p), "Department group updated");
});

del(`${ADMIN_PREFIX}/parent-groups/:id`, (req) => {
  const db = getDb();
  const id = req.params.id;
  if (!byId(db.parentGroups, id)) return fail(404, "Department group not found");
  for (const g of db.groups) if (g.parentGroupId === id) g.parentGroupId = null;
  for (const s of db.subjects) if (s.parentGroupId === id) s.parentGroupId = null;
  db.parentGroups = db.parentGroups.filter((p) => p.id !== id);
  persist();
  return ok(undefined, "Department group deleted");
});

// ---------------- rooms & time slots ----------------

function assertRoomNameFree(name: string, exceptId?: string) {
  if (getDb().rooms.some((r) => r.id !== exceptId && sameText(r.name, name))) {
    throw new HttpError(400, "Room with this name already exists");
  }
}

get(`${ADMIN_PREFIX}/rooms`, (req) => {
  const rows = getDb()
    .rooms.filter((r) => matchesAny([r.name], req.query.q))
    .sort(byName);
  return ok(pageOf(rows, req.query, 500).items, "Rooms fetched");
});

get(`${ADMIN_PREFIX}/rooms/:id`, (req) => {
  const r = byId(getDb().rooms, req.params.id);
  if (!r) return fail(404, "Room not found");
  return ok(r, "Room fetched");
});

post(`${ADMIN_PREFIX}/rooms`, (req) => {
  const db = getDb();
  const b = bodyOf(req);
  const name = typeof b.name === "string" ? b.name.trim() : "";
  if (!name) return fail(400, "name is required");
  const capacity = parseCapacity(b.capacity) ?? null;
  assertRoomNameFree(name);
  const ts = nowIso();
  const room: Room = { id: uid(), name, capacity, createdAt: ts, updatedAt: ts };
  db.rooms.push(room);
  persist();
  return created(room, "Room created");
});

put(`${ADMIN_PREFIX}/rooms/:id`, (req) => {
  const db = getDb();
  const r = requireFound(byId(db.rooms, req.params.id), "Room");
  const b = bodyOf(req);
  const capacity = parseCapacity(b.capacity);
  if (b.name !== undefined) {
    const name = str(b.name);
    if (!name) return fail(400, "name is required");
    assertRoomNameFree(name, r.id);
    r.name = name;
  }
  if (capacity !== undefined) r.capacity = capacity;
  r.updatedAt = nowIso();
  persist();
  return ok(r, "Room updated");
});

del(`${ADMIN_PREFIX}/rooms/:id`, (req) => {
  const db = getDb();
  const id = req.params.id;
  if (!byId(db.rooms, id)) return fail(500, "Failed to delete room");
  for (const s of db.schedules) if (s.roomId === id) s.roomId = null;
  db.rooms = db.rooms.filter((r) => r.id !== id);
  persist();
  return ok(undefined, "Room deleted");
});

get(`${ADMIN_PREFIX}/time-slots`, () => {
  const rows = [...getDb().timeSlots].sort((a, b) => a.slotNumber - b.slotNumber);
  return ok(rows, "Time slots fetched");
});

// ---------------- danger zone ----------------

post(`${ADMIN_PREFIX}/purge`, (req) => {
  const b = bodyOf(req);
  const confirm = String(b.confirm ?? "").trim();
  if (confirm !== PURGE_CONFIRM_TEXT) {
    return fail(400, `confirm must equal ${PURGE_CONFIRM_TEXT}`);
  }
  const startedAt = Date.now();
  const db = getDb();
  const today = isoToday();
  const nonAdminUsers = db.users.filter((u) => u.role !== "ADMIN").length;

  const deleted: Record<string, number> = {
    attendance: db.attendanceMarks.length,
    lessons: db.schedules.filter((s) => s.date <= today).length,
    scheduleEntries: db.schedules.length,
    gradeRecords: db.gradeMarks.length,
    gradeBooks: db.gradeBooks.length,
    users: nonAdminUsers,
    students: db.students.length,
    teachers: db.teachers.length,
    subjects: db.subjects.length,
    groups: db.groups.length,
    departments: db.departments.length,
    rooms: db.rooms.length,
    timeSlots: db.timeSlots.length,
    cohorts: db.cohorts.length,
  };

  db.attendanceMarks = [];
  db.schedules = [];
  db.gradeMarks = [];
  db.gradeBooks = [];
  db.users = db.users.filter((u) => u.role === "ADMIN");
  db.studentGroups = [];
  db.students = [];
  db.teachers = [];
  db.subjects = [];
  db.groups = [];
  db.departments = [];
  db.rooms = [];
  db.timeSlots = [];
  db.cohorts = [];
  persist();

  const emptyTabs = () => ({ deletedTabs: [] as string[], errors: [] as string[] });
  const sheets =
    b.syncSheets !== false
      ? {
          students: emptyTabs(),
          teachers: emptyTabs(),
          attendance: emptyTabs(),
          grades: emptyTabs(),
        }
      : null;

  return ok({ deleted, sheets, ms: Date.now() - startedAt }, "OK");
});
