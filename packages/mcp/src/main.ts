#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { FlowTestClient } from './client.js';
import { createServer } from './server.js';

const url = process.env.FLOWTEST_URL;
const token = process.env.FLOWTEST_TOKEN;
if (!url || !token) {
  process.stderr.write(
    'FlowTest connector: set FLOWTEST_URL (the address of your FlowTest, for example https://flowtest.example.com) and FLOWTEST_TOKEN (create one in FlowTest under Settings, API tokens).\n',
  );
  process.exit(1);
}
const server = createServer(new FlowTestClient(url, token));
await server.connect(new StdioServerTransport());
process.stderr.write(`FlowTest connector ready for ${url}\n`);
