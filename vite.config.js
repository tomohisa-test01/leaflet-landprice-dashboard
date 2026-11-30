import { defineConfig } from 'vite';

// GitHub Pages ではリポジトリ名のサブパスで配信されるため、ビルド時に BASE_PATH で指定する
export default defineConfig({
  base: process.env.BASE_PATH || '/',
});
