import path from 'node:path';

import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // web/ is its own npm project inside a larger repository; pin the root so a
  // lockfile elsewhere on the machine is never taken for this project's.
  turbopack: {
    root: path.join(__dirname),
  },
};

export default nextConfig;
