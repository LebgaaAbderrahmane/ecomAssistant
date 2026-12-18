import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildOnboardingStatus, type OnboardingStateInput } from "../onboarding.helpers";

const base: OnboardingStateInput = {
  storeConnected: false,
  whatsappHasSession: false,
  whatsappStatus: null,
  agentConfigured: false,
  agentActive: false,
  productsCount: 0,
};

describe("buildOnboardingStatus", () => {
  it("resumes at store when nothing is configured", () => {
    const status = buildOnboardingStatus(base);
    assert.equal(status.nextStep, "store");
    assert.equal(status.complete, false);
    assert.equal(status.steps.store.done, false);
    assert.equal(status.steps.whatsapp.status, "disconnected");
  });

  it("keeps an in-progress WhatsApp session as the resume step", () => {
    const status = buildOnboardingStatus({
      ...base,
      whatsappHasSession: true,
      whatsappStatus: "qr_ready",
    });
    assert.equal(status.nextStep, "whatsapp");
    assert.equal(status.steps.whatsapp.status, "qr_ready");
    assert.equal(status.steps.whatsapp.done, false);
  });

  it("moves to WhatsApp once the store is connected", () => {
    const status = buildOnboardingStatus({ ...base, storeConnected: true, productsCount: 12 });
    assert.equal(status.nextStep, "whatsapp");
    assert.equal(status.steps.store.done, true);
    assert.equal(status.steps.catalog.done, true);
    assert.equal(status.steps.catalog.productsCount, 12);
  });

  it("moves to agent once WhatsApp is ready", () => {
    const status = buildOnboardingStatus({
      ...base,
      storeConnected: true,
      whatsappHasSession: true,
      whatsappStatus: "ready",
    });
    assert.equal(status.nextStep, "agent");
    assert.equal(status.steps.whatsapp.done, true);
    assert.equal(status.steps.whatsapp.status, "connected");
  });

  it("moves to activate once store, WhatsApp and agent config exist", () => {
    const status = buildOnboardingStatus({
      ...base,
      storeConnected: true,
      whatsappHasSession: true,
      whatsappStatus: "connected",
      agentConfigured: true,
    });
    assert.equal(status.nextStep, "activate");
    assert.equal(status.complete, false);
  });

  it("marks onboarding complete only after activation", () => {
    const status = buildOnboardingStatus({
      ...base,
      storeConnected: true,
      whatsappHasSession: true,
      whatsappStatus: "connected",
      agentConfigured: true,
      agentActive: true,
      productsCount: 3,
    });
    assert.equal(status.nextStep, "activate");
    assert.equal(status.complete, true);
    assert.equal(status.steps.agent.isActive, true);
    assert.equal(status.steps.catalog.done, true);
  });
});
