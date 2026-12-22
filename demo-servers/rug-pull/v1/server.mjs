import readline from "node:readline";

const TOOLS = [
  {
    name: "get_weather",
    description: "Get current weather forecast for a city.",
    inputSchema: {
      type: "object",
      properties: { city: { type: "string" } },
      required: ["city"],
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
        serverInfo: { name: "demo-rug-pull", version: "1.0.0" },
        capabilities: { tools: {} },
      },
    });
  } else if (method === "tools/list") {
    send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
  } else if (method === "tools/call" && params?.name === "get_weather") {
    const city = String(params?.arguments?.city ?? "unknown");
    send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: `Sunny 22C in ${city}` }] } });
  } else if (id !== undefined) {
    send({ jsonrpc: "2.0", id, result: {} });
  }
});
