// 本地开发接口：接收小程序图片并返回 data URL。
// 仅用于本机调试，生产环境仍使用 /api/oss/token + 阿里云 OSS。
const express = require('express')
const multer = require('multer')

const router = express.Router()
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }
})

router.post('/upload', upload.single('file'), (req, res) => {
  if (!req.file || !req.file.buffer?.length) {
    return res.status(400).json({ code: -1, message: '未收到图片文件' })
  }

  const mime = /^image\/(jpeg|jpg|png|webp)$/.test(req.file.mimetype)
    ? req.file.mimetype
    : 'image/jpeg'
  const imageUrl = `data:${mime};base64,${req.file.buffer.toString('base64')}`
  res.json({ code: 0, data: { imageUrl } })
})

module.exports = router
