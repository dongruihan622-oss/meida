const { ensureLogin, request, API, uploadImage } = require('../../utils/api')
const taskState = require('../../utils/task-state')

Page({
  data: {
    statusText: '已有 128,673 人完成形象风格分析',
    statusType: 'idle',
    latestReport: null,
    tickerList: [],
    showLoginModal: false,
    loginAvatarUrl: '',
    loginNickname: '',
    autoFocusNickname: false
  },

  onShow() {
    if (!this.data.tickerList.length) this.generateTickerList()
    this.refreshStatus()
  },

  generateTickerList() {
    const prefixes = ['小', '大', '阿', '懒', '快乐', '迷糊', '可爱', '甜甜', '温柔', '元气', '佛系', '资深', '野生', '倔强', '傲娇']
    const suffixes = ['橘猫', '桃子', '奶茶', '云朵', '草莓', '布丁', '西瓜', '棉花糖', '小熊', '柠檬', '椰子', '芒果', '松鼠', '鲸鱼', '星星', '泡芙', '果冻', '薯条', '饼干', '樱桃', '泡泡', '饭团', '抹茶', '可可', '豆豆', '糯米', '蜜桃', '柚子', '栗子', '奶酪']
    const actions = [
      '正在进行形象风格分析', '正在进行穿搭决策', '正在生成形象诊断报告',
      '正在查看发型推荐', '正在进行妆容分析', '正在获取风格建议', '正在进行色彩诊断'
    ]
    const shuffle = arr => arr.slice().sort(() => Math.random() - 0.5)
    const sPrefixes = shuffle(prefixes)
    const sSuffixes = shuffle(suffixes)
    const sActions = shuffle(actions)
    const list = []
    for (let i = 0; i < 50; i++) {
      const prefix = sPrefixes[i % sPrefixes.length]
      const suffix = sSuffixes[i % sSuffixes.length]
      const action = sActions[i % sActions.length]
      list.push(`${prefix}${suffix.charAt(0)}****${action}`)
    }
    this.setData({ tickerList: list })
  },

  refreshStatus() {
    const reports = wx.getStorageSync('reports') || []
    const latestReport = reports[0] || null
    const task = taskState.get('diagnose')
    const userInfo = wx.getStorageSync('userInfo') || {}
    const nickname = String(userInfo.nickName || '美哒用户').trim()
    const maskedName = `${nickname.slice(0, 2)}****`

    let statusText = '已有 128,673 人完成形象风格分析'
    let statusType = latestReport ? 'report' : 'idle'

    if (task && task.status === 'running') {
      statusText = `${maskedName}正在进行形象风格分析`
      statusType = 'running'
    } else if (task && task.status === 'done') {
      statusText = `${maskedName}的形象风格报告已生成`
      statusType = 'done'
    } else if (latestReport) {
      statusText = `${maskedName}的形象风格报告已生成`
    }

    this.setData({ statusText, statusType, latestReport })
  },

  onHeroTap() {
    this.requireLogin()
  },

  async requireLogin() {
    const token = wx.getStorageSync('token')
    const userInfo = wx.getStorageSync('userInfo')
    if (token && userInfo && userInfo.nickName && userInfo.nickName !== '搭搭用户') {
      this.navigateToDiagnose()
      return
    }
    if (!token) {
      try { await ensureLogin() } catch (e) {
        wx.showToast({ title: '登录失败，请重试', icon: 'none' })
        return
      }
    }
    const info = wx.getStorageSync('userInfo')
    if (info && info.nickName && info.nickName !== '搭搭用户') {
      this.navigateToDiagnose()
      return
    }
    const hasValidAvatar = info?.avatarUrl && !this._isTempUrl(info.avatarUrl)
    this.setData({
      showLoginModal: true,
      loginAvatarUrl: hasValidAvatar ? info.avatarUrl : '',
      loginNickname: '',
      autoFocusNickname: true
    })
  },

  _isTempUrl(url) {
    if (!url) return false
    return url.startsWith('http://127.0.0.1') || url.startsWith('wxfile://') || url.includes('/__tmp__/')
  },

  onChooseAvatar(e) {
    const avatarUrl = e.detail.avatarUrl
    if (avatarUrl) this.setData({ loginAvatarUrl: avatarUrl })
  },

  onNicknameInput(e) {
    this.setData({ loginNickname: e.detail.value })
  },

  async onConfirmLogin() {
    const { loginAvatarUrl, loginNickname } = this.data
    if (!loginNickname || !loginNickname.trim()) {
      wx.showToast({ title: '请输入昵称', icon: 'none' })
      return
    }
    wx.showLoading({ title: '保存中...' })
    let avatarCloudUrl = loginAvatarUrl
    if (loginAvatarUrl && (loginAvatarUrl.startsWith('http://127.0.0.1') || loginAvatarUrl.startsWith('wxfile://'))) {
      try {
        avatarCloudUrl = await uploadImage(loginAvatarUrl)
      } catch (err) {
        console.warn('[home] 头像上传失败:', err.message)
        avatarCloudUrl = ''
      }
    }
    const userInfo = {
      ...wx.getStorageSync('userInfo'),
      avatarUrl: avatarCloudUrl,
      nickName: loginNickname.trim(),
      openid: wx.getStorageSync('userInfo')?.openid || ''
    }
    wx.setStorageSync('userInfo', userInfo)
    try {
      const updates = {}
      if (avatarCloudUrl) updates.avatarUrl = avatarCloudUrl
      if (loginNickname) updates.nickName = loginNickname.trim()
      await request(API.updateProfile, { method: 'PUT', data: updates })
    } catch (e) {
      console.warn('[home] 同步用户信息失败:', e.message)
    }
    wx.hideLoading()
    this.setData({ showLoginModal: false, autoFocusNickname: false })
    this.navigateToDiagnose()
  },

  onCloseLoginModal() {
    this.setData({ showLoginModal: false, autoFocusNickname: false })
  },

  onSkipLogin() {
    this.setData({ showLoginModal: false, autoFocusNickname: false })
    this.navigateToDiagnose()
  },

  onPreventBubble() {},

  navigateToDiagnose() {
    const task = taskState.get('diagnose')
    const url = task && task.status === 'running'
      ? '/pages/diagnose/diagnose?view=1'
      : '/pages/diagnose/diagnose'
    wx.navigateTo({ url })
  },

  onStatusTap() {
    const task = taskState.get('diagnose')
    if (task && task.status === 'running') {
      wx.navigateTo({ url: '/pages/diagnose/diagnose?view=1' })
      return
    }
    if (task && task.status === 'done' && task.resultUrl) {
      wx.navigateTo({ url: task.resultUrl })
      return
    }
    const report = this.data.latestReport
    const reportId = report && (report.id || report._id)
    if (reportId) {
      wx.navigateTo({ url: `/pages/index/index?id=${reportId}` })
      return
    }
    wx.switchTab({ url: '/pages/index/index' })
  },

  onOutfitTap() {
    wx.navigateTo({ url: '/pages/consult-publish/consult-publish' })
  },

  onPlanTap() {
    wx.navigateTo({ url: '/pages/beauty-plan/beauty-plan' })
  },

  onShareAppMessage() {
    return {
      title: '美哒 Meeta｜形象诊断与穿搭决策',
      path: '/pages/home/home',
      imageUrl: '/images/yanzhi2.jpg'
    }
  }
})
