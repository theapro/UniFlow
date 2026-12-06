"use client";

import {
  closestCenter,
  DndContext,
  DragOverlay,
  PointerSensor,
  type DragCancelEvent,
  type DragEndEvent,
  type DragStartEvent,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { Loader2 } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import {
  groupsApi,
  monthlyScheduleApi,
  roomsApi,
  subjectsApi,
  teachersApi,
  timeSlotsApi,
} from "@/lib/api";

import {
  ClassroomCard,
  LessonCard,
  SubjectCard,
  TeacherCard,
} from "../ScheduleCards";
import type {
  CellRef,
  DragItem,
  DepartmentGroupAssignment,
  GroupMeta,
  IdName,
  LessonDraft,
  LessonCardState,
  ScheduleGridState,
  SubjectMeta,
  Teacher,
  TimeSlot,
} from "../types";
import {
  generateDatesForMonthFromStartDateUTC,
  toMonthYearUTC,
} from "../utils/date";
import {
  getLessonAtCell,
  parseCellDroppableId,
  setLessonAtCell,
} from "../utils/grid";
import {
  deptKeyToDepartment,
  parseDeptGroupCellDroppableId,
} from "../utils/departmentGroupGrid";
import { getDepartmentRank, sortGroupIdsForPosition } from "../utils/department";
import {
  buildTimetableRows,
  getMissingTimeSlotSlotNumber,
  isMissingTimeSlotId,
} from "../utils/timeSlots";

import {
  ScheduleBuilderContextProvider,
  type ScheduleBuilderCtx,
} from "./ScheduleBuilderContext";

type MonthlyScheduleRow = {
  id: string;
  date: string; // YYYY-MM-DD
  weekday: string;
  timeSlotId: string;
  groupId: string;
  teacherId: string;
  subjectId: string;
  roomId: string | null;
  note?: string | null;
  timeSlot?: TimeSlot;
};

type StoredLayoutV1 = {
  v: 1;
  assignments: DepartmentGroupAssignment[];
  groupOrder: Array<string | null>;
};

const MAX_POSITION_COLS = 30;

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

function todayISODateUTC() {
  const now = new Date();
  return `${now.getUTCFullYear()}-${pad2(now.getUTCMonth() + 1)}-${pad2(
    now.getUTCDate(),
  )}`;
}

function primaryCellKey(date: string, timeSlotId: string, groupId: string) {
  return `${date}@@${timeSlotId}@@${groupId}`;
}

function normalizePositions(assignments: DepartmentGroupAssignment[]) {
  const used = Array.from(new Set(assignments.map((a) => a.position)))
    .filter((n) => Number.isInteger(n) && n >= 0)
    .sort((a, b) => a - b);

  const positionMap = new Map<number, number>();
  used.forEach((oldPos, idx) => positionMap.set(oldPos, idx));

  const normalized: DepartmentGroupAssignment[] = assignments
    .map((a) => {
      const newPos = positionMap.get(a.position);
      if (typeof newPos !== "number") return null;
      return { ...a, position: newPos };
    })
    .filter(Boolean) as DepartmentGroupAssignment[];

  normalized.sort((a, b) => {
    if (a.position !== b.position) return a.position - b.position;
    if (a.department !== b.department)
      return a.department.localeCompare(b.department);
    return a.groupId.localeCompare(b.groupId);
  });

  return { normalized, positionCount: used.length, positionMap };
}

function monthToFirstDayISO(value: string | null | undefined): string | null {
  const raw = String(value ?? "").trim();
  const m = /^([0-9]{4})-([0-9]{2})$/.exec(raw);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (!Number.isFinite(year) || year < 2000 || year > 2100) return null;
  if (!Number.isFinite(month) || month < 1 || month > 12) return null;
  return `${m[1]}-${m[2]}-01`;
}

function layoutStorageKey(year: number, month: number) {
  return `uniflow.admin.scheduleBuilder.layout.v1:${year}-${pad2(month)}`;
}

function readStoredLayout(key: string): StoredLayoutV1 | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.v !== 1) return null;
    const assignments = Array.isArray(parsed.assignments)
      ? (parsed.assignments as DepartmentGroupAssignment[])
      : [];
    const groupOrder = Array.isArray(parsed.groupOrder)
      ? (parsed.groupOrder as Array<string | null>)
      : [];
    return { v: 1, assignments, groupOrder };
  } catch {
    return null;
  }
}

function writeStoredLayout(key: string, value: StoredLayoutV1) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore quota / privacy-mode write errors
  }
}

export function ScheduleBuilderProvider(props: {
  children: React.ReactNode;
  readOnly?: boolean;
  initialMonth?: string | null;
}) {
  const readOnly = Boolean(props.readOnly);
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchKey = useMemo(
    () => searchParams?.toString() ?? "",
    [searchParams],
  );
  const [firstLessonDate, setFirstLessonDate] = useState(() => {
    return monthToFirstDayISO(props.initialMonth) ?? todayISODateUTC();
  });

  useEffect(() => {
    const next = monthToFirstDayISO(props.initialMonth);
    if (!next) return;
    setFirstLessonDate((prev) => (prev === next ? prev : next));
  }, [props.initialMonth]);

  const [loadingMeta, setLoadingMeta] = useState(false);
  const [loadingGrid, setLoadingGrid] = useState(false);
  const [pageBusy, setPageBusy] = useState<{ label?: string } | null>(null);

  // Prevent full-page overlay from getting stuck during mode switches/navigation.
  useEffect(() => {
    setPageBusy(null);
  }, [readOnly, pathname, searchKey]);

  const [groups, setGroups] = useState<GroupMeta[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [subjects, setSubjects] = useState<SubjectMeta[]>([]);
  const [classrooms, setClassrooms] = useState<IdName[]>([]);
  const [timeSlots, setTimeSlots] = useState<TimeSlot[]>([]);

  // Primary group per position (index = position). Positions are dynamic.
  const [groupOrder, setGroupOrder] = useState<Array<string | null>>([]);

  // Count of *used* positions (columns with at least one group assigned).
  const [positionCount, setPositionCount] = useState(0);
  const maxPositionCount = MAX_POSITION_COLS;

  const [grid, setGrid] = useState<ScheduleGridState>({});

  const [departmentGroupAssignments, setDepartmentGroupAssignments] = useState<
    DepartmentGroupAssignment[]
  >([]);

  // UI-only: primary cell key -> covered groupIds
  const [lessonGroupSpans, setLessonGroupSpans] = useState<
    Record<string, string[]>
  >({});

  const [activeDrag, setActiveDrag] = useState<DragItem | null>(null);

  const { month, year } = useMemo(
    () => toMonthYearUTC(firstLessonDate),
    [firstLessonDate],
  );

  const layoutKey = useMemo(() => layoutStorageKey(year, month), [year, month]);
  const hasStoredLayoutRef = useRef(false);
  const [layoutHydrated, setLayoutHydrated] = useState(false);

  const datesInView = useMemo(
    () => generateDatesForMonthFromStartDateUTC(firstLessonDate),
    [firstLessonDate],
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

  const subjectsById = useMemo(() => {
    const map = new Map<string, SubjectMeta>();
    for (const s of subjects) map.set(s.id, s);
    return map;
  }, [subjects]);

  const teachersById = useMemo(() => {
    const map = new Map<string, Teacher>();
    for (const t of teachers) map.set(t.id, t);
    return map;
  }, [teachers]);

  const classroomsById = useMemo(() => {
    const map = new Map<string, IdName>();
    for (const r of classrooms) map.set(r.id, r);
    return map;
  }, [classrooms]);

  const groupsById = useMemo(() => {
    const map = new Map<string, GroupMeta>();
    for (const g of groups) map.set(g.id, g);
    return map;
  }, [groups]);

  const groupsInOrder = useMemo(() => {
    const out: GroupMeta[] = [];
    for (let pos = 0; pos < positionCount; pos += 1) {
      const ids = sortGroupIdsForPosition(departmentGroupAssignments, pos);
      const preferred = groupOrder[pos] ?? null;
      const chosen =
        preferred && ids.includes(preferred) ? preferred : (ids[0] ?? null);
      if (!chosen) continue;
      const g = groupsById.get(chosen);
      if (g) out.push(g);
    }
    return out;
  }, [departmentGroupAssignments, groupOrder, groupsById, positionCount]);

  const hasSelectedGroups = useMemo(
    () => groupsInOrder.length > 0,
    [groupsInOrder.length],
  );

  const timetableRows = useMemo(
    () => buildTimetableRows(timeSlots),
    [timeSlots],
  );

  // Trailing "+" add column (hidden when max is reached).
  const groupCols = positionCount + (positionCount < maxPositionCount ? 1 : 0);

  const gridTemplateColumns = useMemo(() => {
    return `160px 90px 120px repeat(${groupCols}, 180px)`;
  }, [groupCols]);

  // Layout (department rows + primary group per column) is UI state and must survive refresh.
  // Persist per month/year in localStorage.
  useEffect(() => {
    hasStoredLayoutRef.current = false;
    setLayoutHydrated(false);

    const stored = readStoredLayout(layoutKey);
    hasStoredLayoutRef.current = Boolean(stored);

    if (stored) {
      setDepartmentGroupAssignments(stored.assignments);
      setGroupOrder(stored.groupOrder);
    } else {
      // New month (or cleared storage): start with empty layout.
      setDepartmentGroupAssignments([]);
      setGroupOrder([]);
    }

    // Spans are UI-only and should not leak between months.
    setLessonGroupSpans({});
    setLayoutHydrated(true);
  }, [layoutKey]);

  useEffect(() => {
    if (readOnly) return;
    if (!layoutHydrated) return;

    const isEmptyLayout =
      departmentGroupAssignments.length === 0 && groupOrder.length === 0;
    if (isEmptyLayout && !hasStoredLayoutRef.current) return;

    writeStoredLayout(layoutKey, {
      v: 1,
      assignments: departmentGroupAssignments,
      groupOrder,
    });
    hasStoredLayoutRef.current = true;
  }, [
    departmentGroupAssignments,
    groupOrder,
    layoutHydrated,
    layoutKey,
    readOnly,
  ]);

  useEffect(() => {
    let active = true;
    const run = async () => {
      setLoadingMeta(true);
      try {
        const [gRes, tRes, sRes, rRes, tsRes] = await Promise.all([
          groupsApi.list({ take: 500 }),
          teachersApi.list({ take: 500 }),
          subjectsApi.list({ take: 500 }),
          roomsApi.list({ take: 500 }),
          timeSlotsApi.list(),
        ]);

        if (!active) return;
        setGroups((gRes.data?.data ?? []) as GroupMeta[]);
        setTeachers((tRes.data?.data ?? []) as Teacher[]);
        setSubjects((sRes.data?.data ?? []) as IdName[]);
        setClassrooms((rRes.data?.data ?? []) as IdName[]);
        setTimeSlots((tsRes.data?.data ?? []) as TimeSlot[]);
      } catch (err: any) {
        if (!active) return;
        toast.error(
          err?.response?.data?.message ?? "Failed to load schedule data",
        );
      } finally {
        if (active) setLoadingMeta(false);
      }
    };

    void run();
    return () => {
      active = false;
    };
  }, []);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const reloadGrid = useCallback(async () => {
    setLoadingGrid(true);
    try {
      const res = await monthlyScheduleApi.list({ month, year });
      if (!mountedRef.current) return;

      const rows = (res.data?.data ?? []) as MonthlyScheduleRow[];
      let nextGrid: ScheduleGridState = {};
      for (const r of rows) {
        nextGrid = setLessonAtCell(
          nextGrid,
          { date: r.date, timeSlotId: r.timeSlotId, groupId: r.groupId },
          {
            kind: "saved",
            scheduleId: r.id,
            subjectId: r.subjectId,
            teacherId: r.teacherId,
            roomId: r.roomId,
            note: r.note ?? null,
          },
        );
      }

      // If there is no stored layout yet, derive a reasonable default from saved lessons
      // (one group per column). IMPORTANT: if a layout exists in storage, do NOT override it.
      if (!hasStoredLayoutRef.current) {
        const deptByGroup = new Map<string, string>();
        const nameByGroup = new Map<string, string>();
        for (const r of rows as any[]) {
          deptByGroup.set(r.groupId, String(r.group?.parentGroup?.name ?? "IT"));
          nameByGroup.set(r.groupId, String(r.group?.name ?? r.groupId));
        }
        const assignments: DepartmentGroupAssignment[] = [];
        const groupIds = Array.from(deptByGroup.keys())
          .sort(
            (a, b) =>
              getDepartmentRank(deptByGroup.get(a) as DepartmentGroupAssignment["department"]) -
                getDepartmentRank(deptByGroup.get(b) as DepartmentGroupAssignment["department"]) ||
              (nameByGroup.get(a) ?? a).localeCompare(nameByGroup.get(b) ?? b),
          )
          .slice(0, maxPositionCount);
        groupIds.forEach((groupId, position) => {
          const department = deptByGroup.get(groupId) as DepartmentGroupAssignment["department"];
          assignments.push({ department, position, groupId });
        });

        setDepartmentGroupAssignments(assignments);
        setGroupOrder([]);
      }

      setGrid(nextGrid);
    } catch (err: any) {
      if (!mountedRef.current) return;
      toast.error(err?.response?.data?.message ?? "Failed to load schedule");
      setGrid({});
    } finally {
      if (mountedRef.current) setLoadingGrid(false);
    }
  }, [maxPositionCount, month, year]);

  useEffect(() => {
    void reloadGrid();
  }, [reloadGrid]);

  // Keep positions compact (no gaps) so we don't render empty columns/cells.
  useEffect(() => {
    const {
      normalized,
      positionCount: usedCount,
      positionMap,
    } = normalizePositions(departmentGroupAssignments);

    const changed =
      normalized.length !== departmentGroupAssignments.length ||
      normalized.some((a, i) => {
        const b = departmentGroupAssignments[i];
        return (
          !b ||
          a.department !== b.department ||
          a.position !== b.position ||
          a.groupId !== b.groupId
        );
      });

    if (changed) {
      setDepartmentGroupAssignments(normalized);
      return;
    }

    setPositionCount(usedCount);

    // Ensure groupOrder stays valid for each position.
    setGroupOrder((prev) => {
      const remapped: Array<string | null> = Array.from(
        { length: usedCount },
        () => null,
      );

      for (let oldPos = 0; oldPos < prev.length; oldPos += 1) {
        const newPos = positionMap.get(oldPos);
        if (typeof newPos !== "number") continue;
        remapped[newPos] = prev[oldPos] ?? null;
      }

      for (let pos = 0; pos < usedCount; pos += 1) {
        const ids = sortGroupIdsForPosition(departmentGroupAssignments, pos);
        const current = remapped[pos];
        if (current && ids.includes(current)) continue;
        remapped[pos] = ids.length ? ids[0] : null;
      }

      return remapped;
    });
  }, [departmentGroupAssignments]);

  const onDragStart = (e: DragStartEvent) => {
    if (readOnly) return;
    setActiveDrag((e.active.data.current as any) ?? null);
  };

  const onDragCancel = (_e: DragCancelEvent) => {
    setActiveDrag(null);
  };

  const onDragEnd = async (e: DragEndEvent) => {
    if (readOnly) {
      setActiveDrag(null);
      return;
    }
    const overId = e.over?.id ? String(e.over.id) : "";
    const activeId = e.active?.id ? String(e.active.id) : "";
    const activeData =
      (e.active.data.current as DragItem | undefined) ?? undefined;

    // Reordering group columns is intentionally disabled with fixed slots.

    // Assign department/group prep cell.
    if (activeData?.type === "group") {
      const deptCell = parseDeptGroupCellDroppableId(overId);
      if (deptCell) {
        const department = deptKeyToDepartment(deptCell.departmentKey);
        const position = deptCell.position;

        const group = groupsById.get(activeData.groupId);
        if (!group) {
          toast.error("Unknown group. Refresh the page and try again.");
          setActiveDrag(null);
          return;
        }
        const groupDepartment = group?.parentGroup?.name
          ? String(group.parentGroup.name)
          : null;
        if (!groupDepartment) {
          toast.error(
            "This group is missing a department. Refresh the page and try again.",
          );
          setActiveDrag(null);
          return;
        }

        if (groupDepartment !== department) {
          toast.error(`This group belongs to ${groupDepartment}`);
          setActiveDrag(null);
          return;
        }

        // Special rule: Employability/Cowork is cohort-wide.
        // When dropped under a specific IT cohort column, it must match that cohort
        // and will automatically apply to all IT columns for that cohort.
        if (department === "Employability/Cowork") {
          const itAtPos = departmentGroupAssignments.find(
            (a) => a.department === "IT" && a.position === position,
          );
          const itGroup = itAtPos ? groupsById.get(itAtPos.groupId) : null;
          const itCohortCode = itGroup?.cohort?.code
            ? String(itGroup.cohort.code)
            : "";

          if (!itGroup || String(itGroup.parentGroup?.name ?? "") !== "IT") {
            toast.error("Select an IT group in that column first");
            setActiveDrag(null);
            return;
          }

          if (!itCohortCode) {
            toast.error("That IT group is missing a cohort");
            setActiveDrag(null);
            return;
          }

          const empCohortCode = group?.cohort?.code
            ? String(group.cohort.code)
            : "";
          if (!empCohortCode) {
            toast.error("Employability/Cowork group is missing a cohort");
            setActiveDrag(null);
            return;
          }

          if (empCohortCode !== itCohortCode) {
            toast.error(
              `Cohort mismatch: expected ${itCohortCode}, got ${empCohortCode}`,
            );
            setActiveDrag(null);
            return;
          }

          const getItCohortAt = (p: number) => {
            const it = departmentGroupAssignments.find(
              (a) => a.department === "IT" && a.position === p,
            );
            const g = it ? groupsById.get(it.groupId) : null;
            if (!g) return null;
            if (String(g.parentGroup?.name ?? "") !== "IT") return null;
            const code = g.cohort?.code ? String(g.cohort.code) : "";
            return code || null;
          };

          let start = position;
          while (start - 1 >= 0 && getItCohortAt(start - 1) === itCohortCode) {
            start -= 1;
          }
          let end = position;
          while (
            end + 1 < maxPositionCount &&
            getItCohortAt(end + 1) === itCohortCode
          ) {
            end += 1;
          }

          if (position >= maxPositionCount) {
            toast.error(`Max columns reached (${maxPositionCount})`);
            setActiveDrag(null);
            return;
          }

          setDepartmentGroupAssignments((prev) => {
            // A group should appear in only one cell total.
            const withoutGroup = prev.filter((a) => a.groupId !== group.id);

            // Clear any Employability/Cowork cells in this cohort span.
            const withoutSpan = withoutGroup.filter(
              (a) =>
                !(
                  a.department === "Employability/Cowork" &&
                  a.position >= start &&
                  a.position <= end
                ),
            );

            return [
              ...withoutSpan,
              { department, position: start, groupId: group.id },
            ];
          });

          setActiveDrag(null);
          return;
        }

        if (position >= maxPositionCount) {
          toast.error(`Max columns reached (${maxPositionCount})`);
          setActiveDrag(null);
          return;
        }

        setDepartmentGroupAssignments((prev) => {
          // A group should appear in only one cell total.
          const withoutGroup = prev.filter(
            (a) => a.groupId !== activeData.groupId,
          );
          // Replace the exact cell (department+position), but DO NOT clear other departments at the same position.
          const withoutCell = withoutGroup.filter(
            (a) => !(a.department === department && a.position === position),
          );
          return [
            ...withoutCell,
            { department, position, groupId: activeData.groupId },
          ];
        });

        // Only set the primary column group for this position if it's empty.
        setGroupOrder((prev) => {
          const next = [...prev];
          while (next.length <= position) next.push(null);
          if (!next[position]) next[position] = activeData.groupId;
          return next;
        });

        setActiveDrag(null);
        return;
      }
    }

    const cell = parseCellDroppableId(overId);
    if (!cell || !activeData) {
      setActiveDrag(null);
      return;
    }

    // Guard: don't allow drops into placeholder/unknown groups.
    if (!groupsById.has(cell.groupId)) {
      toast.error("Select a group in that column first");
      setActiveDrag(null);
      return;
    }

    // Guard: timetable rows must be backed by a real DB TimeSlot.
    if (isMissingTimeSlotId(cell.timeSlotId)) {
      const slotNo = getMissingTimeSlotSlotNumber(cell.timeSlotId);
      toast.error(
        slotNo
          ? `Time slots are not configured (missing slot #${slotNo}). Run backend db seed first.`
          : "Time slots are not configured. Run backend db seed first.",
      );
      setActiveDrag(null);
      return;
    }

    // Guard: if an Employability/Cowork lesson exists for the IT cohort at this date/slot,
    // treat that slot as cohort-wide and block overlapping drops.
    const cohortWideBlocker = (() => {
      const pos = groupsInOrder.findIndex((g) => g.id === cell.groupId);
      if (pos < 0) return null;

      const primary = groupsById.get(cell.groupId);
      const isIT = String(primary?.parentGroup?.name ?? "") === "IT";
      const cohortCode = primary?.cohort?.code
        ? String(primary.cohort.code)
        : "";
      if (!isIT || !cohortCode) return null;

      let start = pos;
      while (start - 1 >= 0) {
        const prev = groupsInOrder[start - 1];
        const prevMeta = groupsById.get(prev.id);
        const prevIsIT = String(prevMeta?.parentGroup?.name ?? "") === "IT";
        const prevCode = prevMeta?.cohort?.code
          ? String(prevMeta.cohort.code)
          : "";
        if (!prevIsIT || prevCode !== cohortCode) break;
        start -= 1;
      }

      let end = pos;
      while (end + 1 < groupsInOrder.length) {
        const next = groupsInOrder[end + 1];
        const nextMeta = groupsById.get(next.id);
        const nextIsIT = String(nextMeta?.parentGroup?.name ?? "") === "IT";
        const nextCode = nextMeta?.cohort?.code
          ? String(nextMeta.cohort.code)
          : "";
        if (!nextIsIT || nextCode !== cohortCode) break;
        end += 1;
      }

      const employability = departmentGroupAssignments
        .filter(
          (a) =>
            a.department === "Employability/Cowork" &&
            a.position >= start &&
            a.position <= end,
        )
        .slice()
        .sort((a, b) => a.position - b.position)[0];

      const employabilityGroupId = employability?.groupId ?? null;
      if (!employabilityGroupId) return null;

      const lesson = getLessonAtCell(grid, {
        date: cell.date,
        timeSlotId: cell.timeSlotId,
        groupId: employabilityGroupId,
      });

      if (!lesson) return null;
      return { groupId: employabilityGroupId, lesson };
    })();

    if (cohortWideBlocker) {
      const isMovingSameLesson =
        activeData.type === "lesson" &&
        activeData.from.date === cell.date &&
        activeData.from.timeSlotId === cell.timeSlotId &&
        activeData.from.groupId === cohortWideBlocker.groupId;

      if (!isMovingSameLesson) {
        toast.error(
          "This slot is blocked by an Employability/Cowork cohort-wide lesson",
        );
        setActiveDrag(null);
        return;
      }
    }

    // 1) Moving a whole LessonCard between cells
    if (activeData.type === "lesson") {
      const fromCell = activeData.from;
      const lesson = activeData.lesson;

      if (
        fromCell.date === cell.date &&
        fromCell.timeSlotId === cell.timeSlotId &&
        fromCell.groupId === cell.groupId
      ) {
        setActiveDrag(null);
        return;
      }

      const targetHasLesson = Boolean(getLessonAtCell(grid, cell));
      if (targetHasLesson) {
        toast.error("That slot is already occupied");
        setActiveDrag(null);
        return;
      }

      if (lesson.kind === "draft") {
        setGrid((prev) => {
          let next = setLessonAtCell(prev, fromCell, undefined);
          next = setLessonAtCell(next, cell, lesson);
          return next;
        });
        setActiveDrag(null);
        return;
      }

      const prevGrid = grid;
      // Optimistic UI move
      setGrid((prev) => {
        let next = setLessonAtCell(prev, fromCell, undefined);
        next = setLessonAtCell(next, cell, lesson);
        return next;
      });

      try {
        const updatedRes = await monthlyScheduleApi.update(lesson.scheduleId, {
          date: cell.date,
          timeSlotId: cell.timeSlotId,
          groupId: cell.groupId,
        });

        const updated = updatedRes.data?.data as MonthlyScheduleRow;
        setGrid((prev) =>
          setLessonAtCell(prev, cell, {
            kind: "saved",
            scheduleId: updated.id,
            subjectId: updated.subjectId,
            teacherId: updated.teacherId,
            roomId: updated.roomId,
            note: updated.note ?? null,
          }),
        );
      } catch (err: any) {
        setGrid(prevGrid);
        toast.error(err?.response?.data?.message ?? "Failed to move lesson");
      }

      setActiveDrag(null);
      return;
    }

    // 2) Dropping mini cards (subject/teacher/room) into a cell
    if (activeData.type === "mini") {
      const existing = getLessonAtCell(grid, cell);

      const spanGroupIds = lessonGroupSpans[
        primaryCellKey(cell.date, cell.timeSlotId, cell.groupId)
      ] ?? [cell.groupId];
      const spanCells = spanGroupIds.map((groupId) => ({ ...cell, groupId }));

      if (existing?.kind === "saved") {
        const patch =
          activeData.kind === "subject"
            ? { subjectId: activeData.id }
            : activeData.kind === "teacher"
              ? { teacherId: activeData.id }
              : { roomId: activeData.id };

        const prevGrid = grid;
        setGrid((prev) => {
          let next = prev;
          for (const c of spanCells) {
            const l = getLessonAtCell(prev, c);
            if (l?.kind === "saved") {
              next = setLessonAtCell(next, c, {
                ...l,
                ...(patch as any),
              });
            }
          }
          return next;
        });

        try {
          const savedTargets = spanCells
            .map((c) => ({ c, l: getLessonAtCell(prevGrid, c) }))
            .filter((x): x is { c: CellRef; l: any } => x.l?.kind === "saved")
            .map((x) => ({ c: x.c, l: x.l as any }));

          const results = await Promise.allSettled(
            savedTargets.map((x) =>
              monthlyScheduleApi
                .update(x.l.scheduleId, patch)
                .then((res) => ({ cell: x.c, row: res.data?.data as any })),
            ),
          );

          const failed = results.filter((r) => r.status === "rejected").length;

          setGrid((prev) => {
            let next = prev;
            for (let i = 0; i < results.length; i += 1) {
              const c = savedTargets[i]?.c;
              if (!c) continue;

              const r = results[i];
              if (r.status === "fulfilled") {
                const updated = r.value.row as MonthlyScheduleRow;
                next = setLessonAtCell(next, c, {
                  kind: "saved",
                  scheduleId: updated.id,
                  subjectId: updated.subjectId,
                  teacherId: updated.teacherId,
                  roomId: updated.roomId,
                  note: updated.note ?? null,
                });
              } else {
                next = setLessonAtCell(next, c, getLessonAtCell(prevGrid, c));
              }
            }
            return next;
          });

          if (failed) {
            toast.error("Some lessons failed to update");
          }
        } catch (err: any) {
          setGrid(prevGrid);
          toast.error(
            err?.response?.data?.message ?? "Failed to update lesson",
          );
        }

        setActiveDrag(null);
        return;
      }

      // Create/update draft
      const nextDraft: LessonCardState = {
        kind: "draft",
        ...(existing?.kind === "draft" ? existing : {}),
        ...(activeData.kind === "subject" ? { subjectId: activeData.id } : {}),
        ...(activeData.kind === "teacher" ? { teacherId: activeData.id } : {}),
        ...(activeData.kind === "room" ? { roomId: activeData.id } : {}),
      };

      setGrid((prev) => {
        let next = prev;
        for (const c of spanCells) {
          const l = getLessonAtCell(prev, c);
          const base = l?.kind === "draft" ? l : {};
          next = setLessonAtCell(next, c, {
            kind: "draft",
            ...(base as any),
            ...(nextDraft as any),
          });
        }
        return next;
      });

      // Only persist to backend when subject + teacher are known. Room is optional.
      if (!nextDraft.subjectId || !nextDraft.teacherId) {
        setActiveDrag(null);
        return;
      }

      try {
        const results = await Promise.allSettled(
          spanCells.map((c) =>
            monthlyScheduleApi
              .create({
                date: c.date,
                timeSlotId: c.timeSlotId,
                groupId: c.groupId,
                subjectId: nextDraft.subjectId!,
                teacherId: nextDraft.teacherId!,
                roomId: nextDraft.roomId ?? null,
                note: nextDraft.note ?? null,
              })
              .then((res) => ({ cell: c, row: res.data?.data as any })),
          ),
        );

        results.forEach((r, i) => {
          const c = spanCells[i];
          if (!c) return;
          if (r.status === "fulfilled") {
            const created = r.value.row as MonthlyScheduleRow;
            setGrid((prev) =>
              setLessonAtCell(prev, c, {
                kind: "saved",
                scheduleId: created.id,
                subjectId: created.subjectId,
                teacherId: created.teacherId,
                roomId: created.roomId,
                note: created.note ?? null,
              }),
            );
          } else {
            setGrid((prev) => setLessonAtCell(prev, c, undefined));
            const reason: any = r.reason;
            toast.error(
              reason?.response?.data?.message ?? "Failed to create lesson",
            );
          }
        });
      } catch (err: any) {
        toast.error(err?.response?.data?.message ?? "Failed to create lesson");
      }

      setActiveDrag(null);
      return;
    }

    setActiveDrag(null);
  };

  const ctxValue: ScheduleBuilderCtx = {
    readOnly,
    firstLessonDate,
    setFirstLessonDate,
    month,
    year,
    datesInView,
    loadingMeta,
    loadingGrid,
    pageBusy,
    setPageBusy,
    groups,
    teachers,
    subjects,
    classrooms,
    timeSlots,
    groupOrder,
    setGroupOrder,
    positionCount,
    setPositionCount,
    maxPositionCount,
    groupsInOrder,
    grid,
    setGrid,
    timetableRows,
    gridTemplateColumns,
    groupCols,
    hasSelectedGroups,
    activeDrag,
    departmentGroupAssignments,
    setDepartmentGroupAssignments,
    lessonGroupSpans,
    setLessonGroupSpans,
    reloadGrid,
  };

  return (
    <ScheduleBuilderContextProvider value={ctxValue}>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={onDragStart}
        onDragCancel={onDragCancel}
        onDragEnd={onDragEnd}
      >
        <div className="relative">
          {props.children}

          {loadingMeta || loadingGrid || pageBusy ? (
            <div
              className={
                "fixed inset-0 z-[1000] flex items-center justify-center bg-background/60 backdrop-blur-sm"
              }
              aria-live="polite"
              aria-busy="true"
            >
              <div className="flex items-center gap-2 rounded-md border bg-background/80 px-3 py-2 text-sm text-muted-foreground shadow-sm">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>
                  {pageBusy?.label ??
                    (loadingMeta || loadingGrid ? "Loading…" : "Working…")}
                </span>
              </div>
            </div>
          ) : null}
        </div>

        <DragOverlay>
          {activeDrag?.type === "mini" ? (
            activeDrag.kind === "subject" ? (
              <SubjectCard
                id={activeDrag.id}
                name={subjectsById.get(activeDrag.id)?.name ?? ""}
              />
            ) : activeDrag.kind === "teacher" ? (
              <TeacherCard
                id={activeDrag.id}
                fullName={teachersById.get(activeDrag.id)?.fullName ?? ""}
              />
            ) : (
              <ClassroomCard
                id={activeDrag.id}
                name={classroomsById.get(activeDrag.id)?.name ?? ""}
              />
            )
          ) : activeDrag?.type === "lesson" ? (
            <LessonCard
              draggable={false}
              lesson={activeDrag.lesson}
              subjectName={
                activeDrag.lesson.subjectId
                  ? (subjectsById.get(activeDrag.lesson.subjectId)?.name ?? "")
                  : ""
              }
              teacherName={
                activeDrag.lesson.teacherId
                  ? (teachersById.get(activeDrag.lesson.teacherId)?.fullName ??
                    "")
                  : ""
              }
              roomName={
                activeDrag.lesson.roomId
                  ? (classroomsById.get(String(activeDrag.lesson.roomId))
                      ?.name ?? "")
                  : ""
              }
              isOverlay
            />
          ) : activeDrag?.type === "group" ? (
            <div className="rounded-sm border bg-background px-2 py-1 text-xs font-medium">
              {groups.find((g) => g.id === activeDrag.groupId)?.name ?? ""}
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>
    </ScheduleBuilderContextProvider>
  );
}
