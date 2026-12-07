// A task is in one of eight fixed groups, numbered from 1, or in none.
export const TASK_GROUP_NONE = 0
export const TASK_GROUP_COUNT = 8

export const TASK_GROUPS: readonly number[] = Array.from({length: TASK_GROUP_COUNT}, (_, index) => index + 1)
