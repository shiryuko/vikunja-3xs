<template>
	<Modal
		:enabled="plan !== null"
		wide
		@close="discard()"
		@submit="confirm()"
	>
		<template #header>
			<span>{{ $t('task.reschedule.title') }}</span>
		</template>

		<template #text>
			<div class="task-reschedule">
				<Message
					variant="warning"
					class="task-reschedule__warning"
				>
					{{ $t('task.reschedule.warning') }}
				</Message>
				<p class="task-reschedule__hint">
					{{ $t('task.reschedule.hint') }}
				</p>
				<div class="task-reschedule__sheet">
					<table class="task-reschedule__table">
						<thead>
							<tr>
								<th scope="col">
									{{ $t('quickActions.resultTypes.task') }}
								</th>
								<th scope="col">
									{{ $t('task.attributes.assignees') }}
								</th>
								<th scope="col">
									{{ $t('task.reschedule.current') }}
								</th>
								<th scope="col">
									{{ $t('task.reschedule.new') }}
								</th>
							</tr>
						</thead>
						<tbody>
							<tr
								v-for="move in moves"
								:key="move.task.id"
							>
								<th scope="row">
									{{ move.task.title }}
								</th>
								<td>{{ assigneeNames(move.task) }}</td>
								<td class="task-reschedule__dates task-reschedule__dates--current">
									{{ formatDates(move.from) }}
								</td>
								<td class="task-reschedule__dates task-reschedule__dates--new">
									{{ formatDates(move.to) }}
								</td>
							</tr>
						</tbody>
					</table>
				</div>
			</div>
		</template>
	</Modal>
</template>

<script setup lang="ts">
import {computed} from 'vue'
import {useI18n} from 'vue-i18n'

import Message from '@/components/misc/Message.vue'

import {pendingReschedule, useApplyRescheduleMutation} from '@/client/queries/taskReschedule'
import type {TaskResponse} from '@/client/queries/tasks'
import type {TaskDates} from '@/helpers/project/taskSchedule'
import {formatDate} from '@/helpers/time/formatDate'
import {getDisplayName} from '@/helpers/user'
import {success} from '@/message'

const {t} = useI18n({useScope: 'global'})
const apply = useApplyRescheduleMutation()

const plan = pendingReschedule
const moves = computed(() => plan.value?.moves ?? [])

function assigneeNames(task: TaskResponse) {
	return task.assignees.map(user => getDisplayName(user)).join(', ')
}

function formatDates({start, end}: TaskDates) {
	return [start, end]
		.filter(date => date !== null)
		.map(date => formatDate(date, 'D MMM YYYY'))
		.join(' – ')
}

function discard() {
	if (!apply.isPending.value) {
		plan.value = null
	}
}

async function confirm() {
	const current = plan.value
	if (!current || apply.isPending.value) {
		return
	}

	try {
		await apply.mutateAsync(current)
		success({message: t('task.reschedule.success')})
	} catch {
		// The mutation already reported the failure.
	} finally {
		plan.value = null
	}
}
</script>

<style lang="scss" scoped>
// The modal scrim is dark in both themes, so the text is plain white; --white flips in dark mode.
.task-reschedule {
	text-align: start;
	color: #ffffff;
}

.task-reschedule__warning {
	margin-block-end: 1rem;
}

.task-reschedule__hint {
	margin-block-end: 1rem;
}

.task-reschedule__sheet {
	overflow: auto;
}

.task-reschedule__table {
	inline-size: 100%;
	border-collapse: collapse;
	font-size: .875rem;

	th,
	td {
		padding: .5rem .75rem;
		border-block-end: 1px solid var(--grey-200);
		// Set on the cells: the content styles of the modal body give table headings a dark grey.
		color: #ffffff;
		text-align: start;
		white-space: nowrap;
	}
}

.task-reschedule__dates {
	&--current {
		text-decoration: line-through;
	}

	&--new {
		font-weight: 600;
	}
}
</style>
