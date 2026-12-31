<script setup>
import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Switch } from 'tdesign-vue-next'
import SettingsSection from './settings/SettingsSection.vue'
import SettingsRow from './settings/SettingsRow.vue'

// 设置「外观与通用 → 客户端」卡片（只在桌面版挂载）。
// 开机自启状态以系统里的实际注册项为准（macOS LaunchAgent / Windows HKCU Run），
// 不额外写 DB，避免用户在系统设置里手动改过后界面与真实状态不一致。
const { t } = useI18n()

const enabled = ref(false)
const loading = ref(true)
const saving = ref(false)
const error = ref('')

// 隐藏 Dock 图标是 macOS 专属配置；Windows 版不渲染这一行。
const isMac = /Mac/i.test(navigator.userAgent)
const hideDock = ref(false)
const dockLoading = ref(isMac)
const dockSaving = ref(false)
const dockError = ref('')

const invoke = (cmd, args) => {
  const internals = window.__TAURI_INTERNALS__
  if (!internals || typeof internals.invoke !== 'function') {
    return Promise.reject(new Error('tauri invoke unavailable'))
  }
  return internals.invoke(cmd, args || {})
}

const loadDock = async () => {
  if (!isMac) return
  try {
    hideDock.value = Boolean(await invoke('get_hide_dock_icon'))
  } catch (e) {
    console.error('get_hide_dock_icon failed:', e)
    dockError.value = t('settings.client.hideDock.failed')
  } finally {
    dockLoading.value = false
  }
}

const load = async () => {
  loading.value = true
  error.value = ''
  try {
    enabled.value = Boolean(await invoke('get_autostart'))
  } catch (e) {
    console.error('get_autostart failed:', e)
    error.value = t('settings.client.autostart.failed')
  } finally {
    loading.value = false
  }
  loadDock()
}

const toggle = async (value) => {
  saving.value = true
  error.value = ''
  try {
    await invoke('set_autostart', { enabled: value })
    enabled.value = value
  } catch (e) {
    console.error('set_autostart failed:', e)
    error.value = t('settings.client.autostart.failed')
  } finally {
    saving.value = false
  }
}

const toggleDock = async (value) => {
  dockSaving.value = true
  dockError.value = ''
  try {
    await invoke('set_hide_dock_icon', { enabled: value })
    hideDock.value = value
  } catch (e) {
    console.error('set_hide_dock_icon failed:', e)
    dockError.value = t('settings.client.hideDock.failed')
  } finally {
    dockSaving.value = false
  }
}

onMounted(load)
</script>

<template>
  <SettingsSection :title="t('settings.section.client')">
    <SettingsRow
      :title="t('settings.client.autostart.title')"
      :desc="t('settings.client.autostart.desc')"
      :error="error"
    >
      <Switch
        :model-value="enabled"
        :loading="saving"
        :disabled="loading"
        @change="toggle"
      />
    </SettingsRow>
    <SettingsRow
      v-if="isMac"
      :title="t('settings.client.hideDock.title')"
      :desc="t('settings.client.hideDock.desc')"
      :error="dockError"
    >
      <Switch
        :model-value="hideDock"
        :loading="dockSaving"
        :disabled="dockLoading"
        @change="toggleDock"
      />
    </SettingsRow>
  </SettingsSection>
</template>
