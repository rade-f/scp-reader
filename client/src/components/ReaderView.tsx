import React, { useState, useEffect, useRef, useMemo } from "react";
import {
  ChevronLeft,
  Bookmark,
  BookmarkCheck,
  RefreshCw,
  Sparkles,
  Shield,
  Star,
  ExternalLink,
  Network,
  ArrowUpRight,
  ArrowRight,
  GitPullRequest
} from "lucide-react";
import type { Article, DocumentRelations, ScpRelationItem } from "../types";

interface ReaderViewProps {
  slug: string;
  onBack: () => void;
  onSelectDoc?: (slug: string) => void;
}

export const ReaderView: React.FC<ReaderViewProps> = ({ slug, onBack, onSelectDoc }) => {
  const [doc, setDoc] = useState<Article | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isBookmarked, setIsBookmarked] = useState(false);
  const [iframeHeight, setIframeHeight] = useState(800);
  const [readerTheme, setReaderTheme] = useState<"light" | "sepia" | "dark" | "oled">("light");
  const [relations, setRelations] = useState<DocumentRelations | null>(null);
  const [activeRelationTab, setActiveRelationTab] = useState<"references" | "referenced_by">("references");
  const iframeRef = useRef<HTMLIFrameElement>(null);

  // Fallback local relation extractor for dynamic or offline articles
  const extractLocalRelations = (html: string, currentSlug: string): DocumentRelations => {
    const strippedHtml = html
      .replace(/<div class=['"]footer-wikiwalk-nav['"][\s\S]*?<\/div>/gi, " ")
      .replace(/<div class=['"]licensebox['"][\s\S]*?<\/div>/gi, " ")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ");

    const cleanText = strippedHtml.replace(/<[^>]+>/g, " ");
    const regex = /\bSCP-(?:CN-)?(?:\d+|[A-Z0-9]+(?:-J|-EX|-ARC)?)\b/gi;

    const counts = new Map<string, number>();
    const snippets = new Map<string, string>();

    let match: RegExpExecArray | null;
    while ((match = regex.exec(cleanText)) !== null) {
      const rawTarget = match[0];
      const targetSlug = rawTarget.toLowerCase();
      if (targetSlug === currentSlug.toLowerCase()) continue;

      counts.set(targetSlug, (counts.get(targetSlug) || 0) + 1);

      if (!snippets.has(targetSlug)) {
        const idx = match.index;
        const start = Math.max(0, idx - 35);
        const end = Math.min(cleanText.length, idx + match[0].length + 45);
        let snippet = cleanText.substring(start, end).replace(/\s+/g, " ").trim();
        if (start > 0) snippet = "..." + snippet;
        if (end < cleanText.length) snippet = snippet + "...";
        snippets.set(targetSlug, snippet);
      }
    }

    const references: ScpRelationItem[] = [];
    for (const [targetSlug, count] of counts.entries()) {
      references.push({
        slug: targetSlug,
        title: targetSlug.toUpperCase(),
        mention_count: count,
        snippet: snippets.get(targetSlug) || ""
      });
    }

    references.sort((a, b) => b.mention_count - a.mention_count);
    return { references, referenced_by: [] };
  };

  // Fetch document
  const fetchDoc = async (forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      let data: Article | null = null;

      // 1. Try local server API
      if (!forceRefresh) {
        try {
          const resp = await fetch(`http://localhost:3001/api/documents/${slug}`);
          if (resp.ok) {
            data = await resp.json();
          }
        } catch {
          // Server offline, fall through to offline bundle
        }
      }

      // 2. Fallback to bundled offline articles & dynamic persistent cache
      if (!data) {
        try {
          const localCache = localStorage.getItem(`scp_doc_${slug}`);
          if (localCache) {
            data = JSON.parse(localCache);
          }
        } catch {
          // Ignore local storage error
        }
      }

      if (!data) {
        try {
          // Try chunked series offline file first (e.g. articles_series-1.json)
          const numMatch = slug.match(/^scp-(?:cn-)?(\d+)/i);
          const isCn = slug.includes("-cn-");
          let sKey = "series-1";
          if (numMatch) {
            const num = parseInt(numMatch[1], 10);
            const idx = Math.floor(num / 1000) + 1;
            sKey = isCn ? `cn-series-${idx}` : `series-${idx}`;
          }

          const chunkRes = await fetch(`./offline_data/articles_${sKey}.json`);
          if (chunkRes.ok) {
            const chunkMap = await chunkRes.json();
            if (chunkMap[slug]) {
              data = chunkMap[slug];
            }
          }

          // Fallback to master articles.json
          if (!data) {
            const offlineRes = await fetch("./offline_data/articles.json");
            if (offlineRes.ok) {
              const articleMap = await offlineRes.json();
              if (articleMap[slug]) {
                data = articleMap[slug];
              }
            }
          }
        } catch {
          // Offline fetch error
        }
      }

      if (!data) {
        throw new Error("档案未缓存且未连接到后端服务，请联网或搜索其他收录文档");
      }

      // Persist to local storage for permanent offline availability
      try {
        localStorage.setItem(`scp_doc_${slug}`, JSON.stringify(data));
      } catch {
        // Ignore quota limits
      }

      setDoc(data);

      // Load relations: either from API, or from offline relations.json, or extracted on-the-fly
      if (data.relations) {
        setRelations(data.relations);
        if (data.relations.references.length === 0 && data.relations.referenced_by.length > 0) {
          setActiveRelationTab("referenced_by");
        } else {
          setActiveRelationTab("references");
        }
      } else {
        try {
          const relRes = await fetch(`./offline_data/relations.json`);
          if (relRes.ok) {
            const relMap = await relRes.json();
            if (relMap[slug]) {
              setRelations(relMap[slug]);
              if (relMap[slug].references.length === 0 && relMap[slug].referenced_by.length > 0) {
                setActiveRelationTab("referenced_by");
              } else {
                setActiveRelationTab("references");
              }
            } else {
              setRelations(extractLocalRelations(data.html_content, slug));
            }
          } else {
            setRelations(extractLocalRelations(data.html_content, slug));
          }
        } catch {
          setRelations(extractLocalRelations(data.html_content, slug));
        }
      }

      // Check bookmark status from localStorage as fallback
      try {
        const bResp = await fetch("http://localhost:3001/api/user/bookmarks");
        if (bResp.ok) {
          const bookmarks = await bResp.json();
          setIsBookmarked(bookmarks.some((b: any) => b.slug === slug));
        }
      } catch {
        const localBookmarks = JSON.parse(localStorage.getItem("scp_local_bookmarks") || "[]");
        setIsBookmarked(localBookmarks.includes(slug));
      }
    } catch (err: any) {
      setError(err.message || "加载失败");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDoc();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [slug]);

  // Listen to iframe messages: auto-resize and inline link navigation
  useEffect(() => {
    const handleMessage = (e: MessageEvent) => {
      if (e.data && e.data.type === "SCP_RESIZE" && typeof e.data.height === "number") {
        const rawHeight = Math.ceil(e.data.height);
        setIframeHeight((prev) => {
          // If within 6px difference, do not update to avoid feedback jitter
          if (Math.abs(prev - rawHeight) < 6) return prev;
          return Math.max(rawHeight + 16, 400);
        });
      } else if (e.data && e.data.type === "SCP_NAVIGATE" && typeof e.data.slug === "string") {
        const cleanTarget = e.data.slug
          .replace(/^#\/read\//i, "")
          .replace(/^\/+|\/+$/g, "")
          .split(/[?#]/)[0]
          .trim()
          .toLowerCase();
        if (!cleanTarget) return;
        if (onSelectDoc) {
          onSelectDoc(cleanTarget);
        } else {
          window.location.hash = `#/read/${cleanTarget}`;
        }
      }
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [onSelectDoc]);

  // Toggle Bookmark
  const toggleBookmark = async () => {
    if (!doc) return;
    const action = isBookmarked ? "remove" : "add";
    try {
      await fetch("http://localhost:3001/api/user/bookmarks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug: doc.slug,
          title: doc.title,
          source_type: doc.source_type,
          action
        })
      });
      setIsBookmarked(!isBookmarked);
    } catch (err) {
      console.error("Bookmark toggle failed", err);
    }
  };

  // Helper for Object Class badge color
  const getClassBadge = (objClass: string | null) => {
    if (!objClass) return null;
    const c = objClass.toLowerCase();
    if (c.includes("safe")) return "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20";
    if (c.includes("euclid")) return "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20";
    if (c.includes("keter")) return "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20";
    if (c.includes("thaumiel")) return "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/20";
    if (c.includes("apollyon")) return "bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/20";
    return "bg-neutral-500/10 text-neutral-600 dark:text-neutral-300 border-neutral-500/20";
  };

  // Extract native Wikidot prev/next navigation links into React UI
  const wikiwalkNav = useMemo(() => {
    if (!doc?.html_content) return { prev: null as { slug: string; label: string } | null, next: null as { slug: string; label: string } | null };
    try {
      const parser = new DOMParser();
      const parsed = parser.parseFromString(doc.html_content, "text/html");
      const nav = parsed.querySelector(".footer-wikiwalk-nav");
      if (!nav) return { prev: null, next: null };

      const links = Array.from(nav.querySelectorAll("a"));
      const extractLink = (el: HTMLAnchorElement | undefined) => {
        if (!el) return null;
        const href = (el.getAttribute("href") || "").trim();
        const label = (el.textContent || "").trim();
        const rawSlug = href
          .replace(/^#\/read\//i, "")
          .replace(/^https?:\/\/(?:scp-wiki(?:-cn)?\.wikidot\.com)\//i, "")
          .replace(/^\/+|\/+$/g, "")
          .split(/[?#]/)[0]
          .trim()
          .toLowerCase();
        if (!rawSlug || rawSlug.startsWith("http") || !label) return null;
        return { slug: rawSlug, label };
      };

      const prev = extractLink(links[0]);
      const next = links.length >= 2 ? extractLink(links[links.length - 1]) : null;
      return {
        prev: prev && prev.slug !== slug.toLowerCase() ? prev : null,
        next: next && next.slug !== slug.toLowerCase() && (!prev || next.slug !== prev.slug) ? next : null
      };
    } catch {
      return { prev: null, next: null };
    }
  }, [doc, slug]);

  // Generate standalone HTML in memory for offline srcDoc embedding
  const standaloneHtml = useMemo(() => {
    if (!doc) return "";
    const stylesCombined = (doc.styles || []).join("\n");
    const isDark = readerTheme === "dark" || readerTheme === "oled";
    const defaultColor = isDark ? "#f5f5f7" : "#1d1d1f";

    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${doc.title}</title>
    ${stylesCombined}
    <style>
      html, body {
          height: auto !important;
          min-height: 0 !important;
          margin: 0;
          padding: 0;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", sans-serif;
          color: ${defaultColor};
          background-color: transparent;
          line-height: 1.6;
          overflow-y: hidden;
      }
      #page-content { padding: 8px 0; overflow-x: hidden; height: auto !important; }
      img { max-width: 100% !important; height: auto !important; }
      .collapsible-block-unfolded { transition: all 0.2s ease-in-out; }
      .footer-wikiwalk-nav { display: none !important; }
      .scp-relation-link {
          color: #0071e3 !important;
          font-weight: 600 !important;
          text-decoration: none !important;
          background: rgba(0, 113, 227, 0.08);
          border-bottom: 1.5px solid rgba(0, 113, 227, 0.4);
          padding: 1px 4px;
          border-radius: 4px;
          transition: all 0.15s ease-in-out;
          cursor: pointer;
      }
      .scp-relation-link:hover {
          background: rgba(0, 113, 227, 0.22);
          border-bottom-color: #0071e3;
          color: #0077ed !important;
      }
    </style>
</head>
<body>
    <div id="page-content">
        ${doc.html_content}
    </div>
    <script>
    document.addEventListener('DOMContentLoaded', function() {
        var pageContent = document.getElementById('page-content');
        var lastSentHeight = 0;

        function reportHeight() {
            if (!pageContent) return;
            var h = Math.ceil(pageContent.getBoundingClientRect().height || pageContent.scrollHeight);
            if (h > 0 && Math.abs(h - lastSentHeight) > 4) {
                lastSentHeight = h;
                window.parent.postMessage({ type: 'SCP_RESIZE', height: h }, '*');
            }
        }

        // Auto-linkify SCP mentions in text nodes (excluding tags, links, scripts, styles)
        function linkifyScpReferences() {
            if (!pageContent) return;

            var walker = document.createTreeWalker(
                pageContent,
                NodeFilter.SHOW_TEXT,
                {
                    acceptNode: function(node) {
                        if (!node.nodeValue || !node.nodeValue.match(/\\bSCP-(?:CN-)?(?:\\d+|[A-Z0-9]+(?:-J|-EX|-ARC)?)\\b/i)) {
                            return NodeFilter.FILTER_REJECT;
                        }
                        var parent = node.parentElement;
                        if (!parent) return NodeFilter.FILTER_REJECT;
                        var tag = parent.tagName.toUpperCase();
                        if (tag === 'A' || tag === 'SCRIPT' || tag === 'STYLE' || tag === 'BUTTON' || tag === 'INPUT' || tag === 'TEXTAREA') {
                            return NodeFilter.FILTER_REJECT;
                        }
                        if (parent.closest('.footer-wikiwalk-nav') || parent.closest('.licensebox')) {
                            return NodeFilter.FILTER_REJECT;
                        }
                        return NodeFilter.FILTER_ACCEPT;
                    }
                }
            );

            var textNodes = [];
            while (walker.nextNode()) {
                textNodes.push(walker.currentNode);
            }

            var regex = /\\b(SCP-(?:CN-)?(?:\\d+|[A-Z0-9]+(?:-J|-EX|-ARC)?))\\b/gi;
            textNodes.forEach(function(node) {
                var text = node.nodeValue;
                if (!text) return;
                var parts = [];
                var lastIndex = 0;
                var m;
                while ((m = regex.exec(text)) !== null) {
                    var fullMatch = m[0];
                    var targetSlug = fullMatch.toLowerCase();
                    if (targetSlug === "${slug.toLowerCase()}") continue;

                    if (m.index > lastIndex) {
                        parts.push(document.createTextNode(text.substring(lastIndex, m.index)));
                    }

                    var a = document.createElement('a');
                    a.href = '#/read/' + targetSlug;
                    a.setAttribute('data-scp', targetSlug);
                    a.className = 'scp-relation-link';
                    a.textContent = fullMatch;
                    a.title = '点击跳转至 ' + fullMatch + ' 档案';
                    parts.push(a);

                    lastIndex = regex.lastIndex;
                }

                if (parts.length > 0) {
                    if (lastIndex < text.length) {
                        parts.push(document.createTextNode(text.substring(lastIndex)));
                    }
                    var frag = document.createDocumentFragment();
                    parts.forEach(function(p) { frag.appendChild(p); });
                    if (node.parentNode) {
                        node.parentNode.replaceChild(frag, node);
                    }
                }
            });
        }

        try {
            linkifyScpReferences();
        } catch (e) {
            console.warn('Linkify error:', e);
        }

        // Unified link interceptor: prevent iframe SPA nesting & keep external links out of iframe
        document.addEventListener('click', function(e) {
            var link = e.target.closest('a');
            if (!link) return;

            // Keep Wikidot collapsible toggles handled by their own listeners
            if (link.classList.contains('collapsible-block-link')) {
                return;
            }

            var dataScp = link.getAttribute('data-scp');
            if (dataScp) {
                e.preventDefault();
                window.parent.postMessage({ type: 'SCP_NAVIGATE', slug: dataScp }, '*');
                return;
            }

            var href = (link.getAttribute('href') || '').trim();
            if (!href) return;

            // Internal app routes rewritten by scraper: #/read/scp-xxx
            var readMatch = href.match(/^#\\/read\\/([^?#]+)/i);
            if (readMatch && readMatch[1]) {
                e.preventDefault();
                window.parent.postMessage({ type: 'SCP_NAVIGATE', slug: readMatch[1] }, '*');
                return;
            }

            // Absolute SCP wiki article links (only redirect simple entry slugs)
            var wikiMatch = href.match(/^https?:\\/\\/(?:scp-wiki(?:-cn)?\\.wikidot\\.com)\\/(scp-[a-z0-9-]+)$/i);
            if (wikiMatch && wikiMatch[1]) {
                e.preventDefault();
                window.parent.postMessage({ type: 'SCP_NAVIGATE', slug: wikiMatch[1].toLowerCase() }, '*');
                return;
            }

            // Relative internal page paths (e.g. /scp-026)
            if (href.startsWith('/') && !href.startsWith('//')) {
                e.preventDefault();
                var relSlug = href.replace(/^\\/+|\\/+$/g, '').split(/[?#]/)[0];
                if (relSlug) {
                    window.parent.postMessage({ type: 'SCP_NAVIGATE', slug: relSlug }, '*');
                }
                return;
            }

            // External links: force open in new tab/browser, never inside the reader iframe
            if (/^https?:\\/\\//i.test(href) || href.startsWith('//')) {
                link.setAttribute('target', '_blank');
                link.setAttribute('rel', 'noopener noreferrer');
            }
        }, true);

        document.querySelectorAll('.collapsible-block').forEach(function(block) {
            var folded = block.querySelector('.collapsible-block-folded');
            var unfolded = block.querySelector('.collapsible-block-unfolded');
            var foldLinks = block.querySelectorAll('.collapsible-block-link');
            foldLinks.forEach(function(link) {
                link.addEventListener('click', function(e) {
                    e.preventDefault();
                    if (folded.style.display === 'none') {
                        folded.style.display = 'block';
                        unfolded.style.display = 'none';
                    } else {
                        folded.style.display = 'none';
                        unfolded.style.display = 'block';
                    }
                    setTimeout(reportHeight, 50);
                });
            });
        });

        if (window.ResizeObserver && pageContent) {
            var ro = new ResizeObserver(function() {
                reportHeight();
            });
            ro.observe(pageContent);
        }

        window.addEventListener('load', reportHeight);
        setTimeout(reportHeight, 200);
        setTimeout(reportHeight, 800);
    });
    </script>
</body>
</html>`;
  }, [doc, readerTheme]);

  // Background style based on readerTheme
  const themeContainerBg = {
    light: "bg-white dark:bg-apple-darkCard",
    sepia: "bg-[#fbf0d9] text-[#5f4b32] dark:bg-[#2b251f] dark:text-[#d7c4b7]",
    dark: "bg-[#1c1c1e] text-[#f5f5f7]",
    oled: "bg-black text-[#e5e5e7]"
  }[readerTheme];

  if (loading) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-12 animate-pulse space-y-6">
        <div className="h-6 w-32 bg-neutral-200 dark:bg-neutral-800 rounded-full" />
        <div className="h-12 w-64 bg-neutral-200 dark:bg-neutral-800 rounded-2xl" />
        <div className="h-96 w-full bg-neutral-200 dark:bg-neutral-800 rounded-3xl" />
      </div>
    );
  }

  if (error || !doc) {
    return (
      <div className="max-w-xl mx-auto px-4 py-24 text-center space-y-4">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-rose-500/10 text-rose-500 flex items-center justify-center font-bold text-xl">
          !
        </div>
        <h2 className="text-xl font-semibold">无法调取档案</h2>
        <p className="text-sm text-neutral-500">{error || "该项目编号在中文分部及主站均未检索到有效记录。"}</p>
        <button
          onClick={onBack}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-neutral-200 dark:bg-neutral-800 text-sm font-medium hover:bg-neutral-300 transition-colors cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4" />
          <span>返回目录</span>
        </button>
      </div>
    );
  }

  return (
    <div className="pb-32 animate-fadeIn">
      {/* Top Breadcrumb & Metadata Bar */}
      <div className="max-w-4xl mx-auto px-4 sm:px-6 pt-6 pb-4">
        <button
          onClick={onBack}
          className="inline-flex items-center gap-1 text-xs font-medium text-neutral-500 hover:text-neutral-900 dark:hover:text-white mb-4 transition-colors cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4" />
          <span>返回目录</span>
        </button>

        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-apple-border dark:border-apple-darkBorder">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-neutral-900 dark:text-neutral-100">
              {doc.title}
            </h1>
            <div className="text-xs text-neutral-400 mt-1 uppercase tracking-wider">{doc.slug}</div>
          </div>

          <div className="flex items-center gap-2">
            {/* Source Type Badge */}
            {doc.source_type === "cn_original" && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                <Star className="w-3.5 h-3.5 fill-amber-500" />
                CN 中文原创
              </span>
            )}
            {doc.source_type === "cn_translated" && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
                <Shield className="w-3.5 h-3.5" />
                官方人工精校
              </span>
            )}
            {doc.source_type === "en_ai_translated" && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/20">
                <Sparkles className="w-3.5 h-3.5" />
                Gemini 3 Flash 译制
              </span>
            )}

            {/* Object Class Badge */}
            {doc.object_class && (
              <span
                className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold border ${getClassBadge(
                  doc.object_class
                )}`}
              >
                {doc.object_class}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Main Reader Canvas (Isolated Sandboxed Frame) */}
      <div className="max-w-4xl mx-auto px-4 sm:px-6">
        <div
          className={`rounded-3xl border border-apple-border dark:border-apple-darkBorder shadow-apple transition-colors duration-300 p-4 sm:p-8 min-h-[70vh] ${themeContainerBg}`}
        >
          <iframe
            ref={iframeRef}
            srcDoc={standaloneHtml}
            title={doc.title}
            className="w-full border-none transition-all duration-300"
            style={{
              height: `${iframeHeight}px`,
              filter: readerTheme === "oled" || readerTheme === "dark" ? "none" : undefined
            }}
          />

          {/* Apple-style Prev / Next Article Navigation Bar */}
          {(wikiwalkNav.prev || wikiwalkNav.next) && (
            <div className="mt-8 pt-6 border-t border-black/10 dark:border-white/10 flex items-center justify-between gap-3">
              {wikiwalkNav.prev ? (
                <button
                  onClick={() => {
                    if (onSelectDoc) onSelectDoc(wikiwalkNav.prev!.slug);
                    else window.location.hash = `#/read/${wikiwalkNav.prev!.slug}`;
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-neutral-100/90 dark:bg-neutral-800/80 hover:bg-apple-blue/10 hover:text-apple-blue border border-black/5 dark:border-white/10 text-sm font-medium text-neutral-700 dark:text-neutral-200 transition-all cursor-pointer group"
                >
                  <ChevronLeft className="w-4 h-4 group-hover:-translate-x-0.5 transition-transform shrink-0" />
                  <div className="text-left">
                    <div className="text-[10px] text-neutral-400 leading-none mb-0.5">上一篇</div>
                    <div className="font-semibold leading-tight">{wikiwalkNav.prev.label}</div>
                  </div>
                </button>
              ) : (
                <div />
              )}

              {wikiwalkNav.next ? (
                <button
                  onClick={() => {
                    if (onSelectDoc) onSelectDoc(wikiwalkNav.next!.slug);
                    else window.location.hash = `#/read/${wikiwalkNav.next!.slug}`;
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-neutral-100/90 dark:bg-neutral-800/80 hover:bg-apple-blue/10 hover:text-apple-blue border border-black/5 dark:border-white/10 text-sm font-medium text-neutral-700 dark:text-neutral-200 transition-all cursor-pointer group"
                >
                  <div className="text-right">
                    <div className="text-[10px] text-neutral-400 leading-none mb-0.5">下一篇</div>
                    <div className="font-semibold leading-tight">{wikiwalkNav.next.label}</div>
                  </div>
                  <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform shrink-0" />
                </button>
              ) : (
                <div />
              )}
            </div>
          )}

          {/* Cross-Document Relation Knowledge Graph Card */}
          {relations && (relations.references.length > 0 || relations.referenced_by.length > 0) && (
            <div className="mt-10 pt-8 border-t border-black/10 dark:border-white/10">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-apple-blue/10 dark:bg-apple-blue/20 text-apple-blue flex items-center justify-center shrink-0">
                    <Network className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="font-bold text-base text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
                      关联收容档案网络
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-apple-blue/10 text-apple-blue dark:bg-apple-blue/20">
                        {relations.references.length + relations.referenced_by.length} 项关联
                      </span>
                    </h3>
                    <p className="text-xs text-neutral-400">
                      智能检索全文交互实验、跨项目测试与收容协同记录
                    </p>
                  </div>
                </div>

                {/* Segmented Switcher Pill */}
                <div className="flex items-center p-1 bg-neutral-200/60 dark:bg-neutral-800/80 rounded-full self-start sm:self-auto border border-black/5 dark:border-white/5 shrink-0">
                  <button
                    onClick={() => setActiveRelationTab("references")}
                    className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium cursor-pointer transition-all ${
                      activeRelationTab === "references"
                        ? "bg-white dark:bg-apple-darkElevated text-neutral-900 dark:text-white shadow-sm font-semibold"
                        : "text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
                    }`}
                  >
                    <ArrowUpRight className="w-3.5 h-3.5 text-blue-500" />
                    <span>本文提及 ({relations.references.length})</span>
                  </button>
                  <button
                    onClick={() => setActiveRelationTab("referenced_by")}
                    className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium cursor-pointer transition-all ${
                      activeRelationTab === "referenced_by"
                        ? "bg-white dark:bg-apple-darkElevated text-neutral-900 dark:text-white shadow-sm font-semibold"
                        : "text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
                    }`}
                  >
                    <GitPullRequest className="w-3.5 h-3.5 text-amber-500" />
                    <span>被提及于 ({relations.referenced_by.length})</span>
                  </button>
                </div>
              </div>

              {/* Items Grid */}
              {(() => {
                const currentList = activeRelationTab === "references" ? relations.references : relations.referenced_by;
                if (currentList.length === 0) {
                  return (
                    <div className="py-8 text-center text-xs text-neutral-400 bg-black/5 dark:bg-white/5 rounded-2xl">
                      {activeRelationTab === "references"
                        ? "本文正文未提及其他收容项目"
                        : "暂无其他已知收容档案交叉引用本篇记录"}
                    </div>
                  );
                }
                return (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {currentList.map((item) => (
                      <button
                        key={item.slug}
                        onClick={() => {
                          if (onSelectDoc) onSelectDoc(item.slug);
                          else window.location.hash = `#/read/${item.slug}`;
                        }}
                        className="p-4 rounded-2xl bg-white/70 dark:bg-neutral-800/60 border border-apple-border dark:border-apple-darkBorder hover:border-apple-blue/40 hover:shadow-apple-hover hover:-translate-y-0.5 transition-all text-left flex flex-col justify-between group cursor-pointer"
                      >
                        <div>
                          <div className="flex items-center justify-between mb-1.5">
                            <span className="text-xs font-bold text-apple-blue uppercase tracking-wider">
                              {item.slug.toUpperCase()}
                            </span>
                            <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-apple-blue/10 text-apple-blue dark:bg-apple-blue/20">
                              提及 {item.mention_count} 次
                            </span>
                          </div>
                          <div className="font-semibold text-sm text-neutral-800 dark:text-neutral-100 group-hover:text-apple-blue transition-colors mb-2">
                            {item.title}
                          </div>
                          {item.snippet && (
                            <p className="text-xs text-neutral-500 dark:text-neutral-400 line-clamp-2 leading-relaxed bg-black/5 dark:bg-white/5 p-2 rounded-xl italic">
                              “{item.snippet}”
                            </p>
                          )}
                        </div>

                        <div className="flex items-center justify-end mt-3 text-xs font-medium text-apple-blue group-hover:translate-x-1 transition-transform">
                          <span>立即查阅关联档案</span>
                          <ArrowRight className="w-3.5 h-3.5 ml-1" />
                        </div>
                      </button>
                    ))}
                  </div>
                );
              })()}
            </div>
          )}
        </div>
      </div>

      {/* Apple Floating Dynamic Capsule Toolbar (Bottom Floating) */}
      <div
        className="fixed inset-x-0 flex justify-center z-40 px-4 pointer-events-none transition-all duration-200"
        style={{ bottom: "calc(1.5rem + var(--sab))" }}
      >
        <div className="glass-pill rounded-full border border-black/10 dark:border-white/15 px-3 py-2 flex items-center gap-1 sm:gap-2 pointer-events-auto shadow-2xl transition-all duration-200">
          {/* Bookmark Button */}
          <button
            onClick={toggleBookmark}
            title={isBookmarked ? "已收藏" : "加入书签"}
            className={`p-2 rounded-full transition-colors cursor-pointer ${
              isBookmarked
                ? "bg-amber-500 text-white"
                : "text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800"
            }`}
          >
            {isBookmarked ? <BookmarkCheck className="w-4 h-4" /> : <Bookmark className="w-4 h-4" />}
          </button>

          <div className="w-[1px] h-4 bg-neutral-300 dark:bg-neutral-700 mx-1" />

          {/* Theme Palette Switcher */}
          <div className="flex items-center gap-1">
            <button
              onClick={() => setReaderTheme("light")}
              title="明亮模式"
              className={`w-6 h-6 rounded-full border border-neutral-300 bg-white transition-transform ${
                readerTheme === "light" ? "scale-110 ring-2 ring-apple-blue" : "hover:scale-105"
              }`}
            />
            <button
              onClick={() => setReaderTheme("sepia")}
              title="羊皮纸模式"
              className={`w-6 h-6 rounded-full border border-neutral-400 bg-[#fbf0d9] transition-transform ${
                readerTheme === "sepia" ? "scale-110 ring-2 ring-amber-500" : "hover:scale-105"
              }`}
            />
            <button
              onClick={() => setReaderTheme("dark")}
              title="夜间深灰"
              className={`w-6 h-6 rounded-full border border-neutral-600 bg-[#1c1c1e] transition-transform ${
                readerTheme === "dark" ? "scale-110 ring-2 ring-apple-blue" : "hover:scale-105"
              }`}
            />
            <button
              onClick={() => setReaderTheme("oled")}
              title="极致纯黑"
              className={`w-6 h-6 rounded-full border border-neutral-700 bg-black transition-transform ${
                readerTheme === "oled" ? "scale-110 ring-2 ring-apple-blue" : "hover:scale-105"
              }`}
            />
          </div>

          <div className="w-[1px] h-4 bg-neutral-300 dark:bg-neutral-700 mx-1" />

          {/* Force Refresh / Re-translate */}
          <button
            onClick={() => fetchDoc(true)}
            title="强制刷新并重新抓取/翻译"
            className="p-2 rounded-full text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
          </button>

          {/* External Wiki Source Link */}
          <a
            href={
              doc.source_type === "en_ai_translated"
                ? `https://scp-wiki.wikidot.com/${doc.slug}`
                : `https://scp-wiki-cn.wikidot.com/${doc.slug}`
            }
            target="_blank"
            rel="noreferrer"
            title="在官方 Wikidot 官网中打开"
            className="p-2 rounded-full text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
          >
            <ExternalLink className="w-4 h-4" />
          </a>
        </div>
      </div>
    </div>
  );
};
