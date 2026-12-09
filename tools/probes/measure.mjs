import { chromium } from "playwright"; import { spawn } from "node:child_process";
const [dir, port, js] = process.argv.slice(2);
const server = spawn("python3", ["-m", "http.server", port, "--bind", "127.0.0.1", "-d", dir], { stdio: "ignore" }); await new Promise((r) => setTimeout(r, 700));
const b = await chromium.launch(); const c = await b.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, serviceWorkers: "block" }); const p = await c.newPage();
await p.goto(`http://127.0.0.1:${port}/`); await p.waitForTimeout(2000);
console.log(JSON.stringify(await p.evaluate(js), null, 1)); await b.close(); server.kill();
