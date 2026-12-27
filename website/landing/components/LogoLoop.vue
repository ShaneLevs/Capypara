<script setup>
/**
 * 无限滚动 Logo 环（参考 Vue Bits 的 LogoLoop，用 CSS 实现）。
 *
 * 轨道里放两份相同内容：一份给读屏与常规展示，另一份只用于无缝循环
 * （aria-hidden + 链接 tabindex=-1，但保留点击）。右向滚动时把隐藏副本放在前面，
 * 这样暂停时默认露出的始终是第一份。
 * 本页激活、悬停或键盘聚焦时暂停滚动，方便点击卡片；减弱动态效果时停止动画并只留一行。
 */
import { computed } from 'vue'

const props = defineProps({
  items: { type: Array, required: true },
  dir: { type: String, default: 'left', validator: (v) => v === 'left' || v === 'right' },
  duration: { type: Number, default: 30 },
  active: { type: Boolean, default: true },
  fadeEdges: { type: Boolean, default: true },
  ariaLabel: { type: String, default: undefined },
})

const groups = computed(() =>
  props.dir === 'right'
    ? [{ clone: true }, { clone: false }]
    : [{ clone: false }, { clone: true }],
)

const rootStyle = computed(() => ({
  '--logo-loop-duration': `${Math.max(1, props.duration)}s`,
}))
</script>

<template>
  <div
    class="logo-loop"
    :class="[`logo-loop--${dir}`, { 'is-active': active, 'logo-loop--fade': fadeEdges }]"
    :style="rootStyle"
    :aria-label="ariaLabel"
    role="list"
  >
    <div class="logo-loop__track">
      <div
        v-for="(group, groupIndex) in groups"
        :key="groupIndex"
        class="logo-loop__group"
        :aria-hidden="group.clone ? 'true' : undefined"
      >
        <div
          v-for="(item, index) in items"
          :key="index"
          class="logo-loop__item"
          role="listitem"
        >
          <slot :item="item" :index="index" :clone="group.clone" />
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.logo-loop {
  position: relative;
  width: 100%;
  overflow: hidden;
}

.logo-loop--fade {
  --logo-loop-fade: clamp(16px, 3vw, 48px);
  -webkit-mask-image: linear-gradient(
    to right,
    transparent 0,
    #000 var(--logo-loop-fade),
    #000 calc(100% - var(--logo-loop-fade)),
    transparent 100%
  );
  mask-image: linear-gradient(
    to right,
    transparent 0,
    #000 var(--logo-loop-fade),
    #000 calc(100% - var(--logo-loop-fade)),
    transparent 100%
  );
}

.logo-loop__track {
  display: flex;
  width: 200%;
  will-change: transform;
  animation-name: logoLoopLeft;
  animation-duration: var(--logo-loop-duration, 30s);
  animation-timing-function: linear;
  animation-iteration-count: infinite;
  animation-play-state: paused;
  transform: translate3d(0, 0, 0);
}

.logo-loop--right .logo-loop__track {
  animation-name: logoLoopRight;
}

.logo-loop.is-active .logo-loop__track {
  animation-play-state: running;
}

/* 悬停 / 键盘聚焦时停在当前位置，移动中的卡片也方便点中 */
.logo-loop.is-active:hover .logo-loop__track,
.logo-loop.is-active:focus-within .logo-loop__track {
  animation-play-state: paused;
}

.logo-loop__group {
  display: flex;
  flex: 0 0 50%;
  width: 50%;
  min-width: 0;
  align-items: stretch;
  gap: var(--logo-loop-gap, 16px);
  padding-right: var(--logo-loop-gap, 16px);
  box-sizing: border-box;
}

.logo-loop__item {
  display: flex;
  flex: 1 1 0;
  min-width: 0;
}

.logo-loop__item > :slotted(*) {
  width: 100%;
}

@keyframes logoLoopLeft {
  from {
    transform: translate3d(0, 0, 0);
  }
  to {
    transform: translate3d(-50%, 0, 0);
  }
}

@keyframes logoLoopRight {
  from {
    transform: translate3d(-50%, 0, 0);
  }
  to {
    transform: translate3d(0, 0, 0);
  }
}

@media (prefers-reduced-motion: reduce) {
  .logo-loop__track {
    width: 100%;
    animation: none !important;
    transform: none !important;
  }
  .logo-loop__group {
    flex: 0 0 100%;
    width: 100%;
  }
  .logo-loop__group[aria-hidden='true'] {
    display: none;
  }
}
</style>
