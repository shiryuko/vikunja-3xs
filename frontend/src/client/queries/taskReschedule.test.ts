import {beforeEach, describe, expect, it, vi} from 'vitest'
import {QueryClient} from '@tanstack/vue-query'
import {taskKeys} from './tasks'
import {
	appliedReschedule,
	applyRescheduleMutationOptions,
	assertFixedTaskFits,
	detectTaskOverlaps,
	pendingReschedule,
} from './taskReschedule'
import type {Task} from '@/client/generated'

const sdk = vi.hoisted(() => ({
	patchTasksRead: vi.fn(),
	projectTasksList: vi.fn(),
	tasksRead: vi.fn(),
}))
vi.mock('@/client/generated', () => sdk)
vi.mock('@/message', () => ({
	error: vi.fn(),
	success: vi.fn(),
	translatedError: (message: string) => new Error(message),
}))
vi.mock('@/client/requestContext', () => ({
	captureClientRequestContext: () => 1,
	assertClientRequestContext: vi.fn(),
	isClientRequestContextCurrent: vi.fn(() => true),
	isRequestContextAbort: () => false,
}))

// A day of November 2026; the 23rd is a Monday.
function at(date: number, hours = 10) {
	return new Date(2026, 10, date, hours).toISOString()
}

function task(id: number, start: number, end: number, extra: Task = {}): Task & {id: number} {
	return {id, title: `Task ${id}`, project_id: 3, start_date: at(start), end_date: at(end), task_group: 7, ...extra}
}

function storeTasks(...tasks: Task[]) {
	sdk.projectTasksList.mockResolvedValue({data: {items: tasks, total_pages: 1}})
}

describe('task reschedule', () => {
	beforeEach(() => {
		vi.resetAllMocks()
		pendingReschedule.value = null
		appliedReschedule.value = []
	})

	it('refuses a fixed task on days another fixed task of its group has', async () => {
		storeTasks(task(1, 23, 24, {is_fixed: true}), task(2, 25, 26))

		await expect(assertFixedTaskFits({...task(2, 24, 26), is_fixed: true}))
			.rejects.toThrow('task.reschedule.fixedOverlap')
		await expect(assertFixedTaskFits({...task(2, 25, 26), is_fixed: true})).resolves.toBeUndefined()
		await expect(assertFixedTaskFits({...task(2, 24, 26), is_fixed: true, task_group: 6})).resolves.toBeUndefined()
		expect(sdk.projectTasksList).toHaveBeenCalledWith({path: {project: 3}, query: {page: 1}})
	})

	it('lets a fixed task onto days of tasks that can move', async () => {
		// New dates for a fixed task.
		storeTasks(task(1, 23, 24), task(2, 25, 26, {is_fixed: true}))
		await expect(assertFixedTaskFits({...task(2, 24, 26), is_fixed: true})).resolves.toBeUndefined()

		// Fixing a task where it already overlaps.
		storeTasks(task(1, 23, 24), task(2, 24, 26))
		await expect(assertFixedTaskFits({...task(2, 24, 26), is_fixed: true})).resolves.toBeUndefined()
	})

	it('lets a fixed task into a group whose tasks on its days can move, but not onto another fixed task', async () => {
		sdk.tasksRead.mockResolvedValue({data: {id: 2, project_id: 3}})
		storeTasks(
			task(1, 23, 24),
			task(2, 24, 25, {is_fixed: true, task_group: 6}),
			task(3, 25, 26, {is_fixed: true, task_group: 5}),
		)

		await expect(assertFixedTaskFits({id: 2, task_group: 7})).resolves.toBeUndefined()
		await expect(assertFixedTaskFits({id: 2, task_group: 5}))
			.rejects.toThrow('task.reschedule.fixedOverlap')
		await expect(assertFixedTaskFits({id: 2, task_group: 4})).resolves.toBeUndefined()
		await expect(assertFixedTaskFits({id: 2, task_group: 0})).resolves.toBeUndefined()
	})

	it('proposes moving the other tasks of a group a fixed task was assigned to', async () => {
		storeTasks(task(1, 23, 25), task(2, 23, 24, {is_fixed: true}))

		await detectTaskOverlaps(3)

		expect(pendingReschedule.value?.moves.map(move => [move.task.id, move.days])).toEqual([[1, 2]])
	})

	it('reads the stored fixed flag when a partial write only carries dates', async () => {
		sdk.tasksRead.mockResolvedValue({data: {id: 2, project_id: 3}})
		storeTasks(task(1, 23, 24, {is_fixed: true}), task(2, 25, 26, {is_fixed: true}))

		await expect(assertFixedTaskFits({id: 2, start_date: at(24)}))
			.rejects.toThrow('task.reschedule.fixedOverlap')
	})

	it('lets unrelated edits of an already overlapping fixed task through', async () => {
		storeTasks(task(1, 23, 24, {is_fixed: true}), task(2, 24, 26, {is_fixed: true}))

		await expect(assertFixedTaskFits({...task(2, 24, 26), is_fixed: true, title: 'renamed'}))
			.resolves.toBeUndefined()
	})

	it('does not load anything for a task that is not fixed', async () => {
		await assertFixedTaskFits({...task(2, 23, 24), is_fixed: false})
		await assertFixedTaskFits({id: 2, title: 'renamed'})

		expect(sdk.projectTasksList).not.toHaveBeenCalled()
		expect(sdk.tasksRead).not.toHaveBeenCalled()
	})

	it('queues a proposal only when tasks overlap and never rejects', async () => {
		storeTasks(task(1, 23, 24), task(2, 25, 26))
		await detectTaskOverlaps(3)
		expect(pendingReschedule.value).toBeNull()

		storeTasks(task(1, 23, 24), task(2, 23, 26))
		await detectTaskOverlaps(3)
		expect(pendingReschedule.value?.project).toBe(3)
		expect(pendingReschedule.value?.moves.map(move => [move.task.id, move.days])).toEqual([[2, 2]])

		pendingReschedule.value = null
		sdk.projectTasksList.mockRejectedValue(new Error('offline'))
		await expect(detectTaskOverlaps(3)).resolves.toBeUndefined()
		expect(pendingReschedule.value).toBeNull()
	})

	it('lets the task that was just written keep its start day over an older one', async () => {
		storeTasks(task(1, 23, 24), task(2, 23, 23))

		await detectTaskOverlaps(3)
		expect(pendingReschedule.value?.moves.map(move => [move.task.id, move.days])).toEqual([[2, 2]])

		await detectTaskOverlaps(3, 2)
		expect(pendingReschedule.value?.moves.map(move => [move.task.id, move.days])).toEqual([[1, 1]])
	})

	it('writes only the moved dates when a proposal is applied', async () => {
		const client = new QueryClient()
		storeTasks(task(1, 23, 24), task(2, 23, 26))
		await detectTaskOverlaps(3)
		client.setQueryData(taskKeys.detail(2), task(2, 23, 26))

		// Four working days from Wednesday the 25th end on Monday the 30th.
		const moved = task(2, 25, 30)
		sdk.patchTasksRead.mockResolvedValue({data: moved})
		await client.getMutationCache()
			.build(client, applyRescheduleMutationOptions())
			.execute(pendingReschedule.value!)

		expect(sdk.patchTasksRead).toHaveBeenCalledExactlyOnceWith({
			path: {task: 2},
			body: [
				{op: 'add', path: '/start_date', value: at(25)},
				{op: 'add', path: '/end_date', value: at(30)},
			],
		})
		expect(client.getQueryData<Task>(taskKeys.detail(2))?.start_date).toBe(moved.start_date)
		expect(appliedReschedule.value).toEqual([moved])
	})
})
