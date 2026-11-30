// The model settings panel's behaviour: site/settings.js. Run from the repo root:
//   node --test tests/*.test.mjs
// These tests drive the panel's controller, which has no DOM, with a fake engine.
// The storage code is the runtime's real byok.js, running against in-memory
// stand-ins for the browser's localStorage and sessionStorage, so what is saved
// and deleted here is what a browser would keep. No network is touched.
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { getSelectedByokProfile, loadByokStore, loadTabByokSetup } from "../runtime/byok.js";
import { activateSetup, createSetupController } from "../settings.js";

// In-memory stand-ins for the browser's storages.
const memory = () => {
  const data = new Map();
  return {
    getItem: (name) => (data.has(name) ? data.get(name) : null),
    setItem: (name, value) => data.set(name, String(value)),
    removeItem: (name) => data.delete(name),
  };
};

let changes;
let engine;

// The site's manifest, as far as the router choice goes.
const MANIFEST = {
  llm_router: { base_url: "https://api.otari.ai/api/v1", mock: false, byok_router: "https://api.otari.ai/api/v1" },
};
const GROQ = { router: "https://api.groq.com/openai/v1", key: "gsk_" + "g".repeat(40), model: "openai/gpt-oss-120b" };
const GOOGLE = { router: "https://generativelanguage.googleapis.com/v1beta/openai", key: "AIza" + "a".repeat(35), model: "models/gemini-3.8-flash" };
const OPENROUTER = { router: "https://openrouter.ai/api/v1", key: "sk-or-v1-" + "o".repeat(40), model: "google/gemma-4-31b-it:free" };

const newEngine = () => ({
  byokKey: "", routerOverride: "", modelOverride: "",
  mockLLM: false, publisherFundedLLM: false, userRouter: null, trace: null,
  top: { llm: null },
});

const newPanel = () => {
  const panel = createSetupController({
    engine,
    manifest: MANIFEST,
    onChange: (state) => changes.push(state),
  });
  const start = (provider) => {
    const result = panel.start({ key: provider.key, router: provider.router, model: provider.model });
    assert.ok(result.ok, result.reason);
    return result.profile;
  };
  return { panel, start };
};

// What a reload does (runtime/index.js `boot`): the engine is built again from
// the setup kept for this tab, or else from the selected saved setup.
const reload = () => {
  const fresh = newEngine();
  const setup = loadTabByokSetup(getSelectedByokProfile());
  fresh.byokKey = setup.key;
  fresh.routerOverride = setup.router;
  fresh.modelOverride = setup.model;
  activateSetup(fresh, MANIFEST, setup);
  return fresh;
};

const savedNames = () => loadByokStore().profiles.map((profile) => profile.name);

beforeEach(() => {
  Object.defineProperty(globalThis, "localStorage", { value: memory(), configurable: true, writable: true });
  Object.defineProperty(globalThis, "sessionStorage", { value: memory(), configurable: true, writable: true });
  changes = [];
  engine = newEngine();
  activateSetup(engine, MANIFEST, { key: "", router: "", model: "" });
});

test("Save and start saves the setup and puts it in use at once, without a reload", () => {
  const { panel, start } = newPanel();
  const saved = start(GROQ);

  assert.equal(engine.byokKey, GROQ.key);
  assert.equal(engine.top.llm.apiKey, GROQ.key, "the model client still holds the previous key");
  assert.equal(engine.top.llm.baseUrl, GROQ.router);
  assert.equal(engine.modelOverride, GROQ.model);
  assert.deepEqual(savedNames(), [saved.name]);
  const state = panel.state();
  assert.equal(state.connected, true);
  assert.equal(state.activeId, saved.id);
  assert.equal(changes.at(-1).connected, true);
  // Kept for this tab, so a reload uses the same setup.
  const setup = loadTabByokSetup();
  assert.deepEqual({ key: setup.key, model: setup.model }, { key: GROQ.key, model: GROQ.model });
  assert.equal(setup.router.replace(/\/$/, ""), GROQ.router);
});

test("a model picked afterwards is used by the next message, with no Save and start", () => {
  const { panel, start } = newPanel();
  const saved = start(GROQ);

  assert.equal(panel.setModel("openai/another-model"), true);
  assert.equal(engine.modelOverride, "openai/another-model");
  assert.equal(engine.byokKey, GROQ.key, "changing the model must not touch the key");
  assert.equal(loadByokStore().profiles.find((profile) => profile.id === saved.id).model, "openai/another-model");
  assert.equal(loadTabByokSetup().model, "openai/another-model");
  assert.equal(reload().modelOverride, "openai/another-model");
});

test("a model picked while no key is in use waits for Save and start", () => {
  const { panel } = newPanel();
  assert.equal(panel.setModel("openai/another-model"), false);
  assert.equal(engine.modelOverride, "");
  assert.deepEqual(savedNames(), []);
});

test("Use puts a saved setup in use at once", () => {
  const { panel, start } = newPanel();
  const groq = start(GROQ);
  start(OPENROUTER);
  assert.equal(engine.top.llm.baseUrl, OPENROUTER.router);

  const result = panel.use(groq.id);
  assert.ok(result.ok);
  assert.equal(engine.byokKey, GROQ.key);
  assert.equal(engine.top.llm.baseUrl, GROQ.router);
  assert.equal(engine.modelOverride, GROQ.model);
  assert.equal(panel.state().activeId, groq.id);
  const afterReload = reload();
  assert.equal(afterReload.top.llm.baseUrl, GROQ.router);
});

test("deleting two setups in a row removes both, and a later save brings neither back", () => {
  const { panel, start } = newPanel();
  const groq = start(GROQ);
  const google = start(GOOGLE);
  const openrouter = start(OPENROUTER); // in use

  assert.equal(panel.remove(groq.id).ok, true);
  assert.equal(panel.remove(google.id).ok, true);
  assert.deepEqual(savedNames(), [openrouter.name]);
  assert.equal(engine.byokKey, OPENROUTER.key, "deleting other setups must not change the one in use");

  const fourth = start({ ...GROQ, key: "gsk_" + "h".repeat(40) });
  assert.deepEqual(savedNames(), [fourth.name, openrouter.name]);
  assert.equal(reload().byokKey, fourth.key);
});

test("deleting the setup in use leaves the assistant without a key, in this tab and after a reload", () => {
  const { panel, start } = newPanel();
  const groq = start(GROQ);
  const google = start(GOOGLE); // in use

  const result = panel.remove(google.id);
  assert.equal(result.wasInUse, true);
  assert.equal(engine.byokKey, "");
  assert.equal(engine.top.llm.apiKey, "");
  assert.equal(engine.modelOverride, "");
  assert.equal(panel.state().connected, false);
  assert.deepEqual(savedNames(), [groq.name], "the other setup stays saved");
  // The tab does not fall back to the remaining setup: the visitor chooses.
  assert.equal(loadTabByokSetup().key, "");
  assert.equal(reload().byokKey, "");

  assert.equal(panel.use(groq.id).ok, true);
  assert.equal(reload().byokKey, GROQ.key);
});

test("a setup without a key is refused and nothing is saved", () => {
  const { panel } = newPanel();
  const result = panel.start({ key: "   ", router: GROQ.router, model: GROQ.model });
  assert.equal(result.ok, false);
  assert.ok(result.reason);
  assert.deepEqual(savedNames(), []);
  assert.equal(engine.byokKey, "");
});

test("the setup in use is the saved setup with the same key and provider", () => {
  const { panel, start } = newPanel();
  const groq = start(GROQ);
  start({ ...GROQ, key: "gsk_" + "k".repeat(40) });
  assert.notEqual(panel.state().activeId, groq.id, "the same provider with another key is another setup");
  panel.setModel("openai/other");
  // The model change is kept by the setup that is in use, not by the first one with that provider.
  const store = loadByokStore();
  assert.equal(store.profiles.find((profile) => profile.id === groq.id).model, GROQ.model);
  assert.equal(store.profiles.find((profile) => profile.id === panel.state().activeId).model, "openai/other");
});
