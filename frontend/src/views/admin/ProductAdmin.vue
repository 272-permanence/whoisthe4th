<!--
  @file 商品管理后台
  @author 第八组（成员C）
  @date 2026-11-03
-->
<script setup lang="ts">
import { ref, onMounted, computed } from 'vue';
import { useRouter } from 'vue-router';
import {
  listProductsApi,
  createProductApi,
  updateProductApi,
  deleteProductApi,
  type Product
} from '../../api/product';
import {
  listSeckillsApi,
  createSeckillApi,
  updateSeckillApi,
  deleteSeckillApi,
  type Seckill,
  type SeckillState
} from '../../api/seckill';

const router = useRouter();

const products = ref<Product[]>([]);
const loading = ref(false);
const errorMsg = ref('');
const showForm = ref(false);
const editing = ref<Product | null>(null);

/** 商品列表搜索关键词（本地过滤名称 / 描述 / 分类） */
const keyword = ref('');
const filteredProducts = computed(() => {
  const kw = keyword.value.trim().toLowerCase();
  if (!kw) return products.value;
  return products.value.filter((p) =>
    [p.name, p.description ?? '', p.category ?? ''].some((text) => text.toLowerCase().includes(kw))
  );
});

const token = computed(() => localStorage.getItem('auth_token') ?? localStorage.getItem('token') ?? '');

const form = ref({
  name: '',
  description: '',
  price: 0,
  stock: 0,
  category: '',
  imageUrl: ''
});

/** 规范分类（与 sql/06_product_mysql_seed.sql 一致），避免自由输入产生近似分类 */
const CATEGORY_OPTIONS = ['特产', '纪念品', '日用品', '食品', '文创'];
const categoryOptions = computed(() => {
  const cur = form.value.category;
  // 编辑旧数据时保留其自定义分类，防止下拉框显示为空
  return cur && !CATEGORY_OPTIONS.includes(cur) ? [cur, ...CATEGORY_OPTIONS] : CATEGORY_OPTIONS;
});

async function loadProducts() {
  loading.value = true;
  errorMsg.value = '';
  try {
    products.value = await listProductsApi();
  } catch (err) {
    errorMsg.value = (err as Error).message;
  } finally {
    loading.value = false;
  }
}

function openCreate() {
  editing.value = null;
  form.value = { name: '', description: '', price: 0, stock: 0, category: '', imageUrl: '' };
  showForm.value = true;
}

function openEdit(p: Product) {
  editing.value = p;
  form.value = {
    name: p.name,
    description: p.description ?? '',
    price: p.price,
    stock: p.stock,
    category: p.category ?? '',
    imageUrl: p.image_url ?? ''
  };
  showForm.value = true;
}

async function submitForm() {
  if (!form.value.name || form.value.price < 0 || form.value.stock < 0) {
    alert('请检查必填项（名称、价格、库存）');
    return;
  }
  try {
    if (editing.value) {
      await updateProductApi(token.value, editing.value.id, {
        name: form.value.name,
        description: form.value.description,
        price: form.value.price,
        stock: form.value.stock,
        category: form.value.category,
        imageUrl: form.value.imageUrl
      });
    } else {
      await createProductApi(token.value, {
        name: form.value.name,
        description: form.value.description,
        price: form.value.price,
        stock: form.value.stock,
        category: form.value.category,
        imageUrl: form.value.imageUrl
      });
    }
    showForm.value = false;
    await loadProducts();
  } catch (err) {
    alert((err as Error).message);
  }
}

async function removeProduct(id: number) {
  if (!confirm('确定删除这个商品吗？')) return;
  try {
    await deleteProductApi(token.value, id);
    await loadProducts();
  } catch (err) {
    alert((err as Error).message);
  }
}

function logout() {
  localStorage.removeItem('auth_token');
  localStorage.removeItem('auth_user');
  router.replace('/login');
}

/* ===================== 秒杀活动 ===================== */

const seckills = ref<Seckill[]>([]);
const seckillLoading = ref(false);
const showSeckillForm = ref(false);
const editingSeckill = ref<Seckill | null>(null);
/** 新增秒杀时商品来源：复用现有商品 / 现场新建商品 */
const productSource = ref<'existing' | 'new'>('existing');

const seckillForm = ref({
  productId: 0,
  seckillPrice: 0,
  startTime: '',
  endTime: '',
  limitPerUser: 1,
  quota: 0,
  // 现场新建商品时使用
  newName: '',
  newDescription: '',
  newPrice: 0,
  newStock: 0,
  newCategory: '',
  newImageUrl: ''
});

const SECKILL_STATE_LABEL: Record<SeckillState, string> = {
  ongoing: '进行中',
  upcoming: '未开始',
  ended: '已结束',
  disabled: '已停用'
};

/** datetime-local 控件需要的 'YYYY-MM-DDTHH:mm' */
function toLocalInput(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 后端返回的 'YYYY-MM-DD HH:mm:ss' → 展示用 'MM-DD HH:mm' */
function shortTime(value: string): string {
  return value ? value.slice(5, 16) : '-';
}

/** 表单当前对应的商品原价（用于实时算折扣、校验秒杀价） */
const seckillOriginalPrice = computed(() => {
  if (editingSeckill.value) return editingSeckill.value.originalPrice;
  if (productSource.value === 'new') return Number(seckillForm.value.newPrice) || 0;
  const picked = products.value.find((p) => p.id === seckillForm.value.productId);
  return picked ? picked.price : 0;
});

/** 实时折扣预览，如「8.5 折」 */
const seckillDiscountPreview = computed(() => {
  const original = seckillOriginalPrice.value;
  const price = Number(seckillForm.value.seckillPrice) || 0;
  if (!(original > 0) || !(price > 0) || price >= original) return '';
  const discount = Math.round((price / original) * 100) / 10;
  return `${discount.toFixed(1).replace(/\.0$/, '')} 折`;
});

async function loadSeckills() {
  seckillLoading.value = true;
  try {
    seckills.value = await listSeckillsApi();
  } catch (err) {
    errorMsg.value = (err as Error).message;
  } finally {
    seckillLoading.value = false;
  }
}

function openSeckillCreate() {
  editingSeckill.value = null;
  productSource.value = 'existing';
  const now = new Date();
  const end = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  seckillForm.value = {
    productId: products.value[0]?.id ?? 0,
    seckillPrice: 0,
    startTime: toLocalInput(now),
    endTime: toLocalInput(end),
    limitPerUser: 1,
    quota: 0,
    newName: '',
    newDescription: '',
    newPrice: 0,
    newStock: 0,
    newCategory: '',
    newImageUrl: ''
  };
  showSeckillForm.value = true;
}

function openSeckillEdit(s: Seckill) {
  editingSeckill.value = s;
  productSource.value = 'existing';
  seckillForm.value = {
    productId: s.productId,
    seckillPrice: s.seckillPrice,
    startTime: s.startTime.replace(' ', 'T').slice(0, 16),
    endTime: s.endTime.replace(' ', 'T').slice(0, 16),
    limitPerUser: s.limitPerUser,
    quota: s.quota,
    newName: '',
    newDescription: '',
    newPrice: 0,
    newStock: 0,
    newCategory: '',
    newImageUrl: ''
  };
  showSeckillForm.value = true;
}

async function submitSeckill() {
  const f = seckillForm.value;
  if (!f.startTime || !f.endTime) {
    alert('请设置秒杀开始与结束时间');
    return;
  }
  if (new Date(f.endTime).getTime() <= new Date(f.startTime).getTime()) {
    alert('结束时间必须晚于开始时间');
    return;
  }
  if (!(Number(f.seckillPrice) > 0)) {
    alert('请填写秒杀价');
    return;
  }
  if (Number(f.seckillPrice) >= seckillOriginalPrice.value) {
    alert('秒杀价必须低于商品原价');
    return;
  }
  if (Number(f.limitPerUser) < 1) {
    alert('每人限购至少 1 件');
    return;
  }

  try {
    if (editingSeckill.value) {
      await updateSeckillApi(editingSeckill.value.id, {
        seckillPrice: Number(f.seckillPrice),
        startTime: f.startTime,
        endTime: f.endTime,
        limitPerUser: Number(f.limitPerUser),
        quota: Number(f.quota)
      });
    } else {
      let productId = Number(f.productId);
      // 现场新建商品：先建商品，再挂秒杀
      if (productSource.value === 'new') {
        if (!f.newName.trim()) {
          alert('请填写新商品名称');
          return;
        }
        if (!(Number(f.newPrice) > 0) || Number(f.newStock) < 0) {
          alert('请填写新商品的价格与库存');
          return;
        }
        productId = await createProductApi(token.value, {
          name: f.newName.trim(),
          description: f.newDescription,
          price: Number(f.newPrice),
          stock: Number(f.newStock),
          category: f.newCategory,
          imageUrl: f.newImageUrl
        });
        await loadProducts();
      }
      if (!productId) {
        alert('请选择要秒杀的商品');
        return;
      }
      await createSeckillApi({
        productId,
        seckillPrice: Number(f.seckillPrice),
        startTime: f.startTime,
        endTime: f.endTime,
        limitPerUser: Number(f.limitPerUser),
        quota: Number(f.quota)
      });
    }
    showSeckillForm.value = false;
    await loadSeckills();
  } catch (err) {
    alert((err as Error).message);
  }
}

/** 停用 / 启用（已结束的活动需要改时间后重新启用） */
async function toggleSeckill(s: Seckill) {
  try {
    await updateSeckillApi(s.id, { status: s.state === 'disabled' ? 1 : 0 });
    await loadSeckills();
  } catch (err) {
    alert((err as Error).message);
  }
}

async function removeSeckill(id: number) {
  if (!confirm('确定删除这个秒杀活动吗？删除后前台不再展示。')) return;
  try {
    await deleteSeckillApi(id);
    await loadSeckills();
  } catch (err) {
    alert((err as Error).message);
  }
}

onMounted(() => {
  void loadProducts();
  void loadSeckills();
});
</script>

<template>
  <div class="product-admin">
    <header class="admin-header">
      <h1>商品管理后台</h1>
      <button class="logout-btn" @click="logout">退出登录</button>
    </header>

    <div v-if="errorMsg" class="error-bar">{{ errorMsg }}</div>

    <div class="toolbar">
      <button class="primary-btn" @click="openCreate">+ 新增商品</button>
      <button class="seckill-btn" @click="openSeckillCreate">+ 新增秒杀</button>
    </div>

    <!-- 秒杀活动：设置后展示在用户端「特色商品」顶部 -->
    <section class="seckill-block">
      <header class="seckill-block__head">
        <h2>秒杀活动</h2>
        <span class="seckill-block__tip">生效中的活动会出现在用户端「特色商品」顶部</span>
      </header>

      <div v-if="seckillLoading" class="loading">加载中...</div>
      <table v-else-if="seckills.length" class="product-table seckill-table">
        <thead>
          <tr>
            <th>商品</th>
            <th>原价</th>
            <th>秒杀价</th>
            <th>折扣</th>
            <th>活动时间</th>
            <th>限购</th>
            <th>名额</th>
            <th>状态</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="s in seckills" :key="s.id">
            <td>
              <div class="name">{{ s.productName }}</div>
              <div class="desc">#{{ s.productId }}</div>
            </td>
            <td class="origin-price">¥{{ s.originalPrice.toFixed(2) }}</td>
            <td class="seckill-price">¥{{ s.seckillPrice.toFixed(2) }}</td>
            <td>{{ s.discountText || '-' }}</td>
            <td class="time-cell">
              {{ shortTime(s.startTime) }} ~ {{ shortTime(s.endTime) }}
            </td>
            <td>{{ s.limitPerUser }} 件/人</td>
            <td>{{ s.quota > 0 ? `${s.sold} / ${s.quota}` : '不限' }}</td>
            <td>
              <span class="state-tag" :class="`state-tag--${s.state}`">
                {{ SECKILL_STATE_LABEL[s.state] }}
              </span>
            </td>
            <td class="action-cell">
              <button class="link-btn" @click="openSeckillEdit(s)">编辑</button>
              <button class="link-btn" @click="toggleSeckill(s)">
                {{ s.state === 'disabled' ? '启用' : '停用' }}
              </button>
              <button class="link-btn danger" @click="removeSeckill(s.id)">删除</button>
            </td>
          </tr>
        </tbody>
      </table>
      <div v-else class="empty">暂无秒杀活动，点击上方「新增秒杀」设置一场限时折扣。</div>
    </section>

    <div class="list-head">
      <h2>商品列表<span class="list-count">共 {{ filteredProducts.length }} / {{ products.length }} 件</span></h2>
      <div class="search-box">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-3.5-3.5" stroke-linecap="round" />
        </svg>
        <input
          v-model="keyword"
          type="search"
          placeholder="搜索商品名称、描述或分类"
          aria-label="搜索商品"
        />
        <button v-if="keyword" class="clear-btn" type="button" @click="keyword = ''">清除</button>
      </div>
    </div>

    <div v-if="loading" class="loading">加载中...</div>

    <table v-else-if="filteredProducts.length" class="product-table">
      <thead>
        <tr>
          <th>ID</th>
          <th>名称</th>
          <th>分类</th>
          <th>价格</th>
          <th>库存</th>
          <th>操作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="p in filteredProducts" :key="p.id">
          <td>{{ p.id }}</td>
          <td>
            <div class="name">{{ p.name }}</div>
            <div v-if="p.description" class="desc">{{ p.description }}</div>
          </td>
          <td>{{ p.category ?? '-' }}</td>
          <td>¥{{ p.price.toFixed(2) }}</td>
          <td :class="{ low: p.stock < 10 }">{{ p.stock }}</td>
          <td>
            <button class="link-btn" @click="openEdit(p)">编辑</button>
            <button class="link-btn danger" @click="removeProduct(p.id)">删除</button>
          </td>
        </tr>
      </tbody>
    </table>

    <div v-else-if="keyword.trim()" class="empty">没有找到匹配「{{ keyword.trim() }}」的商品，换个关键词试试。</div>
    <div v-else class="empty">暂无商品，点击上方「新增商品」创建第一个。</div>

    <!-- 表单弹层 -->
    <div v-if="showForm" class="modal-mask" @click.self="showForm = false">
      <div class="modal">
        <h3>{{ editing ? '编辑商品' : '新增商品' }}</h3>
        <div class="form-row">
          <label>名称 *</label>
          <input v-model="form.name" type="text" />
        </div>
        <div class="form-row">
          <label>描述</label>
          <textarea v-model="form.description" rows="3"></textarea>
        </div>
        <div class="form-grid">
          <div class="form-row">
            <label>价格 *</label>
            <input v-model.number="form.price" type="number" min="0" step="0.01" />
          </div>
          <div class="form-row">
            <label>库存 *</label>
            <input v-model.number="form.stock" type="number" min="0" step="1" />
          </div>
        </div>
        <div class="form-row">
          <label>分类</label>
          <select v-model="form.category">
            <option value="">未分类</option>
            <option v-for="c in categoryOptions" :key="c" :value="c">{{ c }}</option>
          </select>
        </div>
        <div class="form-row">
          <label>图片 URL</label>
          <input v-model="form.imageUrl" type="text" />
        </div>

        <div class="modal-actions">
          <button class="secondary-btn" @click="showForm = false">取消</button>
          <button class="primary-btn" @click="submitForm">
            {{ editing ? '保存' : '创建' }}
          </button>
        </div>
      </div>
    </div>

    <!-- 秒杀表单弹层 -->
    <div v-if="showSeckillForm" class="modal-mask" @click.self="showSeckillForm = false">
      <div class="modal">
        <h3>{{ editingSeckill ? '编辑秒杀活动' : '新增秒杀活动' }}</h3>

        <!-- 新增时才允许：选择现有商品 / 现场新建商品 -->
        <template v-if="!editingSeckill">
          <div class="form-row">
            <label>商品来源</label>
            <div class="source-switch">
              <button
                type="button"
                :class="{ active: productSource === 'existing' }"
                @click="productSource = 'existing'"
              >
                选择现有商品
              </button>
              <button
                type="button"
                :class="{ active: productSource === 'new' }"
                @click="productSource = 'new'"
              >
                新建商品
              </button>
            </div>
          </div>

          <div v-if="productSource === 'existing'" class="form-row">
            <label>选择商品 *</label>
            <select v-model.number="seckillForm.productId">
              <option v-for="p in products" :key="p.id" :value="p.id">
                {{ p.name }}（¥{{ p.price.toFixed(2) }}）
              </option>
            </select>
          </div>

          <template v-else>
            <div class="form-row">
              <label>商品名称 *</label>
              <input v-model="seckillForm.newName" type="text" placeholder="如：西湖龙井茶糕礼盒" />
            </div>
            <div class="form-row">
              <label>商品描述</label>
              <textarea v-model="seckillForm.newDescription" rows="2"></textarea>
            </div>
            <div class="form-grid">
              <div class="form-row">
                <label>原价 *</label>
                <input v-model.number="seckillForm.newPrice" type="number" min="0" step="0.01" />
              </div>
              <div class="form-row">
                <label>库存 *</label>
                <input v-model.number="seckillForm.newStock" type="number" min="0" step="1" />
              </div>
            </div>
            <div class="form-row">
              <label>分类</label>
              <select v-model="seckillForm.newCategory">
                <option value="">未分类</option>
                <option v-for="c in CATEGORY_OPTIONS" :key="c" :value="c">{{ c }}</option>
              </select>
            </div>
            <div class="form-row">
              <label>图片 URL</label>
              <input v-model="seckillForm.newImageUrl" type="text" />
            </div>
          </template>
        </template>

        <div class="form-row">
          <label>秒杀价 *（原价 ¥{{ seckillOriginalPrice.toFixed(2) }}）</label>
          <input v-model.number="seckillForm.seckillPrice" type="number" min="0" step="0.01" />
          <p v-if="seckillDiscountPreview" class="discount-preview">
            折后相当于 {{ seckillDiscountPreview }}
          </p>
        </div>

        <div class="form-grid">
          <div class="form-row">
            <label>开始时间 *</label>
            <input v-model="seckillForm.startTime" type="datetime-local" />
          </div>
          <div class="form-row">
            <label>结束时间 *</label>
            <input v-model="seckillForm.endTime" type="datetime-local" />
          </div>
        </div>

        <div class="form-grid">
          <div class="form-row">
            <label>每人限购（件）</label>
            <input v-model.number="seckillForm.limitPerUser" type="number" min="1" step="1" />
          </div>
          <div class="form-row">
            <label>秒杀名额（件，0 = 不限）</label>
            <input v-model.number="seckillForm.quota" type="number" min="0" step="1" />
          </div>
        </div>

        <div class="modal-actions">
          <button class="secondary-btn" @click="showSeckillForm = false">取消</button>
          <button class="primary-btn" @click="submitSeckill">
            {{ editingSeckill ? '保存' : '创建秒杀' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.product-admin {
  min-height: 100vh;
  background: #f5f7fa;
  padding: 24px;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
}

.admin-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 24px;
}

.admin-header h1 {
  margin: 0;
  color: #333;
}

.logout-btn {
  padding: 8px 16px;
  border: 1px solid #ddd;
  background: #fff;
  border-radius: 6px;
  cursor: pointer;
  color: #666;
}

.logout-btn:hover {
  background: #f5f5f5;
}

.toolbar {
  margin-bottom: 16px;
}

.primary-btn {
  padding: 10px 20px;
  background: linear-gradient(135deg, #526F61, #425C50);
  color: #fff;
  border: none;
  border-radius: 6px;
  cursor: pointer;
  font-size: 14px;
}

.primary-btn:hover {
  opacity: 0.9;
}

.secondary-btn {
  padding: 10px 20px;
  background: #fff;
  border: 1px solid #ddd;
  border-radius: 6px;
  cursor: pointer;
}

.error-bar {
  background: #fdecea;
  color: #e74c3c;
  padding: 10px 14px;
  border-radius: 6px;
  margin-bottom: 12px;
  font-size: 14px;
}

.loading,
.empty {
  text-align: center;
  padding: 40px;
  color: #888;
}

.product-table {
  width: 100%;
  background: #fff;
  border-collapse: collapse;
  border-radius: 8px;
  overflow: hidden;
  box-shadow: 0 2px 12px rgba(0, 0, 0, 0.06);
}

.product-table th,
.product-table td {
  padding: 14px 16px;
  text-align: left;
  border-bottom: 1px solid #f0f0f0;
}

.product-table th {
  background: #fafafa;
  font-weight: 600;
  color: #555;
  font-size: 13px;
}

.product-table tr:hover {
  background: #fafbff;
}

.name {
  font-weight: 500;
  color: #333;
}

.desc {
  font-size: 12px;
  color: #888;
  margin-top: 4px;
}

td.low {
  color: #e67e22;
  font-weight: 600;
}

.link-btn {
  background: none;
  border: none;
  color: #526F61;
  cursor: pointer;
  padding: 4px 8px;
  font-size: 13px;
}

.link-btn.danger {
  color: #e74c3c;
}

.link-btn:hover {
  text-decoration: underline;
}

/* 弹层 */
.modal-mask {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.4);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 100;
}

.modal {
  background: #fff;
  border-radius: 12px;
  padding: 28px;
  width: 480px;
  max-height: 90vh;
  overflow-y: auto;
}

.modal h3 {
  margin: 0 0 20px;
  color: #333;
}

.form-row {
  margin-bottom: 14px;
}

.form-row label {
  display: block;
  font-size: 13px;
  color: #555;
  margin-bottom: 6px;
}

.form-row input,
.form-row textarea,
.form-row select {
  width: 100%;
  box-sizing: border-box;
  padding: 10px 12px;
  border: 1px solid #ddd;
  border-radius: 6px;
  font-size: 14px;
  outline: none;
  font-family: inherit;
}

.form-row input:focus,
.form-row textarea:focus,
.form-row select:focus {
  border-color: #526F61;
}

.form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}

.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
  margin-top: 20px;
}

/* ============ 秒杀活动 ============ */
.toolbar {
  display: flex;
  gap: 12px;
}

.seckill-btn {
  padding: 10px 20px;
  background: #fff;
  color: #A8453D;
  border: 1px solid #E4B4AE;
  border-radius: 6px;
  cursor: pointer;
  font-size: 14px;
}

.seckill-btn:hover {
  background: #FDF3F2;
}

.seckill-block {
  margin-bottom: 24px;
}

.seckill-block__head {
  display: flex;
  align-items: baseline;
  gap: 12px;
  margin-bottom: 12px;
}

.seckill-block__head h2 {
  margin: 0;
  font-size: 17px;
  color: #333;
}

.seckill-block__tip {
  font-size: 12px;
  color: #999;
}

.seckill-table {
  font-size: 13px;
}

.origin-price {
  color: #999;
  text-decoration: line-through;
}

.seckill-price {
  color: #A8453D;
  font-weight: 700;
}

.time-cell,
.action-cell {
  white-space: nowrap;
}

.state-tag {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 10px;
  font-size: 12px;
  line-height: 18px;
}

.state-tag--ongoing {
  background: #EAF5EE;
  color: #2F7D4F;
}

.state-tag--upcoming {
  background: #FFF6E6;
  color: #B47B1E;
}

.state-tag--ended {
  background: #F2F2F2;
  color: #888;
}

.state-tag--disabled {
  background: #FDECEA;
  color: #C0392B;
}

.source-switch {
  display: flex;
  gap: 8px;
}

.source-switch button {
  flex: 1;
  padding: 9px 12px;
  border: 1px solid #ddd;
  background: #fff;
  border-radius: 6px;
  cursor: pointer;
  font-size: 13px;
  color: #666;
}

.source-switch button.active {
  border-color: #526F61;
  background: #F1F5F2;
  color: #3F564B;
  font-weight: 600;
}

.discount-preview {
  margin: 6px 0 0;
  font-size: 12px;
  color: #A8453D;
}

/* ============ 商品列表标题 + 搜索框 ============ */
.list-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}

.list-head h2 {
  margin: 0;
  font-size: 17px;
  color: #333;
}

.list-count {
  margin-left: 10px;
  font-size: 12px;
  font-weight: 400;
  color: #999;
}

.search-box {
  position: relative;
  display: flex;
  align-items: center;
  width: 320px;
  max-width: 100%;
}

.search-box svg {
  position: absolute;
  left: 12px;
  width: 15px;
  height: 15px;
  color: #8a9a90;
  pointer-events: none;
}

.search-box input {
  width: 100%;
  box-sizing: border-box;
  padding: 9px 58px 9px 34px;
  border: 1px solid #d8e0db;
  border-radius: 8px;
  background: #fff;
  color: #333;
  font-size: 13px;
  font-family: inherit;
  outline: none;
  transition: border-color 0.15s, box-shadow 0.15s;
}

.search-box input::-webkit-search-cancel-button {
  display: none;
}

.search-box input::placeholder {
  color: #a5b0a9;
}

.search-box input:focus {
  border-color: #526F61;
  box-shadow: 0 0 0 3px rgba(82, 111, 97, 0.12);
}

.search-box .clear-btn {
  position: absolute;
  right: 8px;
  padding: 2px 6px;
  border: none;
  background: none;
  color: #8a9a90;
  font-size: 12px;
  cursor: pointer;
}

.search-box .clear-btn:hover {
  color: #526F61;
}
</style>

