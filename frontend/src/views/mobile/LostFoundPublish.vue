<script setup lang="ts">
/**
 * @file 失物招领发布页（成员D）
 * @description 表单：类型/分类/标题/描述/地点/联系方式/昵称 + 提交
 *              图片上传：占位（后端上传接口待后续开发，当前 image_url 留空）
 * @author 第八组（成员D）
 * @date 2026-10-27
 *
 * ============================== 答辩速记（调用链） ==============================
 * 进入页面 onMounted()：未登录 → showToast + router.replace('/login?redirect=/lost-found/publish')
 *   目的：发布记录要有归属用户，避免产生 user_id=null 的匿名记录。
 * 点击提交 → van-form @submit 触发 onSubmit()
 *   → validate() 必填校验（标题/描述/地点/联系方式）
 *   → createLostFound({ ...form, user_id: currentUserId() || undefined })（api/index.ts L62）
 *   → POST /api/v1/lost-found（axios 自动带 Authorization）→ 后端 routes/lostFound.ts POST '/'
 *   → 后端插入时 user_id 只取 req.user.uid，前端传的 user_id 只是兼容字段，不会被信任
 *   → 成功后 toast + 800ms 后 router.back() 回列表。
 *
 * 答辩易错点：
 * - 图片只做本地 FileReader 预览并提示“图片上传接口待后端实现”，没有调用上传接口。
 * - 后端 POST '/' 没挂 requireAuth（允许游客发布），但本页会先引导登录。
 * - 校验以服务端为准：后端还会再校验 title 非空、type 只能 lost/found。
 */
import { reactive, ref, onMounted, onBeforeUnmount } from 'vue';
import { useRouter } from 'vue-router';
import { showToast, showLoadingToast, closeToast } from 'vant';
import { createLostFound, type LostFoundCreateInput } from '../../api';
import { useUserStore } from '../../stores/user';

const router = useRouter();
const userStore = useUserStore();

/** 有历史才后退，否则回失物招领列表 */
function goBack(): void {
  if (window.history.length > 1) router.back();
  else router.replace('/lost-found');
}

const form = reactive<LostFoundCreateInput>({
  type: 'found',
  category: 'other',
  title: '',
  description: '',
  location: '',
  contact: '',
  publisher_name: '',
  image_url: '',
});

/** 当前登录用户标识（真实归属以服务端登录态为准，这里仅随表单兼容传递） */
function currentUserId(): string {
  return userStore.userInfo?.id ?? '';
}

const categoryPickerColumns = [
  { text: '证件', value: 'card' },
  { text: '电子设备', value: 'electronics' },
  { text: '钱包', value: 'wallet' },
  { text: '行李', value: 'bag' },
  { text: '其他', value: 'other' },
];

/** 分类下拉展开状态（替代整屏 van-picker 弹层） */
const showCategoryMenu = ref(false);
const submitting = ref(false);

function toggleCategoryMenu() {
  showCategoryMenu.value = !showCategoryMenu.value;
}

function pickCategory(value: string) {
  form.category = value;
  showCategoryMenu.value = false;
}

function closeCategoryOnOutside(e: MouseEvent) {
  if (!(e.target as HTMLElement).closest('.category-field')) showCategoryMenu.value = false;
}

onMounted(() => {
  document.addEventListener('click', closeCategoryOnOutside);
  // 发布记录归属登录用户，未登录时先去登录，避免产生无主的匿名记录
  if (!userStore.isLoggedIn) {
    showToast('请先登录后发布');
    router.replace({ path: '/login', query: { redirect: '/lost-found/publish' } });
  }
});
onBeforeUnmount(() => document.removeEventListener('click', closeCategoryOnOutside));

const categoryLabel = () =>
  categoryPickerColumns.find((c) => c.value === form.category)?.text || '其他';

// 图片选择（仅前端占位，后端上传接口待后续开发）
const imagePreview = ref<string>('');
function onChooseImage(evt: Event) {
  const file = (evt.target as HTMLInputElement).files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    imagePreview.value = (e.target as FileReader).result as string;
  };
  reader.readAsDataURL(file);
  showToast('图片上传接口待后端实现，暂仅预览');
}

function validate(): string | null {
  if (!form.title.trim()) return '请填写标题';
  if (!form.description?.trim()) return '请填写描述';
  if (!form.location?.trim()) return '请填写地点';
  if (!form.contact?.trim()) return '请填写联系方式';
  return null;
}

async function onSubmit() {
  const err = validate();
  if (err) {
    showToast(err);
    return;
  }
  submitting.value = true;
  showLoadingToast({ message: '提交中...', forbidClick: true });
  try {
    await createLostFound({
      ...form,
      title: form.title.trim(),
      description: form.description?.trim(),
      // 记录发布人标识，供「我的发布」按用户过滤
      user_id: currentUserId() || undefined,
    });
    closeToast();
    showToast('发布成功');
    setTimeout(() => {
      router.back();
    }, 800);
  } catch (e: unknown) {
    closeToast();
    const msg = e instanceof Error ? e.message : '发布失败';
    showToast(msg);
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div class="publish-page">
    <header class="page-head">
      <button class="back-link" type="button" @click="goBack">‹ 返回列表</button>
      <p class="page-kicker">PUBLISH</p>
      <h1>发布失物招领</h1>
      <p class="page-sub">写清物品特征与联系方式，方便失主或拾获者联系你</p>
    </header>

    <div class="form-card">
      <van-form @submit="onSubmit">
      <!-- 类型 -->
      <van-cell-group inset>
        <van-field label="类型" required>
          <template #input>
            <van-radio-group v-model="form.type" direction="horizontal">
              <van-radio name="lost">遗失启事</van-radio>
              <van-radio name="found">招领启事</van-radio>
            </van-radio-group>
          </template>
        </van-field>

        <div class="category-field">
          <van-field
            label="分类"
            :model-value="categoryLabel()"
            readonly
            required
            is-link
            @click="toggleCategoryMenu"
          />
          <div v-if="showCategoryMenu" class="category-panel">
            <button
              v-for="c in categoryPickerColumns"
              :key="c.value"
              type="button"
              class="category-option"
              :class="{ 'category-option--active': form.category === c.value }"
              @click="pickCategory(c.value)"
            >
              {{ c.text }}
              <van-icon v-if="form.category === c.value" name="success" />
            </button>
          </div>
        </div>

        <van-field
          v-model="form.title"
          label="标题"
          placeholder="例如：在苏堤捡到一张校园卡"
          required
          maxlength="64"
          show-word-limit
        />

        <van-field
          v-model="form.description"
          label="详细描述"
          type="textarea"
          placeholder="物品/遗失物的特征、详细情况"
          rows="3"
          autosize
          required
          maxlength="500"
          show-word-limit
        />

        <van-field
          v-model="form.location"
          label="地点"
          placeholder="在什么位置丢失/拾取"
          required
        />

        <van-field
          v-model="form.contact"
          label="联系方式"
          placeholder="手机号 / 微信 / 邮箱"
          required
        />

        <van-field v-model="form.publisher_name" label="昵称" placeholder="您的昵称（可选）" />

        <!-- 图片（占位） -->
        <van-cell title="图片（可选）">
          <template #value>
            <label class="image-upload" for="file-input">
              <van-image v-if="imagePreview" width="80" height="80" :src="imagePreview" fit="cover" />
              <van-icon v-else name="plus" class="add-icon" />
              <input
                id="file-input"
                type="file"
                accept="image/*"
                hidden
                @change="onChooseImage"
              />
            </label>
          </template>
        </van-cell>
      </van-cell-group>

      <!-- 提交 -->
      <div class="submit-wrap">
        <van-button round block type="primary" native-type="submit" :loading="submitting">
          立即发布
        </van-button>
      </div>
      </van-form>
    </div>
  </div>
</template>

<style scoped>
.publish-page {
  max-width: 760px;
  margin: 0 auto;
  padding: 0 12px 24px;
}

.page-head {
  margin-bottom: 18px;
}
.back-link {
  display: inline-flex;
  align-items: center;
  margin-bottom: 10px;
  padding: 4px 12px 4px 4px;
  border: none;
  background: none;
  color: var(--color-text-2);
  font-size: 13px;
  cursor: pointer;
}
.back-link:hover {
  color: var(--color-primary);
}
.page-kicker {
  margin: 0 0 6px;
  font-size: 10px;
  letter-spacing: 2.2px;
  color: var(--color-text-3);
}
.page-head h1 {
  margin: 0 0 4px;
  font-family: var(--font-serif);
  font-size: 22px;
  font-weight: 600;
  color: var(--color-text);
}
.page-sub {
  margin: 0;
  font-size: 13px;
  color: var(--color-text-2);
}

.form-card {
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  padding: 6px 0 20px;
  overflow: hidden;
}
.form-card :deep(.van-cell-group--inset) {
  margin: 0;
}

.image-upload {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 80px;
  height: 80px;
  border: 1px dashed var(--color-border);
  border-radius: var(--radius-sm);
  cursor: pointer;
  background: var(--color-bg);
}

/* 分类下拉：锚定在字段下方的小面板，替代整屏底部 picker 弹层 */
.category-field {
  position: relative;
}
.category-panel {
  position: absolute;
  top: calc(100% - 4px);
  right: 16px;
  z-index: 30;
  width: 200px;
  padding: 6px;
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  box-shadow: 0 8px 24px rgba(48, 58, 53, 0.14);
}
.category-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 9px 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--color-text-2);
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  transition: background 0.12s, color 0.12s;
}
.category-option:hover {
  background: var(--color-bg);
  color: var(--color-text);
}
.category-option--active {
  color: var(--color-primary);
  font-weight: 600;
}
.image-upload .add-icon {
  font-size: 28px;
  color: var(--color-text-3);
}

.submit-wrap {
  margin-top: 24px;
  padding: 0 16px;
}

@media (min-width: 960px) {
  .publish-page {
    padding: 0 0 24px;
  }
  .page-head h1 {
    font-size: 28px;
  }
  .form-card {
    padding: 10px 8px 24px;
  }
}
</style>
