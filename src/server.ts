#!/usr/bin/env node
// Mode local (stdio) : pour Claude Code ou Claude Desktop.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { creerServeur } from "./tools.js";

await creerServeur().connect(new StdioServerTransport());
