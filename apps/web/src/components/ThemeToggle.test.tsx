import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { THEME_STORAGE_KEY, ThemeToggle } from "./ThemeToggle.tsx";

afterEach(() => {
  delete document.documentElement.dataset.theme;
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("ThemeToggle", () => {
  it("bascule data-theme sur <html>, aria-pressed et le choix mémorisé", async () => {
    render(<ThemeToggle />);
    const button = screen.getByRole("button", { name: "Thème sombre" });
    expect(button).toHaveAttribute("aria-pressed", "false");

    await userEvent.click(button);
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");

    await userEvent.click(button);
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
  });

  it("part du thème déjà posé sur <html>", () => {
    document.documentElement.dataset.theme = "dark";
    render(<ThemeToggle />);
    expect(screen.getByRole("button", { name: "Thème sombre" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("bascule quand même si le stockage est indisponible", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    render(<ThemeToggle />);
    await userEvent.click(screen.getByRole("button", { name: "Thème sombre" }));
    expect(document.documentElement.dataset.theme).toBe("dark");
  });
});
