// Which browser tab the panel is working with.

export const LINKEDIN = /^https:\/\/www\.linkedin\.com\//;

/** A tab id given in the panel's own address (`panel.html?tabId=…`), used when testing. */
export const tabIdFromAddress = () => new URLSearchParams(location.search).get('tabId');

/** The tab with that id, or the active tab of the window the user was last in. */
export async function findTab(tabId) {
  if (tabId) return chrome.tabs.get(Number(tabId)).catch(() => null);
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab || null;
}
