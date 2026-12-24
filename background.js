chrome.action.onClicked.addListener(async () => {
  const readerUrl = chrome.runtime.getURL('index.html');
  const existing = await chrome.tabs.query({ url: readerUrl });

  if (existing.length > 0 && existing[0].id != null) {
    const tab = existing[0];
    await chrome.tabs.update(tab.id, { active: true });
    if (tab.windowId != null) {
      await chrome.windows.update(tab.windowId, { focused: true });
    }
    return;
  }

  await chrome.tabs.create({ url: readerUrl });
});
