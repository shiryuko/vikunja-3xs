<template>
	<div class="select">
		<select
			v-model="taskGroup"
			:disabled="disabled || undefined"
			:aria-label="$t('task.attributes.taskGroup')"
		>
			<option :value="TASK_GROUP_NONE">
				{{ $t('task.group.none') }}
			</option>
			<option
				v-for="group in TASK_GROUPS"
				:key="group"
				:value="group"
			>
				{{ $t('task.group.name', {number: group}) }}
			</option>
		</select>
	</div>
</template>

<script setup lang="ts">
import {TASK_GROUP_NONE, TASK_GROUPS} from '@/constants/taskGroups'

withDefaults(defineProps<{
	disabled?: boolean
}>(), {
	disabled: false,
})

const taskGroup = defineModel<number>({
	required: true,
	default: 0,
})
</script>
