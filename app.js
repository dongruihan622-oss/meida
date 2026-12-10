const { isLocalMode, wxLogin } = require('./utils/api')

App({
  onLaunch() {
    // 初始化云开发：本地 API 模式仍需访问 cloud:// 视频资源。
    if (wx.cloud) {
      wx.cloud.init({
        env: 'dada-d9gw8x8fb426caba5',
        traceUser: true,
      })
    }
    const logs = wx.getStorageSync('logs') || []
    logs.unshift(Date.now())
    wx.setStorageSync('logs', logs)

    // 云端模式进入小程序时静默登录；本地模式等用户开始诊断时再访问本地登录接口，
    // 避免开发者工具启动阶段的 wx.login timeout 干扰页面预览。
    if (!isLocalMode) this.silentLogin()
  },

  // 静默登录（wx.login → 获取 openid + token，用户无感）
  silentLogin() {
    const token = wx.getStorageSync('token')
    if (token) return // 已有 token，不需要重新登录

    // 统一复用 API 层登录：本地模式走 localhost，云模式走 callContainer。
    wxLogin()
      .then(data => { this.globalData.userInfo = data?.userInfo || null })
      .catch(err => { console.warn('[App] 静默登录失败:', err?.message || err) })
  },

  onError(err) {
    console.error('[App] 全局错误:', err)
  },
  globalData: {
    userInfo: null,
    latestReport: null,
    reports: []
  }
})
