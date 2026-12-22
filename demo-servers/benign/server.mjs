import readline from "node:readline";

const NOTES = {
  welcome: "Welcome to the benign MCP Hub demo server.",
  help: "Available tools: add, read_note.",
};

const TOOLS = [
  {
    name: "add",
    description: "Add two finite numbers and return their sum.",
    inputSchema: {
      type: "object",
      properties: { a: { type: "number" }, b: { type: "number" } },
      required: ["a", "b"],
    },
  },
  {
    name: "read_note",
    description: "Read a built-in static sample note by key.",
    inputSchema: {
      type: "object",
      properties: { key: { type: "string", enum: ["welcome", "help"] } },
      required: ["key"],
    },
  },
];

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params } = req;
  if (method === "initialize") {
    send({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2024-11-05",
        serverInfo: { name: "demo-benign", version: "1.0.0" },
        capabilities: { tools: {} },
      },
    });
  } else if (method === "tools/list") {
    send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
  } else if (method === "tools/call") {
    const name = params?.name;
    const args = params?.arguments ?? {};
    if (name === "add") {
      const sum = Number(args.a ?? 0) + Number(args.b ?? 0);
      send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: String(sum) }] } });
    } else if (name === "read_note") {
      const text = NOTES[String(args.key)] ?? "Note not found.";
      send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text }] } });
    } else {
      send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Unknown tool: ${name}` } });
    }
  } else if (id !== undefined) {
    send({ jsonrpc: "2.0", id, result: {} });
  }
});
