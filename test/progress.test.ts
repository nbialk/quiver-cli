import { afterEach, expect, it, vi } from "vitest";
import { spinner } from "@clack/prompts";
import { progress } from "../src/ui/prompts.js";

vi.mock("@clack/prompts", () => ({ spinner: vi.fn() }));

const tty = Object.getOwnPropertyDescriptor(process.stdout, "isTTY");
const columns = Object.getOwnPropertyDescriptor(process.stdout, "columns");
afterEach(() => {
  if (tty) Object.defineProperty(process.stdout, "isTTY", tty);
  else Reflect.deleteProperty(process.stdout, "isTTY");
  if (columns) Object.defineProperty(process.stdout, "columns", columns);
  else Reflect.deleteProperty(process.stdout, "columns");
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it("starts, updates, clears and restarts the terminal spinner", async () => {
  Object.defineProperty(process.stdout, "isTTY", { configurable: true, value: true });
  Object.defineProperty(process.stdout, "columns", { configurable: true, value: 40 });
  vi.stubEnv("CI", undefined);
  const pending = { start: vi.fn(), message: vi.fn(), clear: vi.fn(), stop: vi.fn(), cancel: vi.fn(), error: vi.fn(), isCancelled: false };
  vi.mocked(spinner).mockReturnValue(pending);
  const display = await progress(true);
  expect(spinner).toHaveBeenCalledWith(expect.objectContaining({ withGuide: false }));
  display.update("First");
  display.update("Second");
  expect(pending.start).toHaveBeenCalledExactlyOnceWith("First");
  expect(pending.message).toHaveBeenCalledWith("Second");
  display.update("Checking sources… 8/14 · skill:some-very-long-skill-name");
  expect(pending.message.mock.lastCall![0]).toBe("Checking sources… 8/14 · …");
  display.clear();
  display.clear();
  expect(pending.clear).toHaveBeenCalledTimes(1);
  display.update("Third");
  expect(pending.start).toHaveBeenCalledTimes(2);
  display.clear();
});

it.each([
  { isTTY: false, width: 80, ci: undefined },
  { isTTY: true, width: 80, ci: "true" },
  { isTTY: true, width: 0, ci: undefined },
])("omits progress in pipes, CI or terminals with no width: %o", async ({ isTTY, width, ci }) => {
  Object.defineProperty(process.stdout, "isTTY", { configurable: true, value: isTTY });
  Object.defineProperty(process.stdout, "columns", { configurable: true, value: width });
  vi.stubEnv("CI", ci);
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const display = await progress(true);
  display.update("Checking skill:demo");
  display.clear();
  expect(log).not.toHaveBeenCalled();
  expect(spinner).not.toHaveBeenCalled();
});

it("does not create a spinner or print progress for JSON", async () => {
  Object.defineProperty(process.stdout, "isTTY", { configurable: true, value: true });
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const display = await progress(false);
  display.update("Checking");
  display.clear();
  expect(log).not.toHaveBeenCalled();
  expect(spinner).not.toHaveBeenCalled();
});
