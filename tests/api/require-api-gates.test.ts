import { describe, expect, it } from "vitest";
import {
  REQUIRE_API_LOGIN_FLOW,
  resolveMfaDeviceEnforcement,
} from "@/lib/api/require-api-gates";

describe("resolveMfaDeviceEnforcement", () => {
  it("cookie: MFA/device off by default (web login safe)", () => {
    expect(resolveMfaDeviceEnforcement("cookie", {}, {})).toEqual({
      requireMfa: false,
      requireDevice: false,
    });
  });

  it("cookie: MFA/device on only when API_ENFORCE_WEB_MFA_DEVICE=true", () => {
    expect(
      resolveMfaDeviceEnforcement("cookie", {}, { API_ENFORCE_WEB_MFA_DEVICE: "true" })
    ).toEqual({ requireMfa: true, requireDevice: true });
  });

  it("cookie: explicit false wins even when env would enable", () => {
    expect(
      resolveMfaDeviceEnforcement(
        "cookie",
        REQUIRE_API_LOGIN_FLOW,
        { API_ENFORCE_WEB_MFA_DEVICE: "true" }
      )
    ).toEqual({ requireMfa: false, requireDevice: false });
  });

  it("bearer: MFA/device on by default", () => {
    expect(resolveMfaDeviceEnforcement("bearer", {}, {})).toEqual({
      requireMfa: true,
      requireDevice: true,
    });
  });

  it("bearer: login-flow opts out", () => {
    expect(resolveMfaDeviceEnforcement("bearer", REQUIRE_API_LOGIN_FLOW, {})).toEqual({
      requireMfa: false,
      requireDevice: false,
    });
  });
});
