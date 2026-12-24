async function openReaderTab() {
  const readerUrl = chrome.runtime.getURL('index.html');
  const existing = await chrome.tabs.query({ url: readerUrl });

  if (existing.length > 0 && existing[0].id != null) {
    const tab = existing[0];
    await chrome.tabs.update(tab.id, { active: true });
    if (tab.windowId != null) {
      await chrome.windows.update(tab.windowId, { focused: true });
    }
    return tab;
  }

  return chrome.tabs.create({ url: readerUrl });
}

chrome.action.onClicked.addListener(() => {
  openReaderTab();
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'read-selection',
      title: 'Đọc đoạn này trong Máy đọc ebook',
      contexts: ['selection']
    });
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== 'read-selection' || !info.selectionText) return;
  const payload = {
    text: info.selectionText,
    title: (tab && tab.title ? tab.title.slice(0, 80) : 'Văn bản từ web'),
    url: (tab && tab.url) || '',
    at: Date.now()
  };
  await chrome.storage.local.set({ pendingSelection: payload });
  const readerTab = await openReaderTab();
  if (readerTab && readerTab.id != null) {
    chrome.tabs.sendMessage(readerTab.id, { type: 'OPEN_PENDING_SELECTION' }).catch(() => {});
  }
});
