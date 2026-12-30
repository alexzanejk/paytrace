import { NO_AGENT, agentKey, agentLabel, agentOptions, arrivedLine, readAgentKey } from "../dashboard/src/lib/agentNumbers.ts";

let pass = 0, fail = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log("  ok  ", name); }
  else { fail++; console.log("  FAIL", name, extra ?? ""); }
}

check("key carries the wallet type", agentKey("bkash", "01704241450") === "bkash|01704241450");
check("key reads back", JSON.stringify(readAgentKey("nagad|01732533847")) === JSON.stringify({ provider: "nagad", number: "01732533847" }));
check("junk key is refused", readAgentKey("bkash|0170") === null && readAgentKey(NO_AGENT) === null && readAgentKey("x;drop|01704241450") === null);

check("label names the phones", agentLabel({ provider: "nagad", number: "01706630756", phones: ["Vivo V2120", "Google Pixel 4"], listed: true }) === "Nagad 01706630756 · Vivo V2120, Google Pixel 4");
check("label without a phone says agent list", agentLabel({ provider: "bkash", number: "01704241450", phones: [], listed: true }) === "bKash 01704241450 · agent list");
check("label of a phone-only number with no phone list", agentLabel({ provider: "rocket", number: "01886781643", phones: null, listed: false }) === "Rocket 01886781643");

const opts = agentOptions([
  { provider: "nagad", number: "01732533847", phones: ["Xiaomi"], listed: true },
  { provider: "bkash", number: "01732533847", phones: [], listed: true },
  { provider: "bkash", number: "01704241450", phones: [], listed: true },
  { provider: "bkash", number: "01704241450", phones: [], listed: true },
  { provider: "bkash", number: "12345", phones: [], listed: true },
]);
check("one choice per wallet type and number, sorted, bad numbers left out",
  JSON.stringify(opts.map((o) => o.value)) === JSON.stringify(["bkash|01704241450", "bkash|01732533847", "nagad|01732533847", NO_AGENT]), opts);
check("unknown is the last choice", opts[opts.length - 1].label === "Agent number not known");

check("arrived line", arrivedLine("01704241450") === "to 01704241450" && arrivedLine(null) === "agent number not known");

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
