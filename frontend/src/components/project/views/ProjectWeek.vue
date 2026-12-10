<template>
	<ProjectWrapper
		class="project-week"
		:is-loading-project="isLoadingProject"
		:project-id
		:view-id
	>
		<template #default>
			<div
				class="project-week__weeks loader-container"
				:class="{'is-loading': isLoading}"
			>
				<template
					v-for="(week, index) in weeks"
					:key="week.key"
				>
					<h2
						v-if="index === 0 || index === 1"
						class="project-week__heading"
					>
						{{ index === 0 ? $t('project.week.current') : $t('project.week.following') }}
					</h2>
					<div class="project-week__sheet">
						<table class="project-week__table">
							<thead>
								<tr>
									<th
										class="project-week__group project-week__group--header"
										scope="col"
									>
										<span class="is-sr-only">{{ $t('task.attributes.taskGroup') }}</span>
									</th>
									<th
										v-for="day in week.days"
										:key="day.key"
										class="project-week__day"
										:class="{
											'project-week__day--today': day.isToday,
											'project-week__day--past': index === 0 && day.isPast,
										}"
										scope="col"
										:title="day.title"
									>
										{{ day.label }}
									</th>
								</tr>
							</thead>
							<tbody>
								<tr
									v-for="group in TASK_GROUPS"
									:key="group"
								>
									<th
										class="project-week__group"
										scope="row"
									>
										{{ $t('task.group.name', {number: group}) }}
									</th>
									<td
										v-for="cell in cellsFor(group, week.days)"
										:key="`${group}-${cell.key}`"
										class="project-week__cell"
										:class="{
											'project-week__cell--past': cell.isPast,
											'project-week__cell--today': cell.isToday,
											'project-week__cell--split': cell.split,
											'project-week__cell--task': cell.task,
										}"
										:style="cell.split"
										:colspan="cell.colspan"
									>
										<button
											v-if="cell.task"
											type="button"
											class="project-week__task"
											:class="{'project-week__task--fixed': cell.task.isFixed}"
											:title="cell.task.title"
											@click="openTask(cell.task.id)"
										>
											{{ cell.task.title }}
										</button>
									</td>
								</tr>
							</tbody>
						</table>
					</div>
				</template>
			</div>
		</template>
	</ProjectWrapper>
</template>

<script setup lang="ts">
import {computed} from 'vue'
import {useQuery} from '@tanstack/vue-query'
import {useRouter} from 'vue-router'
import {useI18n} from 'vue-i18n'

import ProjectWrapper from '@/components/project/ProjectWrapper.vue'

import {useAuthStore} from '@/stores/auth'
import {useGlobalNow} from '@/composables/useGlobalNow'
import {allTasksQuery} from '@/client/queries/tasks'
import {TASK_GROUPS} from '@/constants/taskGroups'
import {weekBarCells, type WeekBarCell} from '@/helpers/project/weekTaskBars'
import {weekDates} from '@/helpers/time/calendarGrid'
import {isSameDay, isWeekend, startOfDay} from '@/helpers/time/dateMath'
import {formatDate} from '@/helpers/time/formatDate'

type WeekDay = {
	date: Date,
	key: string,
	label: string,
	title: string,
	isToday: boolean,
	isPast: boolean,
}

const props = defineProps<{
	isLoadingProject: boolean,
	projectId: number,
	viewId: number,
}>()

const WEEK_COUNT = 4

const {locale} = useI18n({useScope: 'global'})
const router = useRouter()
const authStore = useAuthStore()
const {now} = useGlobalNow()

function openTask(taskId: number) {
	router.push({
		name: 'task.detail',
		params: {id: taskId},
		state: {backdropView: router.currentRoute.value.fullPath},
	})
}

const tasksQuery = useQuery(computed(() => ({
	...allTasksQuery({
		project: props.projectId,
		params: {
			sort_by: ['start_date', 'id'],
			order_by: ['asc', 'asc'],
		},
	}),
	enabled: props.projectId > 0,
})))

const tasks = computed(() => tasksQuery.data.value ?? [])
const isLoading = computed(() => tasksQuery.isLoading.value)

const weeks = computed(() => {
	const weekStart = authStore.settings.week_start ?? 0

	return Array.from({length: WEEK_COUNT}, (_, offset) => {
		// Tasks are planned on working days only, so the week is shown without its weekend.
		const days = weekDates(now.value, weekStart, offset).filter(date => !isWeekend(date)).map(date => ({
			date,
			key: `${locale.value}-${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`,
			label: formatDate(date, 'D MMM'),
			title: formatDate(date, 'dddd D MMMM'),
			isToday: isSameDay(date, now.value),
			isPast: startOfDay(date).getTime() < startOfDay(now.value).getTime(),
		}))

		return {key: days[0].key, days}
	})
})

function cellsFor(group: number, days: WeekDay[]) {
	return weekBarCells(days.map(day => day.date), tasks.value, group).map(cell => {
		const {past, today} = dayShares(cell, days)

		return {
			...cell,
			isPast: past === 1,
			isToday: today === 1,
			// Only a task over several kinds of day needs it: where its past days end and where today does.
			split: past + today > 0 && past < 1 && today < 1
				? {
					'--project-week-past-end': `${past * 100}%`,
					'--project-week-today-end': `${(past + today) * 100}%`,
				}
				: undefined,
		}
	})
}

// The share of the days of a cell that are past and that are today.
function dayShares(cell: WeekBarCell, days: WeekDay[]) {
	const covered = days.slice(cell.startsOn, cell.startsOn + cell.colspan)

	return {
		past: covered.filter(day => day.isPast).length / covered.length,
		today: covered.filter(day => day.isToday).length / covered.length,
	}
}
</script>

<style lang="scss" scoped>
.project-week__weeks {
	display: flex;
	flex-direction: column;
	gap: 1.5rem;
}

.project-week__heading {
	margin: 0;
	font-size: 1.25rem;
	font-weight: 700;
	line-height: 1.2;
}

.project-week__sheet {
	overflow: auto;
	background: var(--white);
	border-radius: $radius;
	box-shadow: var(--shadow-sm);
}

.project-week__table {
	--project-week-past-background: var(--grey-100);
	// Mixed with --white instead of a fixed light blue so it stays a tint of the surface in dark mode.
	--project-week-today-background: color-mix(in srgb, var(--primary) 15%, var(--white));

	border-collapse: separate;
	border-spacing: 0;
	border-block-start: 1px solid var(--grey-200);
	border-inline-start: 1px solid var(--grey-200);
	// A fixed layout keeps the day columns equally wide, so each day of a cell spanning several of them
	// is an equal share of it. The minimum is the group column plus the five days.
	table-layout: fixed;
	min-inline-size: calc(10rem + 5 * 5.5rem);
	inline-size: 100%;
	font-size: .875rem;

	th,
	td {
		border-block-end: 1px solid var(--grey-200);
		border-inline-end: 1px solid var(--grey-200);
		padding: .5rem .75rem;
	}
}

// The backgrounds live on the element classes: set on `th, td` above they would outrank every modifier.
.project-week__group {
	position: sticky;
	inset-inline-start: 0;
	z-index: 1;
	inline-size: 10rem;
	background: var(--white);
	text-align: start;
	font-weight: 600;
	white-space: nowrap;

	&--header {
		inset-block-start: 0;
		z-index: 2;
	}
}

.project-week__day {
	position: sticky;
	inset-block-start: 0;
	z-index: 1;
	background: var(--white);
	text-align: center;
	font-weight: 600;
	white-space: nowrap;

	&--past {
		background: var(--project-week-past-background);
	}

	&--today {
		background: var(--project-week-today-background);
		font-weight: 700;
	}
}

.project-week__cell {
	--project-week-split-direction: to right;

	block-size: 2.75rem;
	background: var(--white);

	[dir="rtl"] & {
		--project-week-split-direction: to left;
	}

	&--past {
		background: var(--project-week-past-background);
	}

	&--today {
		background: var(--project-week-today-background);
	}

	// The days of a task run from past to today to the days to come, so two stops share the cell out.
	// Measured on the border box, like the columns.
	&--split {
		background:
			linear-gradient(
				var(--project-week-split-direction),
				var(--project-week-past-background) var(--project-week-past-end),
				var(--project-week-today-background) var(--project-week-past-end) var(--project-week-today-end),
				var(--white) var(--project-week-today-end)
			)
			border-box;
	}

	&--task {
		padding: .35rem;
	}
}

.project-week__task {
	display: block;
	inline-size: 100%;
	overflow: hidden;
	padding: .25rem .6rem;
	border: 0;
	border-radius: $radius;
	background: var(--primary);
	color: var(--primary-invert);
	font: inherit;
	font-weight: 600;
	line-height: 1.4;
	text-align: start;
	text-overflow: ellipsis;
	white-space: nowrap;
	cursor: pointer;

	// --grey-* flips in dark mode; --black-ter stays dark gray in both themes.
	&--fixed {
		background: var(--black-ter);
	}
}
</style>
