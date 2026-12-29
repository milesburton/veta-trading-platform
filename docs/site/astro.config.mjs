import { fileURLToPath } from "node:url";
import { defineConfig } from "astro/config";
import react from "@astrojs/react";
import starlight from "@astrojs/starlight";

const frontendSrc = fileURLToPath(
  new URL("../../frontend/src", import.meta.url),
);
const docsBase = "/veta-trading-platform";

const docsNodeModules = fileURLToPath(
  new URL("./node_modules", import.meta.url),
);

const docsData = fileURLToPath(new URL("./src/data", import.meta.url));
const docsComponents = fileURLToPath(
  new URL("./src/components", import.meta.url),
);

export default defineConfig({
  site: "https://milesburton.github.io",
  base: docsBase,
  vite: {
    resolve: {
      alias: {
        "@veta/frontend": frontendSrc,
        "@docs/data": docsData,
        "@docs/components": docsComponents,
        "@preact/signals-react": `${docsNodeModules}/@preact/signals-react`,
        react: `${docsNodeModules}/react`,
        "react-dom": `${docsNodeModules}/react-dom`,
      },
    },
  },
  integrations: [
    react(),
    starlight({
      title: "VETA Trading Platform",
      description:
        "A near real-world equities and fixed income trading platform for paper trading and learning market dynamics.",
      social: [],
      favicon: "/favicon.png",
      logo: {
        alt: "VETA",
        src: "./src/assets/logo.png",
      },
      editLink: {
        baseUrl:
          "https://github.com/milesburton/veta-trading-platform/edit/main/docs/site/",
      },
      sidebar: [
        {
          label: "Getting Started",
          items: [
            { label: "Overview", slug: "guides/overview" },
            { label: "Quick start", slug: "guides/quick-start" },
            { label: "Personas", slug: "guides/personas" },
          ],
        },
        {
          label: "User Guide",
          items: [
            {
              label: "Trading",
              items: [
                { label: "Placing orders", slug: "user-guide/placing-orders" },
                { label: "Managing orders", slug: "user-guide/managing-orders" },
                { label: "Algo trading", slug: "user-guide/algo-trading" },
                { label: "Risk controls", slug: "user-guide/risk-controls" },
              ],
            },
            {
              label: "Markets",
              items: [
                { label: "Market monitoring", slug: "user-guide/market-monitoring" },
                { label: "Panels in their own window", slug: "ux/panel-windows" },
                { label: "Finding instruments", slug: "user-guide/finding-instruments" },
                { label: "Fixed income", slug: "user-guide/fixed-income" },
              ],
            },
            { label: "Admin tools", slug: "user-guide/admin-tools" },
            { label: "Accessibility statement", slug: "user-guide/accessibility" },
          ],
        },
        {
          label: "Architecture",
          items: [
            { label: "Overview", slug: "platform/architecture" },
            { label: "Edge architecture", slug: "platform/edge-architecture" },
            { label: "Service map", slug: "platform/services" },
            { label: "Market Simulator internals", slug: "platform/market-simulator" },
            { label: "Algo strategies", slug: "platform/algos" },
            { label: "Smart Order Router", slug: "platform/smart-order-router" },
            { label: "Dark Pool", slug: "platform/dark-pool" },
            { label: "MiFID II", slug: "platform/mifid-ii" },
            { label: "RFQ", slug: "platform/post-trade-rfq" },
            { label: "Rates book", slug: "platform/rates-book" },
            { label: "Rates RFQ", slug: "platform/rates-rfq" },
            { label: "Bermudan swaptions", slug: "platform/rates-bermudan" },
            { label: "Rates post-trade", slug: "platform/rates-post-trade" },
            { label: "Desk chat", slug: "platform/desk-chat" },
            { label: "Central Counterparty (CCP)", slug: "platform/post-trade-ccp" },
            { label: "Risk controls", slug: "platform/risk" },
            { label: "Risk architecture", slug: "platform/risk-architecture" },
            { label: "Data classification", slug: "platform/data-classification" },
            { label: "FIX protocol", slug: "platform/fix-protocol" },
            { label: "Scenarios", slug: "platform/scenarios" },
            { label: "LLM advisory", slug: "platform/llm-advisory" },
            {
              label: "Service reference",
              items: [
                { label: "EMS", slug: "platform/services/ems" },
                { label: "Risk Engine", slug: "platform/services/risk-engine" },
                { label: "Signal Engine", slug: "platform/services/signal-engine" },
                { label: "Market Data Adapters", slug: "platform/services/market-data-adapters" },
                { label: "News Aggregator", slug: "platform/services/news-aggregator" },
              ],
            },
          ],
        },
        {
          label: "Operations",
          items: [
            {
              label: "Strategy",
              items: [
                { label: "Overview", slug: "platform/operations-strategy" },
                { label: "Current state", slug: "platform/operations-strategy/current-state" },
                { label: "SLOs and DORA", slug: "platform/operations-strategy/slos" },
                { label: "Target architecture", slug: "platform/operations-strategy/target-architecture" },
                { label: "Operational discipline", slug: "platform/operations-strategy/discipline" },
                { label: "Migration path", slug: "platform/operations-strategy/migration-path" },
                { label: "Scope and decisions", slug: "platform/operations-strategy/scope" },
              ],
            },
            {
              label: "Decision records",
              items: [
                { label: "Overview", slug: "platform/decisions" },
                { label: "0001 Zero-downtime deploys on plain compose", slug: "platform/decisions/0001-rolling-deploys-on-plain-compose" },
                { label: "0002 Blue-green deploys", slug: "platform/decisions/0002-blue-green-deploys" },
                { label: "0003 Market-session and auction enforcement", slug: "platform/decisions/0003-market-session-and-auction-enforcement" },
                { label: "0004 FIX pre-trade risk checks without full OMS integration", slug: "platform/decisions/0004-fix-risk-check-without-oms-integration" },
                { label: "0005 Deploy accessibility via a gateway-only health gate", slug: "platform/decisions/0005-deploy-visibility-gateway-health-gate" },
                { label: "0006 Discord triage LLM provider", slug: "platform/decisions/0006-discord-triage-llm-provider" },
                { label: "0007 Vite+ frontend toolchain", slug: "platform/decisions/0007-vite-plus-frontend-toolchain" },
                { label: "0008 Move the backend from Deno to Node.js", slug: "platform/decisions/0008-backend-on-nodejs" },
                { label: "0009 Service boundaries and the shared platform layer", slug: "platform/decisions/0009-service-boundaries" },
                { label: "0010 Keep supervisord as the development runner and guard parity with compose", slug: "platform/decisions/0010-supervisord-as-dev-runner" },
                { label: "0011 Recover from the Postgres journal, not Redpanda topic snapshots", slug: "platform/decisions/0011-recovery-from-journal-not-topic-snapshots" },
                { label: "0012 Plain HTTP between services, mTLS declared a non-goal", slug: "platform/decisions/0012-no-mtls-between-services" },
                { label: "0013 Edge denial of service posture without a CDN or WAF", slug: "platform/decisions/0013-edge-denial-of-service-posture" },
                { label: "0014 Host quick-trade parsing in llm-advisory, not the on-demand worker", slug: "platform/decisions/0014-quick-trade-parsing-in-llm-advisory" },
                { label: "0015 MiFID II controls are a simulation with a stated boundary", slug: "platform/decisions/0015-mifid-ii-simulation-boundary" },
                { label: "0016 Audit log storage and verification for multi-year retention", slug: "platform/decisions/0016-audit-log-multi-year-retention" },
                { label: "0017 OIDC sign-in and MFA through self-hosted Authentik", slug: "platform/decisions/0017-oidc-sign-in-with-authentik" },
                { label: "0018 Passive child orders rest on the venue until filled or expired", slug: "platform/decisions/0018-resting-passive-child-orders" },
                { label: "0019 New algos run as plugins in one algo-host service", slug: "platform/decisions/0019-algo-host-plugin-strategies" },
                { label: "0020 Market-making orders quote both sides under one parent", slug: "platform/decisions/0020-market-making-parent-orders" },
                { label: "0021 Multi-leg orders work linked legs under one parent", slug: "platform/decisions/0021-linked-leg-orders" },
                { label: "0022 Row-level entitlements with group bitmasks", slug: "platform/decisions/0022-row-level-entitlements" },
                { label: "0023 No cap on session extensions", slug: "platform/decisions/0023-unlimited-session-extensions" },
              ],
            },
            {
              label: "Observability",
              items: [
                { label: "Overview", slug: "platform/observability" },
                { label: "LGTM stack", slug: "platform/observability/lgtm" },
                { label: "Log collection and search", slug: "platform/observability/logs" },
                { label: "Distributed tracing", slug: "platform/observability/tracing" },
                { label: "Alert routing", slug: "platform/observability/alerts" },
                { label: "User bug reports", slug: "platform/observability/bug-reports" },
                { label: "Session replay", slug: "platform/observability/replay" },
              ],
            },
            { label: "Mission Control", slug: "mission-control" },
            {
              label: "Supporting services",
              collapsed: true,
              items: [
                { label: "Overview", slug: "platform/supporting-services" },
                { label: "Traefik", slug: "platform/supporting/traefik" },
                { label: "Egress proxy", slug: "platform/supporting/egress-proxy" },
                { label: "Synthetic probe", slug: "platform/supporting/synthetic-probe" },
                { label: "veta-auto-pull", slug: "platform/supporting/veta-auto-pull" },
                { label: "veta-tunnel", slug: "platform/supporting/veta-tunnel" },
                { label: "veta-host-prune", slug: "platform/supporting/veta-host-prune" },
                { label: "OpenBao", slug: "platform/supporting/openbao" },
                { label: "Authentik", slug: "platform/supporting/authentik" },
                { label: "Disk monitor", slug: "platform/supporting/disk-monitor" },
                { label: "Postgres backup", slug: "platform/supporting/postgres-backup" },
                { label: "Full platform backup", slug: "platform/supporting/full-backup" },
                { label: "db-migrate", slug: "platform/supporting/db-migrate" },
                { label: "Redpanda console", slug: "platform/supporting/redpanda-console" },
                { label: "NVIDIA Spark", slug: "platform/supporting/nvidia-spark" },
              ],
            },
            { label: "Security posture", slug: "platform/security" },
            { label: "Threat model", slug: "platform/threat-model" },
            { label: "Security audit, May 2026", slug: "platform/security-audit-2026-05-11" },
            { label: "Professional standards", slug: "platform/professional-standards" },
            { label: "Screenshots", slug: "platform/screenshots" },
          ],
        },
        {
          label: "Development",
          items: [
            { label: "Coding approach", slug: "development/coding-approach" },
            { label: "Project structure", slug: "development/structure" },
            { label: "Frontend toolchain", slug: "development/frontend-toolchain" },
            {
              label: "Testing",
              items: [
                { label: "Overview", slug: "development/testing" },
                { label: "Unit tests", slug: "development/testing/unit" },
                { label: "Playwright E2E", slug: "development/testing/playwright" },
                { label: "Electron E2E", slug: "development/testing/electron" },
                { label: "Smoke tests", slug: "development/testing/smoke" },
                { label: "Visual anomalies", slug: "development/testing/visual-anomalies" },
                { label: "Accessibility (WCAG 2.2 AA)", slug: "development/testing/accessibility" },
                { label: "Testcontainers", slug: "development/testing/testcontainers" },
                { label: "k6 load testing", slug: "development/testing/k6-load-testing" },
                { label: "Continuous load generator", slug: "development/testing/loadgen" },
              ],
            },
            { label: "CI / CD", slug: "development/ci-cd" },
            { label: "Deployment", slug: "development/deployment" },
            { label: "Shared modules", slug: "development/shared-modules" },
            { label: "Source references", slug: "development/source-references" },
            { label: "Contributing", slug: "development/contributing" },
            { label: "Style guide", slug: "development/style-guide" },
            { label: "Component kitchen sink", slug: "development/components" },
            { label: "Component dependency graph", slug: "development/components/component-dependency-graph" },
            {
              label: "AI playbooks",
              items: [
                { label: "Overview", slug: "development/playbooks" },
                { label: "Add a new algo", slug: "development/playbooks/add-algo-strategy" },
                { label: "Add a dashboard panel", slug: "development/playbooks/add-dashboard-panel" },
                { label: "Debug a Grafana panel", slug: "development/playbooks/debug-grafana-panel" },
                { label: "Smoke-check the platform", slug: "development/playbooks/smoke-check" },
                { label: "Triage an incident", slug: "development/playbooks/incident-triage" },
                { label: "Shut down the platform", slug: "development/playbooks/shutdown-platform" },
              ],
            },
          ],
        },
        {
          label: "Reference",
          items: [
            { label: "Glossary", slug: "reference/glossary" },
            { label: "API gateway", slug: "reference/api-gateway" },
            { label: "Route exposure", slug: "reference/route-exposure" },
            { label: "RBAC & permissions", slug: "reference/rbac" },
            { label: "Panel reference", slug: "reference/panels" },
            { label: "Migrations", slug: "reference/migrations" },
            { label: "Performance", slug: "analytics/performance" },
            { label: "Tech stack", slug: "reference/tech-stack" },
            { label: "Accessibility conformance report", slug: "reference/accessibility-conformance-report" },
          ],
        },
      ],
      customCss: ["./src/styles/tailwind.css", "./src/styles/custom.css"],
      components: {
        Header: "./src/components/Header.astro",
      },
      head: [
        {
          tag: "script",
          attrs: { type: "module" },
          content: `
            import mermaid from "https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs";

            function resolveTheme() {
              const attr = document.documentElement.dataset.theme;
              if (attr === "light") return "default";
              if (attr === "dark") return "dark";
              return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "default";
            }

            function configure() {
              mermaid.initialize({
                startOnLoad: false,
                theme: resolveTheme(),
                securityLevel: "loose",
                flowchart: { htmlLabels: true },
              });
            }
            configure();

            function extractMermaidSource(pre) {
              const lineNodes = pre.querySelectorAll(".ec-line .code");
              if (lineNodes.length > 0) {
                return Array.from(lineNodes)
                  .map((line) => (line.textContent ?? "").replace(/\u00a0/g, " "))
                  .join("\\n")
                  .trim();
              }
              const code = pre.querySelector("code");
              return (code?.textContent ?? "").replace(/\u00a0/g, " ").trim();
            }

            const sources = new WeakMap();

            document.querySelectorAll('pre[data-language="mermaid"]').forEach((pre) => {
              const source = extractMermaidSource(pre);
              if (!source) return;
              const figure = pre.closest("figure") || pre.closest(".expressive-code") || pre;
              const div = document.createElement("div");
              div.classList.add("mermaid");
              div.textContent = source;
              sources.set(div, source);
              figure.replaceWith(div);
            });
            await mermaid.run();
            bindMermaidLightbox();

            // Click-to-expand on rendered mermaid diagrams. The shared
            // .veta-lightbox styles are extended in custom.css to handle
            // SVG children with overflow:auto so wide diagrams remain
            // navigable inside the modal.
            function openMermaidLightbox(sourceNode) {
              const svg = sourceNode.querySelector("svg");
              if (!svg) return;
              const overlay = document.createElement("div");
              overlay.className = "veta-lightbox veta-lightbox--mermaid";
              overlay.setAttribute("role", "dialog");
              overlay.setAttribute("aria-modal", "true");
              overlay.setAttribute("aria-label", "Diagram preview");
              const inner = document.createElement("div");
              inner.className = "veta-lightbox-scroll";
              const clone = svg.cloneNode(true);
              // Strip width/height so the SVG uses its intrinsic viewBox
              // dimensions; CSS controls the rendered size.
              clone.removeAttribute("width");
              clone.removeAttribute("height");
              clone.removeAttribute("style");
              inner.appendChild(clone);
              const closeBtn = document.createElement("button");
              closeBtn.type = "button";
              closeBtn.className = "veta-lightbox-close";
              closeBtn.setAttribute("aria-label", "Close diagram preview");
              closeBtn.textContent = "×";
              overlay.append(inner, closeBtn);
              document.body.append(overlay);
              document.body.style.overflow = "hidden";

              function close() {
                overlay.remove();
                document.body.style.overflow = "";
                document.removeEventListener("keydown", onKey);
              }
              function onKey(e) {
                if (e.key === "Escape") close();
              }
              // Close on overlay click but not on diagram-content click.
              overlay.addEventListener("click", (e) => {
                if (e.target === overlay || e.target === inner) close();
              });
              closeBtn.addEventListener("click", close);
              document.addEventListener("keydown", onKey);
            }

            function bindMermaidLightbox() {
              for (const node of document.querySelectorAll(".mermaid")) {
                if (node.dataset.lightboxBound === "1") continue;
                node.dataset.lightboxBound = "1";
                node.style.cursor = "zoom-in";
                node.title = "Click to expand";
                node.addEventListener("click", () => openMermaidLightbox(node));
              }
            }

            async function rerenderAll() {
              configure();
              const nodes = document.querySelectorAll(".mermaid");
              for (const node of nodes) {
                const src = sources.get(node);
                if (!src) continue;
                node.removeAttribute("data-processed");
                node.innerHTML = src;
                delete node.dataset.lightboxBound;
              }
              await mermaid.run({ nodes });
              bindMermaidLightbox();
            }

            const observer = new MutationObserver((mutations) => {
              for (const m of mutations) {
                if (m.type === "attributes" && m.attributeName === "data-theme") {
                  rerenderAll();
                  return;
                }
              }
            });
            observer.observe(document.documentElement, { attributes: true });
          `,
        },
        {
          tag: "script",
          attrs: { type: "module" },
          content: `
            // Lightbox: click any content image to open it full-screen.
            // Click anywhere or press Esc to close.
            const SELECTOR = ".sl-markdown-content img:not(.sl-no-zoom):not([data-no-zoom])";

            function openLightbox(src, alt) {
              const overlay = document.createElement("div");
              overlay.className = "veta-lightbox";
              overlay.setAttribute("role", "dialog");
              overlay.setAttribute("aria-modal", "true");
              overlay.setAttribute("aria-label", alt || "Image preview");
              const img = document.createElement("img");
              img.src = src;
              img.alt = alt || "";
              const closeBtn = document.createElement("button");
              closeBtn.type = "button";
              closeBtn.className = "veta-lightbox-close";
              closeBtn.setAttribute("aria-label", "Close image preview");
              closeBtn.textContent = "×";
              overlay.append(img, closeBtn);
              document.body.append(overlay);
              document.body.style.overflow = "hidden";

              function close() {
                overlay.remove();
                document.body.style.overflow = "";
                document.removeEventListener("keydown", onKey);
              }
              function onKey(e) {
                if (e.key === "Escape") close();
              }
              overlay.addEventListener("click", close);
              document.addEventListener("keydown", onKey);
            }

            function bind() {
              for (const img of document.querySelectorAll(SELECTOR)) {
                if (img.dataset.lightboxBound === "1") continue;
                img.dataset.lightboxBound = "1";
                img.style.cursor = "zoom-in";
                img.addEventListener("click", () => openLightbox(img.src, img.alt));
              }
            }
            bind();
            // Re-bind when Starlight swaps content via client navigation.
            new MutationObserver(bind).observe(document.body, { childList: true, subtree: true });
          `,
        },
        {
          tag: "script",
          attrs: { type: "module" },
          content: `
            // Hyperlink copy: clicking any heading anchor or external link in
            // the markdown content copies the URL to the clipboard, with a
            // brief inline toast confirming the copy. Normal navigation still
            // happens for non-anchor links via shift/ctrl/cmd-click.
            const HEADING_SELECTOR = ".sl-markdown-content :is(h2, h3, h4, h5, h6)";

            function showToast(target, message) {
              const toast = document.createElement("span");
              toast.className = "veta-copy-toast";
              toast.textContent = message;
              target.appendChild(toast);
              requestAnimationFrame(() => toast.classList.add("is-visible"));
              setTimeout(() => {
                toast.classList.remove("is-visible");
                setTimeout(() => toast.remove(), 200);
              }, 1300);
            }

            async function copy(text) {
              try {
                await navigator.clipboard.writeText(text);
                return true;
              } catch {
                return false;
              }
            }

            function bindHeadingCopy() {
              for (const heading of document.querySelectorAll(HEADING_SELECTOR)) {
                if (!heading.id || heading.dataset.copyBound === "1") continue;
                heading.dataset.copyBound = "1";
                const btn = document.createElement("button");
                btn.type = "button";
                btn.className = "veta-anchor-copy";
                btn.setAttribute("aria-label", "Copy link to this section");
                btn.title = "Copy link";
                btn.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>';
                btn.addEventListener("click", async (e) => {
                  e.preventDefault();
                  const url = new URL(window.location.href);
                  url.hash = heading.id;
                  const ok = await copy(url.toString());
                  showToast(heading, ok ? "Copied" : "Press ⌘C");
                });
                heading.appendChild(btn);
              }
            }

            bindHeadingCopy();
            new MutationObserver(bindHeadingCopy).observe(document.body, { childList: true, subtree: true });
          `,
        },
      ],
    }),
  ],
});
