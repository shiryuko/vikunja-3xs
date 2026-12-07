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
	days: number,
	from: TaskDates,
	to: TaskDates,
}

type Slot = {
	id: number,
	start: number,
	end: number,
	group: number,
}

const DAY_MS = 86_400_000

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

function slotOf(task: ScheduleTask): Slot | null {
	const range = taskDayRange(task)
	if (typeof task.id !== 'number' || !range || !hasTaskGroup(task)) {
		return null
	}
	return {id: task.id, start: dayNumber(range.start), end: dayNumber(range.end), group: task.task_group!}
}

function collides(a: Slot, b: Slot): boolean {
	return a.id !== b.id
		&& a.group === b.group
		&& a.start <= b.end
		&& b.start <= a.end
}

function shiftDate(value: string | null | undefined, days: number): Date | null {
	const date = parseDateOrNull(value)
	if (!date) {
		return null
	}
	const shifted = new Date(date)
	shifted.setDate(shifted.getDate() + days)
	return shifted
}

// Whether `task` shares a day with another task of its group.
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

// Fixed tasks keep their days. Every other task is placed in start order (then id) on the first
// days, not earlier than its own start, that are free in its group. Its length is kept.
export function planReschedule<T extends ScheduleTask>(tasks: T[]): RescheduleMove<T>[] {
	const entries = tasks
		.flatMap(task => {
			const slot = slotOf(task)
			return slot ? [{task, slot}] : []
		})
		.sort((a, b) => a.slot.start - b.slot.start || a.slot.id - b.slot.id)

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
				to: {start: shiftDate(task.start_date, days), end: shiftDate(task.end_date, days)},
			})
		}
	}

	return moves
}
