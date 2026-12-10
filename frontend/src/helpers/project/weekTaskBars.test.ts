import {describe, expect, it} from 'vitest'

import {currentWeekDates} from '@/helpers/time/calendarGrid'
import {weekBarCells, type WeekTaskSource} from './weekTaskBars'

const days = currentWeekDates(new Date(2026, 9, 20, 15, 30), 1)

function at(year: number, month: number, date: number, hours: number) {
	return new Date(year, month, date, hours, 45).toISOString()
}

function task(partial: WeekTaskSource): WeekTaskSource {
	return partial
}

function labels(group: number, tasks: WeekTaskSource[], shown = days) {
	return weekBarCells(shown, tasks, group).map(cell => (
		cell.task
			? {title: cell.task.title, colspan: cell.colspan}
			: {title: '', colspan: cell.colspan}
	))
}

describe('weekBarCells', () => {
	it('spans each group by calendar day and ignores the time', () => {
		const tasks = [
			task({
				id: 1,
				title: 'TAREA1',
				start_date: at(2026, 9, 19, 23),
				end_date: at(2026, 9, 20, 1),
				task_group: 1,
			}),
			task({
				id: 2,
				title: 'TAREA2',
				start_date: at(2026, 9, 19, 8),
				end_date: at(2026, 9, 20, 18),
				task_group: 2,
			}),
			task({
				id: 3,
				title: 'TAREA3',
				start_date: at(2026, 9, 21, 9),
				end_date: at(2026, 9, 21, 17),
				task_group: 2,
			}),
		]

		expect(labels(1, tasks)).toEqual([
			{title: 'TAREA1', colspan: 2},
			{title: '', colspan: 1},
			{title: '', colspan: 1},
			{title: '', colspan: 1},
			{title: '', colspan: 1},
			{title: '', colspan: 1},
		])
		expect(labels(2, tasks)).toEqual([
			{title: 'TAREA2', colspan: 2},
			{title: 'TAREA3', colspan: 1},
			{title: '', colspan: 1},
			{title: '', colspan: 1},
			{title: '', colspan: 1},
			{title: '', colspan: 1},
		])
		expect(labels(3, tasks).every(cell => cell.title === '')).toBe(true)
		expect(labels(3, tasks)).toHaveLength(7)
	})

	it('clips a task to the visible week and treats a missing end as one day', () => {
		const tasks = [
			task({
				id: 4,
				title: 'before',
				start_date: at(2026, 9, 17, 10),
				end_date: at(2026, 9, 19, 10),
				task_group: 1,
			}),
			task({
				id: 5,
				title: 'only start',
				start_date: at(2026, 9, 23, 22),
				task_group: 1,
			}),
			task({
				id: 6,
				title: 'outside',
				start_date: at(2026, 9, 26, 10),
				end_date: at(2026, 9, 27, 10),
				task_group: 1,
			}),
			task({
				id: 7,
				title: 'unset',
				start_date: '0001-01-01T00:00:00Z',
				end_date: '0001-01-01T00:00:00Z',
				task_group: 1,
			}),
		]

		expect(labels(1, tasks)).toEqual([
			{title: 'before', colspan: 1},
			{title: '', colspan: 1},
			{title: '', colspan: 1},
			{title: '', colspan: 1},
			{title: 'only start', colspan: 1},
			{title: '', colspan: 1},
			{title: '', colspan: 1},
		])
	})

	it('places a task on the days it covers of a week shown without its weekend', () => {
		// Monday the 19th to Friday the 23rd, then Monday the 26th to Friday the 30th.
		const workdays = days.slice(0, 5)
		const nextWorkdays = currentWeekDates(new Date(2026, 9, 27), 1).slice(0, 5)
		const tasks = [
			task({
				id: 12,
				title: 'over the weekend',
				start_date: at(2026, 9, 23, 9),
				end_date: at(2026, 9, 27, 9),
				task_group: 1,
			}),
			task({
				id: 13,
				title: 'from the weekend',
				start_date: at(2026, 9, 24, 9),
				end_date: at(2026, 9, 26, 9),
				task_group: 2,
			}),
			task({
				id: 14,
				title: 'weekend only',
				start_date: at(2026, 9, 24, 9),
				end_date: at(2026, 9, 25, 9),
				task_group: 3,
			}),
		]
		const empty = {title: '', colspan: 1}

		expect(labels(1, tasks, workdays)).toEqual([empty, empty, empty, empty, {title: 'over the weekend', colspan: 1}])
		expect(labels(1, tasks, nextWorkdays)).toEqual([{title: 'over the weekend', colspan: 2}, empty, empty, empty])
		expect(labels(2, tasks, workdays)).toEqual([empty, empty, empty, empty, empty])
		expect(labels(2, tasks, nextWorkdays)).toEqual([{title: 'from the weekend', colspan: 1}, empty, empty, empty, empty])
		expect(labels(3, tasks, workdays)).toEqual([empty, empty, empty, empty, empty])
		expect(labels(3, tasks, nextWorkdays)).toEqual([empty, empty, empty, empty, empty])
	})

	it('leaves a task without a group out of every row', () => {
		const tasks = [
			task({
				id: 8,
				title: 'no group',
				start_date: at(2026, 9, 24, 12),
				end_date: at(2026, 9, 25, 12),
				task_group: 0,
			}),
			task({
				id: 11,
				title: 'group missing',
				start_date: at(2026, 9, 24, 12),
				end_date: at(2026, 9, 25, 12),
			}),
		]

		for (const group of [0, 1, 2]) {
			expect(labels(group, tasks).every(cell => cell.title === '')).toBe(true)
		}
	})

	it('keeps is_fixed on the bar and defaults a missing flag to false', () => {
		const tasks = [
			task({
				id: 9,
				title: 'fixed',
				is_fixed: true,
				start_date: at(2026, 9, 19, 9),
				end_date: at(2026, 9, 19, 18),
				task_group: 1,
			}),
			task({
				id: 10,
				title: 'open',
				start_date: at(2026, 9, 20, 9),
				end_date: at(2026, 9, 20, 18),
				task_group: 1,
			}),
		]

		const cells = weekBarCells(days, tasks, 1)
		expect(cells[0].task).toMatchObject({title: 'fixed', isFixed: true})
		expect(cells[1].task).toMatchObject({title: 'open', isFixed: false})
	})
})
