import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  serverExternalPackages: ['better-sqlite3', 'playwright', 'exceljs'],
  poweredByHeader: false,
};

export default nextConfig;
