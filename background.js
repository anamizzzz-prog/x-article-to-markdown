// background.js - Service Worker for X Article to Markdown

// Match any x.com or twitter.com status page
const STATUS_URL_PATTERN =
  /^https:\/\/(x\.com|twitter\.com)\/[^/]+\/status\/\d+/;

// Update badge based on content script detection
function updateBadge(tabId, isArticle) {
  if (isArticle) {
    chrome.action.setBadgeText({ tabId, text: "MD" });
    chrome.action.setBadgeBackgroundColor({ tabId, color: "#1d9bf0" });
  } else {
    chrome.action.setBadgeText({ tabId, text: "" });
  }
}

// Inject content scripts if not already present
async function ensureContentScripts(tabId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => typeof window.__xArticleExtractorLoaded !== "undefined",
    });
    if (results && results[0] && results[0].result) {
      return;
    }
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["lib/turndown.js", "content.js"],
    });
  } catch (e) {
    // Tab may not be accessible
  }
}

// Ask content script to detect if page has an article
async function detectArticle(tabId) {
  try {
    await ensureContentScripts(tabId);
    const response = await chrome.tabs.sendMessage(tabId, {
      type: "DETECT_ARTICLE",
    });
    return response && response.isArticle;
  } catch {
    return false;
  }
}

// Listen for SPA navigation
chrome.webNavigation.onHistoryStateUpdated.addListener(
  async (details) => {
    if (details.frameId !== 0) return;
    if (STATUS_URL_PATTERN.test(details.url)) {
      // Wait a bit for React to render
      setTimeout(async () => {
        const isArticle = await detectArticle(details.tabId);
        updateBadge(details.tabId, isArticle);
      }, 2000);
    } else {
      updateBadge(details.tabId, false);
    }
  },
  { url: [{ hostSuffix: "x.com" }, { hostSuffix: "twitter.com" }] }
);

// Listen for completed page loads
chrome.webNavigation.onCompleted.addListener(
  async (details) => {
    if (details.frameId !== 0) return;
    if (STATUS_URL_PATTERN.test(details.url)) {
      setTimeout(async () => {
        const isArticle = await detectArticle(details.tabId);
        updateBadge(details.tabId, isArticle);
      }, 2000);
    }
  },
  { url: [{ hostSuffix: "x.com" }, { hostSuffix: "twitter.com" }] }
);

// Clean up when tabs are closed
chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
});

// Handle messages from popup or content script
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "ARTICLE_DETECTED" && sender.tab) {
    updateBadge(sender.tab.id, message.isArticle);
    return;
  }

  if (message.type === "DOWNLOAD_MD") {
    chrome.downloads.download(
      {
        url: `data:text/markdown;charset=utf-8,${encodeURIComponent(message.content)}`,
        filename: message.filename || "article.md",
        saveAs: true,
      },
      () => {
        sendResponse({ success: true });
      }
    );
    return true;
  }
});
