<script setup>
import { onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Button, MessagePlugin } from 'tdesign-vue-next'
import { catalogVersion, pullLatestModelCatalog } from '../utils/modelCatalogState'
import SettingsSection from './settings/SettingsSection.vue'
import SettingsRow from './settings/SettingsRow.vue'

// 设置「同步与数据」页：uTools 账号同步说明 + 模型数据手动拉取
const { t, locale } = useI18n()
const isDesktop = document.documentElement.classList.contains('is-desktop')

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

onMounted(() => {
  loadCatalogStatus().then(ensureCatalog)
})
</script>

<template>
  <div class="sync-data-settings">
    <SettingsSection v-if="!isDesktop" :title="t('settings.section.sync')">
      <SettingsRow :title="t('settings.utoolsSync.title')" :desc="t('settings.utoolsSync.desc')" />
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
