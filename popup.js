// popup.js - Popup UI logic

const STATUS_URL_PATTERN =
  /^https:\/\/(x\.com|twitter\.com)\/[^/]+\/status\/\d+/;

const $ = (id) => document.getElementById(id);

const statusEl = $("status");
const statusText = $("status-text");
const previewEl = $("preview");
const previewTitle = $("preview-title");
const previewMeta = $("preview-meta");
const actionsEl = $("actions");
const errorEl = $("error");
const errorText = $("error-text");
const notArticleEl = $("not-article");
const btnCopy = $("btn-copy");
const btnSave = $("btn-save");

let extractedData = null;

function showStatus(text, type) {
  statusEl.className = `status ${type || ""}`;
  statusText.textContent = text;
  statusEl.classList.remove("hidden");
}

function showError(msg) {
  errorText.textContent = msg;
  errorEl.classList.remove("hidden");
  actionsEl.classList.add("hidden");
  previewEl.classList.add("hidden");
  showStatus("抽出に失敗しました", "error");
}

function showNotArticle() {
  notArticleEl.classList.remove("hidden");
  statusEl.classList.add("hidden");
  actionsEl.classList.add("hidden");
  previewEl.classList.add("hidden");
}

function showResult(data) {
  previewTitle.textContent = data.title;

  const metaParts = [];
  if (data.author.name) metaParts.push(data.author.name);
  if (data.author.handle) metaParts.push(data.author.handle);
  if (data.date.display) metaParts.push(data.date.display);
  previewMeta.textContent = metaParts.join(" · ");

  previewEl.classList.remove("hidden");
  actionsEl.classList.remove("hidden");
  showStatus("エクスポート可能", "ready");
}

function sanitizeFilename(title) {
  return title
    .replace(/[<>:"/\\|?*]/g, "")
    .replace(/\s+/g, "_")
    .substring(0, 80);
}

function flashSuccess(btn) {
  const prev = btn.textContent;
  btn.textContent = "✓ Done!";
  btn.classList.add("success");
  setTimeout(() => {
    btn.textContent = prev;
    btn.classList.remove("success");
  }, 1500);
}

// ─── Initialize ───

async function init() {
  try {
    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });

    if (!tab || !STATUS_URL_PATTERN.test(tab.url)) {
      showNotArticle();
      return;
    }

    showStatus("記事を検出中...");

    // Ensure content scripts are injected
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => typeof window.__xArticleExtractorLoaded !== "undefined",
      });
      if (!results || !results[0] || !results[0].result) {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ["lib/turndown.js", "content.js"],
        });
      }
    } catch {
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ["lib/turndown.js", "content.js"],
        });
      } catch (injectErr) {
        showError(`スクリプトの注入に失敗: ${injectErr.message}`);
        return;
      }
    }

    showStatus("記事を抽出中...");

    // Request extraction from content script
    const response = await chrome.tabs.sendMessage(tab.id, {
      type: "EXTRACT_ARTICLE",
    });

    if (response && response.success) {
      extractedData = response.data;
      showResult(extractedData);
    } else {
      const errMsg = response?.error || "記事の抽出に失敗しました。";
      // If it's not an article, show the not-article UI
      if (errMsg.includes("記事ではありません")) {
        showNotArticle();
      } else {
        showError(errMsg);
      }
    }
  } catch (err) {
    showError(`エラー: ${err.message}`);
  }
}

// ─── Button Handlers ───

btnCopy.addEventListener("click", async () => {
  if (!extractedData) return;

  try {
    await navigator.clipboard.writeText(extractedData.markdown);
    flashSuccess(btnCopy);
  } catch {
    const textarea = document.createElement("textarea");
    textarea.value = extractedData.markdown;
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand("copy");
    textarea.remove();
    flashSuccess(btnCopy);
  }
});

btnSave.addEventListener("click", async () => {
  if (!extractedData) return;

  const handle = (extractedData.author.handle || "").replace("@", "");
  const titlePart = sanitizeFilename(extractedData.title);
  const filename = handle ? `${titlePart}_@${handle}.md` : `${titlePart}.md`;

  // Create blob URL and trigger download via anchor tag (works in Brave/Chrome)
  const blob = new Blob([extractedData.markdown], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  flashSuccess(btnSave);
});

init();
