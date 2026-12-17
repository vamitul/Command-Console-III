import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const h = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("../utils/bridge", () => ({ bridge: { sendToClient: h.send } }));

import { Signature } from "./Signature";

beforeEach(() => h.send.mockReset());

describe("Signature", () => {
  it("a click sends OPEN_WEBSITE, with no payload", async () => {
    render(<Signature />);
    await userEvent.click(screen.getByRole("button", { name: "Krommatine website" }));
    expect(h.send).toHaveBeenCalledExactlyOnceWith("OPEN_WEBSITE");
  });

  it("Enter and Space on the focused logo send it too", async () => {
    render(<Signature />);
    const logo = screen.getByRole("button", { name: "Krommatine website" });
    logo.focus();
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard(" ");
    expect(h.send).toHaveBeenCalledTimes(2);
  });

  it("sends nothing until it is clicked", () => {
    render(<Signature />);
    expect(h.send).not.toHaveBeenCalled();
  });

  it("names its destination on hover, and the wordmark is decorative", () => {
    render(<Signature />);
    const logo = screen.getByRole("button", { name: "Krommatine website" });
    expect(logo.title).toBe("krommatine.eu");
    expect(logo.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(logo.classList.contains("signature-logo")).toBe(true);
  });
});
