<script setup>
import { useI18n } from 'vue-i18n'
import { Button, Progress, Tag } from 'tdesign-vue-next'
import { LogoGithubIcon } from 'tdesign-icons-vue-next'
import { useAppUpdate } from '../composables/useAppUpdate'
import SettingsSection from './settings/SettingsSection.vue'
import SettingsRow from './settings/SettingsRow.vue'

// 设置「关于与更新」页：品牌信息 + GitHub 入口 + 桌面版版本更新
const { t } = useI18n()
const ASSET_BASE = import.meta.env.BASE_URL
const version = __APP_VERSION__
const GITHUB_URL = 'https://github.com/ShaneLevs/Capypara'

const {
  isDesktop,
  hasUpdate,
  state: updateState,
  percent,
  statusText,
  actionText,
  showAction,
  check,
  install,
  restart,
} = useAppUpdate()

const openGithub = () => {
  window.utools?.shellOpenExternal?.(GITHUB_URL)
}

const handleUpdateAction = () => {
  if (updateState.value === 'ready') restart()
  else if (updateState.value === 'available') install()
  else check()
}
</script>

<template>
  <div class="about-settings">
    <SettingsSection :title="t('settings.section.about')">
      <div class="about-hero">
        <img class="about-hero__logo" :src="`${ASSET_BASE}logo.png`" alt="Capypara logo" />
        <div class="about-hero__meta">
          <div class="about-hero__name-row">
            <span class="about-hero__name">Capypara</span>
            <Tag size="small" variant="light">v{{ version }}</Tag>
            <Tag v-if="hasUpdate" size="small" theme="success" variant="light">
              {{ t('settings.about.newVersion') }}
            </Tag>
          </div>
          <div class="about-hero__desc">{{ t('settings.about.desc') }}</div>
          <Button size="small" variant="text" class="about-github" @click="openGithub">
            <template #icon><LogoGithubIcon /></template>
            ShaneLevs/Capypara
          </Button>
        </div>
      </div>
    </SettingsSection>

    <SettingsSection v-if="isDesktop" :title="t('settings.section.update')">
      <SettingsRow
        :title="statusText"
        :desc="t('settings.updateHint')"
        :error-title="updateState === 'error'"
      >
        <Button
          v-if="showAction"
          size="small"
          :theme="updateState === 'ready' || updateState === 'available' ? 'primary' : 'default'"
          :variant="updateState === 'ready' || updateState === 'available' ? 'base' : 'outline'"
          @click="handleUpdateAction"
        >
          {{ actionText }}
        </Button>
      </SettingsRow>
      <div
        v-if="(updateState === 'downloading' || updateState === 'installing') && percent !== null"
        class="about-progress"
      >
        <Progress :percentage="percent" theme="line" :label="true" />
      </div>
    </SettingsSection>
  </div>
</template>

<style scoped>
.about-hero {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 12px 0;
}
.about-hero__logo {
  width: 56px;
  height: 56px;
  flex-shrink: 0;
  border-radius: 12px;
  object-fit: contain;
}
.about-hero__meta {
  min-width: 0;
}
.about-hero__name-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.about-hero__name {
  font-size: 16px;
  font-weight: 600;
  color: var(--td-text-color-primary);
}
.about-hero__desc {
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--td-text-color-secondary);
}
.about-github {
  margin: 6px 0 0 -8px;
  color: var(--td-text-color-secondary);
}
.about-progress {
  padding: 0 0 12px;
}
</style>
