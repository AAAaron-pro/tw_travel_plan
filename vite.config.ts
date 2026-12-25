import { readdirSync, readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

function normalizeBase(raw?: string): string {
  if (!raw || raw === '/') return '/';
  const trimmed = raw.replace(/^\/+|\/+$/g, '');
  return trimmed ? `/${trimmed}/` : '/';
}

// ODbL 規定公開使用的 OpenStreetMap 衍生資料要讓人拿得到；repo 改私人後就靠這個檔
function osmDownload(): Plugin {
  return {
    name: 'osm-download',
    apply: 'build',
    generateBundle() {
      const dir = 'data/regions/';
      const spots = readdirSync(dir)
        .filter((file) => file.endsWith('.json'))
        .flatMap((file) => JSON.parse(readFileSync(dir + file, 'utf-8')) as { source: string }[])
        .filter((spot) => spot.source === 'osm');
      if (spots.length === 0) this.error('data/regions 找不到 OpenStreetMap 景點，下載檔會是空的');
      this.emitFile({
        type: 'asset',
        fileName: 'osm-spots.json',
        source: JSON.stringify({
          attribution: '© OpenStreetMap contributors',
          license: 'ODbL 1.0 https://opendatacommons.org/licenses/odbl/1-0/',
          spots,
        }),
      });
    },
  };
}

const base = normalizeBase(process.env.VITE_BASE_PATH ?? process.env.BASE_PATH);

export default defineConfig({
  base,
  plugins: [
    react(),
    tailwindcss(),
    osmDownload(),
    VitePWA({
      registerType: 'autoUpdate',
      base,
      scope: base,
      manifest: {
        lang: 'zh-Hant-TW',
        name: '台灣國內與離島旅遊規劃',
        short_name: '台旅規劃',
        description: '台灣本島與離島分帳、身分優惠與海象雨備行程規劃工具',
        theme_color: '#ffffff',
        background_color: '#ffffff',
        display: 'standalone',
        start_url: base,
        scope: base,
        icons: [
          {
            src: 'pwa-icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,json,woff2}'],
        // 旅宿名單 22 區共 2.4 MB，看過的那區才快取
        // 去背工具 11 MB，用到照片風格才下載
        globIgnores: ['**/registerSW.js', '**/lodging-*.js', '**/vision_*', 'osm-spots.json'],
        runtimeCaching: [
          {
            urlPattern: /\/assets\/lodging-[^/]+\.js$/,
            handler: 'CacheFirst',
            options: { cacheName: 'lodging', expiration: { maxEntries: 22 } },
          },
          {
            urlPattern: /\/assets\/vision_[^/]+$|^https:\/\/storage\.googleapis\.com\/mediapipe-models\//,
            handler: 'CacheFirst',
            options: { cacheName: 'cutout', expiration: { maxEntries: 12 }, cacheableResponse: { statuses: [200] } },
          },
          {
            urlPattern: /^https:\/\/fonts\.(googleapis|gstatic)\.com\//,
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'fonts', expiration: { maxEntries: 150 } },
          },
        ],
        cleanupOutdatedCaches: true,
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/osm-spots\.json$/],
      },
    }),
  ],
});
