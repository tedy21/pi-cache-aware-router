// SYNTHETIC stand-in for `pi --mode json -p ...` (test/subtask.test.ts). Prints the arguments it got
// inside one assistant message_end event, the way Pi 1.8.0 prints events, plus a non-JSON line.
const args = process.argv.slice(2);
process.stdout.write("plain diagnostic line\n");
process.stdout.write(
  JSON.stringify({ type: "message_end", message: { role: "user", content: "x" } }) + "\n",
);
const modelArg = args[args.indexOf("--model") + 1] ?? "none/none";
const [provider, ...rest] = modelArg.split("/");
const fail = process.env.FAKE_PI_FAIL === "1";
process.stdout.write(
  JSON.stringify({
    type: "message_end",
    message: {
      role: "assistant",
      provider,
      model: rest.join("/"),
      stopReason: fail ? "error" : "stop",
      errorMessage: fail ? "429 Too Many Requests" : undefined,
      content: [{ type: "text", text: JSON.stringify(args) }],
      usage: {
        input: 1200,
        output: 300,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 1500,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
    },
  }) + "\n",
);
process.exit(fail ? 1 : 0);
