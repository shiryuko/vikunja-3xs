import type {Page} from '@playwright/test'
import {test, expect} from '../../support/fixtures'
import {TaskFactory} from '../../factories/task'
import {TaskAssigneeFactory} from '../../factories/task_assignee'
import {ProjectFactory} from '../../factories/project'
import {ProjectViewFactory} from '../../factories/project_view'

const WEEK_VIEW_KIND = 4

// The browser clock is pinned to this Monday, so the days of a test are the same weekdays whenever it runs:
// tasks only move onto working days. It is in the past, where a session token never looks expired.
// Noon keeps the task on the same calendar day in every timezone the browser may run in.
const MONDAY = new Date(2026, 11, 7, 12)

function day(offset = 0) {
	const date = new Date(MONDAY)
	date.setDate(date.getDate() + offset)
	return date
}

function sameDay(value: string, expected: Date) {
	return new Date(value).toDateString() === expected.toDateString()
}

function taskPatch(page: Page, id: number) {
	return page.waitForResponse(response =>
		new URL(response.url()).pathname.endsWith(`/tasks/${id}`) && response.request().method() === 'PATCH',
	)
}

test.describe('Project View Week', () => {
	test.beforeEach(async ({page}) => {
		await ProjectFactory.create(1)
		await ProjectViewFactory.create(1, {id: 2, project_id: 1, view_kind: WEEK_VIEW_KIND, title: 'Week'})
		await page.clock.setFixedTime(MONDAY)
	})

	test('Shows one row per task group with the tasks of that group', async ({authenticatedPage: page}) => {
		const today = day().toISOString()
		await TaskFactory.create(1, {id: 1, title: 'Task of group one', task_group: 1, start_date: today, end_date: today})
		await TaskFactory.create(1, {id: 2, title: 'Task of group two', task_group: 2, start_date: today, end_date: today}, false)
		await TaskFactory.create(1, {id: 3, title: 'Task without group', start_date: today, end_date: today}, false)

		await page.goto('/projects/1/2')

		const currentWeek = page.locator('.project-week__table').first()
		// Monday to Friday: the weekend has no column.
		await expect(currentWeek.locator('thead .project-week__day')).toHaveText(['7 Dec', '8 Dec', '9 Dec', '10 Dec', '11 Dec'])
		const rows = currentWeek.locator('tbody tr')
		await expect(rows.locator('th')).toHaveText(
			Array.from({length: 8}, (_, index) => `G.Tareas ${index + 1}`),
		)
		await expect(rows.nth(0)).toContainText('Task of group one')
		await expect(rows.nth(0)).not.toContainText('Task of group two')
		await expect(rows.nth(1)).toContainText('Task of group two')
		await expect(currentWeek).not.toContainText('Task without group')
	})

	test('Assigning a task to a group in the task detail puts it on that row', async ({authenticatedPage: page, apiContext, userToken}) => {
		const today = day().toISOString()
		await TaskFactory.create(1, {id: 1, title: 'Task to assign', start_date: today, end_date: today})

		await page.goto('/tasks/1')
		await page.getByRole('button', {name: 'Assign to Task Group'}).click()
		const save = page.waitForResponse(response =>
			new URL(response.url()).pathname.endsWith('/tasks/1') && response.request().method() === 'PATCH',
		)
		await page.getByLabel('Task Group').selectOption({label: 'G.Tareas 3'})
		expect((await save).ok()).toBeTruthy()

		const stored = await apiContext.get('/api/v2/tasks/1', {headers: {Authorization: `Bearer ${userToken}`}})
		expect((await stored.json()).task_group).toBe(3)

		await page.goto('/projects/1/2')
		const rows = page.locator('.project-week__table').first().locator('tbody tr')
		await expect(rows.nth(2)).toContainText('Task to assign')

		// The group survives a reload of the task detail.
		await page.goto('/tasks/1')
		await expect(page.getByLabel('Task Group')).toHaveValue('3')
	})

	test('Proposes new dates when two tasks of one group share a day, not when they only share a user', async ({authenticatedPage: page, apiContext, userToken}) => {
		const headers = {Authorization: `Bearer ${userToken}`}
		const today = day().toISOString()
		await TaskFactory.create(1, {id: 1, title: 'Task that makes room', task_group: 1, start_date: today, end_date: today})
		await TaskFactory.create(1, {id: 2, title: 'Task that joins', task_group: 2, start_date: today, end_date: today}, false)
		await TaskAssigneeFactory.create(1, {id: 1, task_id: 1, user_id: 1})
		await TaskAssigneeFactory.create(1, {id: 2, task_id: 2, user_id: 1}, false)

		await page.goto('/tasks/2')
		const dialog = page.locator('dialog[open]').filter({hasText: 'Overlapping tasks'})

		// Same days and the same user, but another group: nothing to reorganize.
		let save = page.waitForResponse(response =>
			new URL(response.url()).pathname.endsWith('/tasks/2') && response.request().method() === 'PATCH',
		)
		await page.getByLabel('Task Group').selectOption({label: 'G.Tareas 5'})
		expect((await save).ok()).toBeTruthy()
		await expect(page.getByLabel('Task Group')).toHaveValue('5')
		await expect(dialog).toBeHidden()

		// Same days in the same group: the task that joins keeps the day, the one that had it is offered the next free day.
		save = page.waitForResponse(response =>
			new URL(response.url()).pathname.endsWith('/tasks/2') && response.request().method() === 'PATCH',
		)
		await page.getByLabel('Task Group').selectOption({label: 'G.Tareas 1'})
		expect((await save).ok()).toBeTruthy()

		await expect(dialog).toBeVisible()
		const proposal = dialog.locator('tbody tr')
		await expect(proposal).toHaveCount(1)
		await expect(proposal).toContainText('Task that makes room')
		await expect(proposal).toContainText('G.Tareas 1')

		const move = taskPatch(page, 1)
		await dialog.locator('[data-cy="modalPrimary"]').click()
		expect((await move).ok()).toBeTruthy()
		await expect(dialog).toBeHidden()

		const moved = await (await apiContext.get('/api/v2/tasks/1', {headers})).json()
		expect(sameDay(moved.start_date, day(1))).toBe(true)
		expect(sameDay(moved.end_date, day(1))).toBe(true)
		const kept = await (await apiContext.get('/api/v2/tasks/2', {headers})).json()
		expect(sameDay(kept.start_date, day())).toBe(true)
	})

	test('Holds several tasks of one group on the same row', async ({authenticatedPage: page}) => {
		await TaskFactory.create(1, {id: 1, title: 'First of the group', task_group: 1, start_date: day().toISOString(), end_date: day().toISOString()})
		await TaskFactory.create(1, {id: 2, title: 'Second of the group', task_group: 1, start_date: day(1).toISOString(), end_date: day(1).toISOString()}, false)
		await TaskFactory.create(1, {id: 3, title: 'Third of the group', task_group: 1, start_date: day(2).toISOString(), end_date: day(2).toISOString()}, false)

		await page.goto('/projects/1/2')

		// The row of the group in every week: no task of it may show up in another one either.
		await expect(page.locator('.project-week__table tbody tr:nth-child(1) .project-week__task')).toHaveText([
			'First of the group',
			'Second of the group',
			'Third of the group',
		])
		await expect(page.locator('.project-week__table tbody tr:nth-child(2) .project-week__task')).toHaveCount(0)
	})

	test('Assigning a task without a group to a busy group asks before moving anything', async ({authenticatedPage: page, apiContext, userToken}) => {
		const headers = {Authorization: `Bearer ${userToken}`}
		await TaskFactory.create(1, {id: 1, title: 'Taken today', task_group: 1, start_date: day().toISOString(), end_date: day().toISOString()})
		await TaskFactory.create(1, {id: 2, title: 'Taken tomorrow', task_group: 1, start_date: day(1).toISOString(), end_date: day(1).toISOString()}, false)
		await TaskFactory.create(1, {id: 3, title: 'Newly assigned', start_date: day().toISOString(), end_date: day().toISOString()}, false)

		await page.goto('/tasks/3')
		const dialog = page.locator('dialog[open]').filter({hasText: 'Overlapping tasks'})
		const groupSelect = page.getByLabel('Task Group')

		await page.getByRole('button', {name: 'Assign to Task Group'}).click()
		let save = taskPatch(page, 3)
		await groupSelect.selectOption({label: 'G.Tareas 1'})
		expect((await save).ok()).toBeTruthy()

		// The new task keeps today: the task that had it takes tomorrow and pushes the one that was there.
		const proposal = dialog.locator('tbody tr')
		await expect(proposal).toContainText(['Taken today', 'Taken tomorrow'])
		await expect(proposal).toHaveCount(2)

		// Cancelling writes nothing: the task stays in the group on its own days.
		await dialog.getByRole('button', {name: 'Cancel'}).click()
		await expect(dialog).toBeHidden()
		let stored = await (await apiContext.get('/api/v2/tasks/3', {headers})).json()
		expect(stored.task_group).toBe(1)
		expect(sameDay(stored.start_date, day())).toBe(true)

		// Assigning it again asks again, and confirming leaves the three tasks on three days in a row.
		save = taskPatch(page, 3)
		await groupSelect.selectOption({label: 'No group'})
		expect((await save).ok()).toBeTruthy()
		await expect(dialog).toBeHidden()
		// A task without a group hides the field again, like every other optional field.
		await expect(groupSelect).toBeHidden()
		await page.getByRole('button', {name: 'Assign to Task Group'}).click()
		save = taskPatch(page, 3)
		await groupSelect.selectOption({label: 'G.Tareas 1'})
		expect((await save).ok()).toBeTruthy()
		await expect(dialog).toBeVisible()

		// The moves are written one after the other; the task that was there tomorrow is the last one.
		const move = taskPatch(page, 2)
		await dialog.locator('[data-cy="modalPrimary"]').click()
		expect((await move).ok()).toBeTruthy()
		await expect(dialog).toBeHidden()

		stored = await (await apiContext.get('/api/v2/tasks/3', {headers})).json()
		expect(sameDay(stored.start_date, day())).toBe(true)
		expect(sameDay(stored.end_date, day())).toBe(true)
		const moved = await (await apiContext.get('/api/v2/tasks/1', {headers})).json()
		expect(sameDay(moved.start_date, day(1))).toBe(true)
		const pushed = await (await apiContext.get('/api/v2/tasks/2', {headers})).json()
		expect(sameDay(pushed.start_date, day(2))).toBe(true)
	})

	test('A task assigned to a group keeps its start day and the tasks from that day on make room', async ({authenticatedPage: page, apiContext, userToken}) => {
		const headers = {Authorization: `Bearer ${userToken}`}
		// Wednesday and Thursday are taken by one task, Friday by another; the new task is on Wednesday.
		await TaskFactory.create(1, {id: 1, title: 'Two days', task_group: 1, start_date: day(2).toISOString(), end_date: day(3).toISOString()})
		await TaskFactory.create(1, {id: 2, title: 'Friday', task_group: 1, start_date: day(4).toISOString(), end_date: day(4).toISOString()}, false)
		await TaskFactory.create(1, {id: 3, title: 'New', start_date: day(2).toISOString(), end_date: day(2).toISOString()}, false)

		await page.goto('/tasks/3')
		const dialog = page.locator('dialog[open]').filter({hasText: 'Overlapping tasks'})
		await page.getByRole('button', {name: 'Assign to Task Group'}).click()
		const save = taskPatch(page, 3)
		await page.getByLabel('Task Group').selectOption({label: 'G.Tareas 1'})
		expect((await save).ok()).toBeTruthy()

		const proposal = dialog.locator('tbody tr')
		await expect(proposal).toContainText(['Two days', 'Friday'])
		await expect(proposal).toHaveCount(2)
		const move = taskPatch(page, 2)
		await dialog.locator('[data-cy="modalPrimary"]').click()
		expect((await move).ok()).toBeTruthy()
		await expect(dialog).toBeHidden()

		const added = await (await apiContext.get('/api/v2/tasks/3', {headers})).json()
		expect(sameDay(added.start_date, day(2))).toBe(true)
		const twoDays = await (await apiContext.get('/api/v2/tasks/1', {headers})).json()
		expect(sameDay(twoDays.start_date, day(3))).toBe(true)
		expect(sameDay(twoDays.end_date, day(4))).toBe(true)
		// Friday is taken now, so its task goes to the Monday after the weekend.
		const friday = await (await apiContext.get('/api/v2/tasks/2', {headers})).json()
		expect(sameDay(friday.start_date, day(7))).toBe(true)

		await page.goto('/projects/1/2')
		await expect(page.locator('.project-week__table tbody tr:nth-child(1) .project-week__task')).toHaveText(['New', 'Two days', 'Friday'])
	})

	test('Changing the group of a task opened from the Week view asks, then shows it on its new row and day', async ({authenticatedPage: page, apiContext, userToken}) => {
		await TaskFactory.create(1, {id: 1, title: 'Already in the group', task_group: 1, start_date: day().toISOString(), end_date: day().toISOString()})
		await TaskFactory.create(1, {id: 2, title: 'Coming from another group', task_group: 2, start_date: day().toISOString(), end_date: day().toISOString()}, false)

		await page.goto('/projects/1/2')
		const firstGroup = page.locator('.project-week__table tbody tr:nth-child(1) .project-week__task')
		const secondGroup = page.locator('.project-week__table tbody tr:nth-child(2) .project-week__task')
		await expect(secondGroup).toHaveText(['Coming from another group'])

		await secondGroup.click()
		const taskModal = page.locator('dialog[open]').filter({has: page.locator('.task-view')})
		await expect(taskModal).toBeVisible()

		const save = taskPatch(page, 2)
		await taskModal.getByLabel('Task Group').selectOption({label: 'G.Tareas 1'})
		expect((await save).ok()).toBeTruthy()

		const dialog = page.locator('dialog[open]').filter({hasText: 'Overlapping tasks'})
		await expect(dialog.locator('tbody tr')).toContainText(['Already in the group'])
		const move = taskPatch(page, 1)
		await dialog.locator('[data-cy="modalPrimary"]').click()
		expect((await move).ok()).toBeTruthy()
		await expect(dialog).toBeHidden()

		await taskModal.locator('.modal-container > .close').click()
		await expect(taskModal).toBeHidden()

		// Without reloading: both tasks on the row of the group, the new one first, and none left behind.
		await expect(firstGroup).toHaveText(['Coming from another group', 'Already in the group'])
		await expect(secondGroup).toHaveCount(0)

		const headers = {Authorization: `Bearer ${userToken}`}
		const joined = await (await apiContext.get('/api/v2/tasks/2', {headers})).json()
		expect(joined.task_group).toBe(1)
		expect(sameDay(joined.start_date, day())).toBe(true)
		const moved = await (await apiContext.get('/api/v2/tasks/1', {headers})).json()
		expect(sameDay(moved.start_date, day(1))).toBe(true)
	})

	test('Assigning a fixed task to a busy group asks to move the other tasks, unless one of them is fixed too', async ({authenticatedPage: page, apiContext, userToken}) => {
		const headers = {Authorization: `Bearer ${userToken}`}
		await TaskFactory.create(1, {id: 1, title: 'Fixed task', is_fixed: true, task_group: 2, start_date: day(1).toISOString(), end_date: day(2).toISOString()})
		await TaskFactory.create(1, {id: 2, title: 'Movable task', task_group: 1, start_date: day(1).toISOString(), end_date: day(3).toISOString()}, false)
		await TaskFactory.create(1, {id: 3, title: 'Other fixed task', is_fixed: true, task_group: 3, start_date: day(2).toISOString(), end_date: day(2).toISOString()}, false)

		await page.goto('/tasks/1')
		const dialog = page.locator('dialog[open]').filter({hasText: 'Overlapping tasks'})
		const groupSelect = page.getByLabel('Task Group')
		await expect(groupSelect).toHaveValue('2')

		// Neither fixed task can move, so there is nothing to propose: the assignment is refused.
		await groupSelect.selectOption({label: 'G.Tareas 3'})
		await expect(page.locator('.global-notification')).toContainText('The fixed task overlaps with another fixed task.')
		await expect(groupSelect).toHaveValue('2')
		await expect(dialog).toBeHidden()
		expect((await (await apiContext.get('/api/v2/tasks/1', {headers})).json()).task_group).toBe(2)

		// The task of the first group can move: the fixed one goes in and the other is offered the days after it.
		const save = taskPatch(page, 1)
		await groupSelect.selectOption({label: 'G.Tareas 1'})
		expect((await save).ok()).toBeTruthy()

		const proposal = dialog.locator('tbody tr')
		await expect(proposal).toContainText(['Movable task'])
		await expect(proposal).toContainText(['G.Tareas 1'])

		const move = taskPatch(page, 2)
		await dialog.locator('[data-cy="modalPrimary"]').click()
		expect((await move).ok()).toBeTruthy()
		await expect(dialog).toBeHidden()

		const fixed = await (await apiContext.get('/api/v2/tasks/1', {headers})).json()
		expect(fixed.task_group).toBe(1)
		expect(sameDay(fixed.start_date, day(1))).toBe(true)
		expect(sameDay(fixed.end_date, day(2))).toBe(true)
		// Its three working days from Thursday run over the weekend to the Monday after it.
		const moved = await (await apiContext.get('/api/v2/tasks/2', {headers})).json()
		expect(sameDay(moved.start_date, day(3))).toBe(true)
		expect(sameDay(moved.end_date, day(7))).toBe(true)
	})

	test('Moves a task that overlaps on a Friday to the Monday after the weekend', async ({authenticatedPage: page, apiContext, userToken}) => {
		const friday = day(4).toISOString()
		await TaskFactory.create(1, {id: 1, title: 'Moves to Monday', task_group: 1, start_date: friday, end_date: friday})
		await TaskFactory.create(1, {id: 2, title: 'Stays on Friday', task_group: 2, start_date: friday, end_date: friday}, false)

		await page.goto('/tasks/2')
		const dialog = page.locator('dialog[open]').filter({hasText: 'Overlapping tasks'})
		const save = taskPatch(page, 2)
		await page.getByLabel('Task Group').selectOption({label: 'G.Tareas 1'})
		expect((await save).ok()).toBeTruthy()

		await expect(dialog.locator('tbody tr')).toContainText(['Moves to Monday'])
		const move = taskPatch(page, 1)
		await dialog.locator('[data-cy="modalPrimary"]').click()
		expect((await move).ok()).toBeTruthy()
		await expect(dialog).toBeHidden()

		const moved = await (await apiContext.get('/api/v2/tasks/1', {headers: {Authorization: `Bearer ${userToken}`}})).json()
		expect(sameDay(moved.start_date, day(7))).toBe(true)
		expect(sameDay(moved.end_date, day(7))).toBe(true)

		// The Friday closes the current week and the Monday opens the following one.
		await page.goto('/projects/1/2')
		const firstGroup = page.locator('.project-week__table').locator('tbody tr:nth-child(1)')
		await expect(firstGroup.nth(0).locator('td').last()).toHaveText('Stays on Friday')
		await expect(firstGroup.nth(1).locator('td').first()).toHaveText('Moves to Monday')
	})

	test('Fixing a task on days it shares asks to move the other task, unless that one is fixed too', async ({authenticatedPage: page, apiContext, userToken}) => {
		const headers = {Authorization: `Bearer ${userToken}`}
		await TaskFactory.create(1, {id: 1, title: 'Makes room', task_group: 1, start_date: day(1).toISOString(), end_date: day(2).toISOString()})
		await TaskFactory.create(1, {id: 2, title: 'Becomes fixed', task_group: 1, start_date: day(1).toISOString(), end_date: day(1).toISOString()}, false)
		await TaskFactory.create(1, {id: 3, title: 'Already fixed', is_fixed: true, task_group: 2, start_date: day(1).toISOString(), end_date: day(1).toISOString()}, false)
		await TaskFactory.create(1, {id: 4, title: 'Cannot be fixed', task_group: 2, start_date: day(1).toISOString(), end_date: day(1).toISOString()}, false)

		const dialog = page.locator('dialog[open]').filter({hasText: 'Overlapping tasks'})
		// The checkbox spans the column, only its label takes the click.
		const fixed = page.locator('.task-view__fixed label')

		// Two fixed tasks on one day of a group: nothing could move, so it is refused and unticked again.
		await page.goto('/tasks/4')
		await expect(page.getByLabel('Task Group')).toHaveValue('2')
		await fixed.click()
		await expect(page.locator('.global-notification')).toContainText('The fixed task overlaps with another fixed task.')
		await expect(fixed.locator('input[type="checkbox"]')).not.toBeChecked()
		await expect(dialog).toBeHidden()
		expect((await (await apiContext.get('/api/v2/tasks/4', {headers})).json()).is_fixed).toBe(false)

		// The other task of the first group is not fixed: it is offered the days after the task that now is.
		await page.goto('/tasks/2')
		await expect(page.getByLabel('Task Group')).toHaveValue('1')
		const save = taskPatch(page, 2)
		await fixed.click()
		expect((await save).ok()).toBeTruthy()

		// The proposal covers the whole project, so the overlap left in the second group is on it as well.
		const proposal = dialog.locator('tbody tr').filter({hasText: 'G.Tareas 1'})
		await expect(proposal).toContainText(['Makes room'])

		const move = taskPatch(page, 1)
		await dialog.locator('[data-cy="modalPrimary"]').click()
		expect((await move).ok()).toBeTruthy()
		await expect(dialog).toBeHidden()

		const kept = await (await apiContext.get('/api/v2/tasks/2', {headers})).json()
		expect(kept.is_fixed).toBe(true)
		expect(sameDay(kept.start_date, day(1))).toBe(true)
		const moved = await (await apiContext.get('/api/v2/tasks/1', {headers})).json()
		expect(sameDay(moved.start_date, day(2))).toBe(true)
		expect(sameDay(moved.end_date, day(3))).toBe(true)
	})

	test('Giving a fixed task days another task has asks to move that task', async ({authenticatedPage: page, apiContext, userToken}) => {
		const headers = {Authorization: `Bearer ${userToken}`}
		await TaskFactory.create(1, {id: 1, title: 'Makes room', task_group: 1, start_date: day(1).toISOString(), end_date: day(2).toISOString()})
		await TaskFactory.create(1, {id: 2, title: 'Fixed without dates', is_fixed: true, task_group: 1}, false)

		await page.goto('/tasks/2')
		const dialog = page.locator('dialog[open]').filter({hasText: 'Overlapping tasks'})

		await page.getByRole('button', {name: 'Set Start Date'}).click()
		const popup = page.locator('.task-view .columns.details .column').filter({hasText: 'Start Date'}).locator('.datepicker .datepicker-popup')
		const save = taskPatch(page, 2)
		await popup.locator('.datepicker__quick-select-date').filter({hasText: 'Tomorrow'}).press('Enter')
		expect((await save).ok()).toBeTruthy()

		await expect(dialog.locator('tbody tr')).toContainText(['Makes room'])
		const move = taskPatch(page, 1)
		await dialog.locator('[data-cy="modalPrimary"]').click()
		expect((await move).ok()).toBeTruthy()
		await expect(dialog).toBeHidden()

		const kept = await (await apiContext.get('/api/v2/tasks/2', {headers})).json()
		expect(sameDay(kept.start_date, day(1))).toBe(true)
		const moved = await (await apiContext.get('/api/v2/tasks/1', {headers})).json()
		expect(sameDay(moved.start_date, day(2))).toBe(true)
		expect(sameDay(moved.end_date, day(3))).toBe(true)
	})

	test('Moving a task of a group onto a taken day asks too', async ({authenticatedPage: page, apiContext, userToken}) => {
		await TaskFactory.create(1, {id: 1, title: 'Taken tomorrow', task_group: 1, start_date: day(1).toISOString(), end_date: day(1).toISOString()})
		await TaskFactory.create(1, {id: 2, title: 'Gets a date', task_group: 1}, false)

		await page.goto('/tasks/2')
		const dialog = page.locator('dialog[open]').filter({hasText: 'Overlapping tasks'})

		await page.getByRole('button', {name: 'Set Start Date'}).click()
		const popup = page.locator('.task-view .columns.details .column').filter({hasText: 'Start Date'}).locator('.datepicker .datepicker-popup')
		const save = taskPatch(page, 2)
		await popup.locator('.datepicker__quick-select-date').filter({hasText: 'Tomorrow'}).press('Enter')
		expect((await save).ok()).toBeTruthy()

		// The task that was given the day keeps it; the one that had it moves on.
		await expect(dialog.locator('tbody tr')).toContainText(['Taken tomorrow'])
		const move = taskPatch(page, 1)
		await dialog.locator('[data-cy="modalPrimary"]').click()
		expect((await move).ok()).toBeTruthy()
		await expect(dialog).toBeHidden()

		const headers = {Authorization: `Bearer ${userToken}`}
		const moved = await (await apiContext.get('/api/v2/tasks/1', {headers})).json()
		expect(sameDay(moved.start_date, day(2))).toBe(true)
		const kept = await (await apiContext.get('/api/v2/tasks/2', {headers})).json()
		expect(sameDay(kept.start_date, day(1))).toBe(true)
	})
})
