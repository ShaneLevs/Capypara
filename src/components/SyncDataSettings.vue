<script setup>
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Button, MessagePlugin, Tag } from 'tdesign-vue-next'
import { catalogVersion, pullLatestModelCatalog } from '../utils/modelCatalogState'
import SettingsSection from './settings/SettingsSection.vue'
import SettingsRow from './settings/SettingsRow.vue'

// 设置「同步与数据」页：uTools 跨设备同步（仅 uTools 版）+ 模型数据手动拉取
const { t, locale } = useI18n()
const isDesktop = document.documentElement.classList.contains('is-desktop')
const SYNC_STATUS_EVENT = 'capypara:utools-sync-status'

const catalogFetchedAt = ref(0)
const catalogBusy = ref(false)

const formatCatalogTime = (ts) =>
  new Intl.DateTimeFormat(locale.value === 'en-US' ? 'en-US' : 'zh-CN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(ts))

const catalogStatusText = () => {
  if (catalogBusy.value) return t('settings.modelCatalog.updating')
  return catalogFetchedAt.value
    ? t('settings.modelCatalog.lastUpdated', { time: formatCatalogTime(catalogFetchedAt.value) })
    : t('settings.modelCatalog.neverUpdated')
}

const loadCatalogStatus = async () => {
  try {
    const status = await window.services?.getModelCatalogStatus?.()
    catalogFetchedAt.value = (status && status.fetchedAt) || 0
  } catch (e) {
    catalogFetchedAt.value = 0
  }
}

// 进入页面时若从未拉到过模型数据，静默补拉一次
const ensureCatalog = async () => {
  if (catalogBusy.value || catalogFetchedAt.value) return
  catalogBusy.value = true
  try {
    const status = await pullLatestModelCatalog()
    catalogFetchedAt.value = (status && status.fetchedAt) || catalogFetchedAt.value
  } catch (e) {
    // 失败保持「尚未更新」，启动时的强制拉取和手动按钮仍可重试
  } finally {
    catalogBusy.value = false
  }
}

const handleCatalogRefresh = async () => {
  if (catalogBusy.value) return
  catalogBusy.value = true
  try {
    const status = await pullLatestModelCatalog()
    catalogFetchedAt.value = (status && status.fetchedAt) || catalogFetchedAt.value
    MessagePlugin.success(t('settings.modelCatalog.updated'))
  } catch (e) {
    MessagePlugin.error(t('settings.modelCatalog.failed'))
  } finally {
    catalogBusy.value = false
  }
}

watch(catalogVersion, loadCatalogStatus)

// uTools 跨设备同步：后台自动对账；按钮仅用于立即触发一次同步
const syncStatus = ref(null)
const syncBusy = ref(false)
const syncStateText = () => {
  const state = syncStatus.value?.state || 'unavailable'
  const keys = {
    synced: 'settings.utoolsSync.stateSynced',
    pendingPush: 'settings.utoolsSync.statePendingPush',
    pendingPull: 'settings.utoolsSync.statePendingPull',
    conflict: 'settings.utoolsSync.stateConflict',
    cloudPending: 'settings.utoolsSync.stateCloudPending',
    unavailable: 'settings.utoolsSync.stateUnavailable',
  }
  return t(keys[state] || keys.unavailable)
}
const syncTagTheme = () => {
  const state = syncStatus.value?.state || 'unavailable'
  if (state === 'synced') return 'success'
  if (state === 'unavailable') return 'default'
  return 'warning'
}
const loadSyncStatus = () => {
  if (isDesktop) return
  try {
    syncStatus.value = window.services?.getUtoolsSyncStatus?.() || null
  } catch (e) {
    syncStatus.value = null
  }
}
const handleManualSync = async () => {
  if (syncBusy.value) return
  syncBusy.value = true
  try {
    const status = await window.services?.syncUtoolsNow?.()
    syncStatus.value = status || window.services?.getUtoolsSyncStatus?.() || null
    if (status && status.state === 'synced') {
      MessagePlugin.success(t('settings.utoolsSync.syncedToast'))
    } else {
      MessagePlugin.warning(t('settings.utoolsSync.pendingToast'))
    }
  } catch (e) {
    MessagePlugin.error(t('settings.utoolsSync.failedToast', { message: e.message || '' }))
  } finally {
    syncBusy.value = false
  }
}
const onSyncStatusEvent = (event) => {
  if (event && event.detail) syncStatus.value = event.detail
  else loadSyncStatus()
}

onMounted(() => {
  loadCatalogStatus().then(ensureCatalog)
  loadSyncStatus()
  window.addEventListener(SYNC_STATUS_EVENT, onSyncStatusEvent)
  window.addEventListener('focus', loadSyncStatus)
})

onUnmounted(() => {
  window.removeEventListener(SYNC_STATUS_EVENT, onSyncStatusEvent)
  window.removeEventListener('focus', loadSyncStatus)
})
</script>

<template>
  <div class="sync-data-settings">
    <SettingsSection v-if="!isDesktop" :title="t('settings.section.sync')">
      <SettingsRow :title="t('settings.utoolsSync.title')" :desc="t('settings.utoolsSync.desc')">
        <div class="status-action">
          <Tag size="small" variant="light" :theme="syncTagTheme()">{{ syncStateText() }}</Tag>
          <Button size="small" variant="outline" :loading="syncBusy" @click="handleManualSync">
            {{ t('settings.utoolsSync.sync') }}
          </Button>
        </div>
      </SettingsRow>
    </SettingsSection>

    <SettingsSection :title="t('settings.section.catalog')">
      <SettingsRow :title="t('settings.modelCatalog.title')" :desc="t('settings.modelCatalog.desc')">
        <div class="status-action">
          <span class="status-text">{{ catalogStatusText() }}</span>
          <Button size="small" variant="outline" :loading="catalogBusy" @click="handleCatalogRefresh">
            {{ t('settings.modelCatalog.refresh') }}
          </Button>
        </div>
      </SettingsRow>
    </SettingsSection>
  </div>
</template>

<style scoped>
.status-action {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 10px;
}
.status-text {
  font-size: 12px;
  line-height: 1.4;
  color: var(--td-text-color-secondary);
  font-variant-numeric: tabular-nums;
}
</style>
