import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  extractQrBase64,
  isWhatsAppConnected,
  normalizeWhatsAppStatus,
} from "../whatsapp.helpers";

describe("whatsapp helpers", () => {
  it("recognizes connected statuses", () => {
    assert.equal(isWhatsAppConnected("connected"), true);
    assert.equal(isWhatsAppConnected("ready"), true);
    assert.equal(isWhatsAppConnected("qr_ready"), false);
    assert.equal(isWhatsAppConnected(null), false);
  });

  it("normalizes ready to connected and keeps other statuses", () => {
    assert.equal(normalizeWhatsAppStatus("ready"), "connected");
    assert.equal(normalizeWhatsAppStatus("qr_ready"), "qr_ready");
    assert.equal(normalizeWhatsAppStatus(null), "disconnected");
  });

  it("strips a png data URL prefix from QR codes", () => {
    assert.equal(extractQrBase64("data:image/png;base64,ZmFrZQ=="), "ZmFrZQ==");
    assert.equal(extractQrBase64("ZmFrZQ=="), "ZmFrZQ==");
  });
});
