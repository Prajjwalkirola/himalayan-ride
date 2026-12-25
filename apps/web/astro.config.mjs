import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { canonicalOrigin, localApiOrigin } from './config/origins.ts';

const localEnv = existsSync('.env')
  ? parseEnv(readFileSync('.env', 'utf8'))
  : {};

const PUBLIC_SITE_URL =
  process.env.PUBLIC_SITE_URL ?? localEnv.PUBLIC_SITE_URL;

const API_LOCAL_ORIGIN =
  process.env.API_LOCAL_ORIGIN ?? localEnv.API_LOCAL_ORIGIN;

const proxy = {
  '^/api(?:/|\\?|$)': {
    target: localApiOrigin(API_LOCAL_ORIGIN),
  },
};

export default defineConfig({
  site: canonicalOrigin(PUBLIC_SITE_URL),

  output: 'static',

  build: {
    format: 'file',
  },

  trailingSlash: 'never',

  integrations: [react()],

  markdown: {
    syntaxHighlight: false,
  },

  devToolbar: {
    enabled: false,
  },

  security: {
    csp: {
      directives: [
        "default-src 'self'",
        "base-uri 'none'",
        "object-src 'none'",
        "form-action 'self'",
        "connect-src 'self' https://challenges.cloudflare.com",
        'frame-src https://challenges.cloudflare.com',
        "img-src 'self' data:",
        "font-src 'self'",
      ],

      scriptDirective: {
        resources: ["'self'", 'https://challenges.cloudflare.com'],
      },
    },
  },

  vite: {
    plugins: [tailwindcss()],
    server: { proxy },
    preview: { proxy },
  },
});