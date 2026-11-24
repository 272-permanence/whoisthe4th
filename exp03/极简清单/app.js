App({
  onLaunch() {
    // 首次启动时初始化本地缓存，保证首页读取时不出现空值
    if (!wx.getStorageSync('todoList')) {
      wx.setStorageSync('todoList', [])
    }
    if (!wx.getStorageSync('doneList')) {
      wx.setStorageSync('doneList', [])
    }
  }
})
