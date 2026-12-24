/**
 * Writes shared/design.schema.json: the JSON Schema of one design request,
 * exactly as this server advertises it. The hosted server validates against
 * the same file, and a test here fails when the two drift apart.
 *
 * Run from mcp/: node scripts/design-schema.ts
 */
import { writeFile } from 'node:fs/promises';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { McpServer } from '@modelcontextprotocol/server';
import { registerTools } from '../src/tools.ts';

const server = new McpServer({ name: 'glass-studio', version: 'schema' });
registerTools(server, {
  cfg: { outputDir: '', presetDir: '', siteUrl: '', distDir: '', srcDir: '' },
  studio: { call: async () => null, staleNote: async () => null },
});
const client = new Client({ name: 'schema', version: '1' });
const [a, b] = InMemoryTransport.createLinkedPair();
await server.connect(b);
await client.connect(a);
const { tools } = await client.listTools();
const render = tools.find((t) => t.name === 'glass_render')!;
const items = (render.inputSchema as unknown as { properties: { designs: { items: unknown } } }).properties.designs.items;
await writeFile(new URL('../../shared/design.schema.json', import.meta.url), JSON.stringify(items, null, 2) + '\n');
await client.close();
console.log('Wrote shared/design.schema.json');
