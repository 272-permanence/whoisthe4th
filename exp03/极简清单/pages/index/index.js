Page({
  data: {
    todoList: [],
    doneList: []
  },

  // 每次显示页面时都从本地缓存读取，保证从录入页返回后列表及时刷新
  onShow() {
    this.loadData()
  },

  loadData() {
    const todoList = wx.getStorageSync('todoList') || []
    const doneList = wx.getStorageSync('doneList') || []
    this.setData({ todoList, doneList })
  },

  // 勾选待办：移入已完成；点击已完成：撤销回待办
  onToggle(e) {
    const { index, type } = e.currentTarget.dataset
    const todoList = this.data.todoList.slice()
    const doneList = this.data.doneList.slice()

    if (type === 'todo') {
      const item = todoList.splice(index, 1)[0]
      item.done = true
      doneList.push(item)
    } else {
      const item = doneList.splice(index, 1)[0]
      item.done = false
      todoList.push(item)
    }

    this.save('todoList', todoList)
    this.save('doneList', doneList)
    this.setData({ todoList, doneList })
  },

  // 长按事项，确认后删除
  onLongPress(e) {
    const { index, type } = e.currentTarget.dataset
    wx.showModal({
      content: '您确认要删除吗？',
      confirmText: '确定',
      cancelText: '取消',
      confirmColor: '#4C3F9F',
      success: (res) => {
        if (!res.confirm) {
          return
        }
        if (type === 'todo') {
          const todoList = this.data.todoList.slice()
          todoList.splice(index, 1)
          this.save('todoList', todoList)
          this.setData({ todoList })
        } else {
          const doneList = this.data.doneList.slice()
          doneList.splice(index, 1)
          this.save('doneList', doneList)
          this.setData({ doneList })
        }
      }
    })
  },

  // 列表有数据时写入缓存，列表为空时删除对应的缓存键，避免残留空数组
  save(key, list) {
    if (list.length > 0) {
      wx.setStorageSync(key, list)
    } else {
      wx.removeStorageSync(key)
    }
  },

  onAdd() {
    wx.navigateTo({
      url: '/pages/add/add'
    })
  }
})
