// API 运行模式：
//   local  -> 微信开发者工具通过 wx.request 访问本机后端，适合本地真实调试
//   cloud  -> 使用 wx.cloud.callContainer，保持线上/云托管行为
// 切回云端时只需把这里改为 'cloud'，然后重新编译小程序。
const API_MODE = 'local'

const currentConfig = {
  mode: API_MODE,
  localBaseUrl: 'http://127.0.0.1:3000',
  envId: 'dada-d9gw8x8fb426caba5',
  serviceName: 'dada-server',
}

const isLocalMode = API_MODE === 'local'

// API 路径
const API = {
  // 异步分析（推荐，不超时）
  startAnalysis: '/api/ai/start-analysis',
  // 同步分析（旧接口，可能超时）
  fullAnalysis: '/api/ai/full-analysis',
  // 报告
  getReportList: '/api/report/list',
  getReportLatest: '/api/report/latest',
  saveReport: '/api/report/save',
  deleteReport: '/api/report/:id',
  // 收藏
  toggleFavorite: '/api/favorite/toggle',
  getFavorites: '/api/favorite/list',
  // 用户
  login: '/api/user/login',
  getProfile: '/api/user/profile',
  updateProfile: '/api/user/profile',
  // 穿搭咨询
  analyzeClothingVision: '/api/consult/analyze-clothing-vision',
  generateSingleConsult: '/api/consult/generate-single-consult',
  generateCompareConsult: '/api/consult/generate-compare-consult',
  detectCategory: '/api/consult/detect-category',
  getConsultList: '/api/consult/list',
  // OSS 直传凭证
  ossToken: '/api/oss/token',
  // 埋点
  track: '/api/track',
  trackStats: '/api/track/stats',
}

// 服务器连通性缓存
let _serverReachable = null
let _serverCheckTime = 0
const SERVER_CHECK_TTL = 30000

/**
 * 检测云托管服务是否可达
 */
function checkServerReachable() {
  const now = Date.now()
  if (_serverReachable !== null && (now - _serverCheckTime) < SERVER_CHECK_TTL) {
    return Promise.resolve(_serverReachable)
  }
  return callContainer({
    path: '/api/health',
    method: 'GET',
  }).then(() => {
    _serverReachable = true
    _serverCheckTime = Date.now()
    return true
  }).catch(() => {
    _serverReachable = false
    _serverCheckTime = Date.now()
    return false
  })
}

function markServerUnreachable() {
  _serverReachable = false
  _serverCheckTime = Date.now()
}

// 登录重试锁
let _loginPromise = null

async function ensureLogin() {
  const token = wx.getStorageSync('token')
  if (token) return token

  if (_loginPromise) return _loginPromise

  _loginPromise = wxLogin().finally(() => {
    _loginPromise = null
  })
  return _loginPromise
}

/**
 * 调用云托管服务（核心请求方法）
 * 使用 wx.cloud.callContainer，无需配置服务器域名
 */
function callContainer(options) {
  if (isLocalMode) {
    return callLocalServer(options)
  }

  // 冷启动 / 102002 / system fail 自动重试：最多 3 次，递增等待
  const maxRetry = options._retry != null ? options._retry : 2
  const attempt = options._attempt || 0

  return new Promise((resolve, reject) => {
    wx.cloud.callContainer({
      config: { env: currentConfig.envId },
      path: options.path || options.url,
      method: options.method || 'GET',
      service: currentConfig.serviceName,
      data: options.data || {},
      header: options.header || {},
      timeout: options.timeout || 300000,
      dataType: options.dataType || 'json',
      success(res) {
        resolve(res)
      },
      fail(err) {
        const msg = (err && (err.errMsg || err.message)) || ''
        // 命中冷启动/网络层错误：102002 / system fail / -606001 / timeout / fail
        const retriable = /102002|system\s*fail|-606001|timeout|fail/i.test(msg)
        console.error('[API] callContainer 失败:', options.path, msg, 'attempt=', attempt)
        if (retriable && attempt < maxRetry) {
          const delay = 800 * (attempt + 1)  // 800ms, 1600ms
          setTimeout(() => {
            callContainer({ ...options, _attempt: attempt + 1, _retry: maxRetry })
              .then(resolve, reject)
          }, delay)
        } else {
          reject(err)
        }
      }
    })
  })
}

// 本地模式使用普通 HTTP 请求，但保持与 callContainer 相同的返回结构，
// 这样业务层无需在 local/cloud 两种模式间分叉。
function callLocalServer(options) {
  return new Promise((resolve, reject) => {
    wx.request({
      url: `${currentConfig.localBaseUrl}${options.path || options.url || ''}`,
      method: options.method || 'GET',
      data: options.data || {},
      header: options.header || {},
      timeout: options.timeout || 300000,
      dataType: options.dataType || 'json',
      success(res) {
        resolve({ data: res.data, statusCode: res.statusCode, header: res.header })
      },
      fail(err) {
        console.error('[API] 本地请求失败:', options.path, err && (err.errMsg || err.message))
        reject(err)
      }
    })
  })
}

/**
 * HTTP 请求封装（基于 callContainer，带401自动重登）
 */
function request(url, options = {}) {
  const token = wx.getStorageSync('token')
  const header = {
    'Content-Type': 'application/json',
    ...(options.header || {}),
  }
  if (token) header['Authorization'] = `Bearer ${token}`

  return callContainer({
    path: url,
    method: options.method || 'GET',
    data: options.data || {},
    header,
    timeout: options.timeout || 300000,
  }).then(res => {
    // callContainer 返回 { data, statusCode, header }
    const data = res.data
    const statusCode = res.statusCode

    if (statusCode === 200) {
      return data
    } else if (statusCode === 401) {
      wx.removeStorageSync('token')
      if (options._retried) {
        return Promise.reject({ code: 401, message: '请重新登录' })
      }
      return ensureLogin().then(() => {
        return request(url, { ...options, _retried: true })
      }).catch(() => {
        return Promise.reject({ code: 401, message: '登录失败，请重试' })
      })
    } else {
      const error = (data && typeof data === 'object')
        ? { ...data, statusCode }
        : { code: statusCode, message: `请求失败(${statusCode})`, statusCode }
      return Promise.reject(error)
    }
  }).catch(err => {
    // callContainer 网络层失败
    if (err && err.statusCode === undefined) {
      markServerUnreachable()
      return Promise.reject({ code: -1, message: err.errMsg || err.message || '网络异常，请稍后重试' })
    }
    throw err
  })
}

// 上传图片：先压缩到长边 1024 + JPEG 80%，再 OSS 直传
async function uploadImage(filePath) {
  try {
    const compressed = await compressImageForUpload(filePath)
    if (isLocalMode) return await uploadImageViaLocal(compressed)
    return await uploadImageViaOSS(compressed)
  } catch (err) {
    _ossTokenCache = null  // 失败清缓存，下次重新取凭证
    throw err
  }
}

// 本地模式：上传到本机后端并返回 data URL，供通义千问视觉模型直接读取。
// 不依赖云 OSS，也不会改变云模式的上传逻辑。
function uploadImageViaLocal(filePath) {
  return new Promise((resolve, reject) => {
    wx.uploadFile({
      url: `${currentConfig.localBaseUrl}/api/local/upload`,
      filePath,
      name: 'file',
      timeout: 60000,
      success(res) {
        let body
        try { body = typeof res.data === 'string' ? JSON.parse(res.data) : res.data } catch (_) {}
        if (res.statusCode === 200 && body?.code === 0 && body.data?.imageUrl) {
          resolve(body.data.imageUrl)
        } else {
          reject(new Error(body?.message || `本地图片上传失败(${res.statusCode})`))
        }
      },
      fail(err) { reject(new Error(err.errMsg || '本地图片上传失败')) }
    })
  })
}

// 压缩图片：长边 ≤ 1024px，JPEG quality 80
// 主路径：offscreen canvas（无 2MB 限制）
// 失败直接回退原图（不再调用 wx.compressImage，因为 >2MB 必报 80051）
async function compressImageForUpload(filePath) {
  if (!filePath || /^https?:\/\//.test(filePath) || /^cloud:\/\//.test(filePath)) {
    return filePath
  }
  const MAX_SIDE = 1024
  const QUALITY = 80
  const t0 = Date.now()

  let w = 0, h = 0
  let canvasSrc = filePath
  try {
    const info = await new Promise((resolve, reject) => {
      wx.getImageInfo({ src: filePath, success: resolve, fail: reject })
    })
    w = info.width || 0
    h = info.height || 0
    // info.path 通常是 canvas 可直接加载的本地路径
    if (info.path) canvasSrc = info.path
  } catch (e) {
    console.warn('[compress] getImageInfo 失败:', e && e.errMsg)
  }

  if (wx.createOffscreenCanvas) {
    try {
      const out = await compressViaCanvas(canvasSrc, w, h, MAX_SIDE, QUALITY)
      console.log(`[compress] canvas ${w}x${h} -> ${MAX_SIDE} q${QUALITY} ${Date.now()-t0}ms`)
      return out
    } catch (e) {
      console.warn('[compress] canvas 失败，回退原图直传:', e && (e.errMsg || e.message))
      return filePath
    }
  }

  // 极老基础库（无 createOffscreenCanvas）：尝试 wx.compressImage（仅小图可用）
  try {
    const r = await new Promise((resolve, reject) => {
      wx.compressImage({ src: filePath, quality: QUALITY, success: resolve, fail: reject })
    })
    return (r && r.tempFilePath) || filePath
  } catch (e) {
    console.warn('[compress] compressImage 失败，回退原图:', e && e.errMsg)
    return filePath
  }
}

// 用 offscreen canvas 压缩：绕开 wx.compressImage 的 2MB 源大小限制
function compressViaCanvas(src, w, h, maxSide, quality) {
  return new Promise((resolve, reject) => {
    if (!wx.createOffscreenCanvas) {
      reject(new Error('createOffscreenCanvas not supported'))
      return
    }
    const longSide = Math.max(w, h) || maxSide
    const ratio = longSide > maxSide ? (maxSide / longSide) : 1
    const tw = Math.max(1, Math.round((w || maxSide) * ratio))
    const th = Math.max(1, Math.round((h || maxSide) * ratio))
    const canvas = wx.createOffscreenCanvas({ type: '2d', width: tw, height: th })
    const ctx = canvas.getContext('2d')
    const img = canvas.createImage()
    img.onload = () => {
      ctx.drawImage(img, 0, 0, tw, th)
      wx.canvasToTempFilePath({
        canvas,
        fileType: 'jpg',
        quality: (quality || 80) / 100,
        success: (r) => resolve(r.tempFilePath),
        fail: reject
      })
    }
    img.onerror = (e) => reject(e || new Error('image load fail'))
    img.src = src
  })
}

// OSS 缓存凭证
let _ossTokenCache = null  // { accessKeyId, host, policy, signature, dir, expire }

async function getOssToken() {
  const now = Math.floor(Date.now() / 1000)
  if (_ossTokenCache && _ossTokenCache.expire - now > 60) return _ossTokenCache
  const result = await callContainer({
    path: '/api/oss/token',
    method: 'GET',
    timeout: 10000
  })
  if (!(result.statusCode === 200 && result.data && result.data.code === 0)) {
    throw new Error((result.data && result.data.message) || '获取OSS凭证失败')
  }
  _ossTokenCache = result.data.data
  return _ossTokenCache
}

function genOssKey(filePath, dir) {
  const ext = (filePath.toLowerCase().match(/\.(jpg|jpeg|png|webp)$/) || ['', 'jpg'])[1]
  const ts = Date.now()
  const rand = Math.random().toString(36).slice(2, 10)
  return `${dir}${ts}_${rand}.${ext}`
}

// 直传 OSS：wx.uploadFile + PostObject
async function uploadImageViaOSS(filePath) {
  const tk = await getOssToken()
  const key = genOssKey(filePath, tk.dir)
  return new Promise((resolve, reject) => {
    wx.uploadFile({
      url: tk.host,
      filePath,
      name: 'file',
      formData: {
        key,
        OSSAccessKeyId: tk.accessKeyId,
        policy: tk.policy,
        signature: tk.signature,
        success_action_status: '200'
      },
      timeout: 60000,
      success(res) {
        if (res.statusCode === 200 || res.statusCode === 204) {
          resolve(`${tk.host}/${key}`)
        } else {
          reject(new Error(`OSS上传失败 status=${res.statusCode} ${(res.data || '').slice(0, 200)}`))
        }
      },
      fail(err) { reject(new Error(err.errMsg || 'OSS上传网络错误')) }
    })
  })
}

// 把小程序 tempFilePath 持久化到本地存储（跨 App 重启可用，约 10MB 配额）
// 用于解决云托管容器重启后服务器端图片丢失的问题：本机历史报告优先读本地图
function saveLocalPhoto(tempFilePath) {
  return new Promise((resolve) => {
    if (!tempFilePath) return resolve('')
    // 已经是持久化路径（wxfile://store_xxx 或 http://store/xxx）就直接返回
    if (/^(wxfile:\/\/store|http:\/\/store|http:\/\/usr|wxfile:\/\/usr)/.test(tempFilePath)) {
      return resolve(tempFilePath)
    }
    wx.saveFile({
      tempFilePath,
      success(res) { resolve(res.savedFilePath || tempFilePath) },
      fail(err) {
        console.warn('[API] saveFile 失败，回退临时路径:', err.errMsg)
        resolve(tempFilePath)
      }
    })
  })
}

// 轮询咨询任务（single/compare 异步模式，避开 callContainer 60s 网关超时）
function pollConsultTask(taskId, options = {}) {
  const maxWaitMs = options.maxWaitMs || 180000  // 3 分钟兜底
  const intervalMs = options.intervalMs || 2000
  const startedAt = Date.now()
  let networkFailures = 0
  const maxNetworkFailures = 10
  return new Promise((resolve, reject) => {
    const poll = () => {
      if (options.isActive && !options.isActive()) {
        reject(new Error('分析页面已关闭'))
        return
      }
      if (Date.now() - startedAt > maxWaitMs) {
        return reject(new Error('分析超时，请稍后重试'))
      }
      request(`/api/consult/task/${taskId}`, { method: 'GET', timeout: 10000 }).then(data => {
        networkFailures = 0
        if (!data || data.code !== 0) {
          return reject(new Error((data && data.message) || '查询穿搭任务失败'))
        }
        const t = data.data
        if (t.status === 'done') return resolve(t.result)
        if (t.status === 'failed') return reject(new Error(t.error || '分析失败'))
        setTimeout(poll, intervalMs)
      }).catch(err => {
        // 任务不存在通常意味着后端重启清空了内存任务表，不能无限轮询。
        if (err && err.statusCode >= 400 && err.statusCode < 500) {
          reject(new Error(err.message || `穿搭任务不存在（HTTP ${err.statusCode}）`))
          return
        }
        // 本地后端重启期间允许短暂重试，超过次数后明确提示用户。
        networkFailures += 1
        if (networkFailures > maxNetworkFailures) {
          reject(new Error('本地后端连接失败，请确认 server 服务正在运行后重新提交'))
          return
        }
        setTimeout(poll, intervalMs)
      })
    }
    setTimeout(poll, 1500)
  })
}

// 微信登录
function wxLogin() {
  // 本地模式不依赖开发者工具的 wx.login（无有效 AppID/网络时它可能直接 timeout）。
  // 本地后端在未配置 WX_APPID/WX_SECRET 时会用 code 模拟 openid；云模式仍走真实微信登录。
  if (isLocalMode) {
    console.log('[API] 本地开发登录')
    return request(API.login, {
      method: 'POST',
      data: { code: `local-dev-${Date.now()}` },
      timeout: 10000,
      _skipAuth: true
    }).then(data => {
      if (data && data.code === 0 && data.data) {
        wx.setStorageSync('token', data.data.token)
        wx.setStorageSync('userInfo', data.data.userInfo)
        return data.data
      }
      throw new Error(data?.message || '本地登录失败')
    })
  }

  return new Promise((resolve, reject) => {
    wx.login({
      success(res) {
        if (res.code) {
          request(API.login, {
            method: 'POST',
            data: { code: res.code },
            timeout: 10000,
            _skipAuth: true
          }).then(data => {
            if (data.code === 0) {
              wx.setStorageSync('token', data.data.token)
              wx.setStorageSync('userInfo', data.data.userInfo)
              resolve(data.data)
            } else {
              reject({ code: -1, message: data.message || '登录失败' })
            }
          }).catch(err => {
            reject({ code: -1, message: err.message || '登录请求失败' })
          })
        } else { reject(new Error('微信登录失败')) }
      },
      fail: reject
    })
  })
}

// 运行诊断（异步任务模式，解决 callContainer 超时问题）
async function runDiagnosis(imageUrl, photoType, gender, options = {}) {
  // 确保已登录
  const token = await ensureLogin()

  // 1. 提交分析任务
  const startResult = await request(API.startAnalysis, {
    method: 'POST',
    data: {
      imageUrl,
      photoType,
      gender,
      age: options.age,
      height: options.height,
      weight: options.weight,
      photoUrl: options.photoUrl || imageUrl
    },
    timeout: 15000
  })

  if (!startResult || startResult.code !== 0 || !startResult.data || !startResult.data.taskId) {
    throw new Error(startResult?.message || '提交分析任务失败')
  }

  const taskId = startResult.data.taskId

  // 2. 轮询任务状态
  return pollTaskResult(taskId, options.onProgress, options.isActive)
}

// 轮询任务结果
function pollTaskResult(taskId, onProgress, isActive) {
  return new Promise((resolve, reject) => {
    let networkFailures = 0
    const maxNetworkFailures = 10
    const poll = () => {
      if (isActive && !isActive()) {
        reject(new Error('分析页面已关闭'))
        return
      }
      request(`/api/ai/task/${taskId}`, {
        method: 'GET',
        timeout: 10000
      }).then(data => {
        networkFailures = 0
        if (!data || data.code !== 0) {
          reject(new Error((data && data.message) || '查询任务状态失败'))
          return
        }

        const task = data.data
        // 回调进度
        if (onProgress && task.progress !== undefined) {
          try { onProgress(task.progress, task.step) } catch (e) {}
        }

        if (task.status === 'done') {
          resolve({ code: 0, data: task.result })
        } else if (task.status === 'failed') {
          reject(new Error(task.error || '分析失败'))
        } else {
          // 继续轮询，3秒后重试
          setTimeout(poll, 3000)
        }
      }).catch(err => {
        // 404 表示服务重启后任务已丢失，继续轮询只会制造无限报错。
        if (err && err.statusCode >= 400 && err.statusCode < 500) {
          reject(new Error(err.message || `分析任务不存在（HTTP ${err.statusCode}）`))
          return
        }
        // 本地后端重启期间可能短暂连接失败，允许有限次重试。
        networkFailures += 1
        if (networkFailures > maxNetworkFailures) {
          reject(new Error('本地后端连接失败，请确认 server 服务正在运行后重新分析'))
          return
        }
        setTimeout(poll, 3000)
      })
    }
    // 首次延迟2秒再开始轮询（给任务启动时间）
    setTimeout(poll, 2000)
  })
}

module.exports = {
  CONFIG: currentConfig,
  isLocalMode,
  API,
  request,
  uploadImage,
  saveLocalPhoto,
  wxLogin,
  ensureLogin,
  runDiagnosis,
  pollConsultTask,
  checkServerReachable,
  markServerUnreachable
}
