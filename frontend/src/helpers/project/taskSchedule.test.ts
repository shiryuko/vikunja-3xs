import {describe, expect, it} from 'vitest'

import {planReschedule, scheduleChanged, scheduleOverlaps, type ScheduleTask} from './taskSchedule'

function at(month: number, date: number, hours = 10) {
	return new Date(2026, month, date, hours, 30).toISOString()
}

function task(id: number, start: [number, number], end: [number, number], extra: Partial<ScheduleTask> = {}) {
	return {
		id,
		start_date: at(...start),
		end_date: at(...end),
		task_group: 1,
		...extra,
	}
}

function days(date: Date | null) {
	return date ? `${date.getDate()}/${date.getMonth() + 1}` : null
}

function summary(tasks: ScheduleTask[], first?: number) {
	return planReschedule(tasks, first).map(move => ({
		id: move.task.id,
		start: days(move.to.start),
		end: days(move.to.end),
	}))
}

// 23 November 2026 is a Monday.
describe('planReschedule', () => {
	it('moves the later task behind the one it overlaps and keeps its length', () => {
		expect(summary([
			task(1, [10, 23], [10, 24]),
			task(2, [10, 23], [10, 25]),
		])).toEqual([{id: 2, start: '25/11', end: '27/11'}])
	})

	it('keeps the time of day on the moved dates', () => {
		const [move] = planReschedule([
			task(1, [10, 23], [10, 24]),
			{id: 2, start_date: at(10, 23, 8), end_date: at(10, 24, 21), task_group: 1},
		])

		expect(move.days).toBe(2)
		expect(move.to.start).toEqual(new Date(2026, 10, 25, 8, 30))
		expect(move.to.end).toEqual(new Date(2026, 10, 26, 21, 30))
	})

	it('pushes the tasks behind a moved one as well', () => {
		expect(summary([
			task(1, [10, 23], [10, 24]),
			task(2, [10, 24], [10, 25]),
			task(3, [10, 26], [10, 26]),
		])).toEqual([
			{id: 2, start: '25/11', end: '26/11'},
			{id: 3, start: '27/11', end: '27/11'},
		])
	})

	it('never moves a fixed task and places the others around it', () => {
		expect(summary([
			task(1, [10, 23], [10, 24]),
			task(2, [10, 24], [10, 24], {is_fixed: true}),
			task(3, [10, 25], [10, 25], {is_fixed: true}),
		])).toEqual([{id: 1, start: '26/11', end: '27/11'}])
	})

	it('leaves tasks of other groups, without a group or without dates alone', () => {
		expect(planReschedule([
			task(1, [10, 23], [10, 24]),
			task(2, [10, 23], [10, 24], {task_group: 2}),
			task(3, [10, 23], [10, 24], {task_group: 0}),
			task(4, [10, 23], [10, 24], {task_group: undefined}),
			{id: 5, start_date: '0001-01-01T00:00:00Z', end_date: null, task_group: 1},
		])).toEqual([])
	})

	it('schedules every group on its own', () => {
		expect(summary([
			task(1, [10, 23], [10, 24]),
			task(2, [10, 23], [10, 23]),
			task(3, [10, 23], [10, 23], {task_group: 2}),
			task(4, [10, 23], [10, 24], {task_group: 2}),
		])).toEqual([
			{id: 2, start: '25/11', end: '25/11'},
			{id: 4, start: '24/11', end: '25/11'},
		])
	})
})

// 11 December 2026 is a Friday, the 14th the Monday after it.
describe('planReschedule over a weekend', () => {
	it('moves a task from a Friday to the Monday after it', () => {
		expect(summary([
			task(1, [11, 11], [11, 11]),
			task(2, [11, 11], [11, 11]),
		])).toEqual([{id: 2, start: '14/12', end: '14/12'}])
	})

	it('keeps the working days of a task that ends up around a weekend', () => {
		const [move, ...rest] = planReschedule([
			task(1, [11, 9], [11, 10], {is_fixed: true}),
			{id: 2, start_date: at(11, 9, 8), end_date: at(11, 11, 21), task_group: 1},
		])

		expect(rest).toEqual([])
		expect(move.days).toBe(2)
		expect(move.to.start).toEqual(new Date(2026, 11, 11, 8, 30))
		expect(move.to.end).toEqual(new Date(2026, 11, 15, 21, 30))
	})

	it('pushes a task that follows on the Monday as far as the one moved there', () => {
		expect(summary([
			task(1, [11, 10], [11, 11]),
			task(2, [11, 11], [11, 11]),
			task(3, [11, 14], [11, 15]),
		])).toEqual([
			{id: 2, start: '14/12', end: '14/12'},
			{id: 3, start: '15/12', end: '16/12'},
		])
	})

	it('takes a moved task off the weekend it started or ended on', () => {
		expect(summary([
			task(1, [11, 14], [11, 14], {is_fixed: true}),
			task(2, [11, 12], [11, 14]),
			task(3, [11, 17], [11, 17], {is_fixed: true}),
			task(4, [11, 17], [11, 19]),
		])).toEqual([
			{id: 2, start: '15/12', end: '15/12'},
			{id: 4, start: '18/12', end: '21/12'},
		])
	})

	it('leaves tasks that only share a Saturday or Sunday where they are', () => {
		expect(planReschedule([
			task(1, [11, 10], [11, 12]),
			task(2, [11, 12], [11, 14]),
			task(3, [11, 12], [11, 13]),
			task(4, [11, 13], [11, 13]),
		])).toEqual([])
	})
})

// 9 December 2026 is a Wednesday.
describe('planReschedule with a task that goes first', () => {
	const taken = [
		task(1, [11, 9], [11, 10]),
		task(2, [11, 11], [11, 11]),
	]

	it('keeps that task on its start day and moves the tasks that had it', () => {
		expect(summary([...taken, task(3, [11, 9], [11, 9])], 3)).toEqual([
			{id: 1, start: '10/12', end: '11/12'},
			{id: 2, start: '14/12', end: '14/12'},
		])
		expect(summary([...taken, task(3, [11, 9], [11, 9])])).toEqual([
			{id: 3, start: '11/12', end: '11/12'},
			{id: 2, start: '14/12', end: '14/12'},
		])
	})

	it('still moves it behind a task that starts earlier or is fixed', () => {
		expect(summary([...taken, task(3, [11, 10], [11, 10])], 3)).toEqual([
			{id: 3, start: '11/12', end: '11/12'},
			{id: 2, start: '14/12', end: '14/12'},
		])
		expect(summary([
			task(1, [11, 9], [11, 10], {is_fixed: true}),
			task(3, [11, 9], [11, 9]),
		], 3)).toEqual([{id: 3, start: '11/12', end: '11/12'}])
	})
})

describe('scheduleOverlaps', () => {
	const others = [task(1, [10, 23], [10, 24])]

	it('matches a shared day of the same group only', () => {
		expect(scheduleOverlaps(task(2, [10, 24], [10, 27]), others)).toBe(true)
		expect(scheduleOverlaps(task(2, [10, 25], [10, 27]), others)).toBe(false)
		expect(scheduleOverlaps(task(2, [10, 24], [10, 27], {task_group: 2}), others)).toBe(false)
		expect(scheduleOverlaps(task(2, [10, 24], [10, 27], {task_group: 0}), others)).toBe(false)
	})

	it('does not match the task itself', () => {
		expect(scheduleOverlaps(others[0], others)).toBe(false)
	})

	it('does not match a shared Saturday or Sunday', () => {
		const weekend = [task(1, [11, 11], [11, 13])]

		expect(scheduleOverlaps(task(2, [11, 12], [11, 14]), weekend)).toBe(false)
		expect(scheduleOverlaps(task(2, [11, 12], [11, 13]), weekend)).toBe(false)
		expect(scheduleOverlaps(task(2, [11, 11], [11, 12]), weekend)).toBe(true)
	})
})

describe('scheduleChanged', () => {
	it('reacts to the covered days, the group and the fixed flag, not to the time of day', () => {
		const before = task(1, [10, 23], [10, 24])

		expect(scheduleChanged(before, {...before, start_date: at(10, 23, 18)})).toBe(false)
		expect(scheduleChanged(before, {...before, end_date: at(10, 25)})).toBe(true)
		expect(scheduleChanged(before, {...before, task_group: 2})).toBe(true)
		expect(scheduleChanged(before, {...before, is_fixed: true})).toBe(true)
		expect(scheduleChanged(undefined, before)).toBe(true)
		expect(scheduleChanged(before, {id: 1})).toBe(false)
	})
})
