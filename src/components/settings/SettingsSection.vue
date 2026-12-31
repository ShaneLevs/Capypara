<script setup>
// 设置分组卡片：统一标题 + 可选右上角操作位（extra）+ 默认插槽内容
defineProps({
  title: { type: String, required: true },
  desc: { type: String, default: '' },
})
</script>

<template>
  <section class="settings-section">
    <div class="settings-section__head">
      <div class="settings-section__head-text">
        <h3 class="settings-section__title">{{ title }}</h3>
        <p v-if="desc" class="settings-section__desc">{{ desc }}</p>
      </div>
      <div v-if="$slots.extra" class="settings-section__extra">
        <slot name="extra" />
      </div>
    </div>
    <div class="settings-section__body">
      <slot />
    </div>
  </section>
</template>

<style scoped>
.settings-section {
  margin-bottom: 20px;
}
.settings-section__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
}
.settings-section__head-text {
  min-width: 0;
}
.settings-section__title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--td-text-color-primary);
  line-height: 20px;
}
.settings-section__desc {
  margin: 2px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--td-text-color-secondary);
}
.settings-section__extra {
  flex-shrink: 0;
}
.settings-section__body {
  border: 1px solid var(--td-border-level-1-color);
  border-radius: var(--td-radius-medium);
  background: var(--td-bg-color-container);
  padding: 4px 16px;
}
</style>
