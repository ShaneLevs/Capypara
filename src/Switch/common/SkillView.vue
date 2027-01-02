<script setup>

import { ref, onMounted, onBeforeUnmount, computed, h } from "vue";
import { useI18n } from "vue-i18n";
import {
  Empty, Dialog, Button, MessagePlugin, Switch, Popconfirm, Space, Tag, Tooltip, Select,
} from "tdesign-vue-next";
import {
  DownloadIcon, DeleteIcon, RefreshIcon, FolderOpen1Icon, SettingIcon,
} from "tdesign-icons-vue-next";
import SkillInstallDialog from "../../components/SkillInstallDialog.vue";
import SkillCard from "../../components/SkillCard.vue";
import SkillCategoryManager from "../../components/SkillCategoryManager.vue";
import { usePageRefresh } from "../../composables/usePageRefresh";
import "./styles/SkillView.css";

const { t } = useI18n();

// 通用 Skill：读取 ~/.agents/skills 目录下的 Skill（SKILL.md 元数据），
// 支持从 SkillHub / 魔搭社区 通过链接安装（功能同 Claude Code，仅安装目录不同）。
// 启停：物理移动到 ~/.agents/.disabled/（与 skills 目录同级，见 skill-disabled.js）；
// 分类：按用途把 Skill 分组，可多选；生效的是已选分类的并集（见 preload/services/common.js）。

// 卡片上展示实际目录（停用项在 ~/.agents/.disabled 下），home 缩写为 ~
const displayPath = (absPath) => {
  if (!absPath) return "";
  try {
    const home = window.utools.getPath("home");
    if (home && absPath.startsWith(home)) {
      return `~${absPath.slice(home.length).replace(/\\/g, "/")}`;
    }
  } catch (e) {
    /* 非 uTools 环境直接显示绝对路径 */
  }
  return absPath;
};

const parseFrontmatter = (yamlStr) => {
  if (!yamlStr) return {};
  const result = {};
  const lines = yamlStr.split('\n');
  let currentKey = null;
  let currentValue = [];
  let isMultiline = false;
  let multilineType = null;

  for (const line of lines) {
    const keyMatch = line.match(/^(\w+):\s*(.*)$/);
    if (keyMatch && !isMultiline) {
      if (currentKey) result[currentKey] = currentValue.join('\n').trim();
      currentKey = keyMatch[1];
      const valuePart = keyMatch[2];
      if (valuePart === '>' || valuePart === '|') {
        isMultiline = true; multilineType = valuePart; currentValue = [];
      } else if (valuePart.startsWith('>') || valuePart.startsWith('|')) {
        isMultiline = true; multilineType = valuePart[0]; currentValue = [valuePart.slice(1).trim()];
      } else {
        currentValue = [valuePart];
      }
    } else if (isMultiline && currentKey) {
      if (line.match(/^\w+:\s/) && !line.startsWith(' ') && !line.startsWith('\t')) {
        result[currentKey] = multilineType === '>' ? currentValue.join(' ').trim() : currentValue.join('\n').trim();
        const newKeyMatch = line.match(/^(\w+):\s*(.*)$/);
        currentKey = newKeyMatch[1];
        const newValuePart = newKeyMatch[2];
        if (newValuePart === '>' || newValuePart === '|') {
          isMultiline = true; multilineType = newValuePart; currentValue = [];
        } else if (newValuePart.startsWith('>') || newValuePart.startsWith('|')) {
          isMultiline = true; multilineType = newValuePart[0]; currentValue = [newValuePart.slice(1).trim()];
        } else {
          isMultiline = false; currentValue = [newValuePart];
        }
      } else {
        currentValue.push(line.trim());
      }
    }
  }

  if (currentKey) {
    if (isMultiline && multilineType === '>') result[currentKey] = currentValue.join(' ').trim();
    else result[currentKey] = currentValue.join('\n').trim();
  }
  return result;
};

const skills = ref([]);
const loading = ref(false);
const showDetailDialog = ref(false);
const selectedSkill = ref(null);

// 分类：按用途把 Skill 分组，可以多选；生效的是已选分类的并集（服务层物理移动 .disabled 目录）
const categories = ref([]);
const activeCategoryIds = ref([]);
const extraSkillDirs = ref([]);
const excludedSkillDirs = ref([]);

const loadSkills = () => {
  loading.value = true;
  try {
    skills.value = window.services.readCommonSkills();
  } catch (e) {
    console.error("加载通用 Skill 失败:", e);
    skills.value = [];
  }
  setTimeout(() => { loading.value = false; }, 50);
};

const loadCategories = () => {
  try {
    const data = window.services.getSkillCategories();
    categories.value = Array.isArray(data?.categories) ? data.categories : [];
    activeCategoryIds.value = Array.isArray(data?.activeIds) ? data.activeIds : [];
    extraSkillDirs.value = Array.isArray(data?.extraSkillDirs) ? data.extraSkillDirs : [];
    excludedSkillDirs.value = Array.isArray(data?.excludedSkillDirs) ? data.excludedSkillDirs : [];
  } catch (e) {
    console.error("加载 Skill 分类失败:", e);
    categories.value = [];
    activeCategoryIds.value = [];
    extraSkillDirs.value = [];
    excludedSkillDirs.value = [];
  }
};

const loadAll = () => {
  loadSkills();
  loadCategories();
};

// 切回本页时自动刷新（页面用 v-show 保活，onMounted 不会再跑）
const { autoRefreshing } = usePageRefresh("common", "skill", loadAll);

// 顶部多选：TDesign 默认 Select。选项里带 Skill 数量，选中后的标签用默认样式。
// 选项内容走 option.content 渲染函数（Select 没有 #option 插槽），输入框里仍显示纯文本 label。
const categoryOptions = computed(() =>
  categories.value.map((c) => ({
    value: c.id,
    label: c.name,
    content: () =>
      h('div', { class: 'skill-category-option' }, [
        h('span', { class: 'skill-category-option-name' }, c.name),
        h('span', { class: 'skill-category-option-count' },
          t('commonApp.skill.category.categoryCount', { count: c.skillDirs.length })),
      ]),
  }))
);

const categoryTagProps = { maxWidth: 120 };

const categoryFailureText = (applied) =>
  (applied?.failed || [])
    .map((f) => `${f.name} (${f.action}): ${f.error}`)
    .join('; ');

// applied 为 null 表示「不限制」（一个分类都没选），此时只提示选择状态，不操作目录
const notifyCategoryResult = (result, { names = [], action = 'apply' } = {}) => {
  const applied = result?.applied;
  const label = names.join(' + ');
  if (!applied) {
    if (action === 'clear') MessagePlugin.success(t('commonApp.skill.category.cleared'));
    return;
  }
  if (applied.failed?.length) {
    MessagePlugin.error(t('commonApp.skill.category.applyPartial', {
      count: applied.failed.length,
      detail: categoryFailureText(applied),
    }));
  } else if (applied.missing?.length) {
    MessagePlugin.warning(t('commonApp.skill.category.applyMissing', {
      count: applied.missing.length,
      names: applied.missing.join(', '),
    }));
  } else {
    MessagePlugin.success(t('commonApp.skill.category.applySuccess', {
      names: label,
      count: applied.enabled.length,
    }));
  }
};

const applyCategorySelection = (ids) => {
  try {
    const result = window.services.setActiveSkillCategories(ids);
    loadCategories();
    loadSkills();
    const names = (result?.activeIds || [])
      .map((id) => categories.value.find((c) => c.id === id)?.name)
      .filter(Boolean);
    notifyCategoryResult(result, { names, action: ids.length ? 'apply' : 'clear' });
    return result;
  } catch (e) {
    console.error("应用 Skill 分类失败:", e);
    MessagePlugin.error(t('commonApp.skill.category.applyFailed', { message: e.message }));
    loadCategories();
    return null;
  }
};

// uTools 指令「分类：<名称>」（兼容旧「场景：<名称>」）进入时由 index.vue 的深链调用。
// 把命中的分类加入当前选择，而不是整份替换，方便用指令一点点拼出并集。
const applyCategoryFromCommand = (payload) => {
  loadCategories();
  const name = String(payload || '')
    .trim()
    .replace(/^(分类|场景)[:：]\s*/, '')
    .trim();
  if (!name) return;
  const category = categories.value.find((c) => c.name === name);
  if (category) {
    if (activeCategoryIds.value.includes(category.id)) {
      MessagePlugin.info(t('commonApp.skill.category.alreadyActive', { name }));
      return;
    }
    const next = [...activeCategoryIds.value, category.id];
    const result = applyCategorySelection(next);
    if (result && !result.applied) {
      MessagePlugin.warning(t('commonApp.skill.category.switchNotFound', { name }));
    }
    return;
  }
  MessagePlugin.warning(t('commonApp.skill.category.switchNotFound', { name }));
};

// ---------- 分类管理弹窗 ----------
// 弹窗本身在 SkillCategoryManager.vue：左栏管分类、右栏管 Skill 归属，两边都即时生效。
const categoryManagerRef = ref(null);

const openCategoryManager = () => {
  categoryManagerRef.value?.open();
};

// 通用安装弹窗（SkillHub / 魔搭社区）
const installDialogRef = ref(null);
const SKILL_INSTALL_CONFIG = {
  getSkillsPath: 'getCommonSkillsPath',
  installSkill: 'installCommonSkill',
  installSkillFromModelScope: 'installCommonSkillFromModelScope',
  completeSkillInstall: 'completeCommonSkillInstall',
  cancelSkillInstall: 'cancelCommonSkillInstall',
  // skills.sh：详情页链接 / npx 命令 → ~/.agents/skills
  fetchSkillsShInfo: 'fetchSkillsShInfo',
  installSkillsShSkill: 'installCommonSkillFromSkillsSh',
};
const openInstallWithUrl = (url) => {
  installDialogRef.value?.open(url);
};

defineExpose({ openInstallWithUrl, applyCategoryFromCommand });

const openDetail = (skill) => {
  selectedSkill.value = skill;
  showDetailDialog.value = true;
};

const toggleSkill = (skill, enabled) => {
  const result = window.services.setCommonSkillEnabled(skill.dirName, enabled);
  if (result.success) {
    MessagePlugin.success(enabled ? t('commonApp.skill.enabledToast', { name: skill.name }) : t('commonApp.skill.disabledToast', { name: skill.name }));
    skill.enabled = enabled;
    // 分类生效中：这次启停只改本次并集（服务层记入 extra / excluded），不动分类绑定。
    // 同时重读列表，让卡片按实际目录刷新（停用项落在 .disabled）。
    loadSkills();
    loadCategories();
  } else {
    MessagePlugin.error(result.error || (enabled ? t('commonApp.skill.enableFailed') : t('commonApp.skill.disableFailed')));
  }
};

const deleteSkill = (skill) => {
  const result = window.services.deleteCommonSkill(skill.dirName);
  if (result.success) {
    MessagePlugin.success(t('commonApp.skill.deletedToast', { name: skill.name }));
    loadAll();
  } else {
    MessagePlugin.error(result.error || t('common.deleteFailed'));
  }
};

const openSkillDir = (skill) => {
  try {
    window.utools.shellOpenPath(skill.dir);
  } catch {
    MessagePlugin.error(t('commonApp.skill.openFolderFailed'));
  }
};

const openCommonSkillsDir = () => {
  try {
    window.services.openCommonSkillsDir();
  } catch {
    MessagePlugin.error(t('commonApp.skill.openDirFailed'));
  }
};

const enabledSkills = computed(() => skills.value.filter(s => s.enabled));
const disabledSkills = computed(() => skills.value.filter(s => !s.enabled));

onMounted(() => {
  loadAll();
  // 桌面版托盘也能切场景：窗口重新获得焦点时刷新，避免主界面显示旧状态
  window.addEventListener('focus', loadAll);
});

onBeforeUnmount(() => {
  window.removeEventListener('focus', loadAll);
});
</script>

<template>
  <div class="skill-container">
    <div class="section-header">
      <span class="skill-tip">{{ t('commonApp.skill.tipPrefix') }}<span class="hint-link" @click="openCommonSkillsDir">~/.agents/skills</span>{{ t('commonApp.skill.tipSuffix') }}</span>
      <Space size="small">
        <!-- 分类多选：默认 Select，多选即并集生效；清空 = 不限制 -->
        <Select
          v-if="categories.length"
          class="skill-category-select"
          size="small"
          :value="activeCategoryIds"
          :options="categoryOptions"
          multiple
          clearable
          :min-collapsed-num="2"
          :placeholder="t('commonApp.skill.category.placeholder')"
          :tag-props="categoryTagProps"
          @change="applyCategorySelection"
        />
        <Button size="small" variant="outline" @click="openCategoryManager">
          <template #icon><SettingIcon /></template>
          {{ t('commonApp.skill.category.manage') }}
        </Button>
        <Button size="small" theme="primary" @click="installDialogRef?.open()">
          <template #icon><DownloadIcon /></template> {{ t('skill.install.title') }}
        </Button>
        <Tooltip :content="t('common.refresh')" placement="top">
          <Button size="small" variant="outline" :loading="loading || autoRefreshing" @click="loadSkills">
            <template #icon><RefreshIcon /></template>
          </Button>
        </Tooltip>
      </Space>
    </div>

    <div v-if="!skills.length" class="empty-state">
      <Empty :description="t('commonApp.skill.empty', { path: '~/.agents/skills' })">
        <template #action>
          <Button size="small" theme="primary" @click="openCommonSkillsDir">
            <template #icon><FolderOpen1Icon /></template> {{ t('commonApp.skill.createAndOpen') }}
          </Button>
        </template>
      </Empty>
    </div>

    <div v-else class="skill-list">
      <!-- 已启用 -->
      <SkillCard
        v-for="skill in enabledSkills"
        :key="skill.dirName"
        :name="skill.name"
        @detail="openDetail(skill)"
      >
        <template #header-extra>
          <Tag size="small" variant="light" theme="success">{{ t('common.enabled') }}</Tag>
        </template>
        <template #actions>
          <Space size="small">
            <Switch :value="true" @change="(val) => toggleSkill(skill, val)" />
            <Tooltip :content="t('commonApp.skill.openFolder')" placement="top">
              <Button size="small" theme="default" variant="text" @click.stop="openSkillDir(skill)"><FolderOpen1Icon /></Button>
            </Tooltip>
            <Popconfirm theme="danger" :content="t('commonApp.skill.deleteConfirm')" @confirm="deleteSkill(skill)">
              <Tooltip :content="t('common.delete')" placement="top">
                <Button size="small" theme="danger" variant="text"><DeleteIcon /></Button>
              </Tooltip>
            </Popconfirm>
          </Space>
        </template>
        <template #description>{{ parseFrontmatter(skill.frontmatter).description || t('skill.noDescription') }}</template>
        <template #meta>
          <Tag size="small" variant="light" theme="primary">{{ t('commonApp.skill.fileCount', { count: skill.fileCount }) }}</Tag>
          <span class="skill-dir-name">{{ displayPath(skill.dir) }}</span>
        </template>
      </SkillCard>

      <!-- 已禁用分组 -->      <template v-if="disabledSkills.length > 0">
        <div class="skill-section-divider">
          <span class="skill-section-label">{{ t('commonApp.skill.disabledGroup', { count: disabledSkills.length }) }}</span>
        </div>
        <SkillCard
          v-for="skill in disabledSkills"
          :key="skill.dirName + '-disabled'"
          :name="skill.name"
          disabled
          @detail="openDetail(skill)"
        >
          <template #header-extra>
            <Tag size="small" variant="light" theme="default">{{ t('common.disabled') }}</Tag>
          </template>
          <template #actions>
            <Space size="small">
              <Switch :value="false" @change="(val) => toggleSkill(skill, val)" />
              <Tooltip :content="t('commonApp.skill.openFolder')" placement="top">
                <Button size="small" theme="default" variant="text" @click.stop="openSkillDir(skill)"><FolderOpen1Icon /></Button>
              </Tooltip>
              <Popconfirm theme="danger" :content="t('commonApp.skill.deleteConfirm')" @confirm="deleteSkill(skill)">
                <Tooltip :content="t('common.delete')" placement="top">
                  <Button size="small" theme="danger" variant="text"><DeleteIcon /></Button>
                </Tooltip>
              </Popconfirm>
            </Space>
          </template>
          <template #description>{{ parseFrontmatter(skill.frontmatter).description || t('skill.noDescription') }}</template>
          <template #meta>
            <Tag size="small" variant="light" theme="primary">{{ t('commonApp.skill.fileCount', { count: skill.fileCount }) }}</Tag>
            <span class="skill-dir-name">{{ displayPath(skill.dir) }}</span>
          </template>
        </SkillCard>
      </template>
    </div>

    <!-- 详情弹窗 -->
    <Dialog v-model:visible="showDetailDialog" width="600px" :footer="false">
      <template #header>
        <div class="detail-dialog-header">
          <span>{{ selectedSkill?.name || t('commonApp.skill.detailTitle') }}</span>
          <Tooltip :content="t('commonApp.skill.openFolder')" placement="top">
            <Button size="small" variant="outline" @click="openSkillDir(selectedSkill)">
              <template #icon><FolderOpen1Icon style="font-size: 14px" /></template> {{ t('commonApp.skill.folder') }}
            </Button>
          </Tooltip>
        </div>
      </template>
      <div v-if="selectedSkill" class="skill-detail">
        <div class="detail-info-grid">
          <div class="detail-info-item"><span class="detail-info-label">{{ t('common.name') }}</span><span class="detail-info-value">{{ selectedSkill.name }}</span></div>
          <div class="detail-info-item"><span class="detail-info-label">{{ t('commonApp.skill.status') }}</span><Tag size="small" :theme="selectedSkill.enabled ? 'success' : 'default'" variant="light">{{ selectedSkill.enabled ? t('common.enabled') : t('common.disabled') }}</Tag></div>
          <div class="detail-info-item"><span class="detail-info-label">{{ t('commonApp.skill.dirName') }}</span><span class="detail-info-value">{{ selectedSkill.dirName }}</span></div>
          <div class="detail-info-item"><span class="detail-info-label">{{ t('commonApp.skill.fileCountLabel') }}</span><span class="detail-info-value">{{ selectedSkill.fileCount }}</span></div>
          <div class="detail-info-item detail-info-item--full"><span class="detail-info-label">{{ t('commonApp.skill.path') }}</span><span class="detail-info-value mono" style="font-size:12px;word-break:break-all;">{{ selectedSkill.dir }}</span></div>
        </div>
        <div v-if="parseFrontmatter(selectedSkill.frontmatter).description" class="detail-section">
          <div class="detail-section-title">{{ t('commonApp.skill.description') }}</div>
          <div class="detail-desc">{{ parseFrontmatter(selectedSkill.frontmatter).description }}</div>
        </div>
        <div v-if="parseFrontmatter(selectedSkill.frontmatter).instructions" class="detail-section">
          <div class="detail-section-title">{{ t('commonApp.skill.instructions') }}</div>
          <div class="detail-desc">{{ parseFrontmatter(selectedSkill.frontmatter).instructions }}</div>
        </div>
      </div>
    </Dialog>

    <!-- 分类管理弹窗 -->
    <SkillCategoryManager ref="categoryManagerRef" @changed="loadAll" />

    <!-- 通用安装弹窗（SkillHub / 魔搭社区） -->
    <SkillInstallDialog
      ref="installDialogRef"
      :service-config="SKILL_INSTALL_CONFIG"
      manual-dir-label="~/.agents/skills"
      @installed="loadSkills"
    />
  </div>
</template>
