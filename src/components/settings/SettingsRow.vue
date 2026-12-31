<script setup>
// 设置项行：左侧标题/说明（或自定义 label 插槽），右侧控件默认插槽
defineProps({
  title: { type: String, default: '' },
  desc: { type: String, default: '' },
  error: { type: String, default: '' },
  // 标题用错误色（关于页更新失败等状态）
  errorTitle: { type: Boolean, default: false },
})
</script>

<template>
  <div class="settings-row">
    <div class="settings-row__main">
      <div class="settings-row__label">
        <slot name="label">
          <div class="settings-row__title" :class="{ 'is-error': errorTitle }">{{ title }}</div>
          <div v-if="desc" class="settings-row__desc">{{ desc }}</div>
        </slot>
      </div>
      <div v-if="error" class="settings-row__error">{{ error }}</div>
    </div>
    <div v-if="$slots.default" class="settings-row__control">
      <slot />
    </div>
  </div>
</template>

<style scoped>
.settings-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  padding: 11px 0;
}
.settings-row + .settings-row {
  border-top: 1px solid var(--td-component-stroke);
}
.settings-row__main {
  flex: 1;
  min-width: 0;
}
.settings-row__title {
  font-size: 13px;
  font-weight: 500;
  color: var(--td-text-color-primary);
  line-height: 1.45;
}
.settings-row__title.is-error {
  color: var(--td-error-color);
}
.settings-row__desc {
  margin-top: 2px;
  font-size: 12px;
  color: var(--td-text-color-secondary);
  line-height: 1.5;
}
.settings-row__error {
  margin-top: 4px;
  font-size: 12px;
  color: var(--td-error-color);
}
.settings-row__control {
  flex-shrink: 0;
  display: flex;
  align-items: center;
}
@media (max-width: 700px) {
  .settings-row {
    gap: 12px;
  }
}
</style>
