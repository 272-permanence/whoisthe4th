const fs = require('fs')
const path = require('path')
const vm = require('vm')

const root = 'd:/Trae CN/project/whoisthe4th/exp03/极简清单'
const storage = {}
let lastModal = null
let lastToast = null
let navBack = 0

const wx = {
  getStorageSync: (k) => (k in storage ? JSON.parse(JSON.stringify(storage[k])) : ''),
  setStorageSync: (k, v) => { storage[k] = JSON.parse(JSON.stringify(v)) },
  removeStorageSync: (k) => { delete storage[k] },
  getStorageInfoSync: () => ({ keys: Object.keys(storage), currentSize: 1, limitSize: 10240 }),
  showModal: (opt) => { lastModal = opt; opt.success({ confirm: true, cancel: false }) },
  showToast: (opt) => { lastToast = opt },
  navigateBack: () => { navBack++ },
  navigateTo: () => {}
}

function loadPage(rel) {
  let pageObj = null
  const sandbox = {
    wx,
    Page: (o) => { pageObj = o },
    console,
    Date,
    setTimeout
  }
  const code = fs.readFileSync(path.join(root, rel), 'utf8')
  vm.runInNewContext(code, sandbox)
  pageObj.data = JSON.parse(JSON.stringify(pageObj.data))
  pageObj.setData = function (patch) { Object.assign(this.data, patch) }
  return pageObj
}

// 1. 首页初始为空
const index = loadPage('pages/index/index.js')
index.onShow()
console.log('初始待办:', index.data.todoList.length, '已完成:', index.data.doneList.length)

// 2. 录入页新增两条
const add = loadPage('pages/add/add.js')
add.onInput({ detail: { value: '今天背诵100个单词' } })
add.onSave()
add.onInput({ detail: { value: '晚上6点吃晚饭' } })
add.onSave()
console.log('新增后缓存:', JSON.stringify(storage.todoList.map(i => i.content)))
console.log('导航返回次数:', navBack, '提示:', lastToast && lastToast.title)

// 3. 首页刷新
index.onShow()
console.log('首页待办:', JSON.stringify(index.data.todoList.map(i => i.content)), '已完成:', index.data.doneList.length)

// 4. 勾选第一条 -> 已完成
index.onToggle({ currentTarget: { dataset: { index: 0, type: 'todo' } } })
console.log('勾选后待办:', JSON.stringify(index.data.todoList.map(i => i.content)),
  '已完成:', JSON.stringify(index.data.doneList.map(i => i.content)),
  '缓存已完成:', storage.doneList.length)

// 5. 撤销第一条
index.onToggle({ currentTarget: { dataset: { index: 0, type: 'done' } } })
console.log('撤销后待办:', index.data.todoList.length, '已完成缓存存在:', 'doneList' in storage)

// 6. 长按删除（确认）
index.onLongPress({ currentTarget: { dataset: { index: 1, type: 'todo' } } })
console.log('弹窗内容:', lastModal.content, '| 删除后待办:', JSON.stringify(index.data.todoList.map(i => i.content)))

// 7. 删除全部待办后缓存键被移除
index.onLongPress({ currentTarget: { dataset: { index: 0, type: 'todo' } } })
console.log('全部删除后 todoList 键存在:', 'todoList' in storage, '列表长度:', index.data.todoList.length)

// 8. 空内容校验
add.onInput({ detail: { value: '   ' } })
add.onSave()
console.log('空内容提示:', lastToast.title)
