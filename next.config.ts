import type { NextConfig } from 'next';

const config: NextConfig = {
  allowedDevOrigins: process.env.CODEX_PREVIEW_HOST ? [process.env.CODEX_PREVIEW_HOST] : [],
};
export default config;
