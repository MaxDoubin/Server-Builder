#!/usr/bin/env node
/**
 * Renders script/resume/resume.html to client/public/Max-Doubin-Resume.pdf.
 *
 * Usage: node script/resume/build-resume.mjs
 *
 * Needs Playwright with Chromium available (it is not a project dependency;
 * install it globally or run `npx playwright install chromium`). The page is
 * set in Times New Roman, or Liberation Serif where that is not installed.
 * The two share metrics, so line breaks stay put either way.
 *
 * The PDF title comes from the <title> in resume.html. The text is real
 * text, so it stays selectable and searchable.
 */
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const here = path.dirname(fileURLToPath(import.meta.url));
const source = path.join(here, "resume.html");
const output = path.resolve(here, "../../client/public/Max-Doubin-Resume.pdf");

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto(pathToFileURL(source).href, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await page.pdf({
    path: output,
    format: "Letter",
    printBackground: true,
    preferCSSPageSize: true,
    displayHeaderFooter: false,
  });
  console.log(`Wrote ${path.relative(process.cwd(), output)}`);
} finally {
  await browser.close();
}
