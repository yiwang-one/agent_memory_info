import { defineConfig } from 'astro/config';

// https://docs.astro.build/en/reference/configuration-reference/
export default defineConfig({
  site: 'https://yiwang-one.github.io',
  base: '/agent_memory_info/',
  trailingSlash: 'ignore',
  build: {
    inlineStylesheets: 'auto',
  },
});
