import {shallowRef} from 'vue'
import {useMutation} from '@tanstack/vue-query'
import {
	patchTasksRead,
	projectTasksList,
	tasksRead,
	type JsonPatchOp,
	type Task,
} from '@/client/generated'
import {contextMutationOptions} from './contextMutation'
import {fetchAllPages} from './fetchAllPages'
import {invalidateTaskMembership, replaceTaskEverywhere} from './taskCache'
import {normalizeTask, type TaskResponse} from './tasks'
import {
	planReschedule,
	scheduleChanged,
	scheduleOverlaps,
	taskDayRange,
	type RescheduleMove,
} from '@/helpers/project/taskSchedule'
import {translatedError} from '@/message'

export type ReschedulePlan = {
	project: number,
	moves: RescheduleMove<TaskResponse>[],
}

// The proposal waiting for the user; nothing is written until it is applied.
export const pendingReschedule = shallowRef<ReschedulePlan | null>(null)

// Tasks moved by the last applied proposal, for views holding local copies of their dates.
export const appliedReschedule = shallowRef<Task[]>([])

// Read past the query cache: an optimistic update must not hide what the server has stored.
async function fetchProjectTasks(project: number): Promise<TaskResponse[]> {
	const tasks = await fetchAllPages(async page => (await projectTasksList({path: {project}, query: {page}})).data)
	return tasks.map(normalizeTask)
}

function fixedOverlapError() {
	return translatedError('task.reschedule.fixedOverlap')
}

// Rejects saving a fixed task onto days one of its assignees already has taken.
export async function assertFixedTaskFits(input: Task & Required<Pick<Task, 'id'>>) {
	if (input.is_fixed === false) return
	if (input.is_fixed === undefined && input.start_date === undefined && input.end_date === undefined) return

	const project = input.project_id ?? (await tasksRead({path: {task: input.id}})).data.project_id
	if (!project) return

	const tasks = await fetchProjectTasks(project)
	const stored = tasks.find(task => task.id === input.id)
	const next = {
		...stored,
		...Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)),
		// Assignees are not part of a task write, so the stored ones are the ones that count.
		assignees: stored?.assignees ?? input.assignees,
	}
	if (!next.is_fixed) return
	// Leave edits that do not touch the schedule alone, even on a task that already overlaps.
	if (stored?.is_fixed && !scheduleChanged(stored, next)) return
	if (scheduleOverlaps(next, tasks)) throw fixedOverlapError()
}

// Rejects assigning a fixed task to a user whose days are taken. Resolves with the project
// to re-check once the user is assigned, or undefined when the task has no dates.
export async function assertAssigneeFits(taskId: number, userId: number): Promise<number | undefined> {
	const task = (await tasksRead({path: {task: taskId}})).data
	if (!task.project_id || !taskDayRange(task)) return undefined

	if (task.is_fixed) {
		const tasks = await fetchProjectTasks(task.project_id)
		if (scheduleOverlaps({...task, assignees: [{id: userId}]}, tasks)) throw fixedOverlapError()
	}
	return task.project_id
}

// Queues a proposal when tasks of the project overlap. Never rejects: the write it follows already succeeded.
export async function detectTaskOverlaps(project: number | null | undefined) {
	if (!project) return
	try {
		const moves = planReschedule(await fetchProjectTasks(project))
		if (moves.length > 0) pendingReschedule.value = {project, moves}
	} catch {
		// Without the task list there is nothing to propose.
	}
}

export function applyRescheduleMutationOptions() {
	return contextMutationOptions({
		mutationFn: async (plan: ReschedulePlan) => {
			const updated: Task[] = []
			try {
				for (const {task, to} of plan.moves) {
					const body: JsonPatchOp[] = []
					if (to.start) body.push({op: 'add', path: '/start_date', value: to.start.toISOString()})
					if (to.end) body.push({op: 'add', path: '/end_date', value: to.end.toISOString()})
					updated.push((await patchTasksRead({path: {task: task.id}, body})).data)
				}
			} finally {
				// The moves are separate writes; report the ones that went through even if a later one failed.
				appliedReschedule.value = updated
			}
			return updated
		},
		onSuccess: (tasks, _plan, client) => tasks.forEach(task => replaceTaskEverywhere(client, task)),
		onSettled: (_plan, client) => invalidateTaskMembership(client, undefined, 'active'),
	})
}

export function useApplyRescheduleMutation() {
	return useMutation(applyRescheduleMutationOptions())
}
