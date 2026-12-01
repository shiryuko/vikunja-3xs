import {beforeEach, describe, expect, it, vi} from 'vitest'
import {QueryClient} from '@tanstack/vue-query'
import {taskKeys} from './tasks'
import {
	appliedReschedule,
	applyRescheduleMutationOptions,
	assertAssigneeFits,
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

function at(date: number, hours = 10) {
	return new Date(2026, 10, date, hours).toISOString()
}

function task(id: number, start: number, end: number, extra: Task = {}): Task & {id: number} {
	return {id, title: `Task ${id}`, project_id: 3, start_date: at(start), end_date: at(end), assignees: [{id: 7}], ...extra}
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

	it('refuses a fixed task on days its assignee already has taken', async () => {
		storeTasks(task(1, 26, 27), task(2, 28, 29))

		await expect(assertFixedTaskFits({...task(2, 27, 29), is_fixed: true}))
			.rejects.toThrow('task.reschedule.fixedOverlap')
		await expect(assertFixedTaskFits({...task(2, 28, 29), is_fixed: true})).resolves.toBeUndefined()
		expect(sdk.projectTasksList).toHaveBeenCalledWith({path: {project: 3}, query: {page: 1}})
	})

	it('reads the stored fixed flag when a partial write only carries dates', async () => {
		sdk.tasksRead.mockResolvedValue({data: {id: 2, project_id: 3}})
		storeTasks(task(1, 26, 27), task(2, 28, 29, {is_fixed: true}))

		await expect(assertFixedTaskFits({id: 2, start_date: at(27)}))
			.rejects.toThrow('task.reschedule.fixedOverlap')
	})

	it('lets unrelated edits of an already overlapping fixed task through', async () => {
		storeTasks(task(1, 26, 27), task(2, 27, 29, {is_fixed: true}))

		await expect(assertFixedTaskFits({...task(2, 27, 29), is_fixed: true, title: 'renamed'}))
			.resolves.toBeUndefined()
	})

	it('does not load anything for a task that is not fixed', async () => {
		await assertFixedTaskFits({...task(2, 26, 27), is_fixed: false})
		await assertFixedTaskFits({id: 2, title: 'renamed'})

		expect(sdk.projectTasksList).not.toHaveBeenCalled()
		expect(sdk.tasksRead).not.toHaveBeenCalled()
	})

	it('refuses assigning a fixed task to a user who is busy on those days', async () => {
		storeTasks(task(1, 26, 27), task(2, 27, 28, {is_fixed: true, assignees: []}))

		sdk.tasksRead.mockResolvedValue({data: task(2, 27, 28, {is_fixed: true, assignees: []})})
		await expect(assertAssigneeFits(2, 7)).rejects.toThrow('task.reschedule.fixedOverlap')
		await expect(assertAssigneeFits(2, 8)).resolves.toBe(3)

		sdk.tasksRead.mockResolvedValue({data: {id: 4, project_id: 3}})
		await expect(assertAssigneeFits(4, 7)).resolves.toBeUndefined()
	})

	it('queues a proposal only when tasks overlap and never rejects', async () => {
		storeTasks(task(1, 26, 27), task(2, 28, 29))
		await detectTaskOverlaps(3)
		expect(pendingReschedule.value).toBeNull()

		storeTasks(task(1, 26, 27), task(2, 26, 29))
		await detectTaskOverlaps(3)
		expect(pendingReschedule.value?.project).toBe(3)
		expect(pendingReschedule.value?.moves.map(move => [move.task.id, move.days])).toEqual([[2, 2]])

		pendingReschedule.value = null
		sdk.projectTasksList.mockRejectedValue(new Error('offline'))
		await expect(detectTaskOverlaps(3)).resolves.toBeUndefined()
		expect(pendingReschedule.value).toBeNull()
	})

	it('writes only the moved dates when a proposal is applied', async () => {
		const client = new QueryClient()
		storeTasks(task(1, 26, 27), task(2, 26, 29))
		await detectTaskOverlaps(3)
		client.setQueryData(taskKeys.detail(2), task(2, 26, 29))

		const moved = task(2, 28, 31)
		sdk.patchTasksRead.mockResolvedValue({data: moved})
		await client.getMutationCache()
			.build(client, applyRescheduleMutationOptions())
			.execute(pendingReschedule.value!)

		expect(sdk.patchTasksRead).toHaveBeenCalledExactlyOnceWith({
			path: {task: 2},
			body: [
				{op: 'add', path: '/start_date', value: at(28)},
				{op: 'add', path: '/end_date', value: at(31)},
			],
		})
		expect(client.getQueryData<Task>(taskKeys.detail(2))?.start_date).toBe(moved.start_date)
		expect(appliedReschedule.value).toEqual([moved])
	})
})
