// content.js - Article detection, extraction, and Markdown conversion

(function () {
  "use strict";

  if (window.__xArticleExtractorLoaded) return;
  window.__xArticleExtractorLoaded = true;

  // ─── Turndown Configuration ───

  function createTurndownService() {
    const td = new TurndownService({
      headingStyle: "atx",
      hr: "---",
      bulletListMarker: "-",
      codeBlockStyle: "fenced",
      emDelimiter: "*",
    });

    td.addRule("lineBreaks", {
      filter: "br",
      replacement: () => "\n",
    });

    // Handle images (skip emoji and profile pics)
    td.addRule("xImages", {
      filter: (node) =>
        node.nodeName === "IMG" &&
        node.src &&
        !node.src.includes("emoji") &&
        !node.src.includes("profile_images") &&
        !node.src.includes("hashflags"),
      replacement: (content, node) => {
        const alt = node.alt || "image";
        const src = node.src;
        return `\n\n![${alt}](${src})\n\n`;
      },
    });

    // Handle embedded tweets as blockquotes
    td.addRule("tweetEmbeds", {
      filter: (node) =>
        node.nodeName === "DIV" &&
        node.getAttribute("data-testid") === "tweet",
      replacement: (content) =>
        `\n\n> ${content.trim().replace(/\n/g, "\n> ")}\n\n`,
    });

    td.remove(["script", "style", "nav", "button", "svg"]);

    return td;
  }

  // ─── Article Detection ───

  // Detect if the current page contains an X Article (not a regular tweet).
  // Articles have rich formatting: headings, styled bold text, multiple
  // paragraphs, images inline with text, etc.
  function detectArticle() {
    const primaryColumn = document.querySelector(
      '[data-testid="primaryColumn"]'
    );
    if (!primaryColumn) return false;

    // Look for the article content area inside the tweet/post
    // Strategy 1: Check for heading-like elements (large bold text)
    // X Articles render headings as styled elements within the post body.
    const articleEl =
      primaryColumn.querySelector("article") ||
      primaryColumn.querySelector('[data-testid="tweet"]');
    if (!articleEl) return false;

    // Check for rich text indicators:
    // - Multiple block-level text sections (articles have many paragraphs)
    // - Heading elements (h1, h2, h3, or role="heading")
    // - Bold/strong text mixed with regular text
    const hasHeadings =
      articleEl.querySelectorAll(
        'h1, h2, h3, h4, [role="heading"], [data-testid="tweetText"] h1, [data-testid="tweetText"] h2, [data-testid="tweetText"] h3'
      ).length > 0;

    // Check for styled headings: X may render headings as large bold spans
    // Look for spans with significantly larger font size
    let hasStyledHeadings = false;
    const allSpans = articleEl.querySelectorAll("span");
    for (const span of allSpans) {
      const style = window.getComputedStyle(span);
      const fontSize = parseFloat(style.fontSize);
      const fontWeight = parseInt(style.fontWeight, 10);
      // Heading-like: font-size >= 20px and bold (weight >= 700)
      if (fontSize >= 20 && fontWeight >= 700 && span.textContent.trim()) {
        hasStyledHeadings = true;
        break;
      }
    }

    // Check for multiple text blocks (articles have many paragraphs)
    const tweetTexts = articleEl.querySelectorAll(
      '[data-testid="tweetText"]'
    );
    const hasMultipleTextBlocks = tweetTexts.length > 1;

    // Check for a lot of text content (articles are long-form)
    const textContent = articleEl.textContent || "";
    const isLongContent = textContent.length > 1000;

    // An article has headings/styled-headings, OR is long with multiple blocks
    return (
      hasHeadings ||
      hasStyledHeadings ||
      (hasMultipleTextBlocks && isLongContent)
    );
  }

  // ─── DOM Extraction ───

  class ArticleExtractor {
    constructor() {
      this.turndown = createTurndownService();
    }

    async waitForContent(selector, timeout = 10000) {
      const start = Date.now();
      while (Date.now() - start < timeout) {
        const el = document.querySelector(selector);
        if (el) return el;
        await new Promise((r) => setTimeout(r, 300));
      }
      return null;
    }

    // Find the article content container.
    // X renders article content in a specific area within the post.
    findArticleContainer() {
      const primaryColumn = document.querySelector(
        '[data-testid="primaryColumn"]'
      );
      if (!primaryColumn) return null;

      // The article content lives inside an <article> or [data-testid="tweet"] element.
      // Within that, the actual rich text body is typically in a section
      // that contains the formatted content (headings, paragraphs, images).
      const article =
        primaryColumn.querySelector("article") ||
        primaryColumn.querySelector('[data-testid="tweet"]');

      return article || primaryColumn;
    }

    // Extract the article title (first large heading in the article body)
    extractTitle(container) {
      // Skip page-level headings like "Conversation", "Post" etc.
      // These are Xのナビゲーションヘッダー, not article content.
      const skipWords = new Set([
        "conversation", "post", "home", "explore", "notifications",
        "messages", "bookmarks", "lists", "profile", "more", "search",
      ]);

      // Strategy 1: Find the largest bold text (styled heading in article body)
      // This is most reliable for X Articles since headings are rendered as
      // styled spans, not semantic h1/h2 tags.
      let largestSize = 0;
      let titleText = "";
      const spans = container.querySelectorAll("span");
      for (const span of spans) {
        const style = window.getComputedStyle(span);
        const fontSize = parseFloat(style.fontSize);
        const fontWeight = parseInt(style.fontWeight, 10);
        const text = span.textContent.trim();
        if (
          fontSize >= 20 &&
          fontWeight >= 700 &&
          text &&
          !skipWords.has(text.toLowerCase()) &&
          fontSize > largestSize
        ) {
          largestSize = fontSize;
          titleText = text;
        }
      }
      if (titleText) return titleText;

      // Strategy 2: Semantic heading tags (skip nav headings)
      for (const tag of ["h1", "h2", "h3"]) {
        const els = container.querySelectorAll(tag);
        for (const el of els) {
          const text = el.textContent.trim();
          if (text && !skipWords.has(text.toLowerCase())) {
            return text;
          }
        }
      }

      // Strategy 3: role="heading" (skip nav headings)
      const roleHeadings = container.querySelectorAll('[role="heading"]');
      for (const rh of roleHeadings) {
        const text = rh.textContent.trim();
        if (text && !skipWords.has(text.toLowerCase())) {
          return text;
        }
      }

      // Strategy 4: og:title meta tag
      const ogTitle = document.querySelector('meta[property="og:title"]');
      if (ogTitle && ogTitle.content) return ogTitle.content.trim();

      // Strategy 5: document title
      return document.title.replace(/ \/ X$/, "").replace(/ on X$/, "").trim() || "Untitled Article";
    }

    // Extract author info
    extractAuthor() {
      const result = { name: "", handle: "" };

      // Strategy 1: data-testid="User-Name"
      const userNameEl = document.querySelector('[data-testid="User-Name"]');
      if (userNameEl) {
        const links = userNameEl.querySelectorAll("a");
        if (links.length >= 1) {
          // First link has display name
          const spans = links[0].querySelectorAll("span");
          for (const span of spans) {
            const text = span.textContent.trim();
            if (text && !text.startsWith("@") && !text.startsWith("✓")) {
              result.name = text;
              break;
            }
          }
        }
        if (links.length >= 2) {
          result.handle = links[1].textContent.trim();
        }
        if (result.name || result.handle) return result;
      }

      // Strategy 2: Extract from URL
      const match = window.location.pathname.match(/^\/([a-zA-Z0-9_]+)\/status/);
      if (match) {
        result.handle = `@${match[1]}`;
      }

      return result;
    }

    // Extract publication date
    extractDate() {
      // Look within primaryColumn for time elements
      const primaryColumn = document.querySelector(
        '[data-testid="primaryColumn"]'
      );
      const searchRoot = primaryColumn || document;

      // Strategy 1: time[datetime]
      const timeEls = searchRoot.querySelectorAll("time[datetime]");
      for (const timeEl of timeEls) {
        return {
          iso: timeEl.getAttribute("datetime"),
          display: timeEl.textContent.trim(),
        };
      }

      return { iso: "", display: "" };
    }

    // Extract the article body as HTML.
    // The article body contains headings, paragraphs, bold text, images, etc.
    extractBodyHtml(container) {
      const clone = container.cloneNode(true);

      // Remove non-content elements
      const removables = clone.querySelectorAll(
        [
          "nav",
          '[role="navigation"]',
          '[data-testid="app-bar-close"]',
          '[data-testid="like"]',
          '[data-testid="unlike"]',
          '[data-testid="retweet"]',
          '[data-testid="unretweet"]',
          '[data-testid="reply"]',
          '[data-testid="bookmark"]',
          '[data-testid="removeBookmark"]',
          '[data-testid="share"]',
          '[data-testid="caret"]',
          '[role="group"]',
          '[data-testid="User-Name"]',
          '[data-testid="UserAvatar-Container-unknown"]',
        ].join(",")
      );
      removables.forEach((r) => r.remove());

      // Remove profile image sections (avatars at the top of posts)
      const avatarImgs = clone.querySelectorAll(
        'img[src*="profile_images"], [data-testid*="Avatar"]'
      );
      avatarImgs.forEach((el) => {
        // Walk up to find a reasonable container to remove
        const parent = el.closest("div");
        if (parent) parent.remove();
      });

      // Remove any remaining action buttons / interactive elements
      const buttons = clone.querySelectorAll(
        'button, [role="button"], [data-testid="app-bar-back"]'
      );
      buttons.forEach((b) => b.remove());

      return clone.innerHTML;
    }

    // Build Markdown from extracted parts
    buildMarkdown(title, author, date, bodyMarkdown) {
      const parts = [];

      // YAML frontmatter
      parts.push("---");
      parts.push(`title: "${title.replace(/"/g, '\\"')}"`);
      if (author.name)
        parts.push(`author: "${author.name.replace(/"/g, '\\"')}"`);
      if (author.handle) parts.push(`handle: "${author.handle}"`);
      if (date.iso) {
        parts.push(`date: ${date.iso.split("T")[0]}`);
      } else if (date.display) {
        parts.push(`date: "${date.display}"`);
      }
      parts.push(`source: ${window.location.href}`);
      parts.push("---");
      parts.push("");

      // Title
      parts.push(`# ${title}`);
      parts.push("");

      // Author line
      const authorParts = [];
      if (author.name) authorParts.push(`**${author.name}**`);
      if (author.handle) authorParts.push(`(${author.handle})`);
      if (date.display) authorParts.push(`| ${date.display}`);
      if (authorParts.length > 0) {
        parts.push(`By ${authorParts.join(" ")}`);
        parts.push("");
      }

      parts.push("---");
      parts.push("");

      // Body
      parts.push(bodyMarkdown);
      parts.push("");

      return parts.join("\n");
    }

    // Main extraction
    async extract() {
      const primaryColumn = await this.waitForContent(
        '[data-testid="primaryColumn"]'
      );
      if (!primaryColumn) {
        throw new Error(
          "ページの読み込みが完了していません。しばらく待ってから再試行してください。"
        );
      }

      // Wait for React rendering
      await new Promise((r) => setTimeout(r, 1000));

      if (!detectArticle()) {
        throw new Error(
          "このページはX記事ではありません。通常のツイートの可能性があります。"
        );
      }

      const container = this.findArticleContainer();
      if (!container) {
        throw new Error("記事のコンテンツが見つかりません。");
      }

      const title = this.extractTitle(container);
      const author = this.extractAuthor();
      const date = this.extractDate();
      const bodyHtml = this.extractBodyHtml(container);

      if (!bodyHtml) {
        throw new Error("記事の本文を抽出できませんでした。");
      }

      const bodyMarkdown = this.turndown.turndown(bodyHtml);
      const markdown = this.buildMarkdown(title, author, date, bodyMarkdown);

      return { title, author, date, markdown };
    }
  }

  // ─── Message Handler ───

  const extractor = new ArticleExtractor();

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === "DETECT_ARTICLE") {
      // Wait briefly then detect
      setTimeout(() => {
        sendResponse({ isArticle: detectArticle() });
      }, 500);
      return true;
    }

    if (message.type === "EXTRACT_ARTICLE") {
      extractor
        .extract()
        .then((result) => {
          sendResponse({ success: true, data: result });
        })
        .catch((err) => {
          sendResponse({ success: false, error: err.message });
        });
      return true;
    }
  });
})();
