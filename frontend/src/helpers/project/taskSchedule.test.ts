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
		assignees: [{id: 1}],
		...extra,
	}
}

function days(date: Date | null) {
	return date ? `${date.getDate()}/${date.getMonth() + 1}` : null
}

function summary(tasks: ScheduleTask[]) {
	return planReschedule(tasks).map(move => ({
		id: move.task.id,
		start: days(move.to.start),
		end: days(move.to.end),
	}))
}

describe('planReschedule', () => {
	it('moves the later task behind the one it overlaps and keeps its length', () => {
		expect(summary([
			task(1, [10, 26], [10, 27]),
			task(2, [10, 26], [10, 29]),
		])).toEqual([{id: 2, start: '28/11', end: '1/12'}])
	})

	it('keeps the time of day on the moved dates', () => {
		const [move] = planReschedule([
			task(1, [10, 26], [10, 27]),
			{id: 2, start_date: at(10, 26, 8), end_date: at(10, 27, 21), assignees: [{id: 1}]},
		])

		expect(move.days).toBe(2)
		expect(move.to.start).toEqual(new Date(2026, 10, 28, 8, 30))
		expect(move.to.end).toEqual(new Date(2026, 10, 29, 21, 30))
	})

	it('pushes the tasks behind a moved one as well', () => {
		expect(summary([
			task(1, [10, 26], [10, 27]),
			task(2, [10, 27], [10, 28]),
			task(3, [10, 29], [10, 29]),
		])).toEqual([
			{id: 2, start: '28/11', end: '29/11'},
			{id: 3, start: '30/11', end: '30/11'},
		])
	})

	it('never moves a fixed task and places the others around it', () => {
		expect(summary([
			task(1, [10, 26], [10, 28]),
			task(2, [10, 27], [10, 27], {is_fixed: true}),
			task(3, [10, 28], [10, 28], {is_fixed: true}),
		])).toEqual([{id: 1, start: '29/11', end: '1/12'}])
	})

	it('leaves tasks of different users, without assignee or without dates alone', () => {
		expect(planReschedule([
			task(1, [10, 26], [10, 27]),
			task(2, [10, 26], [10, 27], {assignees: [{id: 2}]}),
			task(3, [10, 26], [10, 27], {assignees: []}),
			{id: 4, start_date: '0001-01-01T00:00:00Z', end_date: null, assignees: [{id: 1}]},
		])).toEqual([])
	})

	it('finds days that are free for every assignee of a shared task', () => {
		expect(summary([
			task(1, [10, 26], [10, 26]),
			task(2, [10, 26], [10, 27], {assignees: [{id: 2}]}),
			task(3, [10, 26], [10, 26], {assignees: [{id: 1}, {id: 2}]}),
		])).toEqual([{id: 3, start: '28/11', end: '28/11'}])
	})
})

describe('scheduleOverlaps', () => {
	const others = [task(1, [10, 26], [10, 27])]

	it('matches a shared day of the same user only', () => {
		expect(scheduleOverlaps(task(2, [10, 27], [10, 30]), others)).toBe(true)
		expect(scheduleOverlaps(task(2, [10, 28], [10, 30]), others)).toBe(false)
		expect(scheduleOverlaps(task(2, [10, 27], [10, 30], {assignees: [{id: 2}]}), others)).toBe(false)
	})

	it('does not match the task itself', () => {
		expect(scheduleOverlaps(others[0], others)).toBe(false)
	})
})

describe('scheduleChanged', () => {
	it('reacts to the covered days and the fixed flag, not to the time of day', () => {
		const before = task(1, [10, 26], [10, 27])

		expect(scheduleChanged(before, {...before, start_date: at(10, 26, 18)})).toBe(false)
		expect(scheduleChanged(before, {...before, end_date: at(10, 28)})).toBe(true)
		expect(scheduleChanged(before, {...before, is_fixed: true})).toBe(true)
		expect(scheduleChanged(undefined, before)).toBe(true)
		expect(scheduleChanged(before, {id: 1})).toBe(false)
	})
})
