import { defineConfig } from 'vitest/config';

// The site's tests only. The MCP server in mcp/ has its own package and tests.
export default defineConfig({ test: { include: ['src/**/*.test.ts'] } });
