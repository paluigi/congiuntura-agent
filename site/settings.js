// Model settings for Congiuntura Agent: which key, provider URL and model the
// assistant uses, and the visitor's saved setups.
//
// This panel replaces the settings block of the vendored runtime (hidden in
// styles.css, but left in the page because its send-time checks still run)
// without editing that runtime. It relies on these runtime members:
//   engine.byokKey, routerOverride, modelOverride, mockLLM, publisherFundedLLM,
//   userRouter, top.llm, top.manifest, top.network, trace
//   selectTopRouter (engine.js), LlmClient (llm.js), the byok.js store,
//   API_KEY_PROVIDERS / providerForApiKey (ui.js), InUseLine, the Connect modules.

import {
  deleteByokProfile,
  guessByokProfileName,
  loadByokStore,
  loadTabByokSetup,
  portableByokRouter,
  resolveByokRouter,
  saveTabByokSetup,
  selectByokProfile,
  upsertByokProfile,
} from "./runtime/byok.js";
import { isPublisherFundedRouter, selectTopRouter } from "./runtime/engine.js";
import { LlmClient } from "./runtime/llm.js";
import { normalizeModelName } from "./runtime/model.js";
import { InUseLine } from "./runtime/in-use-line.js";
import { API_KEY_PROVIDERS, providerForApiKey } from "./runtime/ui.js";
import { OpenRouterConnect } from "./runtime/openrouter-connect.js";
import { OtariConnect } from "./runtime/otari-connect.js";

const CUSTOM_PROVIDER = "custom";

// The runtime's storage, behind the four calls the controller needs.
const browserStore = {
  load: () => loadByokStore(),
  upsert: (profile, options) => upsertByokProfile(profile, options),
  remove: (id) => deleteByokProfile(id),
  select: (id) => selectByokProfile(id),
  saveTab: (setup) => saveTabByokSetup(setup),
};

// True when a key lets the assistant talk to a provider. "demo" is the runtime's
// placeholder for a key that was never entered.
const isRealKey = (key) => Boolean(key) && key !== "demo";

const comparableRouter = (router) => {
  const text = String(router || "").trim();
  if (!text) return "";
  try {
    return new URL(resolveByokRouter(text), "https://site.invalid").href.replace(/\/+$/, "").toLowerCase();
  } catch {
    return text.replace(/\/+$/, "").toLowerCase();
  }
};

// Make the engine use a setup from its next turn on, without reloading the page.
// These are the steps the runtime takes when it compiles the network (engine.js,
// `_compile`); which model to send is read again on every turn.
export function activateSetup(engine, manifest, { key, router, model }) {
  engine.byokKey = key || "";
  engine.routerOverride = router || "";
  engine.modelOverride = normalizeModelName(model);
  const selected = selectTopRouter(manifest, engine.routerOverride, engine.byokKey, engine.modelOverride);
  if (selected.upgradedToByok) engine.routerOverride = selected.baseUrl;
  engine.mockLLM = selected.mock;
  engine.publisherFundedLLM = selected.publisherFunded === true;
  engine.userRouter = { baseUrl: selected.baseUrl, mock: selected.mock, publisherFunded: selected.publisherFunded === true };
  engine.top.llm = new LlmClient({
    baseUrl: selected.baseUrl,
    apiKey: selected.publisherFunded ? "" : engine.byokKey,
    trace: engine.trace,
    mock: selected.mock,
    publisherFunded: selected.publisherFunded === true,
  });
  return selected.baseUrl;
}

// The model ids a provider publishes, or null when it offers no list the browser
// may read (the same request the runtime makes before it accepts a typed model).
export async function fetchProviderModels(router, key, manifest = null) {
  const base = String(router || "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(base)) return null;
  // A visitor's key must never go to a router this site pays for.
  const token = key && isPublisherFundedRouter(manifest, base) ? "" : key;
  try {
    const response = await fetch(`${base}/models`, {
      cache: "no-store",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) return null;
    const body = await response.json();
    const models = (Array.isArray(body?.data) ? body.data : [])
      .map((item) => normalizeModelName(item?.id))
      .filter(Boolean);
    return models.length ? [...new Set(models)] : null;
  } catch {
    return null;
  }
}

/**
 * Owns the model setup: what the assistant uses now, and the saved setups.
 * It has no DOM, so its behaviour can be tested with a fake engine and store.
 *
 * :param engine: The runtime's engine.
 * :param manifest: The site's agent manifest.
 * :param store: Storage for saved setups and for the setup in use in this tab.
 * :param activate: Makes the engine use a setup (activateSetup).
 * :param onChange: Called with the current state after every change.
 */
export function createSetupController({ engine, manifest, store = browserStore, activate = activateSetup, onChange = () => {} }) {
  const profiles = () => store.load().profiles;
  const hasKey = () => !engine.mockLLM && !engine.publisherFundedLLM && isRealKey(engine.byokKey);
  const activeRouter = () => engine.top?.llm?.baseUrl || engine.routerOverride || "";

  const state = () => {
    const inUse = hasKey() ? activeProfile() : null;
    return {
      hasKey: hasKey(),
      connected: Boolean(engine.mockLLM || engine.publisherFundedLLM) || hasKey(),
      mock: engine.mockLLM === true,
      publisherFunded: engine.publisherFundedLLM === true,
      key: engine.byokKey || "",
      router: activeRouter(),
      model: engine.modelOverride || "",
      profiles: profiles(),
      activeId: inUse?.id || "",
    };
  };

  // The saved setup the assistant is using now, if any: same key and provider.
  function activeProfile() {
    if (!isRealKey(engine.byokKey)) return null;
    return profiles().find((profile) => profile.key === engine.byokKey
      && comparableRouter(profile.router) === comparableRouter(activeRouter())) || null;
  }

  // Use a setup from the next turn on, and keep it for this tab so a reload
  // does not fall back to another one.
  const apply = (setup) => {
    const baseUrl = activate(engine, manifest, setup);
    store.saveTab({ key: setup.key || "", router: baseUrl, model: normalizeModelName(setup.model) });
    onChange(state());
    return baseUrl;
  };

  return {
    state,

    // Save a new setup and use it at once. A setup without a key is refused.
    start({ key, router, model, name }) {
      const cleanKey = String(key || "").trim();
      if (!cleanKey) return { ok: false, reason: "API key is required. Paste your key to continue." };
      const saved = store.upsert({
        name: String(name || "").trim() || guessByokProfileName({ router, model }),
        key: cleanKey,
        model: normalizeModelName(model),
        router: portableByokRouter(router),
        runner: false,
      }, { select: true });
      if (!saved.profile) return { ok: false, reason: "This setup could not be saved. Check the key and the provider." };
      apply({ key: cleanKey, router, model });
      return { ok: true, profile: saved.profile };
    },

    // Use another model from the next turn on, and remember it in the saved
    // setup. False when no key is in use yet: the model then belongs to the
    // setup still being entered.
    setModel(model) {
      const clean = normalizeModelName(model);
      if (!isRealKey(engine.byokKey)) return false;
      const current = activeProfile();
      if (current) store.upsert({ ...current, model: clean }, { select: true });
      apply({ key: engine.byokKey, router: activeRouter(), model: clean });
      return true;
    },

    // Use a saved setup at once.
    use(id) {
      const profile = profiles().find((candidate) => candidate.id === id);
      if (!profile) return { ok: false, reason: "That setup no longer exists." };
      store.select(id);
      apply({ key: profile.key, router: resolveByokRouter(profile.router), model: profile.model });
      return { ok: true, profile };
    },

    // Forget a saved setup for good. When it was the one in use, the assistant
    // is left without a key: nothing of it stays behind in this tab, so no later
    // save can bring it back.
    remove(id) {
      const profile = profiles().find((candidate) => candidate.id === id);
      if (!profile) return { ok: false, reason: "That setup no longer exists." };
      const wasInUse = activeProfile()?.id === id;
      store.remove(id);
      if (wasInUse) apply({ key: "", router: "", model: "" });
      else onChange(state());
      return { ok: true, profile, wasInUse };
    },
  };
}

const SETTINGS_HTML = `
  <p id="setup-active" class="setup-active" role="status"></p>

  <div class="setup-step">
    <h3>1. Connect a model provider</h3>
    <div class="setup-connect" id="setup-connect"></div>
    <p class="setup-or">…or paste an API key from a provider:</p>
    <div class="setup-fields">
      <label>Provider
        <select id="setup-provider"></select>
      </label>
      <label>API key
        <input id="setup-key" type="password" autocomplete="off" spellcheck="false" placeholder="Paste your API key">
      </label>
      <label>Name <span class="setup-optional">(optional)</span>
        <input id="setup-name" type="text" maxlength="80" placeholder="My Groq key">
      </label>
    </div>
    <a id="setup-key-link" class="setup-key-link" target="_blank" rel="noopener noreferrer"></a>
    <p id="setup-message" class="setup-message" role="status"></p>
    <div class="setup-actions">
      <button type="button" id="setup-start">Save and start</button>
    </div>
    <details class="setup-advanced">
      <summary>Advanced: another OpenAI-compatible provider</summary>
      <label>Provider URL
        <input id="setup-router" type="url" placeholder="https://your-provider.example/v1" spellcheck="false">
      </label>
    </details>
  </div>

  <div class="setup-step">
    <h3>2. Model</h3>
    <label>Model
      <input id="setup-model" list="setup-model-options" autocomplete="off" spellcheck="false" placeholder="Uses the provider's recommended model">
    </label>
    <datalist id="setup-model-options"></datalist>
    <p id="setup-model-hint" class="setup-hint">Applies to your next message as soon as you pick it. Leave it empty to use the recommended model.</p>
  </div>

  <div class="setup-step">
    <h3>3. Saved setups</h3>
    <ul id="setup-saved" class="setup-saved"></ul>
    <p class="setup-hint">Saved setups are kept in this browser for this site, never on the server.</p>
  </div>`;

const needsKeyTitle = "Connect a model provider to start chatting.";

const providerName = (router, providers) => {
  const wanted = comparableRouter(router);
  if (!wanted) return "no provider set";
  return providers.find((provider) => comparableRouter(provider.router) === wanted)?.name
    || (() => { try { return new URL(router).host; } catch { return String(router); } })();
};

/**
 * Build the settings panel inside the page's <details id="model-settings"> and
 * keep it in step with the engine.
 *
 * :param root: The <details> element that holds the panel.
 * :param engine: The runtime's engine.
 * :param manifest: The site's agent manifest.
 * :param onChange: Called with the controller's state after every change.
 * :return: The controller, for callers that need to read the state.
 */
export function mountSettings(root, { engine, manifest, onChange = () => {} }) {
  const body = root.querySelector(".assistant-panel-body");
  body.innerHTML = SETTINGS_HTML;
  const el = {};
  for (const id of ["setup-active", "setup-connect", "setup-provider", "setup-key", "setup-name", "setup-key-link",
    "setup-message", "setup-start", "setup-router", "setup-model", "setup-model-options", "setup-model-hint", "setup-saved"]) {
    el[id] = body.querySelector(`#${id}`);
  }
  const advanced = body.querySelector(".setup-advanced");

  const siteModel = engine.top?.network?.config?.llm_config?.model_name || "";
  const controller = createSetupController({
    engine,
    manifest,
    onChange: (state) => {
      render(state);
      onChange(state);
    },
  });

  const say = (text = "", warn = false) => {
    el["setup-message"].textContent = text;
    el["setup-message"].classList.toggle("warn", Boolean(text) && warn);
  };

  // ── Step 1: provider and key ───────────────────────────────
  const providers = [...API_KEY_PROVIDERS];
  el["setup-provider"].append(...providers.map((provider) => new Option(`${provider.name} (${provider.accessNote})`, provider.name)),
    new Option("Another provider (OpenAI-compatible URL)", CUSTOM_PROVIDER));
  el["setup-connect"].hidden = true;
  const connect = (id, label, start) => {
    const button = document.createElement("button");
    button.type = "button";
    button.id = id;
    button.className = "outline";
    button.textContent = label;
    button.addEventListener("click", () => start(say));
    el["setup-connect"].append(button);
    el["setup-connect"].hidden = false;
  };
  // Each sign-in leaves this page and comes back with a key, which the runtime
  // saves before it builds this panel (openrouter-connect.js, otari-connect.js).
  if (OtariConnect.isAvailable()) connect("setup-connect-otari", "Connect with Otari", (report) => OtariConnect.connect(report));
  if (OpenRouterConnect.isAvailable()) {
    connect("setup-connect-openrouter", "Connect with OpenRouter",
      (report) => OpenRouterConnect.connect(OpenRouterConnect.keyLabel(manifest?.brand || ""), report));
  }

  const selectedProvider = () => providers.find((provider) => provider.name === el["setup-provider"].value) || null;
  const routerFor = () => {
    const provider = selectedProvider();
    return provider ? provider.router : el["setup-router"].value.trim();
  };

  // Choosing a provider proposes its key page and its recommended model.
  const showProvider = () => {
    const provider = selectedProvider();
    advanced.open = !provider;
    el["setup-key-link"].hidden = !provider;
    if (provider) {
      el["setup-key-link"].textContent = `Get a key from ${provider.name} ↗`;
      el["setup-key-link"].href = provider.keyUrl;
      if (!el["setup-model"].value.trim()) el["setup-model"].value = provider.model;
    }
  };
  el["setup-provider"].addEventListener("change", () => {
    // A key recognized as another provider's must not be sent to this one.
    const keyProvider = providerForApiKey(el["setup-key"].value.trim());
    if (keyProvider && keyProvider.name !== el["setup-provider"].value) el["setup-key"].value = "";
    showProvider();
  });

  // A pasted key names its provider by its prefix.
  el["setup-key"].addEventListener("change", () => {
    const provider = providerForApiKey(el["setup-key"].value.trim());
    if (provider && provider.name !== el["setup-provider"].value) {
      el["setup-provider"].value = provider.name;
      showProvider();
    }
  });

  el["setup-start"].addEventListener("click", () => {
    const result = controller.start({
      key: el["setup-key"].value,
      router: routerFor(),
      model: el["setup-model"].value,
      name: el["setup-name"].value,
    });
    say(result.ok ? `Saved setup "${result.profile.name}". It is in use now.` : result.reason, !result.ok);
    if (result.ok) {
      // The key lives in the saved setup, not in the form.
      el["setup-key"].value = "";
      el["setup-name"].value = "";
    }
  });

  // ── Step 2: model ──────────────────────────────────────────
  // True while the form edits the setup in use. Once another key or provider is
  // being entered, the Model field belongs to the setup that "Save and start"
  // will use instead.
  const editingInUse = (state) => state.connected && el["setup-key"].value.trim() === ""
    && comparableRouter(routerFor()) === comparableRouter(state.router);
  el["setup-model"].addEventListener("change", () => {
    const model = normalizeModelName(el["setup-model"].value);
    el["setup-model"].value = model;
    const state = controller.state();
    const applied = editingInUse(state) && controller.setModel(model);
    say(applied
      ? (model ? `Model changed to ${model}. Your next message uses it.` : "Model cleared. The recommended model is used again.")
      : (state.connected ? "Select Save and start to use this key and model." : ""));
    if (applied) refreshModels();
  });

  let modelRequest = 0;
  const refreshModels = async () => {
    const current = controller.state();
    const request = ++modelRequest;
    const models = current.router ? await fetchProviderModels(current.router, current.key, manifest) : null;
    if (request !== modelRequest) return;
    el["setup-model-options"].replaceChildren(...(models || []).map((model) => new Option(model, model)));
    el["setup-model-hint"].textContent = !current.router
      ? "Applies to your next message as soon as you pick it. Leave it empty to use the provider's recommended model."
      : models
        ? `${models.length} models are published by this provider. Pick one or type another id; it applies to your next message.`
        : "This provider publishes no model list the browser can read. Type the model id your provider gives; it applies to your next message. Leave it empty to use the recommended model.";
  };

  // ── Step 3: saved setups ───────────────────────────────────
  const renderSaved = (state) => {
    const list = el["setup-saved"];
    list.replaceChildren();
    if (!state.profiles.length) {
      const item = document.createElement("li");
      item.className = "setup-saved-empty";
      item.textContent = "No saved setups yet. Connect a provider above and it will be listed here.";
      list.append(item);
      return;
    }
    for (const profile of state.profiles) {
      const inUse = profile.id === state.activeId;
      const item = document.createElement("li");
      item.className = inUse ? "setup-saved-item active" : "setup-saved-item";
      const text = document.createElement("span");
      text.className = "setup-saved-text";
      text.textContent = `${profile.name} · ${providerName(resolveByokRouter(profile.router), providers)} · ${profile.model || "recommended model"}`;
      const use = document.createElement("button");
      use.type = "button";
      use.className = "outline setup-use";
      use.textContent = inUse ? "In use" : "Use";
      use.disabled = inUse;
      use.addEventListener("click", () => {
        const result = controller.use(profile.id);
        say(result.ok ? `Setup "${result.profile.name}" is in use now.` : result.reason, !result.ok);
        if (result.ok) refreshModels();
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "secondary outline setup-delete";
      remove.textContent = "Delete";
      remove.addEventListener("click", () => {
        if (!window.confirm(`Delete setup "${profile.name}"? To use it again you will need its key.`)) return;
        const result = controller.remove(profile.id);
        say(result.ok
          ? (result.wasInUse ? `Deleted setup "${result.profile.name}". It was in use, so the assistant has no model provider until you connect one.`
            : `Deleted setup "${result.profile.name}".`)
          : result.reason, !result.ok);
        if (result.ok) refreshModels();
      });
      item.append(text, use, remove);
      list.append(item);
    }
  };

  // ── The rest of the page ────────────────────────────────────
  // The runtime's header badge states the same three cases (ui.js, where it is built).
  const syncBadge = (state) => {
    const badge = document.querySelector("#agent-app .ns-llmbadge");
    if (!badge) return;
    if (state.mock) {
      badge.className = "ns-llmbadge mock";
      badge.textContent = "⚠ MOCK LLM — no real model";
      badge.title = "The provider in use is a deterministic mock that ignores the model name.";
    } else if (!state.connected) {
      badge.className = "ns-llmbadge error";
      badge.textContent = "API key required";
      badge.title = needsKeyTitle;
    } else {
      badge.className = "ns-llmbadge pending";
      badge.textContent = "LLM configured — awaiting verification";
      badge.title = `Configured provider: ${state.router}. It will be verified by the first response.`;
    }
  };

  // The runtime re-checks its own Model field before every send and reports a
  // refusal only inside its (hidden) settings block. Keep that field empty, so
  // the check is skipped and this panel is the only place a model is checked.
  const hiddenModel = document.querySelector("#agent-app #ns-model");
  if (hiddenModel) hiddenModel.value = "";

  // The runtime still says in the chat when a key is needed; open the panel then.
  const messages = document.querySelector("#ns-msgs");
  if (messages && typeof MutationObserver !== "undefined") {
    new MutationObserver((records) => {
      const asked = records.some((record) => [...record.addedNodes].some((node) => node.nodeType === 1
        && node.classList.contains("bot") && /AI model settings/.test(node.textContent || "")));
      if (asked) root.open = true;
    }).observe(messages, { childList: true });
  }

  const render = (state) => {
    const manage = isRealKey(state.key)
      && (OpenRouterConnect.isOpenRouterKey(state.key)
        ? ["Manage this key on OpenRouter ↗", "https://openrouter.ai/settings/keys"]
        : state.key.startsWith(OtariConnect.KEY_PREFIX) ? ["Manage this key on Otari ↗", OtariConnect.KEYS_PAGE_URL] : null);
    if (state.connected) {
      el["setup-active"].textContent = InUseLine.text({
        mock: state.mock,
        publisherFunded: state.publisherFunded,
        key: state.key,
        router: state.router,
        model: state.model,
        siteModel,
        providers: API_KEY_PROVIDERS,
        viaThisSite: false,
      });
      el["setup-active"].title = state.router;
    } else {
      el["setup-active"].textContent = `Not connected yet. ${needsKeyTitle}`;
      el["setup-active"].title = "";
    }
    el["setup-active"].classList.toggle("off", !state.connected);
    let link = el["setup-active"].querySelector("a");
    if (manage) {
      if (!link) {
        link = document.createElement("a");
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        el["setup-active"].append(link);
      }
      link.textContent = ` ${manage[0]}`;
      link.href = manage[1];
    } else if (link) {
      link.remove();
    }
    // While the form edits the setup in use, the Model field shows its model.
    if (editingInUse(state)) el["setup-model"].value = state.model;
    renderSaved(state);
    syncBadge(state);
    root.open = root.open || !state.connected;
  };

  const initial = controller.state();
  root.open = !initial.connected;
  // Start from the setup in use: its provider and its model.
  const activeProvider = providers.find((provider) => comparableRouter(provider.router) === comparableRouter(initial.router));
  if (activeProvider) {
    el["setup-provider"].value = activeProvider.name;
  } else if (initial.router) {
    // The setup in use came from a provider URL of its own.
    el["setup-provider"].value = CUSTOM_PROVIDER;
    el["setup-router"].value = initial.router;
  }
  el["setup-model"].value = initial.model;
  showProvider();
  render(initial);
  refreshModels();
  return controller;
}
