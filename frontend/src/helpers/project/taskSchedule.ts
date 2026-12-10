import {parseDateOrNull} from '@/helpers/parseDateOrNull'
import {startOfDay} from '@/helpers/time/dateMath'
import {TASK_GROUP_NONE} from '@/constants/taskGroups'

export type ScheduleTask = {
	id?: number,
	start_date?: string | null,
	end_date?: string | null,
	is_fixed?: boolean,
	task_group?: number,
}

export type TaskDates = {
	start: Date | null,
	end: Date | null,
}

export type RescheduleMove<T extends ScheduleTask = ScheduleTask> = {
	task: T,
	// Working days the task moves forward.
	days: number,
	from: TaskDates,
	to: TaskDates,
}

// The working days a task takes, numbered without a gap: the Monday after a Friday is the next one.
type Slot = {
	id: number,
	start: number,
	end: number,
	group: number,
}

const DAY_MS = 86_400_000
const WORKDAYS_PER_WEEK = 5
// Day number 0, the 1st of January 1970, was a Thursday: three days into its week.
const EPOCH_WEEKDAY = 3

// Inclusive calendar days a task covers; the time of day is ignored.
// A task with only one of the two dates covers that single day.
export function taskDayRange(task: Pick<ScheduleTask, 'start_date' | 'end_date'>): {start: Date, end: Date} | null {
	const start = parseDateOrNull(task.start_date)
	const end = parseDateOrNull(task.end_date)
	if (!start && !end) {
		return null
	}

	const from = startOfDay(start ?? end!)
	const to = startOfDay(end ?? start!)
	return from.getTime() <= to.getTime()
		? {start: from, end: to}
		: {start: to, end: from}
}

// Only a task that is in a group and has dates takes part in the schedule.
export function hasTaskGroup(task: Pick<ScheduleTask, 'task_group'>): boolean {
	return (task.task_group ?? TASK_GROUP_NONE) !== TASK_GROUP_NONE
}

// Counting local calendar days through UTC keeps a daylight saving switch from shortening a day.
function dayNumber(date: Date): number {
	return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS
}

// The week a day number is in and its weekday there, from 0 for Monday to 6 for Sunday.
function weekOf(day: number): {week: number, weekday: number} {
	const week = Math.floor((day + EPOCH_WEEKDAY) / 7)
	return {week, weekday: day + EPOCH_WEEKDAY - week * 7}
}

// The first working day on or after a day: the Monday that follows a Saturday or Sunday.
function workdayFrom(day: number): number {
	const {week, weekday} = weekOf(day)
	return weekday < WORKDAYS_PER_WEEK
		? week * WORKDAYS_PER_WEEK + weekday
		: (week + 1) * WORKDAYS_PER_WEEK
}

// The last working day on or before a day: the Friday before a Saturday or Sunday.
function workdayUntil(day: number): number {
	const {week, weekday} = weekOf(day)
	return week * WORKDAYS_PER_WEEK + Math.min(weekday, WORKDAYS_PER_WEEK - 1)
}

function dayOfWorkday(workday: number): number {
	const week = Math.floor(workday / WORKDAYS_PER_WEEK)
	return week * 7 + (workday - week * WORKDAYS_PER_WEEK) - EPOCH_WEEKDAY
}

// A Saturday or Sunday takes no working day, so a task that is only on a weekend has no slot.
function slotOf(task: ScheduleTask): Slot | null {
	const range = taskDayRange(task)
	if (typeof task.id !== 'number' || !range || !hasTaskGroup(task)) {
		return null
	}
	const start = workdayFrom(dayNumber(range.start))
	const end = workdayUntil(dayNumber(range.end))
	return start <= end
		? {id: task.id, start, end, group: task.task_group!}
		: null
}

function collides(a: Slot, b: Slot): boolean {
	return a.id !== b.id
		&& a.group === b.group
		&& a.start <= b.end
		&& b.start <= a.end
}

// A date on another calendar day, at the same time of day.
function onDay(date: Date | null, day: number): Date | null {
	if (!date) {
		return null
	}
	const moved = new Date(date)
	moved.setDate(moved.getDate() + day - dayNumber(date))
	return moved
}

// The dates of a task on the working days of `slot`.
function datesOn(task: ScheduleTask, slot: Slot): TaskDates {
	const start = parseDateOrNull(task.start_date)
	const end = parseDateOrNull(task.end_date)
	const first = dayOfWorkday(slot.start)
	const last = dayOfWorkday(slot.end)
	// taskDayRange reads dates that are the wrong way round as the same days; they stay that way round.
	const swapped = start !== null && end !== null && dayNumber(start) > dayNumber(end)

	return {
		start: onDay(start, swapped ? last : first),
		end: onDay(end, swapped ? first : last),
	}
}

// Whether `task` shares a working day with another task of its group.
export function scheduleOverlaps(task: ScheduleTask, others: ScheduleTask[]): boolean {
	const slot = slotOf(task)
	if (!slot) {
		return false
	}
	return others.some(other => {
		const otherSlot = slotOf(other)
		return otherSlot !== null && collides(slot, otherSlot)
	})
}

// Whether a write changed what the schedule depends on: the covered days, the group or the fixed flag.
export function scheduleChanged(before: ScheduleTask | undefined, after: ScheduleTask): boolean {
	const range = taskDayRange(after)
	if (!range) {
		return false
	}
	const previous = before ? taskDayRange(before) : null
	return !previous
		|| dayNumber(previous.start) !== dayNumber(range.start)
		|| dayNumber(previous.end) !== dayNumber(range.end)
		|| (before?.task_group ?? TASK_GROUP_NONE) !== (after.task_group ?? TASK_GROUP_NONE)
		|| (before?.is_fixed ?? false) !== (after.is_fixed ?? false)
}

// Fixed tasks keep their days. Every other task is placed in start order on the first working days,
// not earlier than its own start, that are free in its group. It keeps its length in working days,
// so a moved task can run over a weekend but never starts or ends on one.
// Of the tasks that start on the same day, the one with the id `first` is placed first, the others by id:
// a task that was just given that day keeps it and the tasks that had it make room.
export function planReschedule<T extends ScheduleTask>(tasks: T[], first?: number): RescheduleMove<T>[] {
	const entries = tasks
		.flatMap(task => {
			const slot = slotOf(task)
			return slot ? [{task, slot}] : []
		})
		.sort((a, b) => a.slot.start - b.slot.start
			|| Number(b.slot.id === first) - Number(a.slot.id === first)
			|| a.slot.id - b.slot.id)

	const placed = entries.filter(({task}) => task.is_fixed).map(({slot}) => slot)
	const moves: RescheduleMove<T>[] = []

	for (const {task, slot} of entries) {
		if (task.is_fixed) {
			continue
		}

		const length = slot.end - slot.start
		let candidate = slot
		let blocker = placed.find(other => collides(candidate, other))
		while (blocker) {
			candidate = {...slot, start: blocker.end + 1, end: blocker.end + 1 + length}
			blocker = placed.find(other => collides(candidate, other))
		}
		placed.push(candidate)

		const days = candidate.start - slot.start
		if (days > 0) {
			moves.push({
				task,
				days,
				from: {start: parseDateOrNull(task.start_date), end: parseDateOrNull(task.end_date)},
				to: datesOn(task, candidate),
			})
		}
	}

	return moves
}
