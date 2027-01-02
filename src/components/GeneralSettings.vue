<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Select, Option, Switch, Dialog, Button, RadioGroup, RadioButton, MessagePlugin } from 'tdesign-vue-next'
import { useLocale } from '../composables/useLocale'
import { useAppearance } from '../composables/useAppearance'
import { useUnitFormat } from '../composables/useUnitFormat'
import SettingsSection from './settings/SettingsSection.vue'
import SettingsRow from './settings/SettingsRow.vue'
import ClientSettings from './ClientSettings.vue'

// 设置「外观与通用」页：外观（主题 + 深色背景特效）、语言与单位、
// 客户端开关（仅桌面版）、订阅 Cookie 隐私授权
const { t } = useI18n()
const isDesktop = document.documentElement.classList.contains('is-desktop')
const { preference, setPreference } = useLocale()
const { themeMode, setThemeMode, backgroundEffect, setBackgroundEffect } = useAppearance()
const { unitMode, setUnitMode } = useUnitFormat()

const subscriptionConsent = ref(false)
const subscriptionConsentAnswered = ref(false)
const subscriptionConsentSaving = ref(false)
const showSubscriptionPrivacy = ref(false)
const subscriptionCaptureMode = ref('manual')
const subscriptionLoginWindow = computed(() => subscriptionCaptureMode.value === 'login-window')
const subscriptionDescKey = computed(() =>
  subscriptionLoginWindow.value
    ? 'settings.subscriptionConsent.descLoginWindow'
    : 'settings.subscriptionConsent.desc',
)
const subscriptionPrivacyScopeKey = computed(() =>
  subscriptionLoginWindow.value
    ? 'commonApp.subscription.privacyScopeLoginWindow'
    : 'commonApp.subscription.privacyScope',
)
const subscriptionPrivacyDisableKey = computed(() =>
  subscriptionLoginWindow.value
    ? 'commonApp.subscription.privacyDisableLoginWindow'
    : 'commonApp.subscription.privacyDisable',
)
let consentRequestId = 0

const loadSubscriptionConsent = () => {
  const requestId = ++consentRequestId
  try {
    const state = window.services?.getSubscriptionConsent?.() || {}
    if (requestId === consentRequestId) {
      subscriptionConsent.value = !!state.enabled
      subscriptionConsentAnswered.value = !!state.answered
    }
  } catch (e) {
    if (requestId === consentRequestId) {
      subscriptionConsent.value = false
      subscriptionConsentAnswered.value = false
    }
  }
}

const acceptSubscriptionConsent = async () => {
  const requestId = ++consentRequestId
  subscriptionConsentSaving.value = true
  try {
    // 启用时会由 preload 弹出原生确认框说明目标站点与用途，页面不能直接伪造授权
    const state = (await window.services?.requestSubscriptionConsent?.()) || {
      enabled: false,
      answered: subscriptionConsentAnswered.value,
    }
    if (requestId === consentRequestId) {
      subscriptionConsent.value = !!state.enabled
      subscriptionConsentAnswered.value = !!state.answered
    }
    showSubscriptionPrivacy.value = false
    window.dispatchEvent(new CustomEvent('capypara:subscription-consent-changed', { detail: state }))
  } catch (e) {
    if (requestId === consentRequestId) subscriptionConsent.value = false
    MessagePlugin.error(e.message || t('common.saveFailed'))
  } finally {
    subscriptionConsentSaving.value = false
  }
}

const declineSubscriptionConsent = async () => {
  const requestId = ++consentRequestId
  subscriptionConsentSaving.value = true
  try {
    const state = (await window.services?.revokeSubscriptionConsent?.()) || { enabled: false, answered: true }
    if (requestId === consentRequestId) {
      subscriptionConsent.value = false
      subscriptionConsentAnswered.value = true
    }
    showSubscriptionPrivacy.value = false
    window.dispatchEvent(new CustomEvent('capypara:subscription-consent-changed', { detail: state }))
  } catch (e) {
    if (requestId === consentRequestId) subscriptionConsent.value = false
    MessagePlugin.error(e.message || t('common.saveFailed'))
  } finally {
    subscriptionConsentSaving.value = false
  }
}

const toggleSubscriptionConsent = (value) => {
  if (!value) {
    declineSubscriptionConsent()
    return
  }
  if (!subscriptionConsentAnswered.value) {
    showSubscriptionPrivacy.value = true
    return
  }
  acceptSubscriptionConsent()
}

onMounted(() => {
  loadSubscriptionConsent()
  try {
    subscriptionCaptureMode.value =
      window.services?.getSubscriptionCaptureCapabilities?.().mode || 'manual'
  } catch (e) {
    /* ignore */
  }
  window.addEventListener('capypara:subscription-consent-changed', loadSubscriptionConsent)
  window.addEventListener('focus', loadSubscriptionConsent)
})

onUnmounted(() => {
  window.removeEventListener('capypara:subscription-consent-changed', loadSubscriptionConsent)
  window.removeEventListener('focus', loadSubscriptionConsent)
})

const languageOptions = computed(() => [
  { label: t('settings.language.system'), value: 'system' },
  { label: t('settings.language.zhCN'), value: 'zh-CN' },
  { label: t('settings.language.enUS'), value: 'en-US' },
])

const themeOptions = computed(() => [
  { label: t('appearance.theme.system'), value: 'system' },
  { label: t('appearance.theme.light'), value: 'light' },
  { label: t('appearance.theme.dark'), value: 'dark' },
])

const unitOptions = computed(() => [
  { label: t('settings.statsUnit.compact'), value: 'compact' },
  { label: t('settings.statsUnit.cn'), value: 'cn' },
])

const backgroundOptions = computed(() => [
  { label: t('appearance.effects.none.name'), desc: t('appearance.effects.none.desc'), value: 'none' },
  { label: t('appearance.effects.prismatic.name'), desc: t('appearance.effects.prismatic.desc'), value: 'prismatic' },
  { label: t('appearance.effects.pixel.name'), desc: t('appearance.effects.pixel.desc'), value: 'pixel' },
  { label: t('appearance.effects.aurora.name'), desc: t('appearance.effects.aurora.desc'), value: 'aurora' },
  { label: t('appearance.effects.galaxy.name'), desc: t('appearance.effects.galaxy.desc'), value: 'galaxy' },
  { label: t('appearance.effects.snow.name'), desc: t('appearance.effects.snow.desc'), value: 'snow' },
])
</script>

<template>
  <div class="general-settings">
    <SettingsSection :title="t('settings.section.appearance')">
      <SettingsRow :title="t('appearance.theme.title')" :desc="t('appearance.theme.desc')">
        <Select
          class="control-select"
          :value="themeMode"
          :options="themeOptions"
          @change="setThemeMode"
        />
      </SettingsRow>
      <SettingsRow :title="t('appearance.effects.title')" :desc="t('appearance.effects.desc')">
        <Select
          class="control-select"
          :value="backgroundEffect"
          :popup-props="{ overlayInnerStyle: { minWidth: '280px' } }"
          @change="setBackgroundEffect"
        >
          <Option v-for="opt in backgroundOptions" :key="opt.value" :value="opt.value" :label="opt.label">
            <div class="effect-option">
              <div class="effect-option__name">{{ opt.label }}</div>
              <div class="effect-option__desc">{{ opt.desc }}</div>
            </div>
          </Option>
        </Select>
      </SettingsRow>
    </SettingsSection>

    <SettingsSection :title="t('settings.section.locale')">
      <SettingsRow :title="t('settings.language.title')" :desc="t('settings.language.desc')">
        <Select
          class="control-select"
          :value="preference"
          :options="languageOptions"
          @change="setPreference"
        />
      </SettingsRow>
      <SettingsRow :title="t('settings.statsUnit.title')" :desc="t('settings.statsUnit.desc')">
        <RadioGroup
          class="control-segment"
          :value="unitMode"
          variant="default-filled"
          size="small"
          @change="setUnitMode"
        >
          <RadioButton v-for="opt in unitOptions" :key="opt.value" :value="opt.value">
            {{ opt.label }}
          </RadioButton>
        </RadioGroup>
      </SettingsRow>
    </SettingsSection>

    <ClientSettings v-if="isDesktop" />

    <SettingsSection :title="t('settings.section.privacy')">
      <SettingsRow :title="t('settings.subscriptionConsent.title')" :desc="t(subscriptionDescKey)">
        <Switch
          :model-value="subscriptionConsent"
          :loading="subscriptionConsentSaving"
          @change="toggleSubscriptionConsent"
        />
      </SettingsRow>
    </SettingsSection>

    <Dialog
      v-model:visible="showSubscriptionPrivacy"
      :header="t('commonApp.subscription.privacyTitle')"
      width="560px"
      :footer="false"
    >
      <div class="subscription-privacy">
        <p>{{ t('commonApp.subscription.privacyIntro') }}</p>
        <p>{{ t(subscriptionPrivacyScopeKey) }}</p>
        <p>{{ t('commonApp.subscription.privacyDestination') }}</p>
        <p>{{ t(subscriptionPrivacyDisableKey) }}</p>
        <div class="subscription-privacy-actions">
          <Button variant="outline" :loading="subscriptionConsentSaving" @click="declineSubscriptionConsent">
            {{ t('commonApp.subscription.privacyLater') }}
          </Button>
          <Button theme="primary" :loading="subscriptionConsentSaving" @click="acceptSubscriptionConsent">
            {{ t('commonApp.subscription.privacyAccept') }}
          </Button>
        </div>
      </div>
    </Dialog>
  </div>
</template>

<style scoped>
.control-select {
  width: 180px;
}
.control-segment {
  flex-shrink: 0;
}
.effect-option {
  padding: 5px 0;
  white-space: normal;
}
.effect-option__name {
  font-size: 14px;
  color: var(--td-text-color-primary);
}
.effect-option__desc {
  font-size: 12px;
  color: var(--td-text-color-secondary);
  margin-top: 2px;
  line-height: 1.4;
  white-space: normal;
}
.subscription-privacy {
  display: flex;
  flex-direction: column;
  gap: 10px;
  color: var(--td-text-color-secondary);
  font-size: 13px;
  line-height: 1.65;
}
.subscription-privacy p {
  margin: 0;
}
.subscription-privacy-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 6px;
}
</style>
