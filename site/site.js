// Mounts Congiuntura Agent inside the dashboard page: the chat (the vendored
// runtime) and the model settings panel (settings.js). Load it with:
//   <script type="module" src="site.js"></script>
// The page needs the mount markup in index.html (#assistant section).
import { App } from "./script.js";

export class AssistantMount {
  static GREETING = "I'm Congiuntura Agent. I can answer questions about the European economic outlook — press releases from Eurostat, Istat, INE, INSEE, Destatis and CSO — and look up upcoming statistical releases. I can also set the page's filters for you.";
  static GREETING_WITHOUT_KEY = "I'm Congiuntura Agent. To answer, I need a model provider: open ⚙ AI model settings below, connect Otari or OpenRouter, or paste an API key, then select Save and start. Your key stays in this browser.";
  static STATUS_NEEDS_KEY = "Congiuntura Agent needs your AI provider key. Open ⚙ AI model settings below to connect one.";
  static STATUS_CONNECTED = "Congiuntura Agent is connected.";
  static STATUS_FAILED = "Congiuntura Agent could not load. You can still use the page directly.";

  // No irreversible actions on this page, so no confirmation dialogs.
  static DIALOGS = {};

  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    let engine;
    try {
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      engine = booted.engine;
    } catch (error) {
      // The page must keep working without the assistant.
      status.textContent = AssistantMount.STATUS_FAILED;
      console.error("Assistant startup failed", error);
      return null;
    }
    AssistantMount.engine = engine;
    AssistantMount.defaultReview = engine.onActionConfirm;
    engine.onActionConfirm = AssistantMount.review;
    AssistantMount.defaultConsent = engine.onConsent;
    engine.onConsent = AssistantMount.consent;

    // Without a key the chat cannot answer yet. This is the same test as the
    // runtime's "API key required" badge in runtime/ui.js.
    const connected = () => !engine.mockLLM && !engine.publisherFundedLLM
      && Boolean(engine.byokKey) && engine.byokKey !== "demo";
    AssistantMount.describe(status, connected());
    AssistantMount.greet(connected());

    // The settings panel replaces the runtime's own block (hidden in
    // styles.css). It reports every change, so the status line and the welcome
    // message follow the setup in use.
    try {
      const { mountSettings } = await import("./settings.js");
      mountSettings(document.querySelector("#model-settings"), {
        engine,
        manifest: engine.top?.manifest,
        onChange: (state) => {
          AssistantMount.describe(status, state.connected);
          AssistantMount.greet(state.connected);
        },
      });
    } catch (error) {
      // The chat still works on the setup it started with.
      console.error("Model settings could not start", error);
      const body = document.querySelector("#model-settings .assistant-panel-body");
      if (body) body.textContent = "AI model settings could not start. Reload the page once.";
    }
    return engine;
  }

  static describe(status, isConnected) {
    status.textContent = isConnected
      ? AssistantMount.STATUS_CONNECTED
      : AssistantMount.STATUS_NEEDS_KEY;
  }

  static greet(isConnected) {
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) {
      first.textContent = isConnected
        ? AssistantMount.GREETING
        : AssistantMount.GREETING_WITHOUT_KEY;
    }
  }

  /**
   * Confirmation callback. This page has no irreversible actions, so everything
   * goes to the runtime's default dialog (which nothing here triggers).
   */
  static async review(items) {
    const confirmed = await AssistantMount.defaultReview(items);
    AssistantMount.keepFocusInChat();
    return confirmed;
  }

  /**
   * Ask the visitor, with the runtime's consent card, whether to contact a
   * third-party origin (the data MCP server). Focus the card while it waits.
   */
  static async consent(info) {
    const answer = AssistantMount.defaultConsent(info);
    AssistantMount.focusConsentCard();
    const decision = await answer;
    AssistantMount.keepFocusInChat();
    return decision;
  }

  static focusConsentCard() {
    const cards = document.querySelectorAll("#ns-msgs .ns-consent");
    const card = cards[cards.length - 1];
    const title = card ? card.querySelector(".ns-consent-title") : null;
    if (!title) {
      return;
    }
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", title.textContent);
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest("#agent-app")) {
      return;
    }
    title.tabIndex = -1;
    title.focus();
  }

  static keepFocusInChat() {
    if (document.activeElement === document.body || document.activeElement === null) {
      document.querySelector("#ns-input")?.focus();
    }
  }
}

// Links to the settings and instructions panels open them: a browser need not
// expand a <details> that a link points at.
function openLinkedPanel(event) {
  const link = event.target?.closest?.('a[href^="#"]');
  const panel = link ? document.getElementById(link.getAttribute("href").slice(1)) : null;
  if (panel instanceof HTMLDetailsElement) panel.open = true;
}

// Boot only in a browser. Node tests import this file to check the greeting.
if (typeof window !== "undefined") {
  document.addEventListener("click", openLinkedPanel);
  await AssistantMount.start();
}
