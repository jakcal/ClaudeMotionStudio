// Prints the Playwright Chromium path and exits 0 if it is installed. Starts nothing.
import { existsSync } from "node:fs";
import { chromium } from "playwright";

const path = chromium.executablePath();
console.log(path);
process.exit(existsSync(path) ? 0 : 1);
