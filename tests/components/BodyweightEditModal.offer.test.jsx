// @vitest-environment jsdom
// The weight sheet's photo offer, counted in weigh-ins: hint first, offer
// after, and "Not today" costs one weigh-in.
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";

vi.mock("@/lib/webauthn", () => ({
  hasPasskey: vi.fn(async () => true),
  registerPasskey: vi.fn(async () => null),
  isWebAuthnSupported: () => true,
}));
vi.mock("@/lib/auth-session", () => ({ getAuthTokenWithCeremony: vi.fn(async () => null) }));
vi.mock("@/lib/photos", () => ({ preparePhoto: vi.fn(), uploadPhoto: vi.fn() }));

const { default: BodyweightEditModal } = await import("@/components/BodyweightEditModal");

beforeEach(() => localStorage.clear());
afterEach(cleanup);

function weighIn(profileName = "sam") {
  const onClose = vi.fn();
  render(<BodyweightEditModal open onClose={onClose} currentKg={80} onSave={vi.fn()} profileName={profileName} />);
  fireEvent.click(screen.getByRole("button", { name: /Confirm/ }));
  const offered = !!screen.queryByRole("button", { name: /Add a photo/ });
  return { onClose, offered };
}

describe("weight sheet photo offer", () => {
  it("first weigh-in mentions the photo and closes; the next offers it", () => {
    render(<BodyweightEditModal open onClose={vi.fn()} currentKg={80} onSave={vi.fn()} profileName="sam" />);
    expect(screen.getByText(/bring the camera/)).toBeTruthy();
    cleanup();
    const first = weighIn();
    expect(first.offered).toBe(false);
    expect(first.onClose).toHaveBeenCalled();
    cleanup();
    expect(weighIn().offered).toBe(true);
  });

  it("the very first weigh-in explains bodyweight; the hint waits for the next", () => {
    const onClose = vi.fn();
    render(<BodyweightEditModal open onClose={onClose} currentKg={null} onSave={vi.fn()} profileName="sam" />);
    expect(screen.queryByText(/bring the camera/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Confirm/ }));
    expect(onClose).toHaveBeenCalled();
    cleanup();
    render(<BodyweightEditModal open onClose={vi.fn()} currentKg={80} onSave={vi.fn()} profileName="sam" />);
    expect(screen.getByText(/bring the camera/)).toBeTruthy();
  });

  it("Not today skips exactly one weigh-in", () => {
    weighIn(); cleanup(); // hint
    expect(weighIn().offered).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Not today/ }));
    cleanup();
    expect(weighIn().offered).toBe(false);
    cleanup();
    expect(weighIn().offered).toBe(true);
  });

  it("without a profile (Locker room) there is no hint and no offer", () => {
    render(<BodyweightEditModal open onClose={vi.fn()} currentKg={80} onSave={vi.fn()} />);
    expect(screen.queryByText(/bring the camera/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Confirm/ }));
    expect(screen.queryByRole("button", { name: /Add a photo/ })).toBeNull();
  });
});
