<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Button, MessagePlugin, Switch } from 'tdesign-vue-next'
import { catalogVersion, pullLatestModelCatalog } from '../utils/modelCatalogState'
import { useNetworkPrefs } from '../composables/useNetworkPrefs'
import SettingsSection from './settings/SettingsSection.vue'
import SettingsRow from './settings/SettingsRow.vue'

// 设置「同步与数据」页：uTools 账号同步说明 + 模型数据手动拉取 + 网络访问与自动刷新
const { t, locale } = useI18n()
const isDesktop = document.documentElement.classList.contains('is-desktop')
const { prefs, setNetworkPrefs } = useNetworkPrefs()

const catalogFetchedAt = ref(0)
const catalogBusy = ref(false)
const networkScopeItems = computed(() => [
  t('settings.network.scopeModel'),
  t('settings.network.scopeSubscription'),
  t('settings.network.scopeOther'),
  t('settings.network.scopeNoUpload'),
])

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
  // 关闭自动更新后，进入设置页也不在后台拉取；用户仍可点「拉取最新数据」。
  if (!prefs.value.autoModelCatalog) return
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
watch(
  () => prefs.value.autoModelCatalog,
  (enabled) => {
    if (enabled) ensureCatalog()
  },
)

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

    <SettingsSection :title="t('settings.section.network')">
      <SettingsRow
        :title="t('settings.network.modelCatalogAuto.title')"
        :desc="t('settings.network.modelCatalogAuto.desc')"
      >
        <Switch
          :model-value="prefs.autoModelCatalog"
          @change="(value) => setNetworkPrefs({ autoModelCatalog: !!value })"
        />
      </SettingsRow>
      <SettingsRow
        :title="t('settings.network.subscriptionAuto.title')"
        :desc="t('settings.network.subscriptionAuto.desc')"
      >
        <Switch
          :model-value="prefs.autoSubscriptionRefresh"
          @change="(value) => setNetworkPrefs({ autoSubscriptionRefresh: !!value })"
        />
      </SettingsRow>
      <SettingsRow :title="t('settings.network.scopeTitle')">
        <template #label>
          <div class="network-scope-title">{{ t('settings.network.scopeTitle') }}</div>
          <ul class="network-scope-list">
            <li v-for="item in networkScopeItems" :key="item">{{ item }}</li>
          </ul>
        </template>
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
.network-scope-title {
  font-size: 13px;
  font-weight: 500;
  color: var(--td-text-color-primary);
  line-height: 1.45;
}
.network-scope-list {
  margin: 4px 0 0;
  padding-left: 18px;
  font-size: 12px;
  color: var(--td-text-color-secondary);
  line-height: 1.55;
}
.network-scope-list li + li {
  margin-top: 3px;
}
</style>
