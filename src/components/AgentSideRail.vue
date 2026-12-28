<script setup>
import { useAppContext } from "../composables/useAppContext";
import { useAgentVisibility } from "../composables/useAgentVisibility";
import AgentIcon from "./AgentIcon.vue";

// 左侧快速切换栏：始终挂在 flex 行里随内容整体居中（sticky 随滚动贴住视口顶部）。
// 窗口较宽时展开显示图标 + 名称；空间不足时由 index.vue 传入 collapsed，收起为仅图标的窄栏。
// 与设置里的 Agent 显示共用 useAgentVisibility 的可见 agent 数据与排序，点击向上抛 select。
const props = defineProps({
  collapsed: { type: Boolean, default: false },
});
const emit = defineEmits(["select"]);
const { activeApp } = useAppContext();
const { AGENT_META, appSwitchOptions } = useAgentVisibility();

const ASSET_BASE = import.meta.env.BASE_URL;
</script>

<template>
  <nav class="agent-rail" :class="{ 'agent-rail--collapsed': props.collapsed }">
    <div
      v-for="opt in appSwitchOptions"
      :key="opt.value"
      class="agent-rail-item"
      :class="{ 'agent-rail-item--active': opt.value === activeApp }"
      :title="props.collapsed ? opt.label : undefined"
      :aria-label="props.collapsed ? opt.label : undefined"
      @click="emit('select', opt.value)"
    >
      <AgentIcon
        :src="opt.value === 'common' ? `${ASSET_BASE}logo.svg` : AGENT_META[opt.value].icon"
        :size="20"
      />
      <span class="agent-rail-name">{{ opt.label }}</span>
    </div>
  </nav>
</template>

<style scoped>
.agent-rail {
  /* 水平位置由父级 .page（flex 行，gap 12px）安排；sticky 保证页面滚动时贴住视口顶部。
     桌面版顶部还要让出 overlay 标题栏高度（uTools 版该变量为 0），与内容区顶部对齐。 */
  position: sticky;
  top: calc(10px + var(--cc-desktop-titlebar, 0px));
  margin-top: var(--cc-desktop-titlebar, 0px);
  flex-shrink: 0;
  width: 152px;
  max-height: calc(100vh - 20px - var(--cc-desktop-titlebar, 0px));
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px;
  box-sizing: border-box;
  background: var(--td-bg-color-container);
  border: 1px solid var(--td-component-border);
  border-radius: 9px;
  transition: width 0.2s ease;
}
/* 窄窗口收起为仅图标：与展开时同款容器与选中态，只隐藏文字并把图标居中 */
.agent-rail--collapsed {
  width: 48px;
}
.agent-rail--collapsed .agent-rail-item {
  justify-content: center;
  padding: 6px 0;
  gap: 0;
}
.agent-rail--collapsed .agent-rail-name {
  max-width: 0;
  opacity: 0;
}
.agent-rail-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 8px;
  border-radius: 6px;
  cursor: pointer;
  font-size: 13px;
  color: var(--td-text-color-primary);
  user-select: none;
  flex-shrink: 0;
  transition: background-color 0.18s ease, box-shadow 0.18s ease, padding 0.2s ease, gap 0.2s ease;
}
.agent-rail-item:hover {
  background: var(--td-bg-color-container-hover);
}
/* 选中项：theme.css 把整条 brand 色阶换成了灰阶，纯填色在暗色下几乎等于容器底色
   （brand-color-light = #343434 叠在 #303133 上），单靠颜色分不出选中。
   这里补一圈 1px 内描边（暗色近白 / 浅色近黑，均由灰阶 brand-color 提供），
   与「通用 → 深色背景特效」卡片的选中态同款；用 inset 阴影而不是 border，避免布局跳动。 */
.agent-rail-item--active,
.agent-rail-item--active:hover {
  background: var(--td-brand-color-light);
  color: var(--td-text-color-primary);
  font-weight: 500;
  box-shadow: 0 0 0 1px var(--td-brand-color) inset;
}
/* 选中项 hover 不退回灰色 hover 底，只略微提亮，避免「一碰就失去选中感」 */
.agent-rail-item--active:hover {
  background: var(--td-brand-color-light-hover);
}
.agent-rail-name {
  min-width: 0;
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  opacity: 1;
  transition: max-width 0.2s ease, opacity 0.16s ease;
}
</style>
