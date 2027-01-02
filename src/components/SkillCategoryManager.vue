<script setup>
import { ref, computed, nextTick, watch, onMounted, onBeforeUnmount } from "vue";
import { useI18n } from "vue-i18n";
import {
  Dialog, Button, Input, MessagePlugin, Popconfirm, Popup, Tag, Tooltip,
} from "tdesign-vue-next";
import {
  AddIcon, CloseIcon, DeleteIcon, EditIcon, SearchIcon, CheckIcon, SettingIcon,
} from "tdesign-icons-vue-next";
import "./SkillCategoryManager.css";

// 通用 Skill 分类管理弹窗。
// 两块职责彻底分开，且都是「即时生效、无保存按钮」：
//   左栏：分类本身（名称 / 启停 / 删除）—— 每次改动直接写库，启停立刻重放目录；
//   右栏：当前分类的 Skill 归属 —— 每次勾选直接保存，归类时用 deferApply 延迟到关闭再重放一次目录，
//         避免连续勾选触发多次物理移动；切分类不会丢改动（本来就没有未保存状态）。
// 唯一可回滚的是删除分类：记下快照，给 6 秒撤销。

const { t } = useI18n();

const emit = defineEmits(["changed"]);

const visible = ref(false);
const categories = ref([]);
const activeCategoryIds = ref([]);
const categoriesEnabled = ref(false);
const skills = ref([]);
const currentId = ref("");
const query = ref("");
const filter = ref("all");

// 左栏新建 / 重命名：只有回车或点 ✓ 才落库，失焦即取消
const newName = ref("");
const creating = ref(false);
const renamingId = ref("");
const renameName = ref("");
const newInputRef = ref(null);
let renameInputEl = null;

// 删除撤销
let undoSnapshot = null;
let undoTimer = null;
const undoVisible = ref(false);

// 关闭时才统一重放目录（勾选期间只写库）
let pendingApply = false;

const clone = (category) => ({
  id: category.id,
  name: category.name,
  skillDirs: [...(category.skillDirs || [])],
});

const current = computed(
  () => categories.value.find((c) => c.id === currentId.value) || null
);

const currentSkillSet = computed(
  () => new Set(current.value?.skillDirs || [])
);

const descriptionOf = (skill) => {
  const raw = skill.description || "";
  return String(raw).replace(/\s+/g, " ").trim();
};

const filteredSkills = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return skills.value;
  return skills.value.filter((s) => {
    const name = String(s.name || "").toLowerCase();
    const dir = String(s.dirName || "").toLowerCase();
    const desc = descriptionOf(s).toLowerCase();
    return name.includes(q) || dir.includes(q) || desc.includes(q);
  });
});

// 单列清单按归属分组：已加入优先，其次未加入；搜索 / 筛选都作用在分组之后
const groups = computed(() => {
  const selected = [];
  const unselected = [];
  for (const skill of filteredSkills.value) {
    if (currentSkillSet.value.has(skill.dirName)) selected.push(skill);
    else unselected.push(skill);
  }
  const all = [];
  if (filter.value !== "unselected" && selected.length) {
    all.push({ key: "selected", label: t("commonApp.skill.category.groupSelected"), skills: selected });
  }
  if (filter.value !== "selected" && unselected.length) {
    all.push({ key: "unselected", label: t("commonApp.skill.category.groupUnselected"), skills: unselected });
  }
  return all;
});

const counts = computed(() => {
  const total = skills.value.length;
  const selected = skills.value.filter((s) => currentSkillSet.value.has(s.dirName)).length;
  return { total, selected, unselected: total - selected };
});

const allVisibleSelected = computed(
  () => filteredSkills.value.length > 0 &&
    filteredSkills.value.every((s) => currentSkillSet.value.has(s.dirName))
);

const loadCategories = () => {
  try {
    const data = window.services.getSkillCategories();
    categories.value = Array.isArray(data?.categories) ? data.categories : [];
    activeCategoryIds.value = Array.isArray(data?.activeIds) ? data.activeIds : [];
    categoriesEnabled.value = !!data?.enabled;
  } catch (e) {
    console.error("加载 Skill 分类失败:", e);
    categories.value = [];
    activeCategoryIds.value = [];
    categoriesEnabled.value = false;
  }
};

const loadSkills = () => {
  try {
    skills.value = window.services.readCommonSkills();
  } catch (e) {
    console.error("加载通用 Skill 失败:", e);
    skills.value = [];
  }
};

const reload = () => {
  loadCategories();
  loadSkills();
  emit("changed");
};

const open = () => {
  loadCategories();
  loadSkills();
  query.value = "";
  filter.value = "all";
  cancelNew();
  cancelRename();
  pendingApply = false;
  const first = categories.value.find((c) => activeCategoryIds.value.includes(c.id)) || categories.value[0];
  currentId.value = first ? first.id : "";
  visible.value = true;
};

const close = () => {
  cancelNew();
  cancelRename();
  flushApply();
  emit("changed");
};

// 不论怎么关（X / 遮罩 / Esc / 外部置 false）都收尾一次
watch(visible, (val, old) => {
  if (old && !val) close();
});

const focusInput = (el) => {
  if (!el) return;
  const input = typeof el.focus === "function" ? el : el.querySelector?.("input");
  input?.focus?.();
  input?.select?.();
};

const flushApply = () => {
  if (!pendingApply) return;
  pendingApply = false;
  try {
    const applied = window.services.applyActiveSkillCategories();
    if (applied?.failed?.length) {
      MessagePlugin.error(t("commonApp.skill.category.applyPartial", {
        count: applied.failed.length,
        detail: applied.failed.map((f) => `${f.name} (${f.action}): ${f.error}`).join("; "),
      }));
    }
    emit("changed");
  } catch (e) {
    MessagePlugin.error(t("commonApp.skill.category.applyFailed", { message: e.message }));
  }
};

const selectCategory = (category) => {
  cancelRename();
  currentId.value = category.id;
  query.value = "";
  filter.value = "all";
};

// ---------- 左栏：分类本身（即时落库） ----------
const setActive = (category) => {
  const set = new Set(activeCategoryIds.value);
  if (set.has(category.id)) set.delete(category.id);
  else set.add(category.id);
  try {
    const result = window.services.setActiveSkillCategories([...set]);
    loadCategories();
    loadSkills();
    emit("changed");
    const names = (result?.activeIds || [])
      .map((id) => categories.value.find((c) => c.id === id)?.name)
      .filter(Boolean);
    if (result?.applied?.failed?.length) {
      MessagePlugin.error(t("commonApp.skill.category.applyPartial", {
        count: result.applied.failed.length,
        detail: result.applied.failed.map((f) => `${f.name} (${f.action}): ${f.error}`).join("; "),
      }));
    } else if (result?.applied?.missing?.length) {
      MessagePlugin.warning(t("commonApp.skill.category.applyMissing", {
        count: result.applied.missing.length,
        names: result.applied.missing.join(", "),
      }));
    } else if (names.length) {
      MessagePlugin.success(t("commonApp.skill.category.applySuccess", {
        names: names.join(" + "),
        count: result.applied?.enabled?.length || 0,
      }));
    } else {
      MessagePlugin.success(t("commonApp.skill.category.cleared"));
    }
  } catch (e) {
    console.error("应用 Skill 分类失败:", e);
    MessagePlugin.error(t("commonApp.skill.category.applyFailed", { message: e.message }));
    loadCategories();
  }
};

const focusNewInput = () => {
  nextTick(() => focusInput(newInputRef.value));
};

const startNew = () => {
  cancelRename();
  creating.value = true;
  newName.value = "";
  focusNewInput();
};

const cancelNew = () => {
  creating.value = false;
  newName.value = "";
};

// 点 ✓ / ✗ 时输入框先 blur，用 relatedTarget 判断焦点是否还在行内
const onNewBlur = (event) => {
  if (event?.relatedTarget?.closest?.(".category-manager-item")) return;
  cancelNew();
};

const onRenameBlur = (category, event) => {
  if (event?.relatedTarget?.closest?.(".category-manager-item")) return;
  commitRename(category);
};

const commitNew = () => {
  if (!creating.value) return;
  const name = newName.value.trim();
  if (!name) {
    cancelNew();
    return;
  }
  try {
    const result = window.services.saveSkillCategory({ name, skillDirs: [] });
    creating.value = false;
    newName.value = "";
    reload();
    currentId.value = result.category.id;
  } catch (e) {
    MessagePlugin.error(e.message || t("commonApp.skill.category.nameRequired"));
    focusNewInput();
  }
};

const startRename = (category) => {
  cancelNew();
  currentId.value = category.id;
  renamingId.value = category.id;
  renameName.value = category.name;
  nextTick(() => focusInput(renameInputEl));
};

const cancelRename = () => {
  renamingId.value = "";
  renameName.value = "";
};

const commitRename = (category) => {
  if (renamingId.value !== category.id) return;
  const name = renameName.value.trim();
  if (!name || name === category.name) {
    cancelRename();
    return;
  }
  try {
    // 改名不改归属，无需重放目录
    window.services.saveSkillCategory({
      id: category.id,
      name,
      skillDirs: category.skillDirs,
      deferApply: true,
    });
    cancelRename();
    loadCategories();
    emit("changed");
  } catch (e) {
    MessagePlugin.error(e.message || t("commonApp.skill.category.nameRequired"));
  }
};

const deleteCategory = (category) => {
  const snapshot = clone(category);
  const wasActive = activeCategoryIds.value.includes(category.id);
  try {
    const result = window.services.deleteSkillCategory(category.id);
    reload();
    if (currentId.value === category.id) {
      const first = categories.value[0] || null;
      currentId.value = first ? first.id : "";
    }
    undoSnapshot = { ...snapshot, wasActive };
    undoVisible.value = true;
    if (undoTimer) clearTimeout(undoTimer);
    undoTimer = setTimeout(() => {
      undoVisible.value = false;
      undoSnapshot = null;
    }, 6000);
    MessagePlugin.info(t("commonApp.skill.category.deletedToast", { name: category.name }));
    if (result?.applied?.failed?.length) {
      MessagePlugin.error(t("commonApp.skill.category.applyPartial", {
        count: result.applied.failed.length,
        detail: result.applied.failed.map((f) => `${f.name} (${f.action}): ${f.error}`).join("; "),
      }));
    }
  } catch (e) {
    MessagePlugin.error(t("commonApp.skill.category.applyFailed", { message: e.message }));
  }
};

const undoDelete = () => {
  const snap = undoSnapshot;
  if (!snap) return;
  undoSnapshot = null;
  undoVisible.value = false;
  if (undoTimer) {
    clearTimeout(undoTimer);
    undoTimer = null;
  }
  try {
    const created = window.services.saveSkillCategory({
      name: snap.name,
      skillDirs: snap.skillDirs,
    });
    if (snap.wasActive) {
      window.services.setActiveSkillCategories([...activeCategoryIds.value, created.category.id]);
    }
    reload();
    currentId.value = created.category.id;
    MessagePlugin.success(t("commonApp.skill.category.saved", { name: created.category.name }));
  } catch (e) {
    MessagePlugin.error(t("commonApp.skill.category.applyFailed", { message: e.message }));
  }
};

// ---------- 右栏：Skill 归属（勾选即保存，目录延迟重放） ----------
const saveDirs = (dirs) => {
  const category = current.value;
  if (!category) return;
  try {
    window.services.saveSkillCategory({
      id: category.id,
      name: category.name,
      skillDirs: dirs,
      deferApply: true,
    });
    pendingApply = true;
    // 本地同步，避免整表重读导致的滚动 / 焦点抖动
    const target = categories.value.find((c) => c.id === category.id);
    if (target) target.skillDirs = [...dirs];
  } catch (e) {
    MessagePlugin.error(t("commonApp.skill.category.applyFailed", { message: e.message }));
    loadCategories();
  }
};

const toggleSkill = (skill, checked) => {
  if (!current.value) return;
  const set = new Set(current.value.skillDirs);
  if (checked) set.add(skill.dirName);
  else set.delete(skill.dirName);
  saveDirs([...set]);
};

const toggleVisibleAll = () => {
  if (!current.value) return;
  const set = new Set(current.value.skillDirs);
  if (allVisibleSelected.value) {
    filteredSkills.value.forEach((s) => set.delete(s.dirName));
  } else {
    filteredSkills.value.forEach((s) => set.add(s.dirName));
  }
  saveDirs([...set]);
};

const onKeydown = (event) => {
  if (!visible.value || event.key !== "Escape") return;
  if (creating.value || renamingId.value) {
    event.stopPropagation();
    cancelNew();
    cancelRename();
  }
};

onMounted(() => window.addEventListener("keydown", onKeydown, true));
onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeydown, true);
  if (undoTimer) clearTimeout(undoTimer);
  flushApply();
});

defineExpose({ open });
</script>

<template>
  <Dialog
    v-model:visible="visible"
    dialog-class-name="skill-category-dialog"
    width="min(880px, calc(100vw - 32px))"
    :header="t('commonApp.skill.category.managerTitle')"
    :footer="false"
  >
    <div class="category-manager">
      <!-- 左栏：分类管理 -->
      <div class="category-manager-side">
        <div class="category-manager-side-head">
          <span class="category-manager-side-title">{{ t('commonApp.skill.category.listTitle') }}</span>
          <Tooltip :content="t('commonApp.skill.category.bindingHint')" placement="top">
            <span class="category-manager-side-hint">{{ t('commonApp.skill.category.enabledHint') }}</span>
          </Tooltip>
        </div>
        <div class="category-manager-list">
          <div
            v-for="category in categories"
            :key="category.id"
            class="category-manager-item"
            :class="{ 'is-current': currentId === category.id }"
            @click="selectCategory(category)"
          >
            <template v-if="renamingId === category.id">
              <Input
                :ref="(el) => { if (renamingId === category.id) renameInputEl = el }"
                class="category-inline-name"
                size="small"
                v-model="renameName"
                :maxlength="30"
                :placeholder="t('commonApp.skill.category.namePlaceholder')"
                @click.stop
                @enter="commitRename(category)"
                @blur="(event) => onRenameBlur(category, event)"
              />
              <Button
                class="category-inline-action"
                size="small"
                variant="text"
                @mousedown.prevent
                @click.stop="cancelRename"
              >
                <template #icon><CloseIcon /></template>
              </Button>
            </template>
            <template v-else>
              <button
                type="button"
                class="category-active-dot"
                :class="{ 'is-on': activeCategoryIds.includes(category.id) }"
                :title="t('commonApp.skill.category.toggleEnabled')"
                :aria-label="t('commonApp.skill.category.toggleEnabled')"
                :aria-pressed="activeCategoryIds.includes(category.id)"
                @click.stop="setActive(category)"
              />
              <span class="category-manager-name" :title="category.name">
                <span
                  v-if="activeCategoryIds.includes(category.id)"
                  class="category-active-mark"
                />
                <span class="category-manager-name-text">{{ category.name }}</span>
              </span>
              <span class="category-manager-count">
                {{ t('commonApp.skill.category.categoryCount', { count: category.skillDirs.length }) }}
              </span>
              <Popup
                trigger="click"
                placement="bottom-right"
                :overlay-inner-style="{ padding: '4px' }"
              >
                <Button
                  class="category-more-btn"
                  size="small"
                  variant="text"
                  :title="t('commonApp.skill.category.more')"
                  @click.stop
                >
                  <template #icon><SettingIcon size="16px" /></template>
                </Button>
                <template #content>
                  <div class="category-menu">
                    <button type="button" class="category-menu-item" @click="startRename(category)">
                      <EditIcon size="14px" />
                      {{ t('commonApp.skill.category.rename') }}
                    </button>
                    <Popconfirm
                      theme="danger"
                      :content="t('commonApp.skill.category.deleteConfirm')"
                      @confirm="deleteCategory(category)"
                    >
                      <button type="button" class="category-menu-item is-danger">
                        <DeleteIcon size="14px" />
                        {{ t('common.delete') }}
                      </button>
                    </Popconfirm>
                  </div>
                </template>
              </Popup>
            </template>
          </div>

          <!-- 新建：回车 / ✓ 才落库，失焦取消 -->
          <div v-if="creating" class="category-manager-item is-current">
            <Input
              ref="newInputRef"
              class="category-inline-name"
              size="small"
              v-model="newName"
              :maxlength="30"
              :placeholder="t('commonApp.skill.category.namePlaceholder')"
              @click.stop
              @enter="commitNew"
              @blur="onNewBlur"
            />
            <Button
              class="category-inline-action"
              size="small"
              variant="text"
              @mousedown.prevent
              @click.stop="commitNew"
            >
              <template #icon><CheckIcon /></template>
            </Button>
            <Button
              class="category-inline-action"
              size="small"
              variant="text"
              @mousedown.prevent
              @click.stop="cancelNew"
            >
              <template #icon><CloseIcon /></template>
            </Button>
          </div>

          <Button
            v-if="!creating"
            class="category-manager-add"
            size="small"
            variant="text"
            @click="startNew"
          >
            <template #icon><AddIcon /></template>
            {{ t('commonApp.skill.category.newCategory') }}
          </Button>
        </div>
      </div>

      <!-- 右栏：当前分类的 Skill 归属 -->
      <div v-if="current" class="category-manager-detail">
        <div class="category-manager-skills-head">
          <div class="category-manager-skills-title">
            <span class="category-manager-skills-name" :title="current.name">{{ current.name }}</span>
            <span class="category-manager-skills-count">
              {{ t('commonApp.skill.category.selectedCount', { selected: counts.selected, total: counts.total }) }}
            </span>
          </div>
          <span class="category-manager-skills-hint">{{ t('commonApp.skill.category.skillsTitle') }}</span>
        </div>

        <div class="category-skill-toolbar">
          <Input
            v-model="query"
            class="category-skill-search"
            size="small"
            clearable
            :placeholder="t('commonApp.skill.category.searchPlaceholder')"
          >
            <template #prefixIcon><SearchIcon /></template>
          </Input>
          <div class="category-skill-filters">
            <Tag
              v-for="item in [
                { key: 'all', label: t('commonApp.skill.category.filterAll', { count: counts.total }) },
                { key: 'selected', label: t('commonApp.skill.category.filterSelected', { count: counts.selected }) },
                { key: 'unselected', label: t('commonApp.skill.category.filterUnselected', { count: counts.unselected }) },
              ]"
              :key="item.key"
              class="category-skill-filter"
              :class="{ 'is-active': filter === item.key }"
              size="small"
              :theme="filter === item.key ? 'success' : 'default'"
              :variant="filter === item.key ? 'light-outline' : 'outline'"
              @click="filter = item.key"
            >
              {{ item.label }}
            </Tag>
          </div>
          <Button
            size="small"
            variant="text"
            :disabled="!filteredSkills.length"
            @click="toggleVisibleAll"
          >
            {{ allVisibleSelected ? t('commonApp.skill.category.clearAll') : t('commonApp.skill.category.selectAll') }}
          </Button>
        </div>

        <div class="category-skill-box">
          <div v-if="!skills.length" class="category-skill-empty">
            {{ t('commonApp.skill.category.noSkills') }}
          </div>
          <div v-else-if="!filteredSkills.length" class="category-skill-empty">
            {{ t('commonApp.skill.category.searchEmpty') }}
          </div>
          <div v-else class="category-skill-list">
            <template v-for="group in groups" :key="group.key">
              <div class="category-skill-group">{{ group.label }} · {{ group.skills.length }}</div>
              <div
                v-for="skill in group.skills"
                :key="skill.dirName"
                class="category-skill-item"
                :class="{ 'is-selected': currentSkillSet.has(skill.dirName) }"
                @click="toggleSkill(skill, !currentSkillSet.has(skill.dirName))"
              >
                <span
                  class="category-skill-check"
                  :class="{ 'is-checked': currentSkillSet.has(skill.dirName) }"
                >
                  <CheckIcon v-if="currentSkillSet.has(skill.dirName)" size="12px" />
                </span>
                <div class="category-skill-text">
                  <span class="category-skill-name">{{ skill.name }}</span>
                  <span class="category-skill-desc">
                    {{ descriptionOf(skill) || t('commonApp.skill.category.noDescription') }}
                  </span>
                </div>
                <span
                  class="category-skill-state"
                  :class="{ 'is-enabled': skill.enabled }"
                  :title="skill.enabled ? t('common.enabled') : t('common.disabled')"
                />
              </div>
            </template>
          </div>
        </div>
      </div>

      <div v-else class="category-manager-empty-detail">
        {{ t('commonApp.skill.category.skillsEmpty') }}
      </div>
    </div>

    <div v-if="undoVisible" class="category-undo-bar">
      <span>{{ t('commonApp.skill.category.deletedToast', { name: undoSnapshot?.name || '' }) }}</span>
      <Button size="small" theme="primary" variant="text" @click="undoDelete">
        {{ t('commonApp.skill.category.undo') }}
      </Button>
    </div>
  </Dialog>
</template>
