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
	type RescheduleMove,
} from '@/helpers/project/taskSchedule'
import {TASK_GROUP_NONE} from '@/constants/taskGroups'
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

// Rejects saving a fixed task onto days it cannot have. New dates, or fixing it, on days its task group
// already has taken are refused. Assigning it to a group is refused only when another fixed task of
// that group has its days: the other tasks can make room, and the proposal that follows says how.
export async function assertFixedTaskFits(input: Task & Required<Pick<Task, 'id'>>) {
	if (input.is_fixed === false) return
	if (
		input.is_fixed === undefined
		&& input.start_date === undefined
		&& input.end_date === undefined
		&& input.task_group === undefined
	) return

	const project = input.project_id ?? (await tasksRead({path: {task: input.id}})).data.project_id
	if (!project) return

	const tasks = await fetchProjectTasks(project)
	const stored = tasks.find(task => task.id === input.id)
	const next = {
		...stored,
		...Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)),
	}
	if (!next.is_fixed) return
	// Leave edits that do not touch the schedule alone, even on a task that already overlaps.
	if (stored?.is_fixed && !scheduleChanged(stored, next)) return
	const assigned = stored !== undefined
		&& (stored.task_group ?? TASK_GROUP_NONE) !== (next.task_group ?? TASK_GROUP_NONE)
	const blockers = assigned ? tasks.filter(task => task.is_fixed) : tasks
	if (scheduleOverlaps(next, blockers)) throw fixedOverlapError()
}

// Queues a proposal when tasks of a task group overlap in the project. Never rejects: the write it follows already succeeded.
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
