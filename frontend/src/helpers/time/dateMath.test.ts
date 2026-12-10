import {describe, expect, it} from 'vitest'
import {isDayBetween, isSameDay, isWeekend} from './dateMath'

describe('isWeekend', () => {
	it('is true on Saturday and Sunday only', () => {
		// 11 December 2026 is a Friday.
		expect([11, 12, 13, 14].map(date => isWeekend(new Date(2026, 11, date, 23, 30))))
			.toEqual([false, true, true, false])
	})
})

describe('isSameDay / isDayBetween', () => {
	it('ignores the time part', () => {
		expect(isSameDay(new Date(2024, 0, 1, 8), new Date(2024, 0, 1, 22))).toBe(true)
		expect(isSameDay(new Date(2024, 0, 1), null)).toBe(false)
	})

	it('is exclusive on both ends', () => {
		const start = new Date(2024, 0, 1)
		const end = new Date(2024, 0, 5)
		expect(isDayBetween(new Date(2024, 0, 1, 12), start, end)).toBe(false)
		expect(isDayBetween(new Date(2024, 0, 3), start, end)).toBe(true)
		expect(isDayBetween(end, start, end)).toBe(false)
	})
})
