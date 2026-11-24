Page({
  data: {
    content: ''
  },

  onInput(e) {
    this.setData({
      content: e.detail.value
    })
  },

  onSave() {
    const content = this.data.content.trim()
    if (!content) {
      wx.showToast({
        title: '请输入事项内容',
        icon: 'none'
      })
      return
    }

    // 读取原有待办数据，追加新事项后整体写回本地缓存
    const todoList = wx.getStorageSync('todoList') || []
    todoList.push({
      id: Date.now(),
      content,
      done: false
    })
    wx.setStorageSync('todoList', todoList)

    // 获取缓存信息，确认数据已写入
    const info = wx.getStorageInfoSync()
    console.log('当前缓存键：', info.keys, '占用空间：' + info.currentSize + 'KB')

    wx.showToast({
      title: '添加成功',
      icon: 'success',
      duration: 600
    })
    wx.navigateBack()
  }
})
