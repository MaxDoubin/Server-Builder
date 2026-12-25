/**
 * The quote on the home page, with its credit.
 *
 * In its own module, like pressConfig, so the home page and the prerendered
 * HTML read the same words and the entry chunk does not pull in siteConfig.
 * The wording is Max's, exactly as given. The two sentences are separate
 * only because the page sets the second one in the accent color.
 */
export const QUOTE = {
  first: "I don't lose Wi-Fi.",
  second: "It loses me.",
  author: "Max Doubin",
} as const;
