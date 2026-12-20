import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'
import Components from 'unplugin-vue-components/vite'
import AutoImport from 'unplugin-auto-import/vite'
import { VantResolver } from '@vant/auto-import-resolver'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    vue(),
    // Vant 组件按需自动导入
    Components({
      resolvers: [VantResolver()],
    }),
    // API 自动导入（ref, reactive, onMounted 等 Vue API）
    AutoImport({
      imports: ['vue', 'vue-router', 'pinia'],
      dts: 'src/auto-imports.d.ts',
    }),
  ],
  server: {
    host: '0.0.0.0',
    port: 5173,
    // 【性能优化】启动后预热首屏关键模块的转换缓存，降低请求瀑布中每一跳的延迟
    warmup: {
      clientFiles: [
        './src/main.ts',
        './src/bootstrap.ts',
        './src/router/index.ts',
        './src/layouts/MobileLayout.vue',
        './src/views/mobile/HomePage.vue',
      ],
    },
    proxy: {
      '/api': {
        target: 'http://localhost:8000',
        changeOrigin: true,
      },
      '/socket.io': {
        target: 'http://localhost:8000',
        ws: true,
        changeOrigin: true,
      },
      // 后端上传的静态资源（商品图、首页 banner）
      '/uploads': {
        target: 'http://localhost:8000',
        changeOrigin: true,
      },
      // SSO 模拟平台：独立 HTML 登录页 + 302 票据回调
      '/sso-platform': {
        target: 'http://localhost:8000',
        changeOrigin: true,
      },
    },
  },

  // 生产预览（npm run preview）：.env.production 中 API 走同源相对路径，
  // 本地预览没有 Nginx 转发，这里补上代理，行为与线上一致
  preview: {
    host: '0.0.0.0',
    port: 4173,
    proxy: {
      '/api': {
        target: 'http://localhost:8000',
        changeOrigin: true,
      },
      '/socket.io': {
        target: 'http://localhost:8000',
        ws: true,
        changeOrigin: true,
      },
      '/uploads': {
        target: 'http://localhost:8000',
        changeOrigin: true,
      },
      '/sso-platform': {
        target: 'http://localhost:8000',
        changeOrigin: true,
      },
    },
  },

  build: {
    // 【性能优化】按库手动分包：体积大且更新频率低的依赖单独成块，命中浏览器长效缓存
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return;
          if (id.includes('echarts') || id.includes('zrender')) return 'vendor-echarts';
          if (id.includes('pixi')) return 'vendor-pixi';
          if (id.includes('vant') || id.includes('@vant')) return 'vendor-vant';
          if (id.includes('socket.io') || id.includes('engine.io')) return 'vendor-socket';
          return 'vendor';
        },
      },
    },
  },
})
