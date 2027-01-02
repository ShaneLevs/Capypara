// 桌面版专属的 window.services 白名单项。
//
// 这些方法只由桌面 sidecar 在装载后挂载；uTools 构建不会复制本文件，
// 因此 uTools 的 API 清单里不会出现本机浏览器目录选择等桌面能力。
module.exports = {
  subscriptions: [
    "pickSubscriptionCookieDir",
  ],
};
