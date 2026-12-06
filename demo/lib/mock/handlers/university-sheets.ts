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
  nowIso,
  sleep,
  contains,
  hashRandom,
  daysAgoIso,
  minutesAgoIso,
  isoDate,
  num,
} from "../core";
import {
  getDb,
  persist,
  ext,
  groupStudentIds,
  studentGroupIds,
  byId,
  defaultAttendance,
  defaultGrade,
  type AttendanceMark,
  type GradeBook,
  type Group,
  type Student,
  type StudentStatus,
  type Subject,
} from "../db";

// =====================================================================
// University public data
// =====================================================================

type Lang = "UZ" | "EN" | "JP";

type UniRow = {
  id: string;
  name: string;
  description: string | null;
  createdAt: string;
  updatedAt: string;
};
type UniChild = UniRow & { universityId: string };
type SpecialtyRow = UniRow & { departmentId: string };
type FeeRow = {
  id: string;
  universityId: string;
  specialtyId: string | null;
  title: string;
  amount: string | null;
  currency: string;
  description: string | null;
  createdAt: string;
  updatedAt: string;
};
type AnnouncementRow = {
  id: string;
  universityId: string | null;
  title: string;
  content: string;
  targetAudience: string;
  language: Lang | null;
  isActive: boolean;
  startsAt: string | null;
  endsAt: string | null;
  createdAt: string;
  updatedAt: string;
};
type KnowledgeRow = {
  id: string;
  title: string;
  content: string;
  category: string;
  language: Lang;
  tags: unknown;
  priority: number;
  createdAt: string;
  updatedAt: string;
};
type UniversityData = {
  universities: UniRow[];
  diplomas: UniChild[];
  departments: UniChild[];
  specialties: SpecialtyRow[];
  fees: FeeRow[];
  facilities: UniChild[];
  announcements: AnnouncementRow[];
  knowledge: KnowledgeRow[];
};

const daysFromNowIso = (days: number, hour = 9) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
};

function seedUniversityData(): UniversityData {
  const t = daysAgoIso;
  const main: UniRow = {
    id: uid(),
    name: "UniFlow International University",
    description:
      "Private university in Tashkent founded in 2019, specialising in software engineering, information systems and business informatics with an intensive Japanese language track. Teaching languages: English and Uzbek, with Japanese as a compulsory second language. Main campus: Tashkent, Yunusobod district, Bog'ishamol street 21. Licensed by the Ministry of Higher Education, Science and Innovation of the Republic of Uzbekistan.",
    createdAt: t(320),
    updatedAt: t(14),
  };
  const sam: UniRow = {
    id: uid(),
    name: "UniFlow International University — Samarkand Campus",
    description:
      "Regional campus opened in 2023 in Samarkand (University boulevard 15). Offers foundation year, computer engineering and tourism informatics programmes. Students may transfer to the Tashkent campus after the 2nd year.",
    createdAt: t(260),
    updatedAt: t(30),
  };

  const child = (
    universityId: string,
    name: string,
    description: string,
    updatedDays: number,
  ): UniChild => ({
    id: uid(),
    universityId,
    name,
    description,
    createdAt: t(300),
    updatedAt: t(updatedDays),
  });

  const diplomas: UniChild[] = [
    child(main.id, "Bachelor of Science in Software Engineering", "4-year full-time programme (240 ECTS). State-recognised diploma; graduates receive a supplement in English.", 40),
    child(main.id, "Bachelor of Science in Information Systems", "4-year programme combining databases, systems analysis and enterprise software.", 45),
    child(main.id, "Bachelor of Business Administration (Business Informatics)", "4-year programme at the intersection of IT, management and digital marketing.", 50),
    child(main.id, "Master of Science in IT Project Management", "2-year evening programme for working professionals (120 ECTS).", 60),
    child(main.id, "Double Degree with Japanese Partner University", "3+1 model: final year in Japan, graduates receive diplomas from both institutions (JLPT N3 required).", 22),
    child(sam.id, "Foundation Certificate", "1-year preparatory programme (English, mathematics, IT basics) granting direct entry to year 1.", 70),
    child(sam.id, "Bachelor of Science in Computer Engineering", "4-year programme in hardware, embedded systems and networking.", 65),
  ];

  const deptCs = child(main.id, "Faculty of Computer Science", "Software engineering, data science and cybersecurity programmes. Dean: Prof. Alisher Usmonov.", 35);
  const deptMath = child(main.id, "Department of Mathematics", "Calculus, linear algebra, statistics and applied mathematics for all faculties.", 80);
  const deptLang = child(main.id, "Department of Foreign Languages", "Japanese and English language centre; JLPT and IELTS preparation.", 28);
  const deptBiz = child(main.id, "Business School", "Business informatics, IT project management and digital marketing.", 55);
  const deptSamIt = child(sam.id, "Faculty of Information Technologies (Samarkand)", "Computer engineering and tourism informatics.", 75);
  const departments = [deptCs, deptMath, deptLang, deptBiz, deptSamIt];

  const spec = (departmentId: string, name: string, description: string, updatedDays: number): SpecialtyRow => ({
    id: uid(),
    departmentId,
    name,
    description,
    createdAt: t(290),
    updatedAt: t(updatedDays),
  });
  const spSe = spec(deptCs.id, "Software Engineering", "Full-stack development, algorithms, software architecture. Code: 60610500.", 33);
  const spIs = spec(deptCs.id, "Information Systems", "Databases, ERP systems and systems analysis. Code: 60610300.", 41);
  const spDs = spec(deptCs.id, "Data Science & Artificial Intelligence", "Machine learning, statistics and big data engineering.", 18);
  const spSec = spec(deptCs.id, "Cybersecurity", "Network security, cryptography and ethical hacking.", 52);
  const spMath = spec(deptMath.id, "Applied Mathematics", "Mathematical modelling and numerical methods.", 90);
  const spJp = spec(deptLang.id, "Japanese Language & IT Communication", "Business Japanese for IT specialists; bridge-engineer track.", 26);
  const spBi = spec(deptBiz.id, "Business Informatics", "IT management, analytics and e-commerce.", 47);
  const spMkt = spec(deptBiz.id, "Digital Marketing", "Performance marketing, SEO and product analytics.", 58);
  const spCe = spec(deptSamIt.id, "Computer Engineering", "Embedded systems, IoT and computer networks.", 66);
  const spTour = spec(deptSamIt.id, "Tourism Informatics", "Booking platforms and digital services for the tourism industry.", 72);
  const specialties = [spSe, spIs, spDs, spSec, spMath, spJp, spBi, spMkt, spCe, spTour];

  const fee = (
    universityId: string,
    specialtyId: string | null,
    title: string,
    amount: number | null,
    currency: string,
    description: string,
    updatedDays: number,
  ): FeeRow => ({
    id: uid(),
    universityId,
    specialtyId,
    title,
    amount: amount === null ? null : String(amount),
    currency,
    description,
    createdAt: t(280),
    updatedAt: t(updatedDays),
  });
  const fees: FeeRow[] = [
    fee(main.id, spSe.id, "Tuition — Software Engineering (full-time, per year)", 26000000, "UZS", "Payable in 2 or 4 instalments. 10% discount for full upfront payment before 15 September.", 20),
    fee(main.id, spIs.id, "Tuition — Information Systems (full-time, per year)", 24000000, "UZS", "Payable in 2 or 4 instalments.", 20),
    fee(main.id, spDs.id, "Tuition — Data Science & AI (full-time, per year)", 28000000, "UZS", "Includes GPU cloud credits for coursework.", 20),
    fee(main.id, spBi.id, "Tuition — Business Informatics (full-time, per year)", 22000000, "UZS", "Payable in 2 or 4 instalments.", 21),
    fee(main.id, null, "Tuition — international students (per year)", 3200, "USD", "Applies to non-resident applicants; paid by bank transfer.", 25),
    fee(main.id, null, "Master's programme (per year)", 32000000, "UZS", "Evening schedule, 2 years.", 34),
    fee(main.id, null, "Application processing fee", 250000, "UZS", "Non-refundable; waived for olympiad winners.", 12),
    fee(main.id, null, "Dormitory (per month)", 900000, "UZS", "Twin rooms, utilities and Wi-Fi included.", 15),
    fee(main.id, spJp.id, "JLPT preparation course (per semester)", 1500000, "UZS", "Free for students of the Japanese track.", 27),
    fee(main.id, null, "Retake fee (per subject)", 650000, "UZS", "Charged for the second and subsequent retakes.", 44),
    fee(sam.id, spCe.id, "Tuition — Computer Engineering, Samarkand (per year)", 21000000, "UZS", "Regional discount already applied.", 38),
    fee(sam.id, null, "Foundation programme (per year)", 18000000, "UZS", "Includes IELTS mock exams.", 39),
  ];

  const facilities: UniChild[] = [
    child(main.id, "Main academic building (Block A)", "5 floors, 42 classrooms, lecture hall for 150 people. Open 08:00–21:00.", 40),
    child(main.id, "Information Resource Centre (Library)", "40,000+ printed volumes, IEEE and Springer e-library access, 120 reading seats. Open 08:30–20:00, Saturdays until 17:00.", 19),
    child(main.id, "Computer labs Lab-1 and Lab-2", "48 workstations with Linux/Windows dual boot, GPU server for ML coursework.", 29),
    child(main.id, "Japanese Culture Centre", "Tatami room, calligraphy and tea ceremony club, JLPT mock testing room.", 23),
    child(main.id, "Sports complex", "Indoor football, basketball and table tennis; gym free for students.", 61),
    child(main.id, "Student dormitory", "300 beds, 10 minutes walk from campus, 24/7 security.", 16),
    child(main.id, "Cafeteria & coworking", "Halal cafeteria (08:00–19:00) and 24/7 coworking space for students with ID cards.", 33),
    child(sam.id, "Samarkand campus building", "3 floors, IoT lab and 18 classrooms near Registan square.", 74),
  ];

  const ann = (
    universityId: string | null,
    title: string,
    content: string,
    targetAudience: string,
    language: Lang | null,
    isActive: boolean,
    startsInDays: number | null,
    endsInDays: number | null,
    createdDays: number,
  ): AnnouncementRow => ({
    id: uid(),
    universityId,
    title,
    content,
    targetAudience,
    language,
    isActive,
    startsAt: startsInDays === null ? null : daysFromNowIso(startsInDays),
    endsAt: endsInDays === null ? null : daysFromNowIso(endsInDays, 18),
    createdAt: t(createdDays),
    updatedAt: t(Math.max(0, createdDays - 1)),
  });
  const announcements: AnnouncementRow[] = [
    ann(main.id, "Admissions 2027/2028 are open", "Online applications for bachelor programmes are open on admission.uniflow.uz. Entrance test dates: 15 June – 10 July. Required: passport, school certificate, IELTS 5.5+ (or internal English test).", "applicants", "EN", true, -3, 210, 4),
    ann(main.id, "Qabul 2027/2028 boshlandi", "Bakalavriat yo'nalishlariga onlayn arizalar admission.uniflow.uz saytida qabul qilinmoqda. Kirish imtihonlari: 15-iyun – 10-iyul.", "applicants", "UZ", true, -3, 210, 4),
    ann(main.id, "Open Day — 20 December", "Campus tours, trial lectures and meetings with deans. Registration at the reception or via the website.", "applicants, parents", "EN", true, -7, 14, 9),
    ann(main.id, "JLPT 2027 (July session) registration", "Registration for the July JLPT session closes on 15 March. Apply at the Department of Foreign Languages (room A-201).", "students", "EN", true, 0, 99, 2),
    ann(main.id, "日本語能力試験（7月）申込受付", "7月実施のJLPTの申込締切は3月15日です。外国語学部（A-201室）で受け付けています。", "students", "JP", true, 0, 99, 2),
    ann(main.id, "Winter break schedule", "Winter break: 1–14 January. The library and coworking remain open 10:00–17:00 on weekdays.", "students, staff", "EN", true, 10, 40, 6),
    ann(null, "Qishki sessiya jadvali e'lon qilindi", "Qishki imtihonlar jadvali talabalar portalida e'lon qilindi. Iltimos, guruh sahifangizni tekshiring.", "students", "UZ", true, -1, 30, 1),
    ann(sam.id, "Samarkand campus: Foundation intake", "Foundation programme spring intake starts on 2 February. Limited places with 30% scholarship.", "applicants", "EN", true, -10, 50, 12),
    ann(main.id, "Hackathon UniFlow Code Cup (finished)", "Thank you to all 48 teams! Results are published on the website.", "students", "EN", false, -60, -45, 62),
  ];

  const kb = (
    title: string,
    category: string,
    language: Lang,
    priority: number,
    tags: string[],
    content: string,
    updatedDays: number,
  ): KnowledgeRow => ({
    id: uid(),
    title,
    content,
    category,
    language,
    tags,
    priority,
    createdAt: t(200),
    updatedAt: t(updatedDays),
  });
  const knowledge: KnowledgeRow[] = [
    kb("Admission requirements (Bachelor)", "admissions", "EN", 10, ["admission", "bachelor", "documents"], "Applicants need: a passport (or ID card), a school/lyceum/college certificate, IELTS 5.5+ or our internal English test, and 3x4 photos. Entrance exam: mathematics and English (online or on campus). Applications: admission.uniflow.uz, 1 June – 31 July.", 11),
    kb("Qabul talablari (Bakalavriat)", "admissions", "UZ", 10, ["qabul", "hujjatlar"], "Abituriyentlar uchun: pasport (yoki ID karta), maktab/litsey/kollej attestati, IELTS 5.5+ yoki ichki ingliz tili testi, 3x4 rasmlar. Kirish imtihoni: matematika va ingliz tili. Ariza topshirish: admission.uniflow.uz, 1-iyun – 31-iyul.", 11),
    kb("入学要件（学士課程）", "admissions", "JP", 10, ["入学", "書類"], "必要書類：パスポート（またはIDカード）、高校卒業証明書、IELTS 5.5以上または学内英語試験、3x4写真。入学試験：数学・英語。出願期間：6月1日〜7月31日（admission.uniflow.uz）。", 13),
    kb("Tuition fees 2026/2027", "fees", "EN", 9, ["fees", "tuition", "contract"], "Full-time bachelor tuition: Software Engineering 26,000,000 UZS/year, Information Systems 24,000,000 UZS, Data Science & AI 28,000,000 UZS, Business Informatics 22,000,000 UZS. International students: 3,200 USD/year. 10% discount for full upfront payment.", 20),
    kb("To'lov-kontrakt miqdori 2026/2027", "fees", "UZ", 9, ["kontrakt", "to'lov"], "Kunduzgi bakalavriat: Dasturiy injiniring — yiliga 26 000 000 so'm, Axborot tizimlari — 24 000 000 so'm, Data Science va AI — 28 000 000 so'm, Biznes informatika — 22 000 000 so'm. To'lovni 2 yoki 4 bo'lib to'lash mumkin.", 20),
    kb("Campus address & directions", "location", "EN", 8, ["address", "map", "metro"], "Main campus: Tashkent, Yunusobod district, Bog'ishamol street 21. Nearest metro: Bodomzor (Yunusobod line), then bus 67 or a 12-minute walk. Parking for visitors is available at Gate 2.", 30),
    kb("Manzil va qanday borish mumkin", "location", "UZ", 8, ["manzil", "metro"], "Asosiy bino: Toshkent sh., Yunusobod tumani, Bog'ishamol ko'chasi 21. Eng yaqin metro: Bodomzor, so'ng 67-avtobus yoki 12 daqiqa piyoda.", 30),
    kb("キャンパスの所在地とアクセス", "location", "JP", 8, ["住所", "アクセス"], "メインキャンパス：タシケント市ユヌサバッド地区ボギシャモル通り21。最寄り駅：ボドムゾル駅（ユヌサバッド線）から67番バスまたは徒歩12分。", 31),
    kb("Scholarships and discounts", "scholarships", "EN", 7, ["scholarship", "grant", "discount"], "Merit scholarships cover 25–100% of tuition based on entrance exam results. Olympiad winners and IELTS 7.0+ holders receive a 50% grant. Siblings get a 10% discount.", 17),
    kb("Grantlar va chegirmalar", "scholarships", "UZ", 7, ["grant", "chegirma"], "Kirish imtihoni natijalariga ko'ra 25–100% gacha grant beriladi. Olimpiada g'oliblari va IELTS 7.0+ egalariga 50% grant. Aka-uka/opa-singillarga 10% chegirma.", 17),
    kb("Japanese language programme & JLPT", "programs", "EN", 7, ["japanese", "jlpt", "double degree"], "All students study Japanese 4–6 hours per week. The goal is JLPT N3 by year 3. Top students join the 3+1 double degree programme with our partner university in Japan.", 24),
    kb("日本語プログラムとJLPT対策", "programs", "JP", 7, ["日本語", "JLPT"], "全学生が週4〜6時間日本語を学びます。3年次までにJLPT N3取得を目標とし、成績優秀者は日本の提携大学とのダブルディグリー（3+1）に参加できます。", 24),
    kb("Dormitory", "campus-life", "EN", 6, ["dormitory", "housing"], "300 beds in twin rooms, 900,000 UZS per month including utilities and Wi-Fi. Priority for first-year students from other regions. Apply at the student affairs office (A-105).", 15),
    kb("Office hours & contacts", "contacts", "EN", 5, ["contacts", "phone", "hours"], "Admissions office: Mon–Fri 09:00–18:00, Sat 10:00–15:00. Phone: +998 71 200 15 15. Email: admission@uniflow.uz. Telegram: @uniflow_admission.", 9),
    kb("Ish vaqti va aloqa", "contacts", "UZ", 5, ["aloqa", "telefon"], "Qabul bo'limi: Du–Ju 09:00–18:00, Sha 10:00–15:00. Telefon: +998 71 200 15 15. Telegram: @uniflow_admission.", 9),
  ];

  return {
    universities: [main, sam],
    diplomas,
    departments,
    specialties,
    fees,
    facilities,
    announcements,
    knowledge,
  };
}

const ud = () => ext<UniversityData>("universityData", seedUniversityData);

function takeSkip(query: Record<string, any>) {
  const clamp = (n: number, min: number, max: number) =>
    Number.isFinite(n) ? Math.max(min, Math.min(max, Math.floor(n))) : min;
  return {
    take: clamp(Number(query.take ?? 200), 0, 500),
    skip: clamp(Number(query.skip ?? 0), 0, 1_000_000),
  };
}

function paged<T>(rows: T[], query: Record<string, any>): T[] {
  const { take, skip } = takeSkip(query);
  return rows.slice(skip, skip + take);
}

const qOf = (query: Record<string, any>) => String(query.q ?? "").trim();
const idOf = (query: Record<string, any>, key: string) => String(query[key] ?? "").trim();
const byUpdatedDesc = (a: { updatedAt: string }, b: { updatedAt: string }) =>
  b.updatedAt.localeCompare(a.updatedAt);
const clip = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
const optText = (v: unknown) =>
  typeof v === "string" && v.trim() ? v.trim().slice(0, 20_000) : null;
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function coerceLanguage(raw: unknown): Lang | undefined {
  const v = String(raw ?? "").trim().toUpperCase();
  if (v === "UZ") return "UZ";
  if (v === "EN") return "EN";
  if (v === "JP" || v === "JA") return "JP";
  return undefined;
}

function coerceNumber(raw: unknown): number | undefined {
  if (raw === undefined) return undefined;
  const n = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

function coerceBoolean(raw: unknown): boolean | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw === "boolean") return raw;
  const s = String(raw ?? "").trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(s)) return true;
  if (["0", "false", "no", "off"].includes(s)) return false;
  return undefined;
}

function coerceDate(raw: unknown): string | null {
  if (!raw) return null;
  const d = new Date(String(raw));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function uniRef(id: string) {
  const u = byId(ud().universities, id);
  return u ? { id: u.id, name: u.name } : null;
}

const withUniversity = (row: UniChild) => ({ ...row, university: uniRef(row.universityId) });

function withDepartment(row: SpecialtyRow) {
  const dept = byId(ud().departments, row.departmentId);
  return {
    ...row,
    department: dept ? { ...dept, university: uniRef(dept.universityId) } : null,
  };
}

function withFeeRefs(row: FeeRow) {
  const sp = row.specialtyId ? byId(ud().specialties, row.specialtyId) : undefined;
  return {
    ...row,
    university: uniRef(row.universityId),
    specialty: sp ? { id: sp.id, name: sp.name } : null,
  };
}

function removeSpecialties(ids: Set<string>) {
  const data = ud();
  data.specialties = data.specialties.filter((s) => !ids.has(s.id));
  for (const f of data.fees) if (f.specialtyId && ids.has(f.specialtyId)) f.specialtyId = null;
}

function removeDepartments(ids: Set<string>) {
  const data = ud();
  data.departments = data.departments.filter((d) => !ids.has(d.id));
  removeSpecialties(new Set(data.specialties.filter((s) => ids.has(s.departmentId)).map((s) => s.id)));
}

// --- Universities ---
get("/api/universities", (req) => {
  const q = qOf(req.query);
  const rows = ud()
    .universities.filter((u) => !q || contains(u.name, q) || contains(u.description, q))
    .sort(byUpdatedDesc);
  return ok(paged(rows, req.query), "Universities fetched");
});

post("/api/universities", (req) => {
  const { name, description } = req.body ?? {};
  if (!name || typeof name !== "string") return fail(400, "name is required");
  const data = ud();
  const clean = clip(name, 180);
  if (data.universities.some((u) => sameName(u.name, clean))) return fail(400, "University already exists");
  const now = nowIso();
  const row: UniRow = { id: uid(), name: clean, description: optText(description), createdAt: now, updatedAt: now };
  data.universities.push(row);
  persist();
  return created(row, "University created");
});

put("/api/universities/:id", (req) => {
  const data = ud();
  const row = byId(data.universities, req.params.id);
  if (!row) return fail(404, "University not found");
  const p = req.body ?? {};
  if (p.name !== undefined) {
    const clean = clip(p.name, 180);
    if (data.universities.some((u) => u.id !== row.id && sameName(u.name, clean)))
      return fail(400, "University already exists");
    row.name = clean;
  }
  if (p.description !== undefined) row.description = optText(p.description);
  row.updatedAt = nowIso();
  persist();
  return ok(row, "University updated");
});

del("/api/universities/:id", (req) => {
  const data = ud();
  const id = req.params.id;
  if (!byId(data.universities, id)) return fail(404, "University not found");
  data.universities = data.universities.filter((u) => u.id !== id);
  data.diplomas = data.diplomas.filter((d) => d.universityId !== id);
  data.facilities = data.facilities.filter((f) => f.universityId !== id);
  data.fees = data.fees.filter((f) => f.universityId !== id);
  removeDepartments(new Set(data.departments.filter((d) => d.universityId === id).map((d) => d.id)));
  for (const a of data.announcements) if (a.universityId === id) a.universityId = null;
  persist();
  return ok(undefined, "University deleted");
});

// --- Diplomas / Departments / Facilities (university children) ---
function registerUniChild(
  path: string,
  key: "diplomas" | "departments" | "facilities",
  label: string,
  plural: string,
) {
  get(path, (req) => {
    const q = qOf(req.query);
    const universityId = idOf(req.query, "universityId");
    const rows = ud()[key]
      .filter((r) => !universityId || r.universityId === universityId)
      .filter((r) => !q || contains(r.name, q) || contains(r.description, q))
      .sort(byUpdatedDesc);
    return ok(paged(rows, req.query).map(withUniversity), `${plural} fetched`);
  });

  post(path, (req) => {
    const { universityId, name, description } = req.body ?? {};
    if (!universityId || typeof universityId !== "string") return fail(400, "universityId is required");
    if (!name || typeof name !== "string") return fail(400, "name is required");
    const data = ud();
    const uniId = universityId.trim();
    if (!byId(data.universities, uniId)) return fail(400, "Invalid universityId");
    const clean = clip(name, 180);
    if (data[key].some((r) => r.universityId === uniId && sameName(r.name, clean)))
      return fail(400, `${label} already exists`);
    const now = nowIso();
    const row: UniChild = {
      id: uid(),
      universityId: uniId,
      name: clean,
      description: optText(description),
      createdAt: now,
      updatedAt: now,
    };
    data[key].push(row);
    persist();
    return created(withUniversity(row), `${label} created`);
  });

  put(`${path}/:id`, (req) => {
    const data = ud();
    const row = byId(data[key], req.params.id);
    if (!row) return fail(404, `${label} not found`);
    const p = req.body ?? {};
    const nextUni = p.universityId !== undefined ? String(p.universityId ?? "").trim() : row.universityId;
    if (!byId(data.universities, nextUni)) return fail(400, "Invalid universityId");
    const nextName = p.name !== undefined ? clip(p.name, 180) : row.name;
    if (data[key].some((r) => r.id !== row.id && r.universityId === nextUni && sameName(r.name, nextName)))
      return fail(400, `${label} already exists`);
    row.universityId = nextUni;
    row.name = nextName;
    if (p.description !== undefined) row.description = optText(p.description);
    row.updatedAt = nowIso();
    persist();
    return ok(withUniversity(row), `${label} updated`);
  });

  del(`${path}/:id`, (req) => {
    const data = ud();
    const id = req.params.id;
    if (!byId(data[key], id)) return fail(404, `${label} not found`);
    if (key === "departments") removeDepartments(new Set([id]));
    else data[key] = data[key].filter((r) => r.id !== id);
    persist();
    return ok(undefined, `${label} deleted`);
  });
}

registerUniChild("/api/diplomas", "diplomas", "Diploma", "Diplomas");
registerUniChild("/api/departments", "departments", "Department", "Departments");
registerUniChild("/api/facilities", "facilities", "Facility", "Facilities");

// --- Specialties ---
get("/api/specialties", (req) => {
  const q = qOf(req.query);
  const departmentId = idOf(req.query, "departmentId");
  const rows = ud()
    .specialties.filter((s) => !departmentId || s.departmentId === departmentId)
    .filter((s) => !q || contains(s.name, q) || contains(s.description, q))
    .sort(byUpdatedDesc);
  return ok(paged(rows, req.query).map(withDepartment), "Specialties fetched");
});

post("/api/specialties", (req) => {
  const { departmentId, name, description } = req.body ?? {};
  if (!departmentId || typeof departmentId !== "string") return fail(400, "departmentId is required");
  if (!name || typeof name !== "string") return fail(400, "name is required");
  const data = ud();
  const deptId = departmentId.trim();
  if (!byId(data.departments, deptId)) return fail(400, "Invalid departmentId");
  const clean = clip(name, 180);
  if (data.specialties.some((s) => s.departmentId === deptId && sameName(s.name, clean)))
    return fail(400, "Specialty already exists");
  const now = nowIso();
  const row: SpecialtyRow = {
    id: uid(),
    departmentId: deptId,
    name: clean,
    description: optText(description),
    createdAt: now,
    updatedAt: now,
  };
  data.specialties.push(row);
  persist();
  return created(withDepartment(row), "Specialty created");
});

put("/api/specialties/:id", (req) => {
  const data = ud();
  const row = byId(data.specialties, req.params.id);
  if (!row) return fail(404, "Specialty not found");
  const p = req.body ?? {};
  const nextDept = p.departmentId !== undefined ? String(p.departmentId ?? "").trim() : row.departmentId;
  if (!byId(data.departments, nextDept)) return fail(400, "Invalid departmentId");
  const nextName = p.name !== undefined ? clip(p.name, 180) : row.name;
  if (data.specialties.some((s) => s.id !== row.id && s.departmentId === nextDept && sameName(s.name, nextName)))
    return fail(400, "Specialty already exists");
  row.departmentId = nextDept;
  row.name = nextName;
  if (p.description !== undefined) row.description = optText(p.description);
  row.updatedAt = nowIso();
  persist();
  return ok(withDepartment(row), "Specialty updated");
});

del("/api/specialties/:id", (req) => {
  const data = ud();
  if (!byId(data.specialties, req.params.id)) return fail(404, "Specialty not found");
  removeSpecialties(new Set([req.params.id]));
  persist();
  return ok(undefined, "Specialty deleted");
});

// --- Fees ---
function parseAmount(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === "") return null;
  const n = coerceNumber(raw);
  if (n === undefined) throw new HttpError(400, "amount must be a number or null");
  return String(Math.round(n * 100) / 100);
}

get("/api/fees", (req) => {
  const q = qOf(req.query);
  const universityId = idOf(req.query, "universityId");
  const specialtyId = idOf(req.query, "specialtyId");
  const rows = ud()
    .fees.filter((f) => !universityId || f.universityId === universityId)
    .filter((f) => !specialtyId || f.specialtyId === specialtyId)
    .filter((f) => !q || contains(f.title, q) || contains(f.description, q))
    .sort(byUpdatedDesc);
  return ok(paged(rows, req.query).map(withFeeRefs), "Fees fetched");
});

post("/api/fees", (req) => {
  const { universityId, specialtyId, title, amount, currency, description } = req.body ?? {};
  if (!universityId || typeof universityId !== "string") return fail(400, "universityId is required");
  if (!title || typeof title !== "string") return fail(400, "title is required");
  const data = ud();
  const amountValue = parseAmount(amount) ?? null;
  const spId = typeof specialtyId === "string" && specialtyId.trim() ? specialtyId.trim() : null;
  if (!byId(data.universities, universityId.trim()) || (spId && !byId(data.specialties, spId)))
    return fail(400, "Invalid universityId or specialtyId");
  const now = nowIso();
  const row: FeeRow = {
    id: uid(),
    universityId: universityId.trim(),
    specialtyId: spId,
    title: clip(title, 180),
    amount: amountValue,
    currency: typeof currency === "string" && currency.trim() ? currency.trim().slice(0, 8) : "UZS",
    description: optText(description),
    createdAt: now,
    updatedAt: now,
  };
  data.fees.push(row);
  persist();
  return created(withFeeRefs(row), "Fee created");
});

put("/api/fees/:id", (req) => {
  const data = ud();
  const row = byId(data.fees, req.params.id);
  if (!row) return fail(404, "Fee not found");
  const p = req.body ?? {};
  const nextUni = p.universityId !== undefined ? String(p.universityId ?? "").trim() : row.universityId;
  const nextSp =
    p.specialtyId !== undefined
      ? typeof p.specialtyId === "string" && p.specialtyId.trim()
        ? p.specialtyId.trim()
        : null
      : row.specialtyId;
  if (!byId(data.universities, nextUni) || (nextSp && !byId(data.specialties, nextSp)))
    return fail(400, "Invalid universityId or specialtyId");
  if (p.amount !== undefined) row.amount = parseAmount(p.amount) ?? null;
  row.universityId = nextUni;
  row.specialtyId = nextSp;
  if (p.title !== undefined) row.title = clip(p.title, 180);
  if (p.currency !== undefined)
    row.currency = typeof p.currency === "string" && p.currency.trim() ? p.currency.trim().slice(0, 8) : "UZS";
  if (p.description !== undefined) row.description = optText(p.description);
  row.updatedAt = nowIso();
  persist();
  return ok(withFeeRefs(row), "Fee updated");
});

del("/api/fees/:id", (req) => {
  const data = ud();
  if (!byId(data.fees, req.params.id)) return fail(404, "Fee not found");
  data.fees = data.fees.filter((f) => f.id !== req.params.id);
  persist();
  return ok(undefined, "Fee deleted");
});

// --- Announcements ---
get("/api/announcements", (req) => {
  const q = qOf(req.query);
  const universityId = idOf(req.query, "universityId");
  const rows = ud()
    .announcements.filter((a) => !universityId || a.universityId === universityId)
    .filter((a) => !q || contains(a.title, q) || contains(a.content, q) || contains(a.targetAudience, q))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return ok(paged(rows, req.query), "Announcements fetched");
});

function announcementLanguage(raw: unknown): Lang | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  const lang = coerceLanguage(raw);
  if (!lang) throw new HttpError(400, "language must be UZ|EN|JP or null");
  return lang;
}

function announcementActive(raw: unknown): boolean | undefined {
  const active = coerceBoolean(raw);
  if (raw !== undefined && active === undefined) throw new HttpError(400, "isActive must be a boolean");
  return active;
}

post("/api/announcements", (req) => {
  const { universityId, title, content, targetAudience, language, isActive, startsAt, endsAt } = req.body ?? {};
  if (!title || typeof title !== "string") return fail(400, "title is required");
  if (!content || typeof content !== "string") return fail(400, "content is required");
  if (!targetAudience || typeof targetAudience !== "string") return fail(400, "targetAudience is required");
  const lang = announcementLanguage(language);
  const active = announcementActive(isActive);
  const data = ud();
  const uniId = typeof universityId === "string" && universityId.trim() ? universityId.trim() : null;
  if (uniId && !byId(data.universities, uniId)) return fail(400, "Invalid universityId");
  const now = nowIso();
  const row: AnnouncementRow = {
    id: uid(),
    universityId: uniId,
    title: clip(title, 200),
    content: content.trim(),
    targetAudience: clip(targetAudience, 80),
    language: lang ?? null,
    isActive: active ?? true,
    startsAt: coerceDate(startsAt),
    endsAt: coerceDate(endsAt),
    createdAt: now,
    updatedAt: now,
  };
  data.announcements.push(row);
  persist();
  return created(row, "Announcement created");
});

put("/api/announcements/:id", (req) => {
  const data = ud();
  const row = byId(data.announcements, req.params.id);
  if (!row) return fail(404, "Announcement not found");
  const p = req.body ?? {};
  const lang = announcementLanguage(p.language);
  const active = announcementActive(p.isActive);
  if (p.universityId !== undefined) {
    const uniId = typeof p.universityId === "string" && p.universityId.trim() ? p.universityId.trim() : null;
    if (uniId && !byId(data.universities, uniId)) return fail(400, "Invalid universityId");
    row.universityId = uniId;
  }
  if (p.title !== undefined) row.title = clip(p.title, 200);
  if (p.content !== undefined) row.content = String(p.content ?? "").trim();
  if (p.targetAudience !== undefined) row.targetAudience = clip(p.targetAudience, 80);
  if (lang !== undefined) row.language = lang;
  if (active !== undefined) row.isActive = active;
  if (p.startsAt !== undefined) row.startsAt = coerceDate(p.startsAt);
  if (p.endsAt !== undefined) row.endsAt = coerceDate(p.endsAt);
  row.updatedAt = nowIso();
  persist();
  return ok(row, "Announcement updated");
});

del("/api/announcements/:id", (req) => {
  const data = ud();
  if (!byId(data.announcements, req.params.id)) return fail(404, "Announcement not found");
  data.announcements = data.announcements.filter((a) => a.id !== req.params.id);
  persist();
  return ok(undefined, "Announcement deleted");
});

// --- AI knowledge ---
get("/api/ai-knowledge", (req) => {
  const q = qOf(req.query);
  const category = String(req.query.category ?? "").trim();
  const language = req.query.language !== undefined ? coerceLanguage(req.query.language) : undefined;
  if (req.query.language !== undefined && !language) return fail(400, "language must be UZ|EN|JP");
  const rows = ud()
    .knowledge.filter((k) => !category || contains(k.category, category))
    .filter((k) => !language || k.language === language)
    .filter((k) => !q || contains(k.title, q) || contains(k.content, q) || contains(k.category, q))
    .sort((a, b) => b.priority - a.priority || byUpdatedDesc(a, b));
  return ok(paged(rows, req.query), "AI knowledge fetched");
});

post("/api/ai-knowledge", (req) => {
  const { title, content, category, language, tags, priority } = req.body ?? {};
  if (!title || typeof title !== "string") return fail(400, "title is required");
  if (!content || typeof content !== "string") return fail(400, "content is required");
  if (!category || typeof category !== "string") return fail(400, "category is required");
  const lang = coerceLanguage(language);
  if (!lang) return fail(400, "language is required (UZ|EN|JP)");
  const pr = priority !== undefined ? coerceNumber(priority) : undefined;
  if (priority !== undefined && pr === undefined) return fail(400, "priority must be a number");
  const now = nowIso();
  const row: KnowledgeRow = {
    id: uid(),
    title: clip(title, 255),
    content: content.trim(),
    category: clip(category, 64),
    language: lang,
    tags: tags ?? null,
    priority: Math.trunc(pr ?? 0),
    createdAt: now,
    updatedAt: now,
  };
  ud().knowledge.push(row);
  persist();
  return created(row, "AI knowledge created");
});

put("/api/ai-knowledge/:id", (req) => {
  const row = byId(ud().knowledge, req.params.id);
  if (!row) return fail(404, "Entry not found");
  const p = req.body ?? {};
  const lang = p.language !== undefined ? coerceLanguage(p.language) : undefined;
  if (p.language !== undefined && !lang) return fail(400, "language must be UZ|EN|JP");
  const pr = p.priority !== undefined ? coerceNumber(p.priority) : undefined;
  if (p.priority !== undefined && pr === undefined) return fail(400, "priority must be a number");
  if (p.title !== undefined) row.title = clip(p.title, 255);
  if (p.content !== undefined) row.content = String(p.content ?? "").trim();
  if (p.category !== undefined) row.category = clip(p.category, 64);
  if (lang) row.language = lang;
  if (p.tags !== undefined) row.tags = p.tags;
  if (pr !== undefined) row.priority = Math.trunc(pr);
  row.updatedAt = nowIso();
  persist();
  return ok(row, "AI knowledge updated");
});

del("/api/ai-knowledge/:id", (req) => {
  const data = ud();
  if (!byId(data.knowledge, req.params.id)) return fail(404, "Entry not found");
  data.knowledge = data.knowledge.filter((k) => k.id !== req.params.id);
  persist();
  return ok(undefined, "AI knowledge deleted");
});

// =====================================================================
// Google Sheets sync simulation
// =====================================================================

type Kind = "students" | "teachers" | "attendance" | "grades";
type Reason = "admin_sync" | "admin_force" | "worker";
type LogLevel = "INFO" | "WARN" | "ERROR";
type SyncStatus = "SUCCESS" | "FAILED";
type Resolution = "KEEP_SHEET" | "KEEP_DB" | "MERGE";
type Payload = Record<string, string>;

type SheetLog = {
  id: string;
  runId: string;
  createdAt: string;
  level: LogLevel;
  direction: string;
  action: string;
  sheetTitle: string | null;
  studentId: string | null;
  teacherId: string | null;
  message: string;
};

type KindState = {
  override: string | null;
  workerEnabled: boolean;
  lastRunId: string | null;
  lastStatus: SyncStatus | null;
  lastSyncAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  lastHeartbeatAt: string | null;
  rosterAdded: number;
  rosterUpdated: number;
  errors: Array<{ sheetTitle: string; message: string }>;
  logs: SheetLog[];
};

type Conflict = {
  id: string;
  spreadsheetId: string;
  sheetTitle: string | null;
  rowNumber: number | null;
  studentId: string | null;
  status: "OPEN" | "RESOLVED";
  resolution: Resolution | null;
  message: string | null;
  sheetPayload: Payload | null;
  dbPayload: Payload | null;
  baseHash: string | null;
  detectedAt: string;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

type SheetsState = {
  kinds: Record<Kind, KindState>;
  studentTabs: string[];
  attendanceDates: Record<string, string[]>;
  conflicts: Conflict[];
};

const KINDS: Kind[] = ["students", "teachers", "attendance", "grades"];
const INTERVAL_MS = 120_000;
const MAX_LOGS = 300;
const CLIENT_EMAIL = "uniflow-sheets-sync@uniflow-demo.iam.gserviceaccount.com";
const DEFAULT_SPREADSHEET_IDS: Record<Kind, string> = {
  students: "1sTuD3nT5xQ9vB2mK7pL4wR8yN6cF0hJ1gA5eZ3uIoPq",
  teachers: "1tEaCh3RsW7kM2pQ9xV4bN8cL6fH0jD3gS5aY1uRzTeX",
  attendance: "1aTtNd4nC3mR8vK2pX7qL9wB5yN0cF6hJ4gD1sZ3uEaW",
  grades: "1gRaD3sB4hL7mQ2pK9xV5wN8cR0fJ6yH3dS1aT4uZoGk",
};
const SPREADSHEET_TITLES: Record<Kind, string> = {
  students: "UniFlow · Students Registry",
  teachers: "UniFlow · TeachersWithSubjects",
  attendance: "UniFlow · Davomat (Attendance)",
  grades: "UniFlow · Baholash (Grades)",
};
const STUDENT_COLUMNS = [
  "student_uuid",
  "student_number",
  "fullname",
  "email",
  "phone",
  "status",
  "teacher_ids",
  "parent_ids",
  "cohort",
  "created_at",
  "updated_at",
  "note",
];
const IGNORED_STUDENT_TABS: Record<string, { reason: "FILTERED" | "HEADER_MISMATCH"; missingColumns?: string[] }> = {
  README: { reason: "FILTERED" },
  Template: { reason: "HEADER_MISMATCH", missingColumns: ["student_uuid", "teacher_ids", "parent_ids"] },
};
const LEGACY_STUDENT_TABS = ["Graduates-2022"];
const LEGACY_ATTENDANCE_TAB = "SE-2101_Physics I";
const ATT_CODE: Record<string, string> = { PRESENT: "P", ABSENT: "A", LATE: "L", EXCUSED: "E" };

function maskSpreadsheetId(id: string | null) {
  if (!id) return null;
  if (id.length <= 10) return id;
  return `${id.slice(0, 6)}…${id.slice(-4)}`;
}

const maskEmail = (email: string) => email.replace(/(^.).*(@.*$)/, "$1***$2");
const maskEmailGrades = (email: string) => {
  const [u, d] = email.split("@");
  return u && d ? `${u.slice(0, 2)}***@${d}` : "***";
};

function freshKind(workerEnabled: boolean): KindState {
  return {
    override: null,
    workerEnabled,
    lastRunId: null,
    lastStatus: null,
    lastSyncAt: null,
    lastSuccessAt: null,
    lastError: null,
    lastHeartbeatAt: null,
    rosterAdded: 0,
    rosterUpdated: 0,
    errors: [],
    logs: [],
  };
}

const effectiveId = (state: SheetsState, kind: Kind) =>
  state.kinds[kind].override ?? DEFAULT_SPREADSHEET_IDS[kind];

function connectionError(state: SheetsState, kind: Kind): string | null {
  const id = effectiveId(state, kind);
  if (/^[A-Za-z0-9_-]{25,}$/.test(id)) return null;
  return `Requested entity was not found (404): spreadsheet "${id}". Check the ID and share the sheet with ${CLIENT_EMAIL}.`;
}

// --- DB-derived helpers ---

function roster(groupId: string): Student[] {
  const ids = new Set(groupStudentIds(groupId));
  return getDb()
    .students.filter((s) => ids.has(s.id))
    .sort((a, b) => a.fullName.localeCompare(b.fullName));
}

function newLinksSince(since: string): Map<string, number> {
  const out = new Map<string, number>();
  if (!since) return out;
  for (const sg of getDb().studentGroups) {
    if (sg.leftAt || sg.createdAt <= since) continue;
    out.set(sg.groupId, (out.get(sg.groupId) ?? 0) + 1);
  }
  return out;
}

function groupNameOf(studentId: string): string | null {
  const gid = studentGroupIds(studentId)[0];
  return gid ? (byId(getDb().groups, gid)?.name ?? null) : null;
}

function studentGroupsStatus(state: SheetsState) {
  const db = getDb();
  const groupNames = new Set(db.groups.map((g) => g.name));
  const isIgnored = (t: string) => Object.prototype.hasOwnProperty.call(IGNORED_STUDENT_TABS, t);
  const allTabs = state.studentTabs.filter(
    (t) => isIgnored(t) || LEGACY_STUDENT_TABS.includes(t) || groupNames.has(t),
  );
  const validGroupTabs: string[] = [];
  const ignoredTabs: Array<{ title: string; reason: "FILTERED" | "HEADER_MISMATCH"; missingColumns?: string[] }> = [];
  for (const title of allTabs) {
    if (isIgnored(title)) ignoredTabs.push({ title, ...IGNORED_STUDENT_TABS[title] });
    else validGroupTabs.push(title);
  }
  const dbGroups = db.groups
    .map((g) => ({ id: g.id, name: g.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const tabSet = new Set(allTabs);
  return {
    enabled: true,
    spreadsheetId: effectiveId(state, "students"),
    allTabs,
    validGroupTabs,
    ignoredTabs,
    dbGroups,
    dbGroupsMissingTabs: dbGroups.filter((g) => !tabSet.has(g.name)),
    validTabsMissingDbGroups: validGroupTabs.filter((t) => !groupNames.has(t)),
  };
}

function studentCounts(state: SheetsState) {
  const db = getDb();
  const gs = studentGroupsStatus(state);
  const byName = new Map(db.groups.map((g) => [g.name, g]));
  let spreadsheetRows = 0;
  for (const tab of gs.validGroupTabs) {
    const g = byName.get(tab);
    if (g) spreadsheetRows += groupStudentIds(g.id).length;
  }
  return { gs, spreadsheetRows, syncedStudents: db.students.length };
}

function teacherTabs() {
  const db = getDb();
  const teacherIds = new Set(db.teachers.map((t) => t.id));
  return db.subjects
    .map((s) => ({ name: s.name, rows: s.teacherIds.filter((id) => teacherIds.has(id)).length }))
    .filter((t) => t.rows > 0)
    .sort((a, b) => a.name.localeCompare(b.name));
}

type AttendancePair = { key: string; group: Group; subject: Subject; title: string; dates: string[] };

function attendancePairs(state: SheetsState): AttendancePair[] {
  const db = getDb();
  const dates = new Map<string, Set<string>>();
  const bucket = (key: string) => {
    let set = dates.get(key);
    if (!set) {
      set = new Set();
      dates.set(key, set);
    }
    return set;
  };
  for (const s of db.schedules) bucket(`${s.groupId}|${s.subjectId}`).add(s.date);
  for (const [key, list] of Object.entries(state.attendanceDates)) {
    const set = bucket(key);
    for (const d of list) set.add(d);
  }
  const groups = new Map(db.groups.map((g) => [g.id, g]));
  const subjects = new Map(db.subjects.map((s) => [s.id, s]));
  const out: AttendancePair[] = [];
  for (const [key, set] of dates) {
    const [gid, sid] = key.split("|");
    const group = groups.get(gid);
    const subject = subjects.get(sid);
    if (!group || !subject) continue;
    out.push({ key, group, subject, title: `${group.name}_${subject.name}`, dates: [...set].sort() });
  }
  return out.sort((a, b) => a.title.localeCompare(b.title));
}

function attendanceCounts(state: SheetsState) {
  const today = isoDate(new Date());
  const pairs = attendancePairs(state);
  let spreadsheetRows = 0;
  let syncedLessons = 0;
  let syncedRecords = 0;
  for (const p of pairs) {
    const size = groupStudentIds(p.group.id).length;
    const past = p.dates.filter((d) => d <= today).length;
    spreadsheetRows += size + 1;
    syncedLessons += past;
    syncedRecords += past * size;
  }
  return {
    pairs,
    detectedTabs: [...pairs.map((p) => p.title), LEGACY_ATTENDANCE_TAB],
    processedTabs: pairs.length,
    spreadsheetRows,
    syncedLessons,
    syncedRecords,
  };
}

type GradeTab = { book: GradeBook; group: Group; subject: Subject; title: string };

function gradeTabs(): GradeTab[] {
  const db = getDb();
  const groups = new Map(db.groups.map((g) => [g.id, g]));
  const subjects = new Map(db.subjects.map((s) => [s.id, s]));
  const out: GradeTab[] = [];
  for (const book of db.gradeBooks) {
    const group = groups.get(book.groupId);
    const subject = subjects.get(book.subjectId);
    if (!group || !subject) continue;
    out.push({ book, group, subject, title: `${group.name}_${subject.name}` });
  }
  return out.sort((a, b) => a.title.localeCompare(b.title));
}

function gradeCounts() {
  const tabs = gradeTabs();
  let spreadsheetRows = 0;
  for (const t of tabs) spreadsheetRows += groupStudentIds(t.group.id).length + 1;
  return { tabs, detectedTabs: tabs.map((t) => t.title), processedTabs: tabs.length, spreadsheetRows };
}

function brokenGradeBooks() {
  const db = getDb();
  return db.gradeBooks
    .filter((b) => !byId(db.groups, b.groupId) || !byId(db.subjects, b.subjectId))
    .map((b) => {
      const g = byId(db.groups, b.groupId);
      const s = byId(db.subjects, b.subjectId);
      return {
        sheetTitle: `${g?.name ?? b.groupId}_${s?.name ?? b.subjectId}`,
        message: !g ? `GROUP_NOT_FOUND:${b.groupId}` : `SUBJECT_NOT_FOUND:${b.subjectId}`,
      };
    });
}

// --- conflicts ---

function studentPayload(s: Student): Payload {
  const db = getDb();
  const gid = studentGroupIds(s.id)[0];
  const g = gid ? byId(db.groups, gid) : undefined;
  const cohort = g?.cohortId ? byId(db.cohorts, g.cohortId) : undefined;
  const teacherIds = g
    ? [...new Set(db.subjects.filter((x) => x.cohortId === g.cohortId).flatMap((x) => x.teacherIds))]
    : [];
  return {
    student_uuid: s.id,
    student_number: s.studentNumber ?? "",
    fullname: s.fullName,
    email: s.email ?? "",
    phone: s.phone ?? "",
    status: s.status,
    teacher_ids: teacherIds.join(","),
    parent_ids: (s.parentIds ?? []).join(","),
    cohort: cohort?.code ?? "",
    created_at: s.createdAt,
    updated_at: s.updatedAt,
    note: s.note ?? "",
    group: g?.name ?? "",
  };
}

const CONFLICT_VARIANTS: Array<{ message: string; apply: (p: Payload) => void }> = [
  {
    message: "Phone changed in both Sheet and DB since last sync",
    apply: (p) => {
      p.phone = "+998 93 517 42 08";
    },
  },
  {
    message: "Full name edited in Sheet while the DB record was also updated",
    apply: (p) => {
      p.fullname = `${p.fullname} Botirovich`;
    },
  },
  {
    message: "Email differs between Sheet row and DB record",
    apply: (p) => {
      p.email = p.email.replace(/@.*$/, "@gmail.com");
    },
  },
  {
    message: "Status set to inactive in Sheet, DB still active",
    apply: (p) => {
      p.status = "INACTIVE";
      p.note = "Akademik ta'til (sheet)";
    },
  },
];

function makeConflict(
  state: SheetsState,
  student: Student,
  variant: number,
  detectedAt: string,
): Conflict {
  const dbPayload = studentPayload(student);
  const sheetPayload: Payload = { ...dbPayload };
  const v = CONFLICT_VARIANTS[variant % CONFLICT_VARIANTS.length];
  v.apply(sheetPayload);
  sheetPayload.updated_at = detectedAt;
  const gid = studentGroupIds(student.id)[0];
  const rowIdx = gid ? roster(gid).findIndex((s) => s.id === student.id) : -1;
  return {
    id: uid(),
    spreadsheetId: effectiveId(state, "students"),
    sheetTitle: dbPayload.group || null,
    rowNumber: rowIdx >= 0 ? rowIdx + 2 : null,
    studentId: student.id,
    status: "OPEN",
    resolution: null,
    message: v.message,
    sheetPayload,
    dbPayload,
    baseHash: hashRandom(`base:${student.id}`).toString(16).slice(2, 18),
    detectedAt,
    resolvedAt: null,
    createdAt: detectedAt,
    updatedAt: detectedAt,
  };
}

function seedConflicts(state: SheetsState) {
  const students = getDb().students.filter((s) => s.status === "ACTIVE" && studentGroupIds(s.id).length);
  if (!students.length) return;
  const pickAt = (i: number) => students[(i * 37 + 5) % students.length];
  const openAges = [35, 190, 760, 2300];
  openAges.forEach((min, i) => state.conflicts.push(makeConflict(state, pickAt(i), i, minutesAgoIso(min))));
  const resolved: Array<[number, Resolution, number]> = [
    [4, "KEEP_DB", 5200],
    [5, "MERGE", 8700],
  ];
  for (const [i, resolution, min] of resolved) {
    const c = makeConflict(state, pickAt(i), i, minutesAgoIso(min));
    c.status = "RESOLVED";
    c.resolution = resolution;
    c.resolvedAt = minutesAgoIso(min - 90);
    c.updatedAt = c.resolvedAt;
    state.conflicts.push(c);
  }
}

function detectNewConflict(state: SheetsState, at: number): Conflict | null {
  const busy = new Set(state.conflicts.filter((c) => c.status === "OPEN").map((c) => c.studentId));
  const candidates = getDb().students.filter(
    (s) => s.status === "ACTIVE" && !busy.has(s.id) && studentGroupIds(s.id).length,
  );
  if (!candidates.length) return null;
  const student = candidates[Math.floor(hashRandom(`conflict:${at}`) * candidates.length)];
  const c = makeConflict(state, student, Math.floor(hashRandom(`variant:${at}`) * 4), new Date(at).toISOString());
  state.conflicts.push(c);
  return c;
}

function parseStatus(value: unknown): StudentStatus {
  switch (String(value ?? "").trim().toLowerCase()) {
    case "inactive":
      return "INACTIVE";
    case "graduated":
      return "GRADUATED";
    case "dropped":
      return "DROPPED";
    default:
      return "ACTIVE";
  }
}

function applyPayloadToDb(state: SheetsState, p: Payload, fallbackGroup: string | null) {
  const id = String(p.student_uuid ?? "").trim();
  if (!id) throw new HttpError(400, "CONFLICT_PAYLOAD_INVALID_UUID");
  const fullName = String(p.fullname ?? "").trim();
  if (!fullName) throw new HttpError(400, "CONFLICT_PAYLOAD_MISSING_FULLNAME");
  const groupName = String(p.group ?? "").trim() || fallbackGroup || "";
  if (!groupName) throw new HttpError(400, "CONFLICT_MISSING_SHEET_TITLE");

  const db = getDb();
  const now = nowIso();
  const parentIds = String(p.parent_ids ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  const fields = {
    studentNumber: String(p.student_number ?? "").trim() || null,
    fullName,
    email: String(p.email ?? "").trim() || null,
    phone: String(p.phone ?? "").trim() || null,
    status: parseStatus(p.status),
    parentIds: parentIds.length ? parentIds : null,
    note: String(p.note ?? "").trim() || null,
    updatedAt: now,
  };
  const existing = byId(db.students, id);
  if (existing) Object.assign(existing, fields);
  else db.students.push({ id, ...fields, createdAt: now });

  let group = db.groups.find((g) => g.name === groupName);
  if (!group) {
    group = { id: uid(), name: groupName, cohortId: null, parentGroupId: null, createdAt: now, updatedAt: now };
    db.groups.push(group);
  }
  if (!state.studentTabs.includes(groupName)) state.studentTabs.push(groupName);
  const targetId = group.id;
  for (const sg of db.studentGroups) {
    if (sg.studentId === id && !sg.leftAt && sg.groupId !== targetId) sg.leftAt = now;
  }
  const link = db.studentGroups.find((sg) => sg.studentId === id && sg.groupId === targetId);
  if (link) link.leftAt = null;
  else
    db.studentGroups.push({
      id: uid(),
      studentId: id,
      groupId: targetId,
      joinedAt: isoDate(new Date()),
      leftAt: null,
      createdAt: now,
    });
}

// --- sync runs ---

type Logger = (
  level: LogLevel,
  direction: string,
  action: string,
  message: string,
  ref?: { sheetTitle?: string | null; studentId?: string | null; teacherId?: string | null },
) => void;

const STEP_MS = 45;

function makeLogger(st: KindState, runId: string, at: number) {
  let step = 0;
  const log: Logger = (level, direction, action, message, ref) => {
    st.logs.push({
      id: uid(),
      runId,
      createdAt: new Date(at + step * STEP_MS).toISOString(),
      level,
      direction,
      action,
      sheetTitle: ref?.sheetTitle ?? null,
      studentId: ref?.studentId ?? null,
      teacherId: ref?.teacherId ?? null,
      message,
    });
    step++;
  };
  return { log, finishedAt: () => at + step * STEP_MS };
}

function finishRun(st: KindState, runId: string, finishedAt: number, status: SyncStatus, error: string | null) {
  const iso = new Date(finishedAt).toISOString();
  st.lastRunId = runId;
  st.lastStatus = status;
  st.lastSyncAt = iso;
  if (status === "SUCCESS") st.lastSuccessAt = iso;
  st.lastError = error;
  if (st.logs.length > MAX_LOGS) st.logs = st.logs.slice(-MAX_LOGS);
}

const durationMs = (runId: string, work: number) => Math.round(650 + work * 1.8 + hashRandom(runId) * 500);

function runStudents(state: SheetsState, reason: Reason, at: number) {
  const db = getDb();
  const st = state.kinds.students;
  const runId = uid();
  const { log, finishedAt } = makeLogger(st, runId, at);
  const since = st.lastSyncAt ?? "";
  const manual = reason !== "worker";
  const { gs } = studentCounts(state);
  const byName = new Map(db.groups.map((g) => [g.name, g]));

  log("INFO", "WORKER", "SYNC_START", `Students sync started (reason: ${reason})`);
  if (reason === "admin_force")
    log("INFO", "WORKER", "FULL_RESCAN", "Force mode: row-state cache cleared, every group tab will be re-hashed");

  let sheetsRows = 0;
  let skipped = 0;
  for (const tab of gs.validGroupTabs) {
    const g = byName.get(tab);
    const rows = g ? groupStudentIds(g.id).length : 0;
    const blank = hashRandom(`blank:${tab}:${runId}`) < 0.12 ? 1 : 0;
    sheetsRows += rows;
    skipped += blank;
    if (manual)
      log("INFO", "SHEETS_TO_DB", "TAB_PROCESSED", `Read ${rows} rows from "${tab}"${blank ? " (1 blank row skipped)" : ""}`, { sheetTitle: tab });
  }
  const headerMismatches = gs.ignoredTabs.filter((t) => t.reason === "HEADER_MISMATCH").length;
  if (manual) {
    for (const t of gs.ignoredTabs) {
      if (t.reason === "HEADER_MISMATCH")
        log("WARN", "SHEETS_TO_DB", "HEADER_MISMATCH", `Tab "${t.title}" skipped: missing columns ${(t.missingColumns ?? []).join(", ")}`, { sheetTitle: t.title });
      else log("INFO", "SHEETS_TO_DB", "TAB_FILTERED", `Tab "${t.title}" ignored by group tab filter`, { sheetTitle: t.title });
    }
  }

  const changed = since ? db.students.filter((s) => s.updatedAt > since) : [];
  for (const s of changed.slice(0, 20)) {
    log("INFO", "DB_TO_SHEETS", "OUTBOX_EVENT_DONE", `Pushed DB changes for ${s.fullName} to sheet`, {
      studentId: s.id,
      sheetTitle: groupNameOf(s.id),
    });
  }
  if (changed.length > 20) log("INFO", "DB_TO_SHEETS", "OUTBOX_BATCH", `…and ${changed.length - 20} more outbox events`);
  if (!changed.length && !manual)
    log("INFO", "WORKER", "NO_CHANGES", `No changes across ${gs.validGroupTabs.length} tabs (${sheetsRows} rows)`);

  let conflictsDetected = 0;
  if (reason === "admin_force" && !state.conflicts.some((c) => c.status === "OPEN")) {
    const c = detectNewConflict(state, at);
    if (c) {
      conflictsDetected = 1;
      log("WARN", "SHEETS_TO_DB", "CONFLICT_DETECTED", `Conflict on row ${c.rowNumber}: ${c.message}`, {
        sheetTitle: c.sheetTitle,
        studentId: c.studentId,
      });
    }
  }
  const open = state.conflicts.filter((c) => c.status === "OPEN").length;
  if (open) log("WARN", "SHEETS_TO_DB", "CONFLICTS_PENDING", `${open} conflict(s) awaiting manual resolution`);

  const dbStudents = db.students.length;
  log("INFO", "WORKER", "SYNC_DONE", `Sync finished in ${durationMs(runId, sheetsRows)} ms — ${gs.validGroupTabs.length} tabs, ${sheetsRows} sheet rows, ${dbStudents} DB students`);
  finishRun(st, runId, finishedAt(), "SUCCESS", null);

  return {
    runId,
    spreadsheetId: effectiveId(state, "students"),
    groups: gs.validGroupTabs,
    sheetsRows,
    dbStudents,
    conflictsDetected,
    sheetsToDb: { processed: sheetsRows - skipped, skipped, deletedDetected: 0, headerMismatches },
    dbToSheets: { eventsProcessed: changed.length, eventsSucceeded: changed.length, eventsFailed: 0 },
  };
}

function runTeachers(state: SheetsState, reason: Reason, at: number, hiccup: boolean) {
  const db = getDb();
  const st = state.kinds.teachers;
  const runId = uid();
  const { log, finishedAt } = makeLogger(st, runId, at);
  const since = st.lastSyncAt ?? "";
  const manual = reason !== "worker";
  const tabs = teacherTabs();

  log("INFO", "SHEETS_TO_DB", "sync_start", `Teachers Sheets sync started (reason: ${reason})`);
  if (hiccup) log("WARN", "SHEETS_TO_DB", "rate_limited", "Google Sheets API quota exceeded (HTTP 429) — retried after 2.0s");
  let spreadsheetRows = 0;
  for (const t of tabs) {
    spreadsheetRows += t.rows;
    if (manual) log("INFO", "SHEETS_TO_DB", "subject_tab_read", `Read ${t.rows} teacher rows from "${t.name}"`, { sheetTitle: t.name });
  }
  const createdTeachers = since ? db.teachers.filter((t) => t.createdAt > since) : [];
  const updatedTeachers = since ? db.teachers.filter((t) => t.updatedAt > since && t.createdAt <= since) : [];
  for (const t of [...createdTeachers, ...updatedTeachers].slice(0, 15)) {
    log("INFO", "SHEETS_TO_DB", "teacher_upserted", `Teacher ${t.fullName} (${t.staffNo ?? "no staffNo"}) reconciled`, { teacherId: t.id });
  }
  const rowsSkipped = manual && hashRandom(`skip:${runId}`) < 0.3 ? 1 : 0;
  if (rowsSkipped) log("WARN", "SHEETS_TO_DB", "row_skipped", "Row skipped (empty teacher_uuid)", { sheetTitle: tabs[0]?.name ?? null });
  const syncedTeachers = db.teachers.length;
  log("INFO", "SHEETS_TO_DB", "sync_done", `Teachers Sheets sync completed in ${durationMs(runId, spreadsheetRows * 4)} ms — ${tabs.length} subject tabs, ${syncedTeachers} teachers, ${spreadsheetRows} rows`);
  const end = finishedAt();
  finishRun(st, runId, end, "SUCCESS", null);

  return {
    spreadsheetId: effectiveId(state, "teachers"),
    spreadsheetTitle: SPREADSHEET_TITLES.teachers,
    runId,
    startedAt: new Date(at).toISOString(),
    finishedAt: new Date(end).toISOString(),
    detectedSubjects: tabs.map((t) => t.name),
    headerMismatches: 0,
    spreadsheetRows,
    rowsSkipped,
    invalidUuid: 0,
    syncedTeachers,
    teachersCreated: createdTeachers.length,
    teachersUpdated: updatedTeachers.length,
  };
}

function runAttendance(state: SheetsState, reason: Reason, at: number, hiccup: boolean) {
  const db = getDb();
  const st = state.kinds.attendance;
  const runId = uid();
  const { log, finishedAt } = makeLogger(st, runId, at);
  const since = st.lastSyncAt ?? "";
  const manual = reason !== "worker";
  const counts = attendanceCounts(state);
  const today = isoDate(new Date(at));
  const added = newLinksSince(since);

  log("INFO", "WORKER", "sync_start", `Attendance sync started (reason: ${reason})`);
  if (hiccup) log("WARN", "SHEETS_TO_DB", "rate_limited", "Google Sheets API quota exceeded (HTTP 429) — retried after 2.0s");
  let rosterAdded = 0;
  let rosterUpdated = 0;
  counts.pairs.forEach((p, i) => {
    const size = groupStudentIds(p.group.id).length;
    const past = p.dates.filter((d) => d <= today).length;
    const fresh = Math.min(size, added.get(p.group.id) ?? 0);
    rosterAdded += fresh;
    rosterUpdated += size - fresh;
    if (manual && i < 12)
      log("INFO", "SHEETS_TO_DB", "tab_synced", `${p.title}: ${past} lessons, ${past * size} attendance cells`, { sheetTitle: p.title });
  });
  if (manual && counts.pairs.length > 12)
    log("INFO", "SHEETS_TO_DB", "tabs_synced", `…and ${counts.pairs.length - 12} more tabs processed`);
  if (manual)
    log("WARN", "SHEETS_TO_DB", "tab_unmapped", `Tab "${LEGACY_ATTENDANCE_TAB}" skipped: group "SE-2101" not found in DB`, { sheetTitle: LEGACY_ATTENDANCE_TAB });
  const pushed = since ? db.attendanceMarks.filter((m) => m.updatedAt > since).length : 0;
  if (pushed) log("INFO", "DB_TO_SHEETS", "cells_pushed", `${pushed} attendance cells edited in admin pushed to Sheets`);
  if (rosterAdded) log("INFO", "DB_TO_SHEETS", "roster_added", `${rosterAdded} new students appended to tab rosters`);
  if (!manual && !pushed && !rosterAdded)
    log("INFO", "WORKER", "no_changes", `No changes across ${counts.processedTabs} tabs`);
  log("INFO", "WORKER", "sync_done", `Sync finished in ${durationMs(runId, counts.spreadsheetRows)} ms — ${counts.processedTabs} tabs, ${counts.syncedLessons} lessons, ${counts.syncedRecords} records`);
  st.rosterAdded = rosterAdded;
  st.rosterUpdated = rosterUpdated;
  finishRun(st, runId, finishedAt(), "SUCCESS", null);

  return {
    runId,
    spreadsheetId: effectiveId(state, "attendance"),
    detectedTabs: counts.detectedTabs,
    processedTabs: counts.processedTabs,
    spreadsheetRows: counts.spreadsheetRows,
    syncedLessons: counts.syncedLessons,
    syncedRecords: counts.syncedRecords,
    rosterAdded,
    rosterUpdated,
  };
}

function runGrades(state: SheetsState, reason: Reason, at: number) {
  const db = getDb();
  const st = state.kinds.grades;
  const runId = uid();
  const { log, finishedAt } = makeLogger(st, runId, at);
  const since = st.lastSyncAt ?? "";
  const manual = reason !== "worker";
  const counts = gradeCounts();
  const added = newLinksSince(since);

  log("INFO", "WORKER", "sync_start", `Grades sync started (reason: ${reason})`);
  let rosterAdded = 0;
  let rosterUpdated = 0;
  counts.tabs.forEach((t, i) => {
    const size = groupStudentIds(t.group.id).length;
    const fresh = Math.min(size, added.get(t.group.id) ?? 0);
    rosterAdded += fresh;
    rosterUpdated += size - fresh;
    if (manual && i < 12)
      log("INFO", "SHEETS_TO_DB", "tab_synced", `${t.title}: ${size} students, HW1–HW${t.book.assignmentCount}`, { sheetTitle: t.title });
  });
  if (manual && counts.tabs.length > 12)
    log("INFO", "SHEETS_TO_DB", "tabs_synced", `…and ${counts.tabs.length - 12} more tabs processed`);
  const errors = brokenGradeBooks();
  for (const e of errors.slice(0, 20)) log("ERROR", "SHEETS_TO_DB", "tab_failed", `${e.sheetTitle}: ${e.message}`, { sheetTitle: e.sheetTitle });
  const persisted = since ? db.gradeMarks.filter((m) => m.updatedAt > since).length : 0;
  if (persisted) log("INFO", "SHEETS_TO_DB", "grades_persisted", `${persisted} grade cells persisted to DB`);
  log("INFO", "WORKER", "sync_done", `Sync finished in ${durationMs(runId, counts.spreadsheetRows)} ms — ${counts.processedTabs} tabs, ${counts.spreadsheetRows} rows`);
  const end = finishedAt();
  st.rosterAdded = rosterAdded;
  st.rosterUpdated = rosterUpdated;
  st.errors = errors.slice(0, 20);
  finishRun(st, runId, end, errors.length ? "FAILED" : "SUCCESS", errors.length ? "SEE_ERRORS" : null);

  return {
    runId,
    spreadsheetId: effectiveId(state, "grades"),
    detectedTabs: counts.detectedTabs,
    processedTabs: counts.processedTabs,
    spreadsheetRows: counts.spreadsheetRows,
    rosterAdded,
    rosterUpdated,
    hadErrors: errors.length > 0,
    errors: errors.slice(0, 20),
    startedAt: new Date(at).toISOString(),
    finishedAt: new Date(end).toISOString(),
  };
}

function runSync(state: SheetsState, kind: Kind, reason: Reason, at: number, hiccup = false) {
  switch (kind) {
    case "students":
      return runStudents(state, reason, at);
    case "teachers":
      return runTeachers(state, reason, at, hiccup);
    case "attendance":
      return runAttendance(state, reason, at, hiccup);
    case "grades":
      return runGrades(state, reason, at);
  }
}

function recordFailure(state: SheetsState, kind: Kind, message: string) {
  const st = state.kinds[kind];
  const runId = uid();
  const { log, finishedAt } = makeLogger(st, runId, Date.now());
  log("ERROR", kind === "teachers" ? "SHEETS_TO_DB" : "WORKER", "sync_failed", message);
  finishRun(st, runId, finishedAt(), "FAILED", message);
  if (kind === "grades") st.errors = [{ sheetTitle: "*", message }];
}

function initSheets(): SheetsState {
  const db = getDb();
  const groupNames = db.groups.map((g) => g.name).sort();
  const missing = groupNames[groupNames.length - 1];
  const state: SheetsState = {
    kinds: {
      students: freshKind(true),
      teachers: freshKind(true),
      attendance: freshKind(true),
      grades: freshKind(false),
    },
    studentTabs: ["README", "Template", ...groupNames.filter((n) => n !== missing), ...LEGACY_STUDENT_TABS],
    attendanceDates: {},
    conflicts: [],
  };
  seedConflicts(state);
  const plan: Array<[number, Reason]> = [
    [4320, "admin_force"],
    [1500, "worker"],
    [1440, "admin_sync"],
    [360, "worker"],
    [130, "admin_sync"],
    [6, "worker"],
  ];
  KINDS.forEach((kind, ki) => {
    for (const [min, reason] of plan) {
      const hiccup = min === 1500 && (kind === "attendance" || kind === "teachers");
      runSync(state, kind, reason, Date.now() - min * 60_000 - ki * 17_000, hiccup);
    }
    const st = state.kinds[kind];
    st.lastHeartbeatAt = st.workerEnabled ? minutesAgoIso(0.4) : null;
  });
  return state;
}

const sheets = () => ext<SheetsState>("sheetsSimulation", initSheets);

function tick(state: SheetsState, kind: Kind) {
  const st = state.kinds[kind];
  if (!st.workerEnabled) return;
  const now = Date.now();
  st.lastHeartbeatAt = new Date(now).toISOString();
  if (!connectionError(state, kind)) {
    const last = st.lastSyncAt ? Date.parse(st.lastSyncAt) : 0;
    if (now - last >= INTERVAL_MS) runSync(state, kind, "worker", now);
  }
  persist();
}

function workerInfo(st: KindState) {
  const hb = st.lastHeartbeatAt ? Date.parse(st.lastHeartbeatAt) : null;
  return {
    enabled: st.workerEnabled,
    intervalMs: INTERVAL_MS,
    lastHeartbeatAt: st.lastHeartbeatAt,
    running: st.workerEnabled && hb !== null && Date.now() - hb <= Math.max(INTERVAL_MS * 2, 60_000),
    lastError: null,
  };
}

function recentLogs(st: KindState, kind: Kind) {
  return st.logs
    .slice(-50)
    .reverse()
    .map((l) => ({
      createdAt: l.createdAt,
      level: l.level,
      direction: l.direction,
      action: l.action,
      sheetTitle: l.sheetTitle,
      ...(kind === "students" ? { studentId: l.studentId } : {}),
      ...(kind === "teachers" ? { teacherId: l.teacherId } : {}),
      message: l.message,
    }));
}

function sheetTitlesFor(state: SheetsState, kind: Kind): string[] {
  switch (kind) {
    case "students":
      return studentGroupsStatus(state).allTabs;
    case "teachers":
      return ["README", ...teacherTabs().map((t) => t.name)];
    case "attendance":
      return attendanceCounts(state).detectedTabs;
    case "grades":
      return gradeTabs().map((t) => t.title);
  }
}

function healthOf(state: SheetsState, kind: Kind) {
  const st = state.kinds[kind];
  const spreadsheetId = effectiveId(state, kind);
  const config: Record<string, unknown> = {
    enabled: true,
    workerEnabled: st.workerEnabled,
    workerIntervalMs: INTERVAL_MS,
    spreadsheetId,
    spreadsheetIdMasked: maskSpreadsheetId(spreadsheetId),
    clientEmail: kind === "grades" ? maskEmailGrades(CLIENT_EMAIL) : maskEmail(CLIENT_EMAIL),
    privateKeyProvided: true,
  };
  if (kind === "teachers") {
    config.subjectTabsAllowRegex = null;
    config.subjectTabsDenyRegex = "^README$";
  }
  if (kind === "attendance" || kind === "grades") {
    config.tabsAllowRegex = null;
    config.tabsDenyRegex = null;
  }
  if (kind === "attendance") config.dateFormat = "MM/DD";

  const error = connectionError(state, kind);
  if (error) return { config, connection: { attempted: true, ok: false, error } };
  return {
    config,
    connection: {
      attempted: true,
      ok: true,
      spreadsheet: { id: spreadsheetId, title: SPREADSHEET_TITLES[kind] },
      sheetTitles: sheetTitlesFor(state, kind),
    },
  };
}

function applyConfig(state: SheetsState, kind: Kind, body: any) {
  const st = state.kinds[kind];
  if (typeof body?.workerEnabled === "boolean") {
    st.workerEnabled = body.workerEnabled;
    st.lastHeartbeatAt = body.workerEnabled ? nowIso() : st.lastHeartbeatAt;
  }
  if (body?.spreadsheetId !== undefined) {
    const id = String(body.spreadsheetId ?? "").trim();
    st.override = id && id !== DEFAULT_SPREADSHEET_IDS[kind] ? id : null;
  }
  persist();
}

const LABELS: Record<Kind, string> = {
  students: "Students",
  teachers: "Teachers",
  attendance: "Attendance",
  grades: "Grades",
};

function registerCommon(kind: Kind) {
  const base = `/api/admin/${kind}-sheets`;
  const label = LABELS[kind];

  get(`${base}/health`, () => ok(healthOf(sheets(), kind), `${label} Sheets health fetched`));

  patch(`${base}/config`, (req) => {
    const state = sheets();
    applyConfig(state, kind, req.body);
    const st = state.kinds[kind];
    const effective = effectiveId(state, kind);
    if (kind === "attendance")
      return ok(
        {
          attendanceSpreadsheetId: st.override,
          attendanceSpreadsheetIdMasked: maskSpreadsheetId(st.override),
          workerEnabled: st.workerEnabled,
        },
        "Attendance Sheets config updated",
      );
    if (kind === "grades")
      return ok(
        {
          gradesSpreadsheetId: st.override,
          gradesSpreadsheetIdMasked: maskSpreadsheetId(st.override),
          workerEnabled: st.workerEnabled,
        },
        "Grades Sheets config updated",
      );
    return ok(
      { spreadsheetId: effective, spreadsheetIdMasked: maskSpreadsheetId(effective), workerEnabled: st.workerEnabled },
      `${label} Sheets config updated`,
    );
  });

  const syncHandler = (reason: Reason) => async () => {
    await sleep(500 + Math.random() * 700);
    const state = sheets();
    const error = connectionError(state, kind);
    if (error) {
      recordFailure(state, kind, error);
      persist();
      return fail(500, kind === "teachers" ? `Teachers Sheets sync failed: ${error}` : error);
    }
    const result = runSync(state, kind, reason, Date.now());
    persist();
    const forced = reason === "admin_force" && kind !== "grades";
    return ok(result, `${label} Sheets ${forced ? "force sync" : "sync"} completed`);
  };
  post(`${base}/sync`, syncHandler("admin_sync"));
  post(`${base}/force-sync`, syncHandler("admin_force"));

  get(`${base}/status`, () => {
    const state = sheets();
    tick(state, kind);
    const st = state.kinds[kind];
    const spreadsheetId = effectiveId(state, kind);
    const common = {
      enabled: true,
      spreadsheetId,
      spreadsheetIdMasked: maskSpreadsheetId(spreadsheetId),
      lastRunId: st.lastRunId,
      lastStatus: st.lastStatus,
      lastSyncAt: st.lastSyncAt,
      lastSuccessAt: st.lastSuccessAt,
      lastError: st.lastError,
      worker: workerInfo(st),
      recentLogs: recentLogs(st, kind),
    };
    if (kind === "students") {
      const c = studentCounts(state);
      return ok(
        {
          ...common,
          dbToSheetsEnabled: true,
          detectDeletes: false,
          syncedStudents: c.syncedStudents,
          spreadsheetRows: c.spreadsheetRows,
          detectedGroups: c.gs.validGroupTabs,
          openConflicts: state.conflicts.filter((x) => x.status === "OPEN").length,
        },
        "Students Sheets status fetched",
      );
    }
    if (kind === "teachers") {
      const tabs = teacherTabs();
      return ok(
        {
          ...common,
          detectedSubjects: tabs.map((t) => t.name),
          syncedTeachers: getDb().teachers.length,
          spreadsheetRows: tabs.reduce((sum, t) => sum + t.rows, 0),
        },
        "Teachers Sheets status fetched",
      );
    }
    if (kind === "attendance") {
      const c = attendanceCounts(state);
      return ok(
        {
          ...common,
          dbToSheetsEnabled: true,
          detectedTabs: c.detectedTabs,
          processedTabs: c.processedTabs,
          syncedLessons: c.syncedLessons,
          syncedRecords: c.syncedRecords,
          rosterAdded: st.rosterAdded,
          rosterUpdated: st.rosterUpdated,
          spreadsheetRows: c.spreadsheetRows,
        },
        "Attendance Sheets status fetched",
      );
    }
    const c = gradeCounts();
    return ok(
      {
        ...common,
        detectedTabs: c.detectedTabs,
        processedTabs: c.processedTabs,
        spreadsheetRows: c.spreadsheetRows,
        rosterAdded: st.rosterAdded,
        rosterUpdated: st.rosterUpdated,
        errors: st.errors,
      },
      "Grades Sheets status fetched",
    );
  });
}

KINDS.forEach(registerCommon);

// --- students: groups & conflicts ---

get("/api/admin/students-sheets/groups/status", () =>
  ok(studentGroupsStatus(sheets()), "Students Sheets groups status fetched"),
);

post("/api/admin/students-sheets/groups/sync", async () => {
  await sleep(400 + Math.random() * 400);
  const state = sheets();
  const error = connectionError(state, "students");
  if (error) return fail(500, error);
  const db = getDb();
  const gs = studentGroupsStatus(state);
  const st = state.kinds.students;
  const { log } = makeLogger(st, uid(), Date.now());
  const tabSet = new Set(gs.allTabs);
  const createdTabs: string[] = [];
  let skippedExistingTabs = 0;
  for (const g of gs.dbGroups) {
    if (tabSet.has(g.name)) {
      skippedExistingTabs++;
      continue;
    }
    state.studentTabs.push(g.name);
    createdTabs.push(g.name);
    log("INFO", "DB_TO_SHEETS", "GROUP_TAB_CREATED", `Created tab "${g.name}" with ${STUDENT_COLUMNS.length} header columns`, { sheetTitle: g.name });
  }
  const createdDbGroups: string[] = [];
  const now = nowIso();
  for (const tab of gs.validTabsMissingDbGroups) {
    db.groups.push({ id: uid(), name: tab, cohortId: null, parentGroupId: null, createdAt: now, updatedAt: now });
    createdDbGroups.push(tab);
    log("INFO", "SHEETS_TO_DB", "GROUP_CREATED", `Created DB group "${tab}" from sheet tab`, { sheetTitle: tab });
  }
  if (!createdTabs.length && !createdDbGroups.length)
    log("INFO", "WORKER", "GROUPS_IN_SYNC", "Groups already in sync — nothing to create");
  if (st.logs.length > MAX_LOGS) st.logs = st.logs.slice(-MAX_LOGS);
  persist();
  return ok(
    { createdTabs, createdDbGroups, skippedExistingTabs, skippedExistingDbGroups: 0 },
    "Students Sheets groups sync completed",
  );
});

get("/api/admin/students-sheets/conflicts", (req) => {
  const status = req.query.status === "RESOLVED" || req.query.status === "OPEN" ? req.query.status : "OPEN";
  const take = Math.min(Math.max(num(req.query.take, 50), 1), 200);
  const skip = Math.max(num(req.query.skip, 0), 0);
  const items = sheets()
    .conflicts.filter((c) => c.status === status)
    .sort((a, b) => b.detectedAt.localeCompare(a.detectedAt))
    .slice(skip, skip + take)
    .map((c) => ({
      id: c.id,
      status: c.status,
      resolution: c.resolution,
      spreadsheetId: c.spreadsheetId,
      sheetTitle: c.sheetTitle,
      rowNumber: c.rowNumber,
      studentId: c.studentId,
      message: c.message,
      detectedAt: c.detectedAt,
      resolvedAt: c.resolvedAt,
    }));
  return ok({ status, items }, "Students Sheets conflicts fetched");
});

get("/api/admin/students-sheets/conflicts/:id", (req) => {
  const c = sheets().conflicts.find((x) => x.id === req.params.id);
  if (!c) return fail(404, "CONFLICT_NOT_FOUND");
  return ok(c, "Students Sheets conflict fetched");
});

post("/api/admin/students-sheets/conflicts/:id/resolve", (req) => {
  const state = sheets();
  const c = state.conflicts.find((x) => x.id === req.params.id);
  if (!c) return fail(404, "CONFLICT_NOT_FOUND");
  if (c.status !== "OPEN") return fail(400, "CONFLICT_NOT_OPEN");
  const body = req.body ?? {};
  const resolution = body.resolution;
  if (resolution !== "KEEP_SHEET" && resolution !== "KEEP_DB" && resolution !== "MERGE")
    return fail(400, "INVALID_RESOLUTION");

  const raw = resolution === "KEEP_SHEET" ? c.sheetPayload : resolution === "KEEP_DB" ? c.dbPayload : body.mergedPayload;
  if (!raw || typeof raw !== "object") return fail(400, "CONFLICT_MISSING_PAYLOAD");
  const finalPayload: Payload = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) finalPayload[k] = v == null ? "" : String(v);
  if (resolution === "MERGE") {
    finalPayload.student_uuid = c.dbPayload?.student_uuid ?? finalPayload.student_uuid ?? "";
    finalPayload.student_number = c.dbPayload?.student_number ?? finalPayload.student_number ?? "";
  }

  const st = state.kinds.students;
  const { log } = makeLogger(st, uid(), Date.now());
  const sheetTitle = finalPayload.group || c.sheetTitle;
  if (resolution === "KEEP_DB") {
    if (!String(finalPayload.fullname ?? "").trim()) return fail(400, "CONFLICT_PAYLOAD_MISSING_FULLNAME");
    log("INFO", "DB_TO_SHEETS", "CONFLICT_RESOLVED", `Conflict resolved (KEEP_DB): sheet row ${c.rowNumber ?? "?"} overwritten with DB values`, { sheetTitle, studentId: c.studentId });
  } else {
    applyPayloadToDb(state, finalPayload, c.sheetTitle);
    log("INFO", "SHEETS_TO_DB", "CONFLICT_RESOLVED", `Conflict resolved (${resolution}): DB record and sheet row updated for ${finalPayload.fullname}`, { sheetTitle, studentId: c.studentId });
  }
  if (st.logs.length > MAX_LOGS) st.logs = st.logs.slice(-MAX_LOGS);

  const now = nowIso();
  c.status = "RESOLVED";
  c.resolution = resolution;
  c.resolvedAt = now;
  c.updatedAt = now;
  persist();
  return ok(c, "Students Sheets conflict resolved");
});

// --- attendance: tabs, create, preview ---

function decodeTitle(raw: unknown): string {
  let current = String(raw ?? "").trim();
  for (let i = 0; i < 2; i++) {
    try {
      const decoded = decodeURIComponent(current);
      if (decoded === current) break;
      current = decoded;
    } catch {
      break;
    }
  }
  return current.trim();
}

const headerDate = (iso: string) => `${iso.slice(5, 7)}/${iso.slice(8, 10)}`;

function normalizeDate(value: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : isoDate(d);
}

get("/api/admin/attendance-sheets/tabs", () => {
  const state = sheets();
  const error = connectionError(state, "attendance");
  if (error) return fail(500, error);
  const items: Array<{ sheetTitle: string; groupName: string; subjectName: string; groupId: string | null; subjectId: string | null }> =
    attendancePairs(state).map((p) => ({
      sheetTitle: p.title,
      groupName: p.group.name,
      subjectName: p.subject.name,
      groupId: p.group.id,
      subjectId: p.subject.id,
    }));
  const idx = LEGACY_ATTENDANCE_TAB.lastIndexOf("_");
  items.push({
    sheetTitle: LEGACY_ATTENDANCE_TAB,
    groupName: LEGACY_ATTENDANCE_TAB.slice(0, idx),
    subjectName: LEGACY_ATTENDANCE_TAB.slice(idx + 1),
    groupId: null,
    subjectId: null,
  });
  return ok({ items }, "Attendance Sheets tabs fetched");
});

post("/api/admin/attendance-sheets/tabs", async (req) => {
  const { groupId, subjectId, dates, assignmentCount } = req.body ?? {};
  if (!groupId || !subjectId || !Array.isArray(dates)) return fail(400, "groupId, subjectId, dates[] are required");
  const provided = assignmentCount !== undefined && assignmentCount !== null && assignmentCount !== "";
  const n = provided ? Number(assignmentCount) : undefined;
  if (provided && (!Number.isFinite(n) || (n ?? 0) <= 0)) return fail(400, "assignmentCount must be a positive number");
  const cleaned = (dates as unknown[]).map((d) => String(d ?? "").trim()).filter(Boolean);
  if (!cleaned.length) return fail(400, "At least one date is required");

  const state = sheets();
  const error = connectionError(state, "attendance");
  if (error) return fail(500, error);
  const db = getDb();
  const group = byId(db.groups, groupId);
  if (!group) return fail(400, "GROUP_NOT_FOUND");
  const subject = byId(db.subjects, subjectId);
  if (!subject) return fail(400, "SUBJECT_NOT_FOUND");
  const normalized: string[] = [];
  for (const d of cleaned) {
    const iso = normalizeDate(d);
    if (!iso) return fail(400, "INVALID_DATE");
    normalized.push(iso);
  }
  await sleep(300 + Math.random() * 300);

  const key = `${group.id}|${subject.id}`;
  const before = attendancePairs(state).find((p) => p.key === key);
  const existing = new Set(before?.dates ?? []);
  const toAdd = [...new Set(normalized)].filter((d) => !existing.has(d)).sort();
  state.attendanceDates[key] = [...new Set([...(state.attendanceDates[key] ?? []), ...toAdd])].sort();
  const sheetTitle = `${group.name}_${subject.name}`;

  const att = state.kinds.attendance;
  const attLog = makeLogger(att, uid(), Date.now()).log;
  attLog("INFO", "DB_TO_SHEETS", "tab_ensure_start", `Ensuring tab "${sheetTitle}" with ${normalized.length} lesson date(s)`, { sheetTitle });
  attLog("INFO", "DB_TO_SHEETS", "tab_ensure_done", before ? `Tab updated: ${toAdd.length} date column(s) added` : `Tab created with ${toAdd.length} date column(s)`, { sheetTitle });
  if (att.logs.length > MAX_LOGS) att.logs = att.logs.slice(-MAX_LOGS);

  if (n !== undefined) {
    const exists = db.gradeBooks.some((b) => b.groupId === group.id && b.subjectId === subject.id);
    if (!exists) {
      db.gradeBooks.push({ id: uid(), groupId: group.id, subjectId: subject.id, assignmentCount: Math.floor(n), updatedAt: nowIso() });
      const gr = state.kinds.grades;
      makeLogger(gr, uid(), Date.now()).log("INFO", "DB_TO_SHEETS", "tab_created", `Grades tab "${sheetTitle}" created with HW1–HW${Math.floor(n)} and ${groupStudentIds(group.id).length} roster rows`, { sheetTitle });
      if (gr.logs.length > MAX_LOGS) gr.logs = gr.logs.slice(-MAX_LOGS);
    }
  }
  persist();
  return created({ sheetTitle, createdTab: !before, addedDates: toAdd.length }, "Attendance Sheets tab ensured");
});

get("/api/admin/attendance-sheets/preview", (req) => {
  const sheetTitle = decodeTitle(req.query.sheetTitle);
  if (!sheetTitle) return fail(400, "sheetTitle is required");
  const takeRaw = num(req.query.takeRows, 25);
  const take = Math.min(Math.max(takeRaw, 1), 200);
  const state = sheets();
  const error = connectionError(state, "attendance");
  if (error) return fail(400, "SHEET_ID_NOT_FOUND");

  if (sheetTitle === LEGACY_ATTENDANCE_TAB) {
    const rows = [
      ["student_uuid", "student_number", "fullname", "09/02", "09/09", "09/16"],
      ["", "20210041", "Abdullayev Sardor", "P", "P", "L"],
      ["", "20210042", "Ergasheva Madina", "P", "A", "P"],
      ["", "20210043", "Tursunov Jamshid", "P", "P", "P"],
    ];
    return ok({ sheetTitle, rows: rows.slice(0, take) }, "Attendance Sheets preview fetched");
  }

  const pair = attendancePairs(state).find((p) => p.title === sheetTitle);
  if (!pair) return fail(400, `Unable to parse range: ${sheetTitle}!A1:ZZ`);
  const marks = new Map<string, AttendanceMark["status"]>();
  for (const m of getDb().attendanceMarks) {
    if (m.groupId === pair.group.id && m.subjectId === pair.subject.id) marks.set(`${m.studentId}|${m.date}`, m.status);
  }
  const rows: string[][] = [["student_uuid", "student_number", "fullname", ...pair.dates.map(headerDate)]];
  for (const s of roster(pair.group.id)) {
    rows.push([
      s.id,
      s.studentNumber ?? "",
      s.fullName,
      ...pair.dates.map((d) => {
        const k = `${s.id}|${d}`;
        const status = marks.has(k) ? (marks.get(k) ?? null) : defaultAttendance(s.id, pair.subject.id, d);
        return status ? (ATT_CODE[status] ?? "") : "";
      }),
    ]);
  }
  return ok({ sheetTitle, rows: rows.slice(0, take) }, "Attendance Sheets preview fetched");
});

// --- grades: tabs, preview, update ---

function gradeMatrix(tab: GradeTab): string[][] {
  const marks = new Map<string, number | null>();
  for (const m of getDb().gradeMarks) {
    if (m.groupId === tab.group.id && m.subjectId === tab.subject.id) marks.set(`${m.studentId}|${m.assignmentIndex}`, m.grade);
  }
  const count = tab.book.assignmentCount;
  const hw = Array.from({ length: count }, (_, i) => i);
  const rows: string[][] = [["student_uuid", "student_number", "fullname", ...hw.map((i) => `HW${i + 1}`)]];
  for (const s of roster(tab.group.id)) {
    rows.push([
      s.id,
      s.studentNumber ?? "",
      s.fullName,
      ...hw.map((i) => {
        const k = `${s.id}|${i}`;
        const grade = marks.has(k) ? (marks.get(k) ?? null) : defaultGrade(s.id, tab.subject.id, i);
        return grade === null ? "" : String(grade);
      }),
    ]);
  }
  return rows;
}

function parseScore(raw: unknown): number | null {
  const v = String(raw ?? "").trim().replace(",", ".");
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

get("/api/admin/grades-sheets/tabs", () => {
  const state = sheets();
  const error = connectionError(state, "grades");
  if (error) return fail(500, error);
  const items = gradeTabs().map((t) => ({ sheetTitle: t.title, groupName: t.group.name, subjectName: t.subject.name }));
  return ok({ items }, "Grades Sheets tabs fetched");
});

get("/api/admin/grades-sheets/preview", (req) => {
  const sheetTitle = String(req.query.sheetTitle ?? "").trim();
  if (!sheetTitle) return fail(400, "TAB_REQUIRED");
  const take = Math.min(Math.max(num(req.query.takeRows, 60), 1), 200);
  const state = sheets();
  const error = connectionError(state, "grades");
  if (error) return fail(500, error);
  const tab = gradeTabs().find((t) => t.title === sheetTitle);
  if (!tab) return fail(500, `Unable to parse range: ${sheetTitle}!A1:ZZ`);
  return ok({ sheetTitle, rows: gradeMatrix(tab).slice(0, take) }, "Grades Sheets preview fetched");
});

post("/api/admin/grades-sheets/update", async (req) => {
  const body = req.body ?? {};
  const sheetTitle = typeof body.sheetTitle === "string" ? body.sheetTitle.trim() : "";
  if (!sheetTitle) return fail(400, "TAB_REQUIRED");
  if (!sheetTitle.includes("_")) return fail(400, "GRADES_SHEETS_TAB_NOT_ALLOWED");
  const state = sheets();
  const error = connectionError(state, "grades");
  if (error) return fail(500, error);
  const tab = gradeTabs().find((t) => t.title === sheetTitle);
  if (!tab) return fail(500, `Unable to parse range: ${sheetTitle}!A1:ZZ`);

  let assignmentCountPrevious: number | null = null;
  let assignmentCountEnsured: number | null = null;
  let assignmentCountIncreasedBy = 0;
  if (body.assignmentCount !== undefined && body.assignmentCount !== null) {
    const desired = Math.floor(Number(body.assignmentCount));
    if (!Number.isFinite(desired) || desired <= 0) return fail(400, "INVALID_ASSIGNMENT_COUNT");
    if (desired > 200) return fail(400, "ASSIGNMENT_COUNT_TOO_LARGE");
    assignmentCountPrevious = tab.book.assignmentCount;
    assignmentCountEnsured = desired;
    assignmentCountIncreasedBy = Math.max(0, desired - tab.book.assignmentCount);
    tab.book.assignmentCount = desired;
  }

  const db = getDb();
  const now = nowIso();
  let updatedGradeCells = 0;
  if (Array.isArray(body.gradeValues)) {
    const start = Math.max(2, Math.floor(num(body.gradeStartRowNumber, 2)));
    const matrix = body.gradeValues as unknown[];
    const colCount = Math.max(0, ...matrix.map((r) => (Array.isArray(r) ? r.length : 0)));
    if (matrix.length && colCount) {
      const students = roster(tab.group.id);
      const existing = new Map(
        db.gradeMarks
          .filter((m) => m.groupId === tab.group.id && m.subjectId === tab.subject.id)
          .map((m) => [`${m.studentId}|${m.assignmentIndex}`, m]),
      );
      matrix.forEach((row, ri) => {
        const student = students[start - 2 + ri];
        if (!student || !Array.isArray(row)) return;
        row.forEach((cell, ci) => {
          const grade = parseScore(cell);
          const mark = existing.get(`${student.id}|${ci}`);
          if (mark) {
            mark.grade = grade;
            mark.updatedAt = now;
          } else {
            const fresh = {
              id: uid(),
              groupId: tab.group.id,
              subjectId: tab.subject.id,
              studentId: student.id,
              assignmentIndex: ci,
              grade,
              updatedAt: now,
            };
            db.gradeMarks.push(fresh);
            existing.set(`${student.id}|${ci}`, fresh);
          }
        });
      });
      updatedGradeCells = matrix.length * colCount;
    }
  }
  tab.book.updatedAt = now;

  const gr = state.kinds.grades;
  const { log } = makeLogger(gr, uid(), Date.now());
  if (assignmentCountIncreasedBy)
    log("INFO", "DB_TO_SHEETS", "hw_columns_added", `Added ${assignmentCountIncreasedBy} HW column(s) to "${sheetTitle}"`, { sheetTitle });
  log("INFO", "DB_TO_SHEETS", "tab_updated", `Wrote ${updatedGradeCells} grade cells to "${sheetTitle}"`, { sheetTitle });
  if (gr.logs.length > MAX_LOGS) gr.logs = gr.logs.slice(-MAX_LOGS);
  persist();
  await sleep(250 + Math.random() * 250);

  return ok(
    { sheetTitle, assignmentCountPrevious, assignmentCountEnsured, assignmentCountIncreasedBy, updatedGradeCells },
    "Grades tab updated",
  );
});
