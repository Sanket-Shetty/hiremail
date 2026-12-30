// Clicking the toolbar icon, or pressing the keyboard shortcut (the "_execute_action" command
// in the manifest), opens the side panel and asks it to read what is on screen.
// sidePanel.open() has to be the first call in the click handler: Chrome only allows it
// while the click still counts as a user gesture.
chrome.action.onClicked.addListener((tab) => {
  chrome.sidePanel
    .open({ windowId: tab.windowId })
    .then(() => chrome.runtime.sendMessage({ type: 'hiremail:scan', tabId: tab.id }))
    // No listener yet means the panel is still loading; it reads the post itself on load.
    .catch(() => {});
});

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') chrome.runtime.openOptionsPage();
});
