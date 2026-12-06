import { build } from 'vite';

await build({
  build: {
    emptyOutDir: false,
    rollupOptions: { input: 'scripts/qa/native-isolated/phase6d.html' },
  },
});
