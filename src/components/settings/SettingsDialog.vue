<script setup>
import { onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { X } from '@lucide/vue'
import SettingsLayout from './SettingsLayout.vue'

// 手写设置弹窗外壳：不再用 TDesign Dialog，去掉顶部标题栏（无白底、无「设置」字样），
// 关闭按钮贴在弹窗右上角边缘。点击遮罩或按 Esc 关闭。
const props = defineProps({
  visible: { type: Boolean, default: false },
  modelValue: { type: String, required: true },
  hasUpdate: { type: Boolean, default: false },
})
const emit = defineEmits(['update:visible', 'update:modelValue'])
const { t } = useI18n()

// 首次打开后再挂载，关闭时用 v-show 保留子页状态（避免每次重开都重新探测 Agent 安装状态）
const hasOpened = ref(false)

const close = () => emit('update:visible', false)

const onKeydown = (event) => {
  // 输入法组合态下 Esc 只取消候选词，不关闭弹窗
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'Escape' || event.code === 'Escape') {
    event.preventDefault()
    close()
  }
}

// 遮罩层铺满视口，滚轮会冒泡到 document 带动主页面滚动，打开期间锁住 body 滚动
let prevBodyOverflow = ''
let scrollLocked = false
const lockBodyScroll = () => {
  if (scrollLocked) return
  prevBodyOverflow = document.body.style.overflow
  document.body.style.overflow = 'hidden'
  scrollLocked = true
}
const unlockBodyScroll = () => {
  if (!scrollLocked) return
  document.body.style.overflow = prevBodyOverflow
  scrollLocked = false
}

watch(
  () => props.visible,
  (visible) => {
    if (visible) {
      hasOpened.value = true
      lockBodyScroll()
      window.addEventListener('keydown', onKeydown)
    } else {
      unlockBodyScroll()
      window.removeEventListener('keydown', onKeydown)
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  unlockBodyScroll()
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <Teleport to="body">
    <Transition name="settings-modal">
      <div
        v-if="hasOpened"
        v-show="visible"
        class="settings-overlay"
        @mousedown.self="close"
      >
        <div class="settings-modal" role="dialog" aria-modal="true" :aria-label="t('settings.title')">
          <SettingsLayout
            :model-value="modelValue"
            :has-update="hasUpdate"
            @update:model-value="emit('update:modelValue', $event)"
          >
            <slot />
          </SettingsLayout>
          <button
            type="button"
            class="settings-close"
            :aria-label="t('common.close')"
            :title="t('common.close')"
            @click="close"
          >
            <X :size="16" />
          </button>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.settings-overlay {
  position: fixed;
  inset: 0;
  z-index: 2000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  box-sizing: border-box;
  background: var(--td-mask-active);
}
.settings-modal {
  position: relative;
  width: min(840px, 100%);
  max-height: 100%;
  display: flex;
  flex-direction: column;
  border-radius: var(--td-radius-large);
  border: 1px solid var(--td-border-level-1-color);
  background: var(--td-bg-color-container);
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.18);
  overflow: hidden;
  box-sizing: border-box;
}
.settings-close {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--td-text-color-secondary);
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}
.settings-close:hover {
  background: var(--td-bg-color-container-hover);
  color: var(--td-text-color-primary);
}
.settings-modal-enter-active,
.settings-modal-leave-active {
  transition: opacity 0.16s ease;
}
.settings-modal-enter-active .settings-modal,
.settings-modal-leave-active .settings-modal {
  transition: opacity 0.16s ease, transform 0.16s ease;
}
.settings-modal-enter-from,
.settings-modal-leave-to {
  opacity: 0;
}
.settings-modal-enter-from .settings-modal,
.settings-modal-leave-to .settings-modal {
  opacity: 0;
  transform: scale(0.97);
}

@media (max-width: 760px) {
  .settings-overlay {
    padding: 12px;
  }
}
</style>
