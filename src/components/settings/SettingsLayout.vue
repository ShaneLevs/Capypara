<script setup>
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Palette, Bot, Database, Info } from '@lucide/vue'

// 设置外壳：左侧固定导航 + 右侧独立滚动内容区。
// tab 只在这四个值之间切换：general / agents / sync / about
const props = defineProps({
  modelValue: { type: String, required: true },
  hasUpdate: { type: Boolean, default: false },
})
// 弹窗容器本身由 SettingsDialog 手写，这里只负责左右分栏与滚动
const emit = defineEmits(['update:modelValue'])

const { t } = useI18n()

const navEl = ref(null)

const navItems = computed(() => [
  { value: 'general', label: t('settings.tab.general'), icon: Palette },
  { value: 'agents', label: t('settings.tab.agents'), icon: Bot },
  { value: 'sync', label: t('settings.tab.sync'), icon: Database },
  {
    value: 'about',
    label: t('settings.tab.about'),
    icon: Info,
    dot: props.hasUpdate,
  },
])
// 标准 tablist 键盘行为：方向键 / Home / End 切换（窄窗口横排也能用左右键）
const onNavKeydown = (event) => {
  const keys = ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'Home', 'End']
  if (!keys.includes(event.key)) return
  const items = navItems.value
  const current = items.findIndex((it) => it.value === props.modelValue)
  if (current < 0) return
  let next = current
  if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = items.length - 1
  else if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = (current + 1) % items.length
  else next = (current - 1 + items.length) % items.length
  event.preventDefault()
  emit('update:modelValue', items[next].value)
  const buttons = navEl.value?.querySelectorAll('[role="tab"]')
  buttons?.[next]?.focus()
}
</script>

<template>
  <div class="settings-shell">
    <aside
      ref="navEl"
      class="settings-nav"
      role="tablist"
      aria-orientation="vertical"
      @keydown="onNavKeydown"
    >
      <button
        v-for="item in navItems"
        :id="`settings-tab-${item.value}`"
        :key="item.value"
        type="button"
        role="tab"
        :aria-selected="modelValue === item.value"
        :aria-controls="`settings-panel-${item.value}`"
        :tabindex="modelValue === item.value ? 0 : -1"
        class="settings-nav__item"
        :class="{ 'is-active': modelValue === item.value }"
        @click="emit('update:modelValue', item.value)"
      >
        <component :is="item.icon" :size="16" class="settings-nav__icon" />
        <span class="settings-nav__label">{{ item.label }}</span>
        <span v-if="item.dot" class="settings-nav__dot" aria-hidden="true" />
      </button>
    </aside>
    <div
      :id="`settings-panel-${modelValue}`"
      class="settings-panel"
      role="tabpanel"
      :aria-labelledby="`settings-tab-${modelValue}`"
      tabindex="0"
    >
      <slot />
    </div>
  </div>
</template>

<style scoped>
.settings-shell {
  display: flex;
  align-items: stretch;
  /* 固定高度：切换页签时弹窗尺寸不变，超出由右侧内容区独立滚动。
     视口极矮时由 min-height 限制，panel 内部滚动仍然可用（不裁内容） */
  height: min(560px, calc(100vh - 96px));
  min-height: min(360px, calc(100vh - 96px));
  max-height: 100%;
}
.settings-nav {
  flex-shrink: 0;
  width: 176px;
  box-sizing: border-box;
  padding: 20px 12px 16px;
  background: var(--td-bg-color-secondarycontainer);
  border-right: 1px solid var(--td-component-stroke);
  display: flex;
  flex-direction: column;
  gap: 4px;
  overflow-y: auto;
}
.settings-nav__item {
  appearance: none;
  border: none;
  background: transparent;
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 9px 12px;
  border-radius: 6px;
  font: inherit;
  font-size: 13px;
  color: var(--td-text-color-secondary);
  cursor: pointer;
  text-align: left;
  transition: background-color 0.15s ease, color 0.15s ease, box-shadow 0.15s ease;
}
.settings-nav__item:hover {
  background: var(--td-bg-color-container-hover);
  color: var(--td-text-color-primary);
}
/* 选中态：用比侧栏底色更亮的容器色 + 主文字色区分，避免重描边显得生硬 */
.settings-nav__item.is-active,
.settings-nav__item.is-active:hover {
  background: var(--td-bg-color-container);
  color: var(--td-text-color-primary);
  font-weight: 500;
}
.settings-nav__icon {
  flex-shrink: 0;
}
.settings-nav__label {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.settings-nav__dot {
  flex-shrink: 0;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--td-error-color);
}
.settings-panel {
  flex: 1;
  min-width: 0;
  overflow-y: auto;
  padding: 20px 20px 24px;
  box-sizing: border-box;
}

/* 窄窗口：左侧栏收为顶部横排 Tab，右上角给关闭按钮留出空位 */
@media (max-width: 760px) {
  .settings-shell {
    flex-direction: column;
    height: min(560px, calc(100vh - 72px));
    min-height: min(360px, calc(100vh - 72px));
  }
  .settings-nav {
    width: 100%;
    flex-direction: row;
    padding: 10px 46px 10px 12px;
    border-right: none;
    border-bottom: 1px solid var(--td-component-stroke);
    overflow-x: auto;
    overflow-y: hidden;
    box-sizing: border-box;
  }
  .settings-nav__item {
    width: auto;
    flex-shrink: 0;
    padding: 7px 10px;
  }
  .settings-panel {
    padding: 16px 16px 20px;
  }
}
</style>
